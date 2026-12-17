"""High-resolution PNG and 300 DPI A4 PDF exporter for grouped symbol cards."""

from __future__ import annotations

import io
import os
from typing import Dict, List, Optional, Tuple

import fitz  # PyMuPDF
from PIL import Image, ImageDraw, ImageFont

A4_PORTRAIT_PX = (2480, 3508)
A4_LANDSCAPE_PX = (3508, 2480)
A4_PORTRAIT_PT = (595, 842)
A4_LANDSCAPE_PT = (842, 595)

LAYOUT_LABELS = {
    "vertical4": "纵向4列表格块",
    "horizontal4": "横向图2条状块",
    "compact2": "精简图2模式",
}

ORIENTATION_LABELS = {
    "portrait": "竖版A4",
    "landscape": "横版A4",
}

PAGE_MODE_LABELS = {
    "single": "单页自适应",
    "multi": "多页原尺寸",
}


def _get_page_metrics(orientation: str, page_mode: str) -> Tuple[int, int, int, int, int, int, int]:
    """Return (page_w, page_h, pt_w, pt_h, margin_x, margin_top, margin_bottom)."""
    if orientation not in ORIENTATION_LABELS:
        raise ValueError(f"不支持的纸张方向: {orientation}")
    if page_mode not in PAGE_MODE_LABELS:
        raise ValueError(f"不支持的分页模式: {page_mode}")
    if orientation == "portrait":
        pw, ph = A4_PORTRAIT_PX
        ptw, pth = A4_PORTRAIT_PT
    else:
        pw, ph = A4_LANDSCAPE_PX
        ptw, pth = A4_LANDSCAPE_PT
    margin_x = 64 if page_mode == "single" else 80
    margin_top = 56 if page_mode == "single" else 70
    margin_bottom = 56 if page_mode == "single" else 90
    return pw, ph, ptw, pth, margin_x, margin_top, margin_bottom

_FONT_CANDIDATES = [
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    r"C:\Windows\Fonts\simsun.ttc",
]


def _load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    """Load a crisp Windows Chinese TrueType/TTC font."""
    candidates = _FONT_CANDIDATES if bold else [
        r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\msyhbd.ttc",
        r"C:\Windows\Fonts\simhei.ttf",
        r"C:\Windows\Fonts\simsun.ttc",
    ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def _open_png_rgba(png_bytes: bytes) -> Image.Image:
    """Decode lossless PNG bytes into an RGBA Pillow image (preserving transparent backgrounds)."""
    with Image.open(io.BytesIO(png_bytes)) as im:
        return im.convert("RGBA")


def _paste_contain(canvas: Image.Image, cell_png: bytes, box: Tuple[int, int, int, int], pad: int = 4) -> None:
    """Resize a cropped original cell with LANCZOS and center it inside box."""
    x0, y0, x1, y1 = box
    avail_w = max(4, (x1 - x0) - 2 * pad)
    avail_h = max(4, (y1 - y0) - 2 * pad)
    src = _open_png_rgba(cell_png)
    sw, sh = src.size
    scale = min(avail_w / max(1, sw), avail_h / max(1, sh))
    nw = max(1, int(round(sw * scale)))
    nh = max(1, int(round(sh * scale)))
    resized = src.resize((nw, nh), Image.Resampling.LANCZOS)
    ox = x0 + (x1 - x0 - nw) // 2
    oy = y0 + (y1 - y0 - nh) // 2
    canvas.paste(resized, (ox, oy), mask=resized.split()[3])


def _render_banner(title: str, subtitle: str, width: int) -> Image.Image:
    """Render the page header banner spanning the specified width."""
    h = 140
    img = Image.new("RGB", (width, h), (247, 250, 253))
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, 0, width - 1, h - 1], outline=(196, 214, 235), width=2)
    draw.rectangle([0, 0, 14, h - 1], fill=(37, 99, 235))

    f_title = _load_font(44, bold=True)
    f_sub = _load_font(27, bold=False)
    draw.text((38, 22), title, font=f_title, fill=(15, 23, 42))
    draw.text((38, 84), subtitle, font=f_sub, fill=(71, 85, 105))
    return img


