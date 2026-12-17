"""Color-invariant, orientation-preserving symbol shape clustering."""

from __future__ import annotations

from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np


def _detect_square_box(cell: np.ndarray) -> Optional[Tuple[int, int, int, int]]:
    """Locate the inner symbol's square border bounding box inside a table cell."""
    h, w = cell.shape[:2]
    if h < 10 or w < 10:
        return None
    min_rgb = np.min(cell, axis=2)
    gray = cv2.cvtColor(cell, cv2.COLOR_BGR2GRAY)
    mask = ((min_rgb < 220) | (gray < 220)).astype(np.uint8)
    edge = max(1, int(round(min(h, w) * 0.05)))
    mask[:edge, :] = 0
    mask[-edge:, :] = 0
    mask[:, :edge] = 0
    mask[:, -edge:] = 0

    ref_dim = min(h, w)
    ys = np.where(mask.sum(axis=1) >= max(5, int(ref_dim * 0.20)))[0]
    xs = np.where(mask.sum(axis=0) >= max(5, int(ref_dim * 0.20)))[0]
    if len(ys) < 8 or len(xs) < 8:
        return None
    return (int(ys[0]), int(ys[-1]) + 1, int(xs[0]), int(xs[-1]) + 1)


def _get_inner_patch(
    cell: np.ndarray,
    box: Optional[Tuple[int, int, int, int]],
    med_h: int,
    med_w: int,
) -> np.ndarray:
    """Crop inside the symbol's square frame, stripping the outer border pixels."""
    h, w = cell.shape[:2]
    use_median_box = False
    if box is None:
        use_median_box = True
    else:
        y0, y1, x0, x1 = box
        bh, bw = y1 - y0, x1 - x0
        max_dim = max(bh, bw)
        if (
            bh < med_h * 0.85
            or bh > med_h * 1.15
            or bw < med_w * 0.85
            or bw > med_w * 1.15
            or min(bh, bw) < max_dim * 0.96
        ):
            use_median_box = True

    if use_median_box:
        cy, cx = h // 2, w // 2
        y0 = max(0, cy - med_h // 2)
        y1 = min(h, cy + (med_h + 1) // 2)
        x0 = max(0, cx - med_w // 2)
        x1 = min(w, cx + (med_w + 1) // 2)
    else:
        y0, y1, x0, x1 = box

    bh, bw = max(1, y1 - y0), max(1, x1 - x0)
    pad = max(2, int(round(min(bh, bw) * 0.12)))
    iy0 = min(y1 - 2, y0 + pad)
    iy1 = max(iy0 + 2, y1 - pad)
    ix0 = min(x1 - 2, x0 + pad)
    ix1 = max(ix0 + 2, x1 - pad)
    return cell[iy0:iy1, ix0:ix1]


def _best_diag_iou(mask: np.ndarray, is_slash: bool) -> float:
    """Measure orientation-locked diagonal partition IoU (allowing light/dark swaps)."""
    yy, xx = np.mgrid[0:48, 0:48]
    best = 0.0
    for off in range(-4, 5):
        if is_slash:
            tmpl = (xx + yy < 47 + off).astype(np.uint8)
        else:
            tmpl = (xx - yy > off).astype(np.uint8)
        inv_tmpl = 1 - tmpl
        iou1 = float((mask & tmpl).sum()) / float(max(1, (mask | tmpl).sum()))
        iou2 = float((mask & inv_tmpl).sum()) / float(max(1, (mask | inv_tmpl).sum()))
        if iou1 > best:
            best = iou1
        if iou2 > best:
            best = iou2
    return best


def _analyze_symbol_cell(
    cell: np.ndarray,
    box: Optional[Tuple[int, int, int, int]],
    med_h: int,
    med_w: int,
) -> Tuple[str, Optional[np.ndarray]]:
    """Classify a symbol cell as solid / diag_slash / diag_bslash / symbol + 48x48 mask."""
    inner = _get_inner_patch(cell, box, med_h, med_w)
    if inner.size == 0 or min(inner.shape[:2]) < 4:
        return "solid", None

    ins = max(1, min(inner.shape[:2]) // 6)
    core = inner[ins:-ins, ins:-ins] if min(inner.shape[:2]) > 2 * ins + 2 else inner
    lab_core = cv2.cvtColor(core, cv2.COLOR_BGR2LAB).astype(np.float32).reshape(-1, 3)
    med_c = np.median(lab_core, axis=0)
    dists_c = np.linalg.norm(lab_core - med_c, axis=1)
    if float(np.percentile(dists_c, 95)) < 15.0:
        return "solid", None

    up = cv2.resize(inner, (48, 48), interpolation=cv2.INTER_CUBIC)
    pixels = cv2.cvtColor(up, cv2.COLOR_BGR2LAB).astype(np.float32).reshape(-1, 3)
    med = np.median(pixels, axis=0)
    d_med = np.linalg.norm(pixels - med, axis=1)
    c0 = pixels[int(np.argmin(d_med))]
    c1 = pixels[int(np.argmax(d_med))]

    for _ in range(15):
        d0 = np.linalg.norm(pixels - c0, axis=1)
        d1 = np.linalg.norm(pixels - c1, axis=1)
        m = d1 < d0
        if m.sum() == 0 or (~m).sum() == 0:
            break
        c0 = pixels[~m].mean(axis=0)
        c1 = pixels[m].mean(axis=0)

    d0 = np.linalg.norm(pixels - c0, axis=1)
    d1 = np.linalg.norm(pixels - c1, axis=1)
    mask = (d1 < d0).reshape(48, 48).astype(np.uint8)

    # Lighter cluster in Lab L* is background (white or light pastel); fall back to 4 corners if close in L*
    if abs(float(c1[0]) - float(c0[0])) > 12.0:
        if c1[0] > c0[0]:
            mask = 1 - mask
    else:
        corners = np.concatenate(
            [
                mask[:6, :6].ravel(),
                mask[:6, -6:].ravel(),
                mask[-6:, :6].ravel(),
                mask[-6:, -6:].ravel(),
            ]
        )
        if float(corners.mean()) > 0.50:
            mask = 1 - mask

    if _best_diag_iou(mask, is_slash=True) > 0.78:
        return "diag_slash", mask
    if _best_diag_iou(mask, is_slash=False) > 0.78:
        return "diag_bslash", mask

    return "symbol", mask


def _prepare_templates(mask: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, float]:
    """Precompute float32 blurred mask, normalized Sobel gradients, and 5px-padded arrays."""
    pad = 5
    f = cv2.GaussianBlur(mask.astype(np.float32), (5, 5), 1.0).astype(np.float32)
    fg = cv2.GaussianBlur(mask.astype(np.float32), (5, 5), 1.2).astype(np.float32)
    gx = cv2.Sobel(fg, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(fg, cv2.CV_32F, 0, 1, ksize=3)
    gnorm = float(np.sqrt(float((gx * gx + gy * gy).sum()))) + 1e-6
    gxn = (gx / gnorm).astype(np.float32)
    gyn = (gy / gnorm).astype(np.float32)

    fp = cv2.copyMakeBorder(f, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=0.0).astype(np.float32)
    gxp = cv2.copyMakeBorder(gxn, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=0.0).astype(np.float32)
    gyp = cv2.copyMakeBorder(gyn, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=0.0).astype(np.float32)
    return f, gxn, gyn, fp, gxp, gyp, float(mask.mean())


def _bbox_norm_mask(mask: np.ndarray) -> Tuple[np.ndarray, float]:
    """Crop foreground tight bbox and center aspect-preserving into 38x38 inside 48x48."""
    ys, xs = np.where(mask > 0)
    if len(ys) < 10:
        return mask.astype(np.float32), 1.0
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    bh, bw = max(1, y1 - y0), max(1, x1 - x0)
    scale = 38.0 / float(max(bh, bw))
    nh = max(1, min(42, int(round(bh * scale))))
    nw = max(1, min(42, int(round(bw * scale))))
    crop = mask[y0:y1, x0:x1].astype(np.float32)
    resized = cv2.resize(crop, (nw, nh), interpolation=cv2.INTER_AREA)
    canvas = np.zeros((48, 48), dtype=np.float32)
    oy = (48 - nh) // 2
    ox = (48 - nw) // 2
    canvas[oy : oy + nh, ox : ox + nw] = resized
    return canvas, float(bh) / float(bw)


def _prepare_soft_templates(mask: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, float]:
    """Stroke-tolerant blurred templates for top-1 singleton merge suggestions."""
    pad = 5
    norm_mask, ar = _bbox_norm_mask(mask)
    f = cv2.GaussianBlur(norm_mask, (9, 9), 2.0).astype(np.float32)
    gx = cv2.Sobel(f, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(f, cv2.CV_32F, 0, 1, ksize=3)
    gnorm = float(np.sqrt(float((gx * gx + gy * gy).sum()))) + 1e-6
    gxn = (gx / gnorm).astype(np.float32)
    gyn = (gy / gnorm).astype(np.float32)

    fp = cv2.copyMakeBorder(f, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=0.0).astype(np.float32)
    gxp = cv2.copyMakeBorder(gxn, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=0.0).astype(np.float32)
    gyp = cv2.copyMakeBorder(gyn, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=0.0).astype(np.float32)
    return f, gxn, gyn, fp, gxp, gyp, ar


def _soft_pair_score(
    s1: Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, float],
    s2: Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, float],
) -> float:
    f1, gx1, gy1, fp1, gxp1, gyp1, ar1 = s1
    f2, gx2, gy2, fp2, gxp2, gyp2, ar2 = s2
    if min(ar1, ar2) / max(ar1, ar2, 1e-6) < 0.65:
        return 0.0
    r_cc = cv2.matchTemplate(fp1, f2, cv2.TM_CCOEFF_NORMED)
    r_g = cv2.matchTemplate(gxp1, gx2, cv2.TM_CCORR) + cv2.matchTemplate(gyp1, gy2, cv2.TM_CCORR)
    comb = 0.60 * np.maximum(0.0, r_cc) + 0.40 * np.maximum(0.0, r_g)
    return float(comb.max())


def _clean_row_dict(row: Dict[str, object]) -> Dict[str, object]:
    """Return serializable row payload without raw numpy arrays."""
    return {
        "row_index": int(row["row_index"]),
        "block_index": int(row["block_index"]),
        "is_blended": bool(row.get("is_blended", False)),
        "seq_png": row["seq_png"],
        "fabric_png": row["fabric_png"],
        "chart_png": row["chart_png"],
        "dmc_png": row["dmc_png"],
    }


def cluster_symbol_rows(main_rows: List[Dict[str, object]]) -> Dict[str, object]:
    """Group main symbol rows by foreground shape, ignoring colors and keeping order."""
    boxes = [_detect_square_box(row["fabric_bgr"]) for row in main_rows]

    # Compute median symbol box dimensions per source_id so multi-page charts of varying resolutions normalize accurately
    by_source: Dict[int, List[int]] = {}
    for idx, row in enumerate(main_rows):
        sid = int(row.get("source_id", 0))
        by_source.setdefault(sid, []).append(idx)

    source_medians: Dict[int, Tuple[int, int]] = {}
    for sid, idxs in by_source.items():
        valid_boxes = [boxes[i] for i in idxs if boxes[i] is not None]
        if valid_boxes:
            mh = int(round(float(np.median([b[1] - b[0] for b in valid_boxes]))))
            mw = int(round(float(np.median([b[3] - b[2] for b in valid_boxes]))))
        else:
            sample_h, sample_w = main_rows[idxs[0]]["fabric_bgr"].shape[:2]
            mh = max(12, int(round(sample_h * 0.72)))
            mw = max(12, int(round(sample_w * 0.55)))
        source_medians[sid] = (mh, mw)

    feats: List[Tuple[int, str, Optional[np.ndarray]]] = []
    for idx, (row, box) in enumerate(zip(main_rows, boxes)):
        mh, mw = source_medians[int(row.get("source_id", 0))]
        kind, mask = _analyze_symbol_cell(row["fabric_bgr"], box, mh, mw)
        feats.append((idx, kind, mask))

    sym_indices = [idx for idx, kind, mask in feats if kind == "symbol" and mask is not None]
    prepped = [_prepare_templates(feats[idx][2]) for idx in sym_indices]
    n_syms = len(prepped)

    sim_mat = np.eye(n_syms, dtype=np.float32)
    for i in range(n_syms):
        f1, gx1, gy1, fp1, gxp1, gyp1, a1 = prepped[i]
        for j in range(i + 1, n_syms):
            f2, gx2, gy2, fp2, gxp2, gyp2, a2 = prepped[j]
            if min(a1, a2) / max(a1, a2, 1e-6) < 0.45:
                continue
            r_cc = cv2.matchTemplate(fp1, f2, cv2.TM_CCOEFF_NORMED)
            r_g = cv2.matchTemplate(gxp1, gx2, cv2.TM_CCORR) + cv2.matchTemplate(gyp1, gy2, cv2.TM_CCORR)
            comb = 0.60 * np.maximum(0.0, r_cc) + 0.40 * np.maximum(0.0, r_g)
            score = float(comb.max())
            sim_mat[i, j] = score
            sim_mat[j, i] = score

    clusters: List[List[int]] = [[i] for i in range(n_syms)]
    while True:
        best_pair: Optional[Tuple[int, int]] = None
        best_avg = -1.0
        for a in range(len(clusters)):
            for b in range(a + 1, len(clusters)):
                vals = [sim_mat[i, j] for i in clusters[a] for j in clusters[b]]
                min_val = float(np.min(vals))
                if min_val < 0.72:
                    continue
                avg_val = float(np.mean(vals))
                if avg_val > best_avg:
                    best_avg = avg_val
                    best_pair = (a, b)
        if best_pair is None or best_avg < 0.76:
            break
        a, b = best_pair
        clusters[a] = sorted(clusters[a] + clusters[b])
        clusters.pop(b)

    raw_groups: List[Tuple[List[int], str]] = []
    for cluster in clusters:
        member_indices = sorted(sym_indices[i] for i in cluster)
        raw_groups.append((member_indices, ""))

    special_tags = {
        "solid": "纯色方块",
        "diag_slash": "斜向二分 /",
        "diag_bslash": "斜向二分 \\",
    }
    for kind, tag in special_tags.items():
        members = sorted(idx for idx, k, _ in feats if k == kind)
        if members:
            raw_groups.append((members, tag))

    multi_groups: List[Tuple[List[int], str]] = []
    single_indices: List[int] = []
    for members, tag in raw_groups:
        if len(members) >= 2:
            multi_groups.append((members, tag))
        else:
            single_indices.extend(members)

    multi_groups.sort(key=lambda g: (-len(g[0]), main_rows[g[0][0]]["row_index"]))
    single_indices.sort(key=lambda idx: main_rows[idx]["row_index"])

    groups_out: List[Dict[str, object]] = []
    for g_idx, (members, tag) in enumerate(multi_groups, start=1):
        items = [_clean_row_dict(main_rows[m]) for m in members]
        groups_out.append(
            {
                "group_id": f"组 {g_idx:02d}",
                "tag": tag,
                "count": len(items),
                "items": items,
            }
        )

    # Top-1 stroke-tolerant suggestion for each symbol singleton (e.g. bold vs thin font variants)
    sym_pos_by_row = {row_idx: pos for pos, row_idx in enumerate(sym_indices)}
    soft_cache: Dict[int, Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, float]] = {}

    def _get_soft(row_idx: int):
        if row_idx not in soft_cache:
            soft_cache[row_idx] = _prepare_soft_templates(feats[row_idx][2])
        return soft_cache[row_idx]

    symbol_group_candidates: List[Tuple[str, List[int]]] = []
    for g_idx, (members, tag) in enumerate(multi_groups):
        if not tag:
            symbol_group_candidates.append((groups_out[g_idx]["group_id"], members[:3]))

    singles_out: List[Dict[str, object]] = []
    for idx in single_indices:
        item = _clean_row_dict(main_rows[idx])
        item["suggestion"] = None
        if feats[idx][1] == "symbol" and feats[idx][2] is not None and symbol_group_candidates:
            s_pos = sym_pos_by_row.get(idx)
            s_soft = _get_soft(idx)
            best_group_id: Optional[str] = None
            best_score = 0.0
            for group_id, sample_members in symbol_group_candidates:
                group_best = 0.0
                for m_idx in sample_members:
                    m_pos = sym_pos_by_row.get(m_idx)
                    orig_score = float(sim_mat[s_pos, m_pos]) if (s_pos is not None and m_pos is not None) else 0.0
                    soft_score = _soft_pair_score(s_soft, _get_soft(m_idx))
                    pair_score = max(orig_score, soft_score)
                    if pair_score > group_best:
                        group_best = pair_score
                if group_best > best_score:
                    best_score = group_best
                    best_group_id = group_id
            if best_group_id is not None and best_score >= 0.58:
                item["suggestion"] = {
                    "group_id": best_group_id,
                    "score": int(round(best_score * 100)),
                }
        singles_out.append(item)

    return {
        "groups": groups_out,
        "singles": singles_out,
    }
