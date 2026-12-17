/**
 * High-resolution PNG, 300 DPI A4 PDF, and batch ZIP exporter for grouped symbol cards.
 * iOS Minimalist print-optimized layout: removes redundant per-card column headers,
 * uses clean Apple HIG typography, hairline dividers, soft pills, and generous breathing room.
 */
(function (global) {
  "use strict";

  const A4_PORTRAIT_PX = [2480, 3508];
  const A4_LANDSCAPE_PX = [3508, 2480];
  const A4_PORTRAIT_PT = [595, 842];
  const A4_LANDSCAPE_PT = [842, 595];

  const LAYOUT_LABELS = {
    vertical4: "纵向4列表格块",
    horizontal4: "横向图2条状块",
    compact2: "精简图2模式",
  };

  const ORIENTATION_LABELS = {
    portrait: "竖版A4",
    landscape: "横版A4",
  };

  const PAGE_MODE_LABELS = {
    single: "单页自适应",
    multi: "多页原尺寸",
  };

  const FONT_FAMILY =
    '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Microsoft YaHei", "Hiragino Sans GB", "Noto Sans CJK SC", sans-serif';

  // Apple HIG light neutral palette (print-friendly & ink-saving)
  const C = {
    bg: "#FFFFFF",
    cardHeadBg: "#F9F9FB",
    pillBg: "#EFEFF4",
    pillText: "#3A3A3C",
    textPrimary: "#1D1D1F",
    textSecondary: "#6E6E73",
    textMuted: "#86868B",
    border: "#DCDCE0",
    hairline: "#ECECF0",
    hairlineLight: "#F2F2F7",
    accentBlue: "#007AFF",
    accentTeal: "#0E7490",
    blendBg: "#FAF8FF",
    blendBadgeBg: "#EDE9FE",
    blendBadgeBorder: "#DDD6FE",
    blendBadgeText: "#6D28D9",
  };

  function fontSpec(size, weight = 400) {
    return `${weight} ${size}px ${FONT_FAMILY}`;
  }

  function createCanvas(w, h, fillWhite = true) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    const ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    if (fillWhite) {
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, c.width, c.height);
    }
    return { canvas: c, ctx };
  }

  function traceRoundedRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  function drawLine(ctx, x0, y0, x1, y1, color, width = 1.5) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.restore();
  }

  function drawRoundedRectFill(ctx, x, y, w, h, r, color) {
    ctx.save();
    ctx.fillStyle = color;
    traceRoundedRect(ctx, x, y, w, h, r);
    ctx.fill();
    ctx.restore();
  }

  function drawRoundedRectStroke(ctx, x, y, w, h, r, color, width = 2) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    const half = width / 2;
    traceRoundedRect(ctx, x + half, y + half, Math.max(0, w - width), Math.max(0, h - width), Math.max(0, r - half));
    ctx.stroke();
    ctx.restore();
  }

  function drawPill(ctx, rightX, centerY, text, bgColor = C.pillBg, textColor = C.pillText, fontSize = 18) {
    ctx.save();
    ctx.font = fontSpec(fontSize, 600);
    const tw = ctx.measureText(text).width;
    const padX = 14;
    const ph = Math.round(fontSize * 1.6);
    const pw = Math.round(tw + padX * 2);
    const x = rightX - pw;
    const y = Math.round(centerY - ph / 2);
    drawRoundedRectFill(ctx, x, y, pw, ph, ph / 2, bgColor);
    ctx.fillStyle = textColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + pw / 2, centerY + 1);
    ctx.restore();
  }

  function getPageMetrics(orientation, pageMode) {
    if (!ORIENTATION_LABELS[orientation]) throw new Error(`不支持的纸张方向: ${orientation}`);
    if (!PAGE_MODE_LABELS[pageMode]) throw new Error(`不支持的分页模式: ${pageMode}`);
    const [pageW, pageH] = orientation === "portrait" ? A4_PORTRAIT_PX : A4_LANDSCAPE_PX;
    const [ptW, ptH] = orientation === "portrait" ? A4_PORTRAIT_PT : A4_LANDSCAPE_PT;
    const marginX = pageMode === "single" ? 72 : 84;
    const marginTop = pageMode === "single" ? 64 : 76;
    const marginBottom = pageMode === "single" ? 64 : 92;
    return { pageW, pageH, ptW, ptH, marginX, marginTop, marginBottom };
  }

  function buildExportSuffix(layout, orientation, pageMode) {
    if (!LAYOUT_LABELS[layout]) throw new Error(`无效的版式参数: ${layout}`);
    if (!ORIENTATION_LABELS[orientation]) throw new Error(`无效的方向参数: ${orientation}`);
    if (!PAGE_MODE_LABELS[pageMode]) throw new Error(`无效的分页参数: ${pageMode}`);
    return `${LAYOUT_LABELS[layout]}_${PAGE_MODE_LABELS[pageMode]}${ORIENTATION_LABELS[orientation]}`;
  }

  function getStem(filename) {
    const s = String(filename || "印布符号归类");
    const dot = s.lastIndexOf(".");
    return dot > 0 ? s.slice(0, dot) : s;
  }

  async function preloadImages(result) {
    const urls = new Set();
    const collectItems = (items) => {
      for (const it of items || []) {
        for (const k of ["seq_url", "fabric_url", "chart_url", "dmc_url"]) {
          if (it[k]) urls.add(it[k]);
        }
      }
    };
    for (const g of result.groups || []) collectItems(g.items);
    collectItems(result.singles);
    collectItems(result.sub_rows);

    const imgMap = new Map();
    await Promise.all(
      Array.from(urls).map(
        (url) =>
          new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
              imgMap.set(url, img);
              resolve();
            };
            img.onerror = () => reject(new Error("导出时加载单元格图像失败"));
            img.src = url;
          })
      )
    );
    return imgMap;
  }

  function pasteContain(ctx, imgMap, url, box, pad = 6) {
    const img = imgMap.get(url);
    if (!img) return;
    const [x0, y0, x1, y1] = box;
    const availW = Math.max(4, x1 - x0 - 2 * pad);
    const availH = Math.max(4, y1 - y0 - 2 * pad);
    const sw = Math.max(1, img.naturalWidth || img.width);
    const sh = Math.max(1, img.naturalHeight || img.height);
    const scale = Math.min(availW / sw, availH / sh);
    const nw = Math.max(1, Math.round(sw * scale));
    const nh = Math.max(1, Math.round(sh * scale));
    const ox = x0 + Math.floor((x1 - x0 - nw) / 2);
    const oy = y0 + Math.floor((y1 - y0 - nh) / 2);
    ctx.drawImage(img, ox, oy, nw, nh);
  }

  function renderBanner(title, subtitle, width) {
    const h = 114;
    const { canvas, ctx } = createCanvas(width, h, true);

    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.font = fontSpec(42, 700);
    ctx.fillStyle = C.textPrimary;
    ctx.fillText(title, 4, 8);

    ctx.font = fontSpec(24, 400);
    ctx.fillStyle = C.textSecondary;
    ctx.fillText(subtitle, 4, 66);

    drawLine(ctx, 0, h - 1, width, h - 1, C.border, 2);
    return canvas;
  }

  function renderSectionHeading(text, width = 2320) {
    const h = 48;
    const { canvas, ctx } = createCanvas(width, h, true);
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.font = fontSpec(26, 600);
    ctx.fillStyle = C.textSecondary;
    ctx.fillText(text, 4, h / 2 + 2);
    return canvas;
  }

  function drawBlendedBadge(ctx, x, y) {
    const bw = 44;
    const bh = 21;
    drawRoundedRectFill(ctx, x, y, bw, bh, bh / 2, C.blendBadgeBg);
    drawRoundedRectStroke(ctx, x, y, bw, bh, bh / 2, C.blendBadgeBorder, 1.5);
    ctx.save();
    ctx.font = fontSpec(13, 600);
    ctx.fillStyle = C.blendBadgeText;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("合股", x + bw / 2, y + bh / 2 + 1);
    ctx.restore();
  }

  /**
   * Minimalist iOS-style 4-column card:
   * - Clean light header with group title + muted tag + count pill
   * - NO redundant per-card "序号 / 印布全针 / 图纸全针 / DMC" header row
   * - Rounded corners, subtle hairline dividers, crisp whitespace
   */
  function buildVertical4Card(cardTitle, countLabel, tagText, items, imgMap, cardW = 544) {
    const radius = 16;
    const titleH = 50;
    const rowHeights = items.map((it) => (it.is_blended ? 148 : 84));
    const colWs = [104, 134, 134, cardW - 104 - 134 - 134];
    const totalH = titleH + rowHeights.reduce((a, b) => a + b, 0) + 4;

    const { canvas, ctx } = createCanvas(cardW, totalH, true);

    // Clip all interior fills cleanly to rounded card shape
    ctx.save();
    traceRoundedRect(ctx, 1, 1, cardW - 2, totalH - 2, radius);
    ctx.clip();

    // Subtle iOS grouped header
    ctx.fillStyle = C.cardHeadBg;
    ctx.fillRect(0, 0, cardW, titleH);

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = fontSpec(22, 600);
    ctx.fillStyle = C.textPrimary;
    ctx.fillText(cardTitle, 18, titleH / 2 + 1);

    if (tagText) {
      const titleW = ctx.measureText(cardTitle).width;
      ctx.font = fontSpec(19, 400);
      ctx.fillStyle = C.textMuted;
      ctx.fillText(`· ${tagText}`, 18 + titleW + 8, titleH / 2 + 1);
    }

    if (countLabel) {
      drawPill(ctx, cardW - 16, titleH / 2 + 1, countLabel, C.pillBg, C.pillText, 17);
    }

    drawLine(ctx, 0, titleH, cardW, titleH, C.hairline, 1.5);

    const xs = [0];
    for (const cw of colWs) xs.push(xs[xs.length - 1] + cw);
    const colKeys = ["seq_url", "fabric_url", "chart_url", "dmc_url"];

    let ryCur = titleH;
    for (let ri = 0; ri < items.length; ri++) {
      const item = items[ri];
      const rh = rowHeights[ri];
      const ry0 = ryCur;
      const ry1 = ry0 + rh;
      ryCur = ry1;
      const isBlended = !!item.is_blended;

      if (isBlended) {
        ctx.fillStyle = C.blendBg;
        ctx.fillRect(0, ry0, cardW, rh);
      }

      for (let ci = 0; ci < 4; ci++) {
        if (ci === 1 || ci === 2) {
          // Exact same 76px symbol box height (84 - 8) for both normal and blended rows
          const symBoxH = 76;
          const symTop = isBlended ? ry0 + 36 : ry0 + 4;
          pasteContain(ctx, imgMap, item[colKeys[ci]], [xs[ci] + 4, symTop, xs[ci + 1] - 4, symTop + symBoxH], 4);
        } else {
          pasteContain(ctx, imgMap, item[colKeys[ci]], [xs[ci] + 4, ry0 + 4, xs[ci + 1] - 4, ry1 - 4], 4);
        }
        if (isBlended && ci === 1) {
          drawBlendedBadge(ctx, xs[ci] + 8, ry0 + 7);
        }
        if (ci > 0) {
          drawLine(ctx, xs[ci], ry0 + 8, xs[ci], ry1 - 8, C.hairlineLight, 1.5);
        }
      }

      if (ri > 0) {
        drawLine(ctx, 14, ry0, cardW - 14, ry0, C.hairline, 1.5);
      }
    }

    ctx.restore();
    drawRoundedRectStroke(ctx, 0, 0, cardW, totalH, radius, C.border, 2);
    return canvas;
  }

  /**
   * Minimalist iOS-style horizontal strip card (compact 2-row or full 4-row).
   */
  function buildHorizontalCard(cardTitle, countLabel, tagText, items, imgMap, compact = false, maxColsPerStrip = 18) {
    const radius = 16;
    const titleH = 48;
    const labelW = compact ? 0 : 72;
    const colW = compact ? 110 : 108;
    const rowKeys = compact ? ["fabric_url", "seq_url"] : ["fabric_url", "seq_url", "chart_url", "dmc_url"];
    const rowLabels = compact ? [] : ["印布", "序号", "图纸", "DMC"];

    const chunks = [];
    for (let i = 0; i < items.length; i += maxColsPerStrip) {
      chunks.push(items.slice(i, i + maxColsPerStrip));
    }
    const maxCols = Math.max(...chunks.map((c) => c.length));
    const chunkRowHeights = chunks.map((chunk) => {
      const hasBlend = chunk.some((it) => it.is_blended);
      if (compact) return [hasBlend ? 128 : 104, hasBlend ? 112 : 68];
      return [
        hasBlend ? 124 : 98,
        hasBlend ? 112 : 66,
        hasBlend ? 104 : 98,
        hasBlend ? 112 : 66,
      ];
    });

    const cardW = Math.max(240, labelW + maxCols * colW + 4);
    const totalH =
      titleH +
      chunkRowHeights.reduce((sum, rhl) => sum + rhl.reduce((a, b) => a + b, 0), 0) +
      Math.max(0, chunks.length - 1) * 10 +
      4;

    const { canvas, ctx } = createCanvas(cardW, totalH, true);

    ctx.save();
    traceRoundedRect(ctx, 1, 1, cardW - 2, totalH - 2, radius);
    ctx.clip();

    // Subtle header
    ctx.fillStyle = C.cardHeadBg;
    ctx.fillRect(0, 0, cardW, titleH);

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = fontSpec(21, 600);
    ctx.fillStyle = C.textPrimary;
    ctx.fillText(cardTitle, 18, titleH / 2 + 1);

    if (tagText) {
      const titleW = ctx.measureText(cardTitle).width;
      ctx.font = fontSpec(18, 400);
      ctx.fillStyle = C.textMuted;
      ctx.fillText(`· ${tagText}`, 18 + titleW + 8, titleH / 2 + 1);
    }

    if (countLabel) {
      drawPill(ctx, cardW - 14, titleH / 2 + 1, countLabel, C.pillBg, C.pillText, 16);
    }
    drawLine(ctx, 0, titleH, cardW, titleH, C.hairline, 1.5);

    let sy0 = titleH;
    for (let chIdx = 0; chIdx < chunks.length; chIdx++) {
      const chunk = chunks[chIdx];
      const rowHeights = chunkRowHeights[chIdx];
      const stripH = rowHeights.reduce((a, b) => a + b, 0);
      let yCur = sy0;

      for (let rIdx = 0; rIdx < rowHeights.length; rIdx++) {
        const rh = rowHeights[rIdx];
        const rKey = rowKeys[rIdx];
        const ry0 = yCur;
        const ry1 = yCur + rh;
        yCur = ry1;

        if (!compact) {
          ctx.fillStyle = C.cardHeadBg;
          ctx.fillRect(0, ry0, labelW, rh);
          ctx.font = fontSpec(18, 500);
          ctx.fillStyle = C.textMuted;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(rowLabels[rIdx], labelW / 2, ry0 + rh / 2 + 1);
          drawLine(ctx, labelW, ry0, labelW, ry1, C.hairline, 1.5);
        }

        for (let cIdx = 0; cIdx < chunk.length; cIdx++) {
          const item = chunk[cIdx];
          const cx0 = labelW + cIdx * colW;
          const cx1 = cx0 + colW;
          const isBlended = !!item.is_blended;
          if (isBlended) {
            ctx.fillStyle = C.blendBg;
            ctx.fillRect(cx0 + 1, ry0 + 1, colW - 2, rh - 2);
          }

          if (rIdx === 0 || rIdx === 2) {
            // Keep strip symbol box height identical (compact: 98px, full: 92px) regardless of blended state
            const symBoxH = compact ? 98 : 92;
            const symTop =
              rIdx === 0 && isBlended
                ? ry0 + 27
                : ry0 + Math.floor((rh - symBoxH) / 2);
            pasteContain(ctx, imgMap, item[rKey], [cx0 + 4, symTop, cx1 - 4, symTop + symBoxH], 4);
          } else {
            pasteContain(ctx, imgMap, item[rKey], [cx0 + 4, ry0 + 3, cx1 - 4, ry1 - 3], 4);
          }
          if (isBlended && rIdx === 0) {
            drawBlendedBadge(ctx, cx0 + Math.floor((colW - 44) / 2), ry0 + 4);
          }
          if (cIdx > 0) {
            drawLine(ctx, cx0, sy0 + 6, cx0, sy0 + stripH - 6, C.hairlineLight, 1.5);
          }
        }
        if (rIdx > 0) {
          drawLine(ctx, 0, ry0, cardW, ry0, C.hairline, 1.5);
        }
      }
      if (chIdx < chunks.length - 1) {
        drawLine(ctx, 0, sy0 + stripH, cardW, sy0 + stripH, C.border, 1.5);
      }
      sy0 += stripH + 10;
    }

    ctx.restore();
    drawRoundedRectStroke(ctx, 0, 0, cardW, totalH, radius, C.border, 2);
    return canvas;
  }

  function packCardsIntoRows(cards, maxW, gapX = 28) {
    if (!cards.length) return [];
    const rowsImgs = [];
    let curRow = [];
    let curW = 0;

    function flushRow(rowCards) {
      const rowH = Math.max(...rowCards.map((c) => c.height));
      const { canvas, ctx } = createCanvas(maxW, rowH, true);
      let x = 0;
      for (const c of rowCards) {
        ctx.drawImage(c, x, 0);
        x += c.width + gapX;
      }
      return canvas;
    }

    for (const card of cards) {
      const needed = curRow.length === 0 ? card.width : curW + gapX + card.width;
      if (curRow.length > 0 && needed > maxW) {
        rowsImgs.push(flushRow(curRow));
        curRow = [card];
        curW = card.width;
      } else {
        curRow.push(card);
        curW = needed;
      }
    }
    if (curRow.length > 0) rowsImgs.push(flushRow(curRow));
    return rowsImgs;
  }

  function simulateRowPackHeights(cardSizes, maxW, gapX) {
    if (!cardSizes.length) return [];
    const rowHeights = [];
    let curW = 0;
    let curH = 0;
    let hasItem = false;
    for (const [cw, ch] of cardSizes) {
      const needed = !hasItem ? cw : curW + gapX + cw;
      if (hasItem && needed > maxW) {
        rowHeights.push(curH);
        curW = cw;
        curH = ch;
        hasItem = true;
      } else {
        curW = needed;
        curH = Math.max(curH, ch);
        hasItem = true;
      }
    }
    if (hasItem) rowHeights.push(curH);
    return rowHeights;
  }

  function packCardsMasonry(cards, nCols, gapX = 26, gapY = 24) {
    if (!cards.length) return createCanvas(1, 1, true).canvas;
    const colW = cards[0].width;
    const colHeights = new Array(nCols).fill(0);
    const placements = [];

    for (const card of cards) {
      let bestCol = 0;
      for (let c = 1; c < nCols; c++) {
        if (colHeights[c] < colHeights[bestCol]) bestCol = c;
      }
      let y = colHeights[bestCol];
      if (y > 0) y += gapY;
      const x = bestCol * (colW + gapX);
      placements.push([card, x, y]);
      colHeights[bestCol] = y + card.height;
    }

    const totalW = nCols * colW + Math.max(0, nCols - 1) * gapX;
    const totalH = Math.max(1, ...colHeights);
    const { canvas, ctx } = createCanvas(totalW, totalH, true);
    for (const [card, x, y] of placements) {
      ctx.drawImage(card, x, y);
    }
    return canvas;
  }

  function simulateMasonryHeight(cardHeights, nCols, gapY = 24) {
    if (!cardHeights.length) return 0;
    const colHeights = new Array(nCols).fill(0);
    for (const ch of cardHeights) {
      let bestCol = 0;
      for (let c = 1; c < nCols; c++) {
        if (colHeights[c] < colHeights[bestCol]) bestCol = c;
      }
      const y = colHeights[bestCol];
      colHeights[bestCol] = y > 0 ? y + gapY + ch : ch;
    }
    return Math.max(...colHeights);
  }

  function formatBannerSubtitle(totalMain, blendedCount, groupCount, singleCount, subCount, layout, pageCount = 1) {
    const colOrder =
      layout === "vertical4"
        ? "列序：序号 / 印布 / 图纸 / DMC"
        : layout === "compact2"
        ? "行序：印布 / 序号"
        : "行序：印布 / 序号 / 图纸 / DMC";
    return (
      (pageCount > 1 ? `合并 ${pageCount} 页  ·  ` : "") +
      `共 ${totalMain} 色` +
      (blendedCount ? `（合股 ${blendedCount}）` : "") +
      `  ·  同形 ${groupCount} 组  ·  独立 ${singleCount} 色` +
      (subCount ? `  ·  副表 ${subCount} 行` : "") +
      `  ·  ${colOrder}`
    );
  }

  function buildLayoutBlocks(result, imgMap, layout, contentW, orientation) {
    if (!LAYOUT_LABELS[layout]) throw new Error(`不支持的排版模式: ${layout}`);
    const stem = getStem(result.filename);
    const groups = result.groups || [];
    const singles = result.singles || [];
    const subRows = result.sub_rows || [];
    const pageCount = (result.stats && result.stats.page_count) || result.page_count || 1;
    const totalMain = groups.reduce((s, g) => s + g.count, 0) + singles.length;
    const blendedCount =
      groups.reduce((s, g) => s + g.items.filter((it) => it.is_blended).length, 0) +
      singles.filter((it) => it.is_blended).length;
    const maxColsStrip = orientation === "landscape" ? 22 : 18;
    const cardW = 544;
    const v4Cols = Math.max(1, Math.floor((contentW + 28) / (cardW + 28)));

    const blocks = [];
    blocks.push([
      renderBanner(
        `${stem} · 印布符号归类`,
        formatBannerSubtitle(totalMain, blendedCount, groups.length, singles.length, subRows.length, layout, pageCount),
        contentW
      ),
      true,
    ]);

    if (groups.length > 0) {
      blocks.push([renderSectionHeading(`同形状成组 · ${groups.length} 组`, contentW), true]);
      const groupCards = groups.map((g) => {
        if (layout === "vertical4") {
          return buildVertical4Card(g.group_id, `${g.count} 色`, g.tag || "", g.items, imgMap, cardW);
        }
        return buildHorizontalCard(g.group_id, `${g.count} 色`, g.tag || "", g.items, imgMap, layout === "compact2", maxColsStrip);
      });
      const rowGap = layout === "vertical4" ? 28 : 26;
      for (const rowImg of packCardsIntoRows(groupCards, contentW, rowGap)) {
        blocks.push([rowImg, false]);
      }
    }

    if (singles.length > 0) {
      blocks.push([renderSectionHeading(`独立符号 · ${singles.length} 色`, contentW), true]);
      if (layout === "vertical4") {
        const nCols = Math.min(v4Cols, Math.max(1, Math.floor((singles.length + 5) / 6)));
        const chunkSz = Math.ceil(singles.length / nCols);
        const singleCards = [];
        for (let idx = 0; idx < singles.length; idx += chunkSz) {
          const chunk = singles.slice(idx, idx + chunkSz);
          singleCards.push(
            buildVertical4Card(`独立 ${idx + 1}~${idx + chunk.length}`, `${chunk.length} 色`, "", chunk, imgMap, cardW)
          );
        }
        for (const rowImg of packCardsIntoRows(singleCards, contentW, 28)) {
          blocks.push([rowImg, false]);
        }
      } else {
        const card = buildHorizontalCard(
          "独立符号汇总",
          `${singles.length} 色`,
          "",
          singles,
          imgMap,
          layout === "compact2",
          maxColsStrip
        );
        blocks.push([card, false]);
      }
    }

    if (subRows.length > 0) {
      blocks.push([renderSectionHeading(`副表（印布勾边 / 空白印布）· ${subRows.length} 行`, contentW), true]);
      blocks.push([buildVertical4Card("副表", `${subRows.length} 行`, "", subRows, imgMap, cardW), false]);
    }

    return blocks;
  }

  function renderSinglePageA4Canvas(result, imgMap, layout, orientation) {
    if (!LAYOUT_LABELS[layout]) throw new Error(`不支持的排版模式: ${layout}`);
    const { pageW, pageH, marginX, marginTop, marginBottom } = getPageMetrics(orientation, "single");
    const usableW = pageW - 2 * marginX;
    const usableH = pageH - marginTop - marginBottom;

    const stem = getStem(result.filename);
    const groups = result.groups || [];
    const singles = result.singles || [];
    const subRows = result.sub_rows || [];
    const pageCount = (result.stats && result.stats.page_count) || result.page_count || 1;
    const totalMain = groups.reduce((s, g) => s + g.count, 0) + singles.length;
    const blendedCount =
      groups.reduce((s, g) => s + g.items.filter((it) => it.is_blended).length, 0) +
      singles.filter((it) => it.is_blended).length;

    const bannerH = 114;
    const headingH = 48;
    const vGap = 24;
    const gapX = 26;
    const cardW = 544;
    const maxColsStrip = orientation === "landscape" ? 22 : 18;

    const groupCards = groups.map((g) => {
      if (layout === "vertical4") {
        return buildVertical4Card(g.group_id, `${g.count} 色`, g.tag || "", g.items, imgMap, cardW);
      }
      return buildHorizontalCard(g.group_id, `${g.count} 色`, g.tag || "", g.items, imgMap, layout === "compact2", maxColsStrip);
    });

    const subCard =
      subRows.length > 0
        ? buildVertical4Card("副表", `${subRows.length} 行`, "", subRows, imgMap, cardW)
        : null;

    const virtualSections = [];
    let wV = usableW;

    if (layout === "vertical4") {
      const groupHeights = groupCards.map((c) => c.height);
      const minCols = groupCards.length >= 3 ? 3 : Math.max(1, groupCards.length);
      const maxCols = Math.min(12, Math.max(minCols, groupCards.length));

      let bestCfg = null;
      for (let nCols = minCols; nCols <= maxCols; nCols++) {
        const candW = nCols * cardW + Math.max(0, nCols - 1) * gapX;
        let candH = bannerH;

        if (groupCards.length > 0) {
          const hG = simulateMasonryHeight(groupHeights, nCols, vGap);
          candH += vGap + headingH + vGap + hG;
        }

        const singleCardsCand = [];
        if (singles.length > 0) {
          const sCols = Math.min(nCols, Math.max(1, Math.floor((singles.length + 3) / 4)));
          const chunkSz = Math.ceil(singles.length / sCols);
          for (let idx = 0; idx < singles.length; idx += chunkSz) {
            const chunk = singles.slice(idx, idx + chunkSz);
            singleCardsCand.push(
              buildVertical4Card(`独立 ${idx + 1}~${idx + chunk.length}`, `${chunk.length} 色`, "", chunk, imgMap, cardW)
            );
          }
          const sRows = simulateRowPackHeights(
            singleCardsCand.map((c) => [c.width, c.height]),
            candW,
            gapX
          );
          const hS = sRows.reduce((a, b) => a + b, 0) + Math.max(0, sRows.length - 1) * vGap;
          candH += vGap + headingH + vGap + hS;
        }

        if (subCard !== null) {
          candH += vGap + headingH + vGap + subCard.height;
        }

        const scale = Math.min(usableW / candW, usableH / Math.max(1, candH));
        const score = Math.min(1.05, scale);
        if (!bestCfg || score > bestCfg.score) {
          bestCfg = { score, nCols, wV: candW, singleCards: singleCardsCand };
        }
      }

      wV = bestCfg.wV;
      virtualSections.push(
        renderBanner(
          `${stem} · 印布符号归类`,
          formatBannerSubtitle(totalMain, blendedCount, groups.length, singles.length, subRows.length, layout, pageCount),
          wV
        )
      );
      if (groupCards.length > 0) {
        virtualSections.push(renderSectionHeading(`同形状成组 · ${groups.length} 组`, wV));
        virtualSections.push(packCardsMasonry(groupCards, bestCfg.nCols, gapX, vGap));
      }
      if (bestCfg.singleCards.length > 0) {
        virtualSections.push(renderSectionHeading(`独立符号 · ${singles.length} 色`, wV));
        virtualSections.push(...packCardsIntoRows(bestCfg.singleCards, wV, gapX));
      }
      if (subCard !== null) {
        virtualSections.push(renderSectionHeading(`副表（印布勾边 / 空白印布）· ${subRows.length} 行`, wV));
        virtualSections.push(subCard);
      }
    } else {
      const singleCard =
        singles.length > 0
          ? buildHorizontalCard("独立符号汇总", `${singles.length} 色`, "", singles, imgMap, layout === "compact2", maxColsStrip)
          : null;

      const allCards = [...groupCards];
      if (singleCard) allCards.push(singleCard);
      if (subCard) allCards.push(subCard);

      const minW = Math.max(usableW, ...allCards.map((c) => c.width));
      const mults = [0.85, 0.95, 1.0, 1.08, 1.16, 1.25, 1.35, 1.48, 1.62, 1.78, 1.95, 2.15, 2.4, 2.7, 3.05, 3.4];
      const candWidths = Array.from(new Set(mults.map((m) => Math.max(minW, Math.round(usableW * m))))).sort(
        (a, b) => a - b
      );
      const groupSizes = groupCards.map((c) => [c.width, c.height]);

      let bestCfg = null;
      for (const candW of candWidths) {
        let candH = bannerH;
        if (groupSizes.length > 0) {
          const gRows = simulateRowPackHeights(groupSizes, candW, gapX);
          candH += vGap + headingH + vGap + gRows.reduce((a, b) => a + b, 0) + Math.max(0, gRows.length - 1) * vGap;
        }
        if (singleCard) candH += vGap + headingH + vGap + singleCard.height;
        if (subCard) candH += vGap + headingH + vGap + subCard.height;

        const scale = Math.min(usableW / candW, usableH / Math.max(1, candH));
        const score = Math.min(1.05, scale);
        if (!bestCfg || score > bestCfg.score) {
          bestCfg = { score, wV: candW };
        }
      }

      wV = bestCfg.wV;
      virtualSections.push(
        renderBanner(
          `${stem} · 印布符号归类`,
          formatBannerSubtitle(totalMain, blendedCount, groups.length, singles.length, subRows.length, layout, pageCount),
          wV
        )
      );
      if (groupCards.length > 0) {
        virtualSections.push(renderSectionHeading(`同形状成组 · ${groups.length} 组`, wV));
        virtualSections.push(...packCardsIntoRows(groupCards, wV, gapX));
      }
      if (singleCard) {
        virtualSections.push(renderSectionHeading(`独立符号 · ${singles.length} 色`, wV));
        virtualSections.push(singleCard);
      }
      if (subCard) {
        virtualSections.push(renderSectionHeading(`副表（印布勾边 / 空白印布）· ${subRows.length} 行`, wV));
        virtualSections.push(subCard);
      }
    }

    const totalVH =
      virtualSections.reduce((s, c) => s + c.height, 0) + Math.max(0, virtualSections.length - 1) * vGap;
    const { canvas: virtualSheet, ctx: vCtx } = createCanvas(wV, Math.max(1, totalVH), true);
    let y = 0;
    for (const sec of virtualSections) {
      vCtx.drawImage(sec, 0, y);
      y += sec.height + vGap;
    }

    const fitScale = Math.min(1.0, usableW / wV, usableH / Math.max(1, totalVH));
    const targetW = Math.max(1, Math.round(wV * fitScale));
    const targetH = Math.max(1, Math.round(totalVH * fitScale));

    const { canvas: a4Canvas, ctx: a4Ctx } = createCanvas(pageW, pageH, true);
    const ox = marginX + Math.floor((usableW - targetW) / 2);
    const oy = marginTop + Math.floor((usableH - targetH) / 3);
    a4Ctx.drawImage(virtualSheet, 0, 0, wV, totalVH, ox, oy, targetW, targetH);
    virtualSheet.width = 0;
    virtualSheet.height = 0;
    return a4Canvas;
  }

  function canvasToPngBlob(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("生成 PNG 失败"))),
        "image/png"
      );
    });
  }

  async function renderPngBlob(result, { layout = "vertical4", orientation = "portrait", pageMode = "single" }) {
    const imgMap = await preloadImages(result);
    const { pageW, marginX, marginTop } = getPageMetrics(orientation, pageMode);
    let canvas;
    if (pageMode === "single") {
      canvas = renderSinglePageA4Canvas(result, imgMap, layout, orientation);
    } else {
      const contentW = pageW - 2 * marginX;
      const blocks = buildLayoutBlocks(result, imgMap, layout, contentW, orientation);
      const vGap = 28;
      const totalH =
        marginTop * 2 + blocks.reduce((s, b) => s + b[0].height, 0) + Math.max(0, blocks.length - 1) * vGap;
      const out = createCanvas(pageW, totalH, true);
      canvas = out.canvas;
      let y = marginTop;
      for (const [blkImg] of blocks) {
        out.ctx.drawImage(blkImg, marginX, y);
        y += blkImg.height + vGap;
      }
    }
    const blob = await canvasToPngBlob(canvas);
    canvas.width = 0;
    canvas.height = 0;
    return blob;
  }

  async function renderPdfBlob(result, { layout = "vertical4", orientation = "portrait", pageMode = "single" }) {
    if (!global.PDFLib) {
      throw new Error("PDF 生成库 (pdf-lib) 尚未加载，请检查网络连接后刷新页面。");
    }
    const imgMap = await preloadImages(result);
    const { pageW, pageH, ptW, ptH, marginX, marginTop, marginBottom } = getPageMetrics(orientation, pageMode);
    const pdfDoc = await global.PDFLib.PDFDocument.create();

    if (pageMode === "single") {
      const canvas = renderSinglePageA4Canvas(result, imgMap, layout, orientation);
      const pngBlob = await canvasToPngBlob(canvas);
      canvas.width = 0;
      canvas.height = 0;
      const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
      const embedded = await pdfDoc.embedPng(pngBytes);
      const page = pdfDoc.addPage([ptW, ptH]);
      page.drawImage(embedded, { x: 0, y: 0, width: ptW, height: ptH });
      const pdfBytes = await pdfDoc.save();
      return new Blob([pdfBytes], { type: "application/pdf" });
    }

    const contentW = pageW - 2 * marginX;
    const blocks = buildLayoutBlocks(result, imgMap, layout, contentW, orientation);
    const vGap = 26;
    const usableH = pageH - marginTop - marginBottom;

    const pagesBlocks = [];
    let curPage = [];
    let curH = 0;

    let i = 0;
    while (i < blocks.length) {
      const [img, keepNext] = blocks[i];
      const neededH = curPage.length === 0 ? img.height : curH + vGap + img.height;

      if (keepNext && i + 1 < blocks.length) {
        const nextImg = blocks[i + 1][0];
        const minGroupH = img.height + vGap + nextImg.height;
        const groupNeeded = curPage.length === 0 ? minGroupH : curH + vGap + minGroupH;
        if (curPage.length > 0 && groupNeeded > usableH) {
          pagesBlocks.push(curPage);
          curPage = [];
          curH = 0;
          continue;
        }
      }

      if (curPage.length > 0 && neededH > usableH) {
        pagesBlocks.push(curPage);
        curPage = [];
        curH = 0;
        continue;
      }

      curPage.push(img);
      curH = curPage.length === 1 ? img.height : curH + vGap + img.height;
      i++;
    }
    if (curPage.length > 0) pagesBlocks.push(curPage);

    const totalPages = pagesBlocks.length;
    for (let pIdx = 0; pIdx < totalPages; pIdx++) {
      const pBlocks = pagesBlocks[pIdx];
      const { canvas, ctx } = createCanvas(pageW, pageH, true);
      let y = marginTop;
      for (const bImg of pBlocks) {
        ctx.drawImage(bImg, marginX, y);
        y += bImg.height + vGap;
      }

      ctx.font = fontSpec(20, 400);
      ctx.fillStyle = C.textMuted;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(`${pIdx + 1} / ${totalPages}`, pageW / 2, pageH - 58);

      const pngBlob = await canvasToPngBlob(canvas);
      canvas.width = 0;
      canvas.height = 0;
      const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
      const embedded = await pdfDoc.embedPng(pngBytes);
      const page = pdfDoc.addPage([ptW, ptH]);
      page.drawImage(embedded, { x: 0, y: 0, width: ptW, height: ptH });
    }

    const pdfBytes = await pdfDoc.save();
    return new Blob([pdfBytes], { type: "application/pdf" });
  }

  async function renderBatchZipBlob(okRecords, { fmt = "pdf", layout = "vertical4", orientation = "portrait", pageMode = "single" }, onProgress) {
    if (!global.JSZip) {
      throw new Error("ZIP 打包库 (JSZip) 尚未加载，请检查网络连接后刷新页面。");
    }
    const suffix = buildExportSuffix(layout, orientation, pageMode);
    const zip = new global.JSZip();
    const usedNames = new Map();

    for (let i = 0; i < okRecords.length; i++) {
      const rec = okRecords[i];
      if (onProgress) onProgress(i + 1, okRecords.length, rec.filename);
      const stem = getStem(rec.filename);
      const blob =
        fmt === "png"
          ? await renderPngBlob(rec, { layout, orientation, pageMode })
          : await renderPdfBlob(rec, { layout, orientation, pageMode });
      let baseName = `${stem}_印布符号归类_${suffix}.${fmt}`;
      const count = usedNames.get(baseName) || 0;
      usedNames.set(baseName, count + 1);
      if (count > 0) {
        baseName = `${stem}_${count + 1}_印布符号归类_${suffix}.${fmt}`;
      }
      zip.file(baseName, blob);
    }

    return zip.generateAsync({ type: "blob", compression: "DEFLATE" });
  }

  global.StitchExporter = {
    LAYOUT_LABELS,
    ORIENTATION_LABELS,
    PAGE_MODE_LABELS,
    buildExportSuffix,
    getStem,
    renderPngBlob,
    renderPdfBlob,
    renderBatchZipBlob,
  };
})(window);