def _render_section_heading(text: str, accent=(37, 99, 235), width: int = 2320) -> Image.Image:
    """Render a crisp section divider heading spanning the specified width."""
    h = 62
    img = Image.new("RGB", (width, h), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, 14, 10, 48], fill=accent)
    f_head = _load_font(30, bold=True)
    draw.text((24, 12), text, font=f_head, fill=(30, 41, 59))
    draw.line([(0, h - 2), (width, h - 2)], fill=(226, 232, 240), width=2)
    return img


def _draw_blended_badge(draw: ImageDraw.ImageDraw, x: int, y: int, font: ImageFont.FreeTypeFont) -> None:
    """Draw a compact amber 合股 pill badge without overlapping symbol art."""
    bw, bh = 44, 21
    draw.rounded_rectangle([x, y, x + bw, y + bh], radius=5, fill=(217, 119, 6))
    bbox = draw.textbbox((0, 0), "合股", font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    draw.text((x + (bw - tw) // 2, y + (bh - th) // 2 - 2), "合股", font=font, fill=(255, 255, 255))


def _build_vertical4_card(
    card_title: str,
    items: List[Dict[str, object]],
    card_w: int = 556,
    accent: Tuple[int, int, int] = (43, 108, 176),
    header_imgs: Optional[Dict[str, bytes]] = None,
) -> Image.Image:
    """Render one 4-column vertical table card preserving exact cropped cells."""
    title_h = 48
    hdr_h = 56
    row_heights = [148 if it.get("is_blended") else 88 for it in items]
    col_ws = [108, 138, 138, card_w - 108 - 138 - 138]
    total_h = title_h + hdr_h + sum(row_heights) + 2

    card = Image.new("RGB", (card_w, total_h), (255, 255, 255))
    draw = ImageDraw.Draw(card)

    # Title bar
    draw.rectangle([0, 0, card_w - 1, title_h], fill=accent)
    f_title = _load_font(24, bold=True)
    draw.text((16, 10), card_title, font=f_title, fill=(255, 255, 255))

    # 4-column header row
    y_hdr = title_h
    draw.rectangle([0, y_hdr, card_w - 1, y_hdr + hdr_h], fill=(59, 130, 206))
    xs = [0]
    for cw in col_ws:
        xs.append(xs[-1] + cw)

    hdr_keys = ["seq_png", "fabric_png", "chart_png", "dmc_png"]
    hdr_labels = ["序号", "印布全针", "图纸全针", "DMC"]
    f_hdr = _load_font(21, bold=True)
    for ci in range(4):
        cx0, cx1 = xs[ci], xs[ci + 1]
        if header_imgs and hdr_keys[ci] in header_imgs:
            _paste_contain(card, header_imgs[hdr_keys[ci]], (cx0 + 1, y_hdr + 1, cx1 - 1, y_hdr + hdr_h - 1), pad=2)
        else:
            bbox = draw.textbbox((0, 0), hdr_labels[ci], font=f_hdr)
            tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
            draw.text(
                (cx0 + (cx1 - cx0 - tw) // 2, y_hdr + (hdr_h - th) // 2 - 2),
                hdr_labels[ci],
                font=f_hdr,
                fill=(255, 255, 255),
            )
        if ci > 0:
            draw.line([(cx0, y_hdr), (cx0, total_h - 1)], fill=(180, 198, 218), width=2)

    # Data rows
    f_badge = _load_font(14, bold=True)
    ry_cur = y_hdr + hdr_h
    for ri, (item, rh) in enumerate(zip(items, row_heights)):
        ry0 = ry_cur
        ry1 = ry0 + rh
        ry_cur = ry1
        is_blended = bool(item.get("is_blended"))
        bg = (255, 251, 235) if is_blended else ((244, 249, 255) if ri % 2 == 1 else (255, 255, 255))
        draw.rectangle([1, ry0, card_w - 2, ry1], fill=bg)
        for ci, key in enumerate(hdr_keys):
            top_pad = 26 if (is_blended and ci == 1) else 2
            _paste_contain(card, item[key], (xs[ci] + 2, ry0 + top_pad, xs[ci + 1] - 2, ry1 - 2), pad=3)
            if is_blended and ci == 1:
                _draw_blended_badge(draw, xs[ci] + 6, ry0 + 4, f_badge)
            if ci > 0:
                draw.line([(xs[ci], ry0), (xs[ci], ry1)], fill=(148, 163, 184), width=2)
        draw.line([(0, ry0), (card_w - 1, ry0)], fill=(148, 163, 184), width=2)

    draw.rectangle([0, 0, card_w - 1, total_h - 1], outline=(51, 65, 85), width=3)
    return card


def _build_horizontal_card(
    card_title: str,
    items: List[Dict[str, object]],
    compact: bool = False,
    max_cols_per_strip: int = 18,
    accent: Tuple[int, int, int] = (43, 108, 176),
) -> Image.Image:
    """Render a 图2-style horizontal strip card (compact 2-row or full 4-row)."""
    title_h = 42
    label_w = 0 if compact else 78
    col_w = 114 if compact else 112
    row_keys = ["fabric_png", "seq_png"] if compact else ["fabric_png", "seq_png", "chart_png", "dmc_png"]
    row_labels = [] if compact else ["印布", "序号", "图纸", "DMC"]

    chunks = [items[i : i + max_cols_per_strip] for i in range(0, len(items), max_cols_per_strip)]
    max_cols = max(len(c) for c in chunks)
    chunk_row_heights: List[List[int]] = []
    for chunk in chunks:
        has_blend = any(it.get("is_blended") for it in chunk)
        if compact:
            rh_list = [132 if has_blend else 110, 116 if has_blend else 74]
        else:
            rh_list = [
                128 if has_blend else 104,
                116 if has_blend else 72,
                108 if has_blend else 104,
                116 if has_blend else 72,
            ]
        chunk_row_heights.append(rh_list)

    card_w = label_w + max_cols * col_w + 2
    total_h = title_h + sum(sum(rhl) for rhl in chunk_row_heights) + max(0, len(chunks) - 1) * 8 + 2

    card = Image.new("RGB", (card_w, total_h), (255, 255, 255))
    draw = ImageDraw.Draw(card)

    # Subtle header bar
    draw.rectangle([0, 0, card_w - 1, title_h], fill=accent)
    f_title = _load_font(22, bold=True)
    draw.text((14, 8), card_title, font=f_title, fill=(255, 255, 255))

    f_lbl = _load_font(20, bold=True)
    f_badge = _load_font(14, bold=True)
    sy0 = title_h
    for ch_idx, (chunk, row_heights) in enumerate(zip(chunks, chunk_row_heights)):
        strip_h = sum(row_heights)
        y_cur = sy0
        for r_idx, (rh, r_key) in enumerate(zip(row_heights, row_keys)):
            ry0, ry1 = y_cur, y_cur + rh
            y_cur = ry1
            if not compact:
                draw.rectangle([1, ry0, label_w, ry1], fill=(239, 246, 255))
                lbl = row_labels[r_idx]
                bbox = draw.textbbox((0, 0), lbl, font=f_lbl)
                tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
                draw.text((1 + (label_w - tw) // 2, ry0 + (rh - th) // 2 - 2), lbl, font=f_lbl, fill=(30, 58, 138))
                draw.line([(label_w, ry0), (label_w, ry1)], fill=(148, 163, 184), width=2)

            for c_idx, item in enumerate(chunk):
                cx0 = label_w + c_idx * col_w
                cx1 = cx0 + col_w
                is_blended = bool(item.get("is_blended"))
                if is_blended:
                    bg = (255, 251, 235)
                else:
                    bg = (248, 250, 252) if r_idx in (1, 3) else (255, 255, 255)
                draw.rectangle([cx0 + 1, ry0 + 1, cx1 - 1, ry1 - 1], fill=bg)
                top_pad = 25 if (is_blended and r_idx == 0) else 2
                _paste_contain(card, item[r_key], (cx0 + 2, ry0 + top_pad, cx1 - 2, ry1 - 2), pad=4)
                if is_blended and r_idx == 0:
                    _draw_blended_badge(draw, cx0 + (col_w - 44) // 2, ry0 + 4, f_badge)
                draw.line([(cx0, sy0), (cx0, sy0 + strip_h)], fill=(120, 136, 158), width=2)
                draw.line([(cx1, sy0), (cx1, sy0 + strip_h)], fill=(120, 136, 158), width=2)

            draw.line([(0, ry0), (card_w - 1, ry0)], fill=(120, 136, 158), width=2)
        draw.line([(0, sy0 + strip_h), (card_w - 1, sy0 + strip_h)], fill=(71, 85, 105), width=2)
        sy0 += strip_h + 8

    draw.rectangle([0, 0, card_w - 1, total_h - 1], outline=(51, 65, 85), width=3)
    return card


def _pack_cards_into_rows(cards: List[Image.Image], max_w: int, gap_x: int = 28) -> List[Image.Image]:
    """Pack variable-width cards into clean horizontal row strips without splitting cards."""
    if not cards:
        return []
    rows_imgs: List[Image.Image] = []
    cur_row: List[Image.Image] = []
    cur_w = 0

    def flush_row(row_cards: List[Image.Image]) -> Image.Image:
        row_h = max(c.height for c in row_cards)
        strip = Image.new("RGB", (max_w, row_h), (255, 255, 255))
        x = 0
        for c in row_cards:
            strip.paste(c, (x, 0))
            x += c.width + gap_x
        return strip

    for card in cards:
        needed = card.width if not cur_row else cur_w + gap_x + card.width
        if cur_row and needed > max_w:
            rows_imgs.append(flush_row(cur_row))
            cur_row = [card]
            cur_w = card.width
        else:
            cur_row.append(card)
            cur_w = needed

    if cur_row:
        rows_imgs.append(flush_row(cur_row))
    return rows_imgs


def _simulate_row_pack_heights(card_sizes: List[Tuple[int, int]], max_w: int, gap_x: int) -> List[int]:
    """Return the height of each packed row without allocating Pillow images."""
    if not card_sizes:
        return []
    row_heights: List[int] = []
    cur_w = 0
    cur_h = 0
    has_item = False
    for cw, ch in card_sizes:
        needed = cw if not has_item else cur_w + gap_x + cw
        if has_item and needed > max_w:
            row_heights.append(cur_h)
            cur_w = cw
            cur_h = ch
            has_item = True
        else:
            cur_w = needed
            cur_h = max(cur_h, ch)
            has_item = True
    if has_item:
        row_heights.append(cur_h)
    return row_heights


def _pack_cards_masonry(
    cards: List[Image.Image],
    n_cols: int,
    gap_x: int = 24,
    gap_y: int = 22,
) -> Image.Image:
    """Pack equal-width cards into n_cols masonry columns using shortest-column placement."""
    if not cards:
        return Image.new("RGB", (1, 1), (255, 255, 255))
    col_w = cards[0].width
    col_heights = [0] * n_cols
    placements: List[Tuple[Image.Image, int, int]] = []

    for card in cards:
        best_col = min(range(n_cols), key=lambda c: col_heights[c])
        y = col_heights[best_col]
        if y > 0:
            y += gap_y
        x = best_col * (col_w + gap_x)
        placements.append((card, x, y))
        col_heights[best_col] = y + card.height

    total_w = n_cols * col_w + max(0, n_cols - 1) * gap_x
    total_h = max(col_heights) if col_heights else 1
    canvas = Image.new("RGB", (total_w, total_h), (255, 255, 255))
    for card, x, y in placements:
        canvas.paste(card, (x, y))
    return canvas


def _simulate_masonry_height(card_heights: List[int], n_cols: int, gap_y: int = 22) -> int:
    """Compute packed masonry height for equal-width cards."""
    if not card_heights:
        return 0
    col_heights = [0] * n_cols
    for ch in card_heights:
        best_col = min(range(n_cols), key=lambda c: col_heights[c])
        y = col_heights[best_col]
        col_heights[best_col] = (y + gap_y + ch) if y > 0 else ch
    return max(col_heights)


def _format_banner_subtitle(
    total_main: int,
    blended_count: int,
    group_count: int,
    single_count: int,
    sub_count: int,
    layout: str,
    page_tag: str,
    page_count: int = 1,
) -> str:
    return (
        (f"合并 {page_count} 页  |  " if page_count > 1 else "")
        + f"主表共 {total_main} 色"
        + (f"（含合股 {blended_count} 色）" if blended_count else "")
        + f"  |  同形状成组 {group_count} 组  |  独立符号 {single_count} 个"
        + (f"  |  副表 {sub_count} 行" if sub_count else "")
        + f"  |  版式：{LAYOUT_LABELS[layout]}（{page_tag}）"
    )


def _build_layout_blocks(
    result: Dict[str, object],
    layout: str,
    content_w: int,
    orientation: str,
    page_mode: str,
) -> List[Tuple[Image.Image, bool]]:
    """Build ordered atomic visual blocks for multi-page A4 or full-height PNG."""
    if layout not in LAYOUT_LABELS:
        raise ValueError(f"不支持的排版模式: {layout}")

    filename = str(result.get("filename", "印布符号归类"))
    stem = os.path.splitext(filename)[0]
    groups = result.get("groups", [])
    singles = result.get("singles", [])
    sub_rows = result.get("sub_rows", [])
    header_imgs = result.get("header_imgs")
    page_count = int(result.get("page_count") or 1)
    total_main = sum(int(g["count"]) for g in groups) + len(singles)
    blended_count = sum(1 for g in groups for it in g["items"] if it.get("is_blended")) + sum(
        1 for it in singles if it.get("is_blended")
    )
    max_cols_strip = 22 if orientation == "landscape" else 18
    v4_cols = max(1, (content_w + 28) // (556 + 28))

    blocks: List[Tuple[Image.Image, bool]] = []
    banner = _render_banner(
        f"{stem} · 印布全针符号归类",
        _format_banner_subtitle(
            total_main,
            blended_count,
            len(groups),
            len(singles),
            len(sub_rows),
            layout,
            f"{PAGE_MODE_LABELS[page_mode]}·{ORIENTATION_LABELS[orientation]}",
            page_count=page_count,
        ),
        width=content_w,
    )
    blocks.append((banner, True))

    if groups:
        blocks.append((_render_section_heading(f"同形状成组区（共 {len(groups)} 组）", accent=(37, 99, 235), width=content_w), True))
        group_cards: List[Image.Image] = []
        for g in groups:
            tag_str = f" · {g['tag']}" if g.get("tag") else ""
            title = f"{g['group_id']}（{g['count']}色{tag_str}）"
            if layout == "vertical4":
                group_cards.append(
                    _build_vertical4_card(title, g["items"], card_w=556, header_imgs=header_imgs)
                )
            elif layout == "horizontal4":
                group_cards.append(
                    _build_horizontal_card(title, g["items"], compact=False, max_cols_per_strip=max_cols_strip)
                )
            else:
                group_cards.append(
                    _build_horizontal_card(title, g["items"], compact=True, max_cols_per_strip=max_cols_strip)
                )

        row_gap = 28 if layout == "vertical4" else 26
        for row_img in _pack_cards_into_rows(group_cards, max_w=content_w, gap_x=row_gap):
            blocks.append((row_img, False))

    if singles:
        blocks.append((_render_section_heading(f"独立符号区（仅出现 1 次，共 {len(singles)} 色）", accent=(100, 116, 139), width=content_w), True))
        if layout == "vertical4":
            n_cols = min(v4_cols, max(1, (len(singles) + 5) // 6))
            chunk_sz = (len(singles) + n_cols - 1) // n_cols
            single_cards = []
            for idx in range(0, len(singles), chunk_sz):
                chunk = singles[idx : idx + chunk_sz]
                single_cards.append(
                    _build_vertical4_card(
                        f"独立符号 {idx + 1}~{idx + len(chunk)}",
                        chunk,
                        card_w=556,
                        accent=(71, 85, 105),
                        header_imgs=header_imgs,
                    )
                )
            for row_img in _pack_cards_into_rows(single_cards, max_w=content_w, gap_x=28):
                blocks.append((row_img, False))
        else:
            compact = layout == "compact2"
            card = _build_horizontal_card(
                f"独立符号汇总（共 {len(singles)} 色）",
                singles,
                compact=compact,
                max_cols_per_strip=max_cols_strip,
                accent=(71, 85, 105),
            )
            blocks.append((card, False))

    if sub_rows:
        blocks.append((_render_section_heading(f"副表区（印布勾边 / 空白印布，共 {len(sub_rows)} 行）", accent=(14, 116, 144), width=content_w), True))
        sub_card = _build_vertical4_card(
            f"副表（{len(sub_rows)} 行）",
            sub_rows,
            card_w=556,
            accent=(14, 116, 144),
            header_imgs=None,
        )
        blocks.append((sub_card, False))

    return blocks


def _render_single_page_a4_canvas(
    result: Dict[str, object],
    layout: str,
    orientation: str,
) -> Image.Image:
    """Auto-fit the entire grouped chart onto a single 300 DPI A4 canvas with max readability."""
    if layout not in LAYOUT_LABELS:
        raise ValueError(f"不支持的排版模式: {layout}")

    page_w, page_h, _, _, margin_x, margin_top, margin_bottom = _get_page_metrics(orientation, "single")
    usable_w = page_w - 2 * margin_x
    usable_h = page_h - margin_top - margin_bottom

    filename = str(result.get("filename", "印布符号归类"))
    stem = os.path.splitext(filename)[0]
    groups = result.get("groups", [])
    singles = result.get("singles", [])
    sub_rows = result.get("sub_rows", [])
    header_imgs = result.get("header_imgs")
    page_count = int(result.get("page_count") or 1)
    total_main = sum(int(g["count"]) for g in groups) + len(singles)
    blended_count = sum(1 for g in groups for it in g["items"] if it.get("is_blended")) + sum(
        1 for it in singles if it.get("is_blended")
    )

    banner_h = 140
    heading_h = 62
    v_gap = 22
    gap_x = 24
    max_cols_strip = 22 if orientation == "landscape" else 18

    # Build group cards once
    group_cards: List[Image.Image] = []
    for g in groups:
        tag_str = f" · {g['tag']}" if g.get("tag") else ""
        title = f"{g['group_id']}（{g['count']}色{tag_str}）"
        if layout == "vertical4":
            group_cards.append(_build_vertical4_card(title, g["items"], card_w=556, header_imgs=header_imgs))
        else:
            group_cards.append(
                _build_horizontal_card(
                    title,
                    g["items"],
                    compact=(layout == "compact2"),
                    max_cols_per_strip=max_cols_strip,
                )
            )

    sub_card: Optional[Image.Image] = None
    if sub_rows:
        sub_card = _build_vertical4_card(
            f"副表（{len(sub_rows)} 行）",
            sub_rows,
            card_w=556,
            accent=(14, 116, 144),
            header_imgs=None,
        )

    virtual_sections: List[Image.Image] = []

    if layout == "vertical4":
        card_w = 556
        group_heights = [c.height for c in group_cards]
        min_cols = 3 if len(group_cards) >= 3 else max(1, len(group_cards))
        max_cols = min(12, max(min_cols, len(group_cards)))

        best_cfg = None
        for n_cols in range(min_cols, max_cols + 1):
            w_v = n_cols * card_w + max(0, n_cols - 1) * gap_x
            h_v = banner_h

            if group_cards:
                h_g = _simulate_masonry_height(group_heights, n_cols, gap_y=v_gap)
                h_v += v_gap + heading_h + v_gap + h_g

            single_cards_cand: List[Image.Image] = []
            if singles:
                s_cols = min(n_cols, max(1, (len(singles) + 3) // 4))
                chunk_sz = (len(singles) + s_cols - 1) // s_cols
                for idx in range(0, len(singles), chunk_sz):
                    chunk = singles[idx : idx + chunk_sz]
                    single_cards_cand.append(
                        _build_vertical4_card(
                            f"独立符号 {idx + 1}~{idx + len(chunk)}",
                            chunk,
                            card_w=card_w,
                            accent=(71, 85, 105),
                            header_imgs=header_imgs,
                        )
                    )
                s_rows = _simulate_row_pack_heights([(c.width, c.height) for c in single_cards_cand], w_v, gap_x)
                h_s = sum(s_rows) + max(0, len(s_rows) - 1) * v_gap
                h_v += v_gap + heading_h + v_gap + h_s

            if sub_card is not None:
                h_v += v_gap + heading_h + v_gap + sub_card.height

            scale = min(usable_w / w_v, usable_h / max(1, h_v))
            score = min(1.05, scale)
            if best_cfg is None or score > best_cfg[0]:
                best_cfg = (score, n_cols, w_v, single_cards_cand)

        _, opt_cols, w_v, opt_single_cards = best_cfg
        banner = _render_banner(
            f"{stem} · 印布全针符号归类",
            _format_banner_subtitle(
                total_main,
                blended_count,
                len(groups),
                len(singles),
                len(sub_rows),
                layout,
                f"单页{ORIENTATION_LABELS[orientation]}",
                page_count=page_count,
            ),
            width=w_v,
        )
        virtual_sections.append(banner)
        if group_cards:
            virtual_sections.append(_render_section_heading(f"同形状成组区（共 {len(groups)} 组）", accent=(37, 99, 235), width=w_v))
            virtual_sections.append(_pack_cards_masonry(group_cards, n_cols=opt_cols, gap_x=gap_x, gap_y=v_gap))
        if opt_single_cards:
            virtual_sections.append(_render_section_heading(f"独立符号区（仅出现 1 次，共 {len(singles)} 色）", accent=(100, 116, 139), width=w_v))
            virtual_sections.extend(_pack_cards_into_rows(opt_single_cards, max_w=w_v, gap_x=gap_x))
        if sub_card is not None:
            virtual_sections.append(_render_section_heading(f"副表区（印布勾边 / 空白印布，共 {len(sub_rows)} 行）", accent=(14, 116, 144), width=w_v))
            virtual_sections.append(sub_card)
    else:
        compact = layout == "compact2"
        single_card: Optional[Image.Image] = None
        if singles:
            single_card = _build_horizontal_card(
                f"独立符号汇总（共 {len(singles)} 色）",
                singles,
                compact=compact,
                max_cols_per_strip=max_cols_strip,
                accent=(71, 85, 105),
            )

        all_cards = list(group_cards)
        if single_card is not None:
            all_cards.append(single_card)
        if sub_card is not None:
            all_cards.append(sub_card)

        min_w = max([c.width for c in all_cards] + [usable_w])
        cand_widths = sorted(
            {
                max(min_w, int(round(usable_w * mult)))
                for mult in (0.85, 0.95, 1.0, 1.08, 1.16, 1.25, 1.35, 1.48, 1.62, 1.78, 1.95, 2.15, 2.40, 2.70, 3.05, 3.40)
            }
        )
        group_sizes = [(c.width, c.height) for c in group_cards]

        best_cfg = None
        for w_v in cand_widths:
            h_v = banner_h
            if group_sizes:
                g_rows = _simulate_row_pack_heights(group_sizes, w_v, gap_x)
                h_v += v_gap + heading_h + v_gap + sum(g_rows) + max(0, len(g_rows) - 1) * v_gap
            if single_card is not None:
                h_v += v_gap + heading_h + v_gap + single_card.height
            if sub_card is not None:
                h_v += v_gap + heading_h + v_gap + sub_card.height

            scale = min(usable_w / w_v, usable_h / max(1, h_v))
            score = min(1.05, scale)
            if best_cfg is None or score > best_cfg[0]:
                best_cfg = (score, w_v)

        _, w_v = best_cfg
        banner = _render_banner(
            f"{stem} · 印布全针符号归类",
            _format_banner_subtitle(
                total_main,
                blended_count,
                len(groups),
                len(singles),
                len(sub_rows),
                layout,
                f"单页{ORIENTATION_LABELS[orientation]}",
                page_count=page_count,
            ),
            width=w_v,
        )
        virtual_sections.append(banner)
        if group_cards:
            virtual_sections.append(_render_section_heading(f"同形状成组区（共 {len(groups)} 组）", accent=(37, 99, 235), width=w_v))
            virtual_sections.extend(_pack_cards_into_rows(group_cards, max_w=w_v, gap_x=gap_x))
        if single_card is not None:
            virtual_sections.append(_render_section_heading(f"独立符号区（仅出现 1 次，共 {len(singles)} 色）", accent=(100, 116, 139), width=w_v))
            virtual_sections.append(single_card)
        if sub_card is not None:
            virtual_sections.append(_render_section_heading(f"副表区（印布勾边 / 空白印布，共 {len(sub_rows)} 行）", accent=(14, 116, 144), width=w_v))
            virtual_sections.append(sub_card)

    # Assemble virtual sheet and resize cleanly to single A4 page
    total_vh = sum(s.height for s in virtual_sections) + max(0, len(virtual_sections) - 1) * v_gap
    virtual_sheet = Image.new("RGB", (w_v, max(1, total_vh)), (255, 255, 255))
    y = 0
    for sec in virtual_sections:
        virtual_sheet.paste(sec, (0, y))
        y += sec.height + v_gap

    fit_scale = min(1.0, usable_w / w_v, usable_h / max(1, total_vh))
    target_w = max(1, int(round(w_v * fit_scale)))
    target_h = max(1, int(round(total_vh * fit_scale)))
    if fit_scale < 0.999:
        fitted = virtual_sheet.resize((target_w, target_h), Image.Resampling.LANCZOS)
    else:
        fitted = virtual_sheet

    a4_canvas = Image.new("RGB", (page_w, page_h), (255, 255, 255))
    ox = margin_x + (usable_w - target_w) // 2
    oy = margin_top + (usable_h - target_h) // 3
    a4_canvas.paste(fitted, (ox, oy))
    return a4_canvas


def render_png_bytes(
    result: Dict[str, object],
    layout: str = "vertical4",
    orientation: str = "portrait",
    page_mode: str = "single",
) -> bytes:
    """Render the grouped sheet as a single-page A4 PNG or continuous multi-row PNG."""
    page_w, _, _, _, margin_x, margin_top, _ = _get_page_metrics(orientation, page_mode)
    if page_mode == "single":
        canvas = _render_single_page_a4_canvas(result, layout=layout, orientation=orientation)
    else:
        content_w = page_w - 2 * margin_x
        blocks = _build_layout_blocks(result, layout, content_w=content_w, orientation=orientation, page_mode=page_mode)
        v_gap = 28
        total_h = margin_top * 2 + sum(b[0].height for b in blocks) + max(0, len(blocks) - 1) * v_gap
        canvas = Image.new("RGB", (page_w, total_h), (255, 255, 255))
        y = margin_top
        for blk_img, _ in blocks:
            canvas.paste(blk_img, (margin_x, y))
            y += blk_img.height + v_gap

    out = io.BytesIO()
    canvas.save(out, format="PNG", optimize=True)
    return out.getvalue()


def render_pdf_bytes(
    result: Dict[str, object],
    layout: str = "vertical4",
    orientation: str = "portrait",
    page_mode: str = "single",
) -> bytes:
    """Render single-page auto-fit or multi-page 300 DPI A4 PDF."""
    page_w, page_h, pt_w, pt_h, margin_x, margin_top, margin_bottom = _get_page_metrics(orientation, page_mode)
    doc = fitz.open()
    try:
        if page_mode == "single":
            canvas = _render_single_page_a4_canvas(result, layout=layout, orientation=orientation)
            png_buf = io.BytesIO()
            canvas.save(png_buf, format="PNG")
            page = doc.new_page(width=pt_w, height=pt_h)
            page.insert_image(page.rect, stream=png_buf.getvalue(), keep_proportion=True)
            return doc.tobytes(deflate=True)

        content_w = page_w - 2 * margin_x
        blocks = _build_layout_blocks(result, layout, content_w=content_w, orientation=orientation, page_mode=page_mode)
        v_gap = 26
        usable_h = page_h - margin_top - margin_bottom

        pages_blocks: List[List[Image.Image]] = []
        cur_page: List[Image.Image] = []
        cur_h = 0

        i = 0
        while i < len(blocks):
            img, keep_next = blocks[i]
            needed_h = img.height if not cur_page else cur_h + v_gap + img.height

            if keep_next and i + 1 < len(blocks):
                next_img = blocks[i + 1][0]
                min_group_h = img.height + v_gap + next_img.height
                group_needed = min_group_h if not cur_page else cur_h + v_gap + min_group_h
                if cur_page and group_needed > usable_h:
                    pages_blocks.append(cur_page)
                    cur_page = []
                    cur_h = 0
                    continue

            if cur_page and needed_h > usable_h:
                pages_blocks.append(cur_page)
                cur_page = []
                cur_h = 0
                continue

            cur_page.append(img)
            cur_h = img.height if len(cur_page) == 1 else cur_h + v_gap + img.height
            i += 1

        if cur_page:
            pages_blocks.append(cur_page)

        total_pages = len(pages_blocks)
        f_footer = _load_font(22, bold=False)

        for p_idx, p_blocks in enumerate(pages_blocks, start=1):
            canvas = Image.new("RGB", (page_w, page_h), (255, 255, 255))
            y = margin_top
            for b_img in p_blocks:
                canvas.paste(b_img, (margin_x, y))
                y += b_img.height + v_gap

            draw = ImageDraw.Draw(canvas)
            footer_txt = f"第 {p_idx} / {total_pages} 页"
            bbox = draw.textbbox((0, 0), footer_txt, font=f_footer)
            tw = bbox[2] - bbox[0]
            draw.text(((page_w - tw) // 2, page_h - 58), footer_txt, font=f_footer, fill=(100, 116, 139))

            png_buf = io.BytesIO()
            canvas.save(png_buf, format="PNG")
            page = doc.new_page(width=pt_w, height=pt_h)
            page.insert_image(page.rect, stream=png_buf.getvalue(), keep_proportion=True)

        return doc.tobytes(deflate=True)
    finally:
        doc.close()
