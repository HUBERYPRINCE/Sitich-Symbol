"""Automatic 4-column cross-stitch legend table parser.

Replicates the morphological table-grid extraction approach of AutoTif while
automatically locating multi-column 4-column legend blocks (序号 | 印布全针 |
图纸全针 | DMC) and separating secondary sub-tables (e.g. 印布勾边).
"""

from __future__ import annotations

import io
from typing import Dict, List, Optional, Tuple

import cv2
import fitz  # PyMuPDF
import numpy as np
from PIL import Image


def load_input_images(file_bytes: bytes, filename: str, max_pages: int = 20) -> List[Tuple[np.ndarray, str]]:
    """Decode an uploaded image or all pages of a PDF (up to max_pages) into BGR uint8."""
    ext = ("." + filename.rsplit(".", 1)[-1].lower()) if "." in filename else ""
    if ext == ".pdf":
        doc = fitz.open(stream=file_bytes, filetype="pdf")
        try:
            if len(doc) == 0:
                raise ValueError(f"PDF 文件不包含任何页面: {filename}")
            total = min(len(doc), max_pages)
            out: List[Tuple[np.ndarray, str]] = []
            for p_idx in range(total):
                page = doc[p_idx]
                max_dim = max(page.rect.width, page.rect.height, 1.0)
                zoom = min(300.0 / 72.0, 4800.0 / max_dim)
                zoom = max(zoom, 2.0)
                pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
                arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
                if pix.n == 3:
                    bgr = cv2.cvtColor(arr, cv2.COLOR_RGB2BGR)
                elif pix.n == 4:
                    bgr = cv2.cvtColor(arr, cv2.COLOR_RGBA2BGR)
                else:
                    bgr = cv2.cvtColor(arr, cv2.COLOR_GRAY2BGR)
                label = f"{filename}#P{p_idx + 1}" if len(doc) > 1 else filename
                out.append((bgr, label))
            return out
        finally:
            doc.close()

    # Try OpenCV decode first for standard raster formats
    buf = np.frombuffer(file_bytes, dtype=np.uint8)
    img = cv2.imdecode(buf, cv2.IMREAD_COLOR)
    if img is not None and img.size > 0:
        return [(img, filename)]

    # Fallback to Pillow (handles multi-mode TIFF, CMYK, L, P, etc.)
    with Image.open(io.BytesIO(file_bytes)) as pil_img:
        rgb = pil_img.convert("RGB")
        return [(cv2.cvtColor(np.asarray(rgb, dtype=np.uint8), cv2.COLOR_RGB2BGR), filename)]


def load_input_image(file_bytes: bytes, filename: str) -> np.ndarray:
    """Decode an uploaded image (JPG/PNG/BMP/WEBP/TIF/TIFF) or PDF page 1 into BGR uint8."""
    return load_input_images(file_bytes, filename, max_pages=1)[0][0]


def _merge_positions(indices: np.ndarray, max_gap: int = 2) -> List[int]:
    """Merge adjacent 1D pixel indices into line center positions."""
    if len(indices) == 0:
        return []
    groups: List[List[int]] = [[int(indices[0])]]
    for val in indices[1:]:
        ival = int(val)
        if ival <= groups[-1][-1] + max_gap:
            groups[-1].append(ival)
        else:
            groups.append([ival])
    return [int(round(sum(g) / len(g))) for g in groups]


def _encode_png(bgr: np.ndarray) -> bytes:
    """Encode a BGR image patch as lossless PNG bytes."""
    ok, buf = cv2.imencode(".png", bgr)
    if not ok:
        raise ValueError("无法将单元格图像编码为 PNG")
    return buf.tobytes()


def _detect_horizontal_blackhat(gray: np.ndarray, scale: float) -> np.ndarray:
    """Extract thin horizontal grid lines via vertical blackhat morphology."""
    kh = max(7, int(round(7 * scale)) | 1)
    bh_h = cv2.morphologyEx(
        gray,
        cv2.MORPH_BLACKHAT,
        cv2.getStructuringElement(cv2.MORPH_RECT, (1, kh)),
    )
    bh_h[0, :] = np.maximum(bh_h[0, :], np.where(gray[0, :] < 190, 60, 0).astype(np.uint8))
    bh_h[-1, :] = np.maximum(bh_h[-1, :], np.where(gray[-1, :] < 190, 60, 0).astype(np.uint8))
    return bh_h


def _has_horizontal_grid_connection(
    bh_h: np.ndarray,
    img: np.ndarray,
    x_left: int,
    x_right: int,
    y_start: int,
    y_end: int,
) -> bool:
    """Return True if two adjacent vertical lines are connected by table grid/header rows."""
    if x_right - x_left < 8 or y_end - y_start < 20:
        return False
    pad_x = max(2, min(6, (x_right - x_left) // 8))
    sub_bh = bh_h[y_start:y_end, x_left + pad_x : x_right - pad_x]
    if sub_bh.size == 0:
        return False
    row_frac = (sub_bh > 10).mean(axis=1)
    line_ys = np.where(row_frac > 0.50)[0]
    merged = _merge_positions(line_ys, max_gap=2)
    if len(merged) >= 3:
        return True

    # Also allow a colored/dark header bar connecting the two columns
    sub_img = img[y_start:y_end, x_left + pad_x : x_right - pad_x]
    b, _, r = cv2.split(sub_img)
    blue_rows = (((b.astype(np.int16) - r.astype(np.int16)) > 40) & (b > 110)).mean(axis=1)
    return bool((blue_rows > 0.60).sum() >= 10)


def detect_four_col_blocks(img: np.ndarray) -> List[Tuple[List[int], int, int]]:
    """Automatically locate all 4-column (5-vertical-line) legend table blocks."""
    height, width = img.shape[:2]
    scale = max(1.0, width / 800.0)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

    kw = max(7, int(round(7 * scale)) | 1)
    bh_v = cv2.morphologyEx(
        gray,
        cv2.MORPH_BLACKHAT,
        cv2.getStructuringElement(cv2.MORPH_RECT, (kw, 1)),
    )
    bh_v[:, 0] = np.maximum(bh_v[:, 0], np.where(gray[:, 0] < 190, 60, 0).astype(np.uint8))
    bh_v[:, -1] = np.maximum(bh_v[:, -1], np.where(gray[:, -1] < 190, 60, 0).astype(np.uint8))

    min_v_len = max(55, int(round(height * 0.065)))
    close_h = max(5, int(round(5 * scale)) | 1)
    max_line_w = max(6, int(round(width * 0.012)))

    v_bin = (bh_v > 20).astype(np.uint8) * 255
    v_bin = cv2.morphologyEx(v_bin, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (1, close_h)))
    v_bin = cv2.morphologyEx(v_bin, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, min_v_len)))

    num_labels, _, stats, centroids = cv2.connectedComponentsWithStats(v_bin)
    segments: List[Tuple[int, int, int, int]] = []
    for i in range(1, num_labels):
        _, y, w, h, _ = stats[i]
        if h >= min_v_len and w <= max_line_w:
            cx = int(round(float(centroids[i][0])))
            segments.append((cx, int(y), int(y + h), int(h)))
    segments.sort(key=lambda s: (s[0], s[1]))

    if not segments:
        return []

    bh_h = _detect_horizontal_blackhat(gray, scale)

    # Group segments that share the same table vertical extent (similar bottom y1 and >=70% overlap)
    y_tol = max(20, int(round(height * 0.03)))
    y_clusters: List[List[Tuple[int, int, int, int]]] = []
    for seg in segments:
        cx, y0, y1, h = seg
        placed = False
        for grp in y_clusters:
            ref_y0 = int(np.median([g[1] for g in grp]))
            ref_y1 = int(np.median([g[2] for g in grp]))
            overlap = min(y1, ref_y1) - max(y0, ref_y0)
            min_span = min(h, max(1, ref_y1 - ref_y0))
            if abs(y1 - ref_y1) <= y_tol and overlap >= 0.70 * min_span:
                grp.append(seg)
                placed = True
                break
        if not placed:
            y_clusters.append([seg])

    blocks: List[Tuple[List[int], int, int]] = []
    for grp in y_clusters:
        grp.sort(key=lambda s: s[0])
        # Merge near-duplicate x lines (e.g. broken vertical line pieces at same x)
        deduped: List[Tuple[int, int, int, int]] = []
        for seg in grp:
            if deduped and abs(seg[0] - deduped[-1][0]) <= max(3, int(round(3 * scale))):
                px, py0, py1, _ = deduped[-1]
                ny0, ny1 = min(py0, seg[1]), max(py1, seg[2])
                deduped[-1] = (int(round((px + seg[0]) / 2)), ny0, ny1, ny1 - ny0)
            else:
                deduped.append(seg)

        # Split consecutive vertical lines by checking horizontal grid connectivity between them
        runs: List[List[Tuple[int, int, int, int]]] = []
        for seg in deduped:
            if not runs:
                runs.append([seg])
                continue
            prev = runs[-1][-1]
            ov0 = max(prev[1], seg[1])
            ov1 = min(prev[2], seg[2])
            if (
                seg[0] - prev[0] <= int(width * 0.25)
                and _has_horizontal_grid_connection(bh_h, img, prev[0], seg[0], ov0, ov1)
            ):
                runs[-1].append(seg)
            else:
                runs.append([seg])

        for run in runs:
            if len(run) != 5:
                continue
            xs = [s[0] for s in run]
            w0, w1, w2, w3 = xs[1] - xs[0], xs[2] - xs[1], xs[3] - xs[2], xs[4] - xs[3]
            if min(w0, w1, w2, w3) < max(12, int(width * 0.015)):
                continue
            # Symbol columns (col1 & col2) are similarly sized; seq (col0) & DMC (col3) are reasonable
            ratio_sym = w1 / max(1.0, float(w2))
            if not (0.55 <= ratio_sym <= 1.85):
                continue
            block_y0 = min(s[1] for s in run)
            block_y1 = max(s[2] for s in run)
            blocks.append((xs, block_y0, block_y1))

    # Order left-to-right across table columns, then top-to-bottom
    blocks.sort(key=lambda b: (b[0][0], b[1]))
    return blocks


def _strip_dmc_background(cell_bgr: np.ndarray) -> np.ndarray:
    """Strip colored backgrounds (yellow/pink/blue/orange) from DMC cells, returning crisp BGRA."""
    h, w = cell_bgr.shape[:2]
    if h < 4 or w < 4:
        return cv2.cvtColor(cell_bgr, cv2.COLOR_BGR2BGRA)
    border_mask = np.zeros((h, w), dtype=bool)
    border_mask[:2, :] = True
    border_mask[-2:, :] = True
    border_mask[:, :2] = True
    border_mask[:, -2:] = True
    border_px = cell_bgr[border_mask].astype(np.float32)
    bg_b, bg_g, bg_r = np.median(border_px, axis=0)
    bg_lum = 0.299 * bg_r + 0.587 * bg_g + 0.114 * bg_b
    denom = max(35.0, float(bg_lum) - 22.0)

    f = cell_bgr.astype(np.float32)
    lum = 0.299 * f[:, :, 2] + 0.587 * f[:, :, 1] + 0.114 * f[:, :, 0]
    dist = np.sqrt(
        (f[:, :, 0] - bg_b) ** 2 + (f[:, :, 1] - bg_g) ** 2 + (f[:, :, 2] - bg_r) ** 2
    )
    is_bg = (lum >= bg_lum - 12.0) & (dist < 30.0)
    ink = np.clip(((bg_lum - lum) / denom) * 1.18, 0.0, 1.0)
    alpha = np.where(is_bg, 0, np.round(ink * 255.0)).astype(np.uint8)

    out = np.empty((h, w, 4), dtype=np.uint8)
    out[:, :, 0] = np.where(is_bg, 255, 28)
    out[:, :, 1] = np.where(is_bg, 255, 24)
    out[:, :, 2] = np.where(is_bg, 255, 24)
    out[:, :, 3] = alpha
    return out


def _is_blank_symbol_cell(cell_bgr: np.ndarray) -> bool:
    """Return True if a fabric-symbol cell is essentially blank (no symbol ink/frame)."""
    h, w = cell_bgr.shape[:2]
    if h < 6 or w < 6:
        return True
    inner = cell_bgr[2 : h - 2, 2 : w - 2]
    min_rgb = np.min(inner, axis=2)
    dark_frac = float((min_rgb < 220).mean())
    return dark_frac < 0.02


def extract_table_rows(img: np.ndarray) -> Dict[str, object]:
    """Extract main 4-column symbol rows and secondary sub-table rows (e.g. 印布勾边)."""
    height, width = img.shape[:2]
    scale = max(1.0, width / 800.0)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    bh_h = _detect_horizontal_blackhat(gray, scale)

    blocks = detect_four_col_blocks(img)
    if not blocks:
        raise ValueError(
            "未检测到标准的 4 列表格（序号 / 印布全针 / 图纸全针 / DMC），"
            "请确认上传的是清晰的图例总表图片或 PDF。"
        )

    main_rows: List[Dict[str, object]] = []
    sub_rows: List[Dict[str, object]] = []
    header_imgs: Optional[Dict[str, bytes]] = None

    min_row_h = max(12, int(round(14 * scale)))
    x_pad = max(1, int(round(scale)))
    y_pad = max(1, int(round(scale)))
    merge_gap = max(2, int(round(2 * scale)))

    # Pass 1: detect full-width horizontal separators and row spans per block
    block_data: List[Dict[str, object]] = []
    single_heights: List[int] = []

    for block_idx, (xs, y0, y1) in enumerate(blocks):
        x0, x1, x2, x3, x4 = xs
        sub_bh = bh_h[y0:y1, x0 + 2 : x4 - 1]
        s_all = (sub_bh > 10).mean(axis=1)
        s_c0 = (bh_h[y0:y1, x0 + 2 : max(x0 + 3, x1 - 1)] > 10).mean(axis=1)
        s_c1 = (bh_h[y0:y1, x1 + 2 : max(x1 + 3, x2 - 1)] > 10).mean(axis=1)
        s_c2 = (bh_h[y0:y1, x2 + 2 : max(x2 + 3, x3 - 1)] > 10).mean(axis=1)
        s_c3 = (bh_h[y0:y1, x3 + 2 : max(x3 + 3, x4 - 1)] > 10).mean(axis=1)

        # Require separator continuity across fabric & chart columns so blended col0+col3 dividers do not split rows
        full_ys = np.where((s_all > 0.60) & (s_c1 > 0.55) & (s_c2 > 0.55))[0]
        lines = _merge_positions(full_ys, max_gap=merge_gap)
        if not lines:
            continue
        if lines[0] > min_row_h:
            lines.insert(0, 0)
        if (y1 - y0 - 1) - lines[-1] > min_row_h:
            lines.append(y1 - y0 - 1)

        sub_img = img[y0:y1, x0 + 2 : x4 - 1]
        b, _, r = cv2.split(sub_img)
        blue_row = (((b.astype(np.int16) - r.astype(np.int16)) > 40) & (b > 110)).mean(axis=1)
        dark_bar_row = (gray[y0:y1, x0 + 2 : x4 - 1] < 155).mean(axis=1)
        hsv = cv2.cvtColor(sub_img, cv2.COLOR_BGR2HSV)
        sat_hdr_row = ((hsv[:, :, 1] > 40) & (hsv[:, :, 2] < 215)).mean(axis=1)

        raw_spans: List[Tuple[int, int, bool, bool]] = []
        data_heights: List[int] = []
        mid_count = 0
        non_hdr_count = 0

        for i in range(len(lines) - 1):
            ry0, ry1 = lines[i], lines[i + 1]
            rh = ry1 - ry0
            if rh < min_row_h:
                continue
            is_hdr = bool(
                blue_row[ry0:ry1].mean() > 0.38
                or dark_bar_row[ry0:ry1].mean() > 0.55
                or sat_hdr_row[ry0:ry1].mean() > 0.45
            )
            has_mid = False
            if not is_hdr:
                non_hdr_count += 1
                m0 = ry0 + rh // 4
                m1 = ry1 - rh // 4
                if m1 > m0:
                    has_mid = bool(
                        np.any((s_c0[m0:m1] > 0.75) & (s_c3[m0:m1] > 0.75) & (s_c1[m0:m1] < 0.45))
                    )
                if has_mid:
                    mid_count += 1
                else:
                    single_heights.append(rh)
                data_heights.append(rh)
            raw_spans.append((ry0, ry1, is_hdr, has_mid))

        if not data_heights:
            continue
        block_has_blended = non_hdr_count > 0 and (mid_count / non_hdr_count) >= 0.50
        block_data.append(
            {
                "block_idx": block_idx,
                "xs": xs,
                "y0": y0,
                "raw_spans": raw_spans,
                "med_h": float(np.median(data_heights)),
                "block_has_blended": block_has_blended,
            }
        )

    if not block_data:
        raise ValueError("已检测到表格结构，但未提取到有效的印布全针数据行。")

    global_single_h = (
        float(np.median(single_heights))
        if single_heights
        else min(float(b["med_h"]) for b in block_data)
    )

    row_counter = 0
    sub_counter = 0

    # Pass 2: crop cells and route blank-fabric rows to sub_rows while preserving intact blended rows
    for blk in block_data:
        block_idx = int(blk["block_idx"])
        xs = blk["xs"]
        y0 = int(blk["y0"])
        raw_spans = blk["raw_spans"]
        med_h = float(blk["med_h"])
        block_has_blended = bool(blk["block_has_blended"])

        for ry0, ry1, is_hdr, has_mid in raw_spans:
            if is_hdr:
                if header_imgs is None:
                    hy0 = max(0, y0 + ry0 + y_pad)
                    hy1 = min(height, y0 + ry1)
                    if hy1 > hy0 + 4:
                        header_imgs = {
                            "seq_png": _encode_png(img[hy0:hy1, xs[0] + x_pad : xs[1]]),
                            "fabric_png": _encode_png(img[hy0:hy1, xs[1] + x_pad : xs[2]]),
                            "chart_png": _encode_png(img[hy0:hy1, xs[2] + x_pad : xs[3]]),
                            "dmc_png": _encode_png(img[hy0:hy1, xs[3] + x_pad : xs[4]]),
                        }
                continue

            rh = ry1 - ry0
            is_tall_blended = (has_mid or block_has_blended) and rh >= global_single_h * 1.45
            is_blended = bool(has_mid or is_tall_blended)

            if is_blended or rh < med_h * 1.65:
                n_split = 1
            else:
                n_split = max(1, int(round(rh / med_h)))

            for k in range(n_split):
                sy0 = y0 + int(round(ry0 + k * rh / n_split)) + y_pad
                sy1 = y0 + int(round(ry0 + (k + 1) * rh / n_split)) - max(0, y_pad - 1)
                sy0 = max(0, min(sy0, height - 2))
                sy1 = max(sy0 + 2, min(sy1, height))

                seq_cell = img[sy0:sy1, xs[0] + x_pad : max(xs[0] + x_pad + 2, xs[1] - max(0, x_pad - 1))]
                fabric_cell = img[sy0:sy1, xs[1] + x_pad : max(xs[1] + x_pad + 2, xs[2] - max(0, x_pad - 1))]
                chart_cell = img[sy0:sy1, xs[2] + x_pad : max(xs[2] + x_pad + 2, xs[3] - max(0, x_pad - 1))]
                dmc_cell = img[sy0:sy1, xs[3] + x_pad : max(xs[3] + x_pad + 2, xs[4] - max(0, x_pad - 1))]

                blank_fabric = _is_blank_symbol_cell(fabric_cell)
                if blank_fabric:
                    sub_counter += 1
                    sub_rows.append(
                        {
                            "row_index": sub_counter,
                            "block_index": block_idx + 1,
                            "is_blended": is_blended,
                            "seq_png": _encode_png(seq_cell),
                            "fabric_png": _encode_png(fabric_cell),
                            "chart_png": _encode_png(chart_cell),
                            "dmc_png": _encode_png(_strip_dmc_background(dmc_cell)),
                        }
                    )
                else:
                    row_counter += 1
                    main_rows.append(
                        {
                            "row_index": row_counter,
                            "block_index": block_idx + 1,
                            "is_blended": is_blended,
                            "fabric_bgr": fabric_cell.copy(),
                            "seq_png": _encode_png(seq_cell),
                            "fabric_png": _encode_png(fabric_cell),
                            "chart_png": _encode_png(chart_cell),
                            "dmc_png": _encode_png(_strip_dmc_background(dmc_cell)),
                        }
                    )

    if not main_rows:
        raise ValueError("已识别到表格结构，但未提取到有效的印布全针数据行。")

    return {
        "image_size": (width, height),
        "block_count": len(blocks),
        "header_imgs": header_imgs,
        "main_rows": main_rows,
        "sub_rows": sub_rows,
    }
