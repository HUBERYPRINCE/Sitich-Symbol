/**
 * Automatic 4-column cross-stitch legend table parser.
 * 1:1 pure-JS port of python-version/core/parser.py.
 */
(function (global) {
  "use strict";

  function median(arr) {
    if (!arr || arr.length === 0) return 0;
    const sorted = Array.from(arr).sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function mergePositions(indices, maxGap = 2) {
    if (!indices || indices.length === 0) return [];
    const groups = [[indices[0]]];
    for (let i = 1; i < indices.length; i++) {
      const val = indices[i];
      const lastGroup = groups[groups.length - 1];
      if (val <= lastGroup[lastGroup.length - 1] + maxGap) {
        lastGroup.push(val);
      } else {
        groups.push([val]);
      }
    }
    return groups.map((g) => {
      let s = 0;
      for (let i = 0; i < g.length; i++) s += g[i];
      return Math.round(s / g.length);
    });
  }

  function rgbaToGray(img) {
    const { width, height, data } = img;
    const gray = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      // Matches OpenCV BGR2GRAY: 0.299*R + 0.587*G + 0.114*B
      gray[i] = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
    }
    return gray;
  }

  /**
   * Exact 1D sliding window min (erode) or max (dilate) in O(W*H) using a monotonic deque.
   * Matches OpenCV morphologyDefaultBorderValue() (+inf for erode, -inf for dilate).
   */
  function morph1D(src, width, height, k, vertical, isDilate) {
    if (k <= 1) return new Uint8Array(src);
    const out = new Uint8Array(width * height);
    const left = k >> 1;
    const right = k - 1 - left;
    const maxDim = Math.max(width, height);
    const dq = new Int32Array(maxDim);

    if (!vertical) {
      for (let y = 0; y < height; y++) {
        const rowOff = y * width;
        let head = 0;
        let tail = 0;
        let r = 0;
        for (let x = 0; x < width; x++) {
          const rEnd = Math.min(width - 1, x + right);
          while (r <= rEnd) {
            const v = src[rowOff + r];
            if (isDilate) {
              while (tail > head && src[rowOff + dq[tail - 1]] <= v) tail--;
            } else {
              while (tail > head && src[rowOff + dq[tail - 1]] >= v) tail--;
            }
            dq[tail++] = r;
            r++;
          }
          const lStart = x - left;
          while (head < tail && dq[head] < lStart) head++;
          out[rowOff + x] = src[rowOff + dq[head]];
        }
      }
    } else {
      for (let x = 0; x < width; x++) {
        let head = 0;
        let tail = 0;
        let r = 0;
        for (let y = 0; y < height; y++) {
          const rEnd = Math.min(height - 1, y + right);
          while (r <= rEnd) {
            const v = src[r * width + x];
            if (isDilate) {
              while (tail > head && src[dq[tail - 1] * width + x] <= v) tail--;
            } else {
              while (tail > head && src[dq[tail - 1] * width + x] >= v) tail--;
            }
            dq[tail++] = r;
            r++;
          }
          const lStart = y - left;
          while (head < tail && dq[head] < lStart) head++;
          out[y * width + x] = src[dq[head] * width + x];
        }
      }
    }
    return out;
  }

  function morphClose1D(src, width, height, k, vertical) {
    const dilated = morph1D(src, width, height, k, vertical, true);
    return morph1D(dilated, width, height, k, vertical, false);
  }

  function morphOpen1D(src, width, height, k, vertical) {
    const eroded = morph1D(src, width, height, k, vertical, false);
    return morph1D(eroded, width, height, k, vertical, true);
  }

  function morphBlackhat1D(src, width, height, k, vertical) {
    const closed = morphClose1D(src, width, height, k, vertical);
    const out = new Uint8Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const diff = closed[i] - src[i];
      out[i] = diff > 0 ? diff : 0;
    }
    return out;
  }

  /**
   * 8-connected component stats matching cv2.connectedComponentsWithStats.
   */
  function connectedComponentsWithStats(bin, width, height) {
    const visited = new Uint8Array(width * height);
    const queue = new Int32Array(width * height);
    const stats = [];

    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        const startIdx = rowOff + x;
        if (bin[startIdx] === 0 || visited[startIdx]) continue;

        let head = 0;
        let tail = 0;
        queue[tail++] = startIdx;
        visited[startIdx] = 1;

        let minX = x, maxX = x, minY = y, maxY = y;
        let area = 0;
        let sumX = 0;
        let sumY = 0;

        while (head < tail) {
          const idx = queue[head++];
          const cy = (idx / width) | 0;
          const cx = idx - cy * width;
          area++;
          sumX += cx;
          sumY += cy;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          const y0 = cy > 0 ? cy - 1 : 0;
          const y1 = cy + 1 < height ? cy + 1 : height - 1;
          const x0 = cx > 0 ? cx - 1 : 0;
          const x1 = cx + 1 < width ? cx + 1 : width - 1;

          for (let ny = y0; ny <= y1; ny++) {
            const nRow = ny * width;
            for (let nx = x0; nx <= x1; nx++) {
              const nIdx = nRow + nx;
              if (bin[nIdx] !== 0 && !visited[nIdx]) {
                visited[nIdx] = 1;
                queue[tail++] = nIdx;
              }
            }
          }
        }

        stats.push({
          x: minX,
          y: minY,
          w: maxX - minX + 1,
          h: maxY - minY + 1,
          area,
          cx: sumX / area,
          cy: sumY / area,
        });
      }
    }
    return stats;
  }

  function detectHorizontalBlackhat(gray, width, height, scale) {
    const kh = Math.max(7, Math.round(7 * scale) | 1);
    const bhH = morphBlackhat1D(gray, width, height, kh, true);
    const lastRow = (height - 1) * width;
    for (let x = 0; x < width; x++) {
      if (gray[x] < 190 && bhH[x] < 60) bhH[x] = 60;
      if (gray[lastRow + x] < 190 && bhH[lastRow + x] < 60) bhH[lastRow + x] = 60;
    }
    return bhH;
  }

  function hasHorizontalGridConnection(bhH, img, xLeft, xRight, yStart, yEnd) {
    if (xRight - xLeft < 8 || yEnd - yStart < 20) return false;
    const padX = Math.max(2, Math.min(6, Math.floor((xRight - xLeft) / 8)));
    const sx0 = xLeft + padX;
    const sx1 = xRight - padX;
    const subW = sx1 - sx0;
    if (subW <= 0) return false;

    const { width, data } = img;
    const lineYs = [];
    for (let y = yStart; y < yEnd; y++) {
      const rowOff = y * width;
      let cnt = 0;
      for (let x = sx0; x < sx1; x++) {
        if (bhH[rowOff + x] > 10) cnt++;
      }
      if (cnt / subW > 0.5) {
        lineYs.push(y - yStart);
      }
    }
    const merged = mergePositions(lineYs, 2);
    if (merged.length >= 3) return true;

    // Colored/dark blue header bar connecting the two columns
    let blueRowCount = 0;
    for (let y = yStart; y < yEnd; y++) {
      const rowOff = y * width;
      let blueCnt = 0;
      for (let x = sx0; x < sx1; x++) {
        const p = (rowOff + x) * 4;
        const r = data[p];
        const b = data[p + 2];
        if (b - r > 40 && b > 110) blueCnt++;
      }
      if (blueCnt / subW > 0.6) blueRowCount++;
    }
    return blueRowCount >= 10;
  }

  function detectFourColBlocks(img, gray, bhH) {
    const { width, height } = img;
    const scale = Math.max(1.0, width / 800.0);

    const kw = Math.max(7, Math.round(7 * scale) | 1);
    const bhV = morphBlackhat1D(gray, width, height, kw, false);
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      if (gray[rowOff] < 190 && bhV[rowOff] < 60) bhV[rowOff] = 60;
      const last = rowOff + width - 1;
      if (gray[last] < 190 && bhV[last] < 60) bhV[last] = 60;
    }

    const minVLen = Math.max(55, Math.round(height * 0.065));
    const closeH = Math.max(5, Math.round(5 * scale) | 1);
    const maxLineW = Math.max(6, Math.round(width * 0.012));

    let vBin = new Uint8Array(width * height);
    for (let i = 0; i < vBin.length; i++) {
      vBin[i] = bhV[i] > 20 ? 255 : 0;
    }
    vBin = morphClose1D(vBin, width, height, closeH, true);
    vBin = morphOpen1D(vBin, width, height, minVLen, true);

    const comps = connectedComponentsWithStats(vBin, width, height);
    const segments = [];
    for (let i = 0; i < comps.length; i++) {
      const st = comps[i];
      if (st.h >= minVLen && st.w <= maxLineW) {
        segments.push([Math.round(st.cx), st.y, st.y + st.h, st.h]);
      }
    }
    segments.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (segments.length === 0) return [];

    // Group segments sharing the same table vertical extent
    const yTol = Math.max(20, Math.round(height * 0.03));
    const yClusters = [];
    for (const seg of segments) {
      const [, y0, y1, h] = seg;
      let placed = false;
      for (const grp of yClusters) {
        const refY0 = Math.round(median(grp.map((g) => g[1])));
        const refY1 = Math.round(median(grp.map((g) => g[2])));
        const overlap = Math.min(y1, refY1) - Math.max(y0, refY0);
        const minSpan = Math.min(h, Math.max(1, refY1 - refY0));
        if (Math.abs(y1 - refY1) <= yTol && overlap >= 0.7 * minSpan) {
          grp.push(seg);
          placed = true;
          break;
        }
      }
      if (!placed) yClusters.push([seg]);
    }

    const blocks = [];
    const dedupTol = Math.max(3, Math.round(3 * scale));
    const maxRunGap = Math.floor(width * 0.25);
    const minColW = Math.max(12, Math.floor(width * 0.015));

    for (const grp of yClusters) {
      grp.sort((a, b) => a[0] - b[0]);
      const deduped = [];
      for (const seg of grp) {
        if (deduped.length > 0 && Math.abs(seg[0] - deduped[deduped.length - 1][0]) <= dedupTol) {
          const prev = deduped[deduped.length - 1];
          const ny0 = Math.min(prev[1], seg[1]);
          const ny1 = Math.max(prev[2], seg[2]);
          deduped[deduped.length - 1] = [Math.round((prev[0] + seg[0]) / 2), ny0, ny1, ny1 - ny0];
        } else {
          deduped.push(seg);
        }
      }

      const runs = [];
      for (const seg of deduped) {
        if (runs.length === 0) {
          runs.push([seg]);
          continue;
        }
        const prev = runs[runs.length - 1][runs[runs.length - 1].length - 1];
        const ov0 = Math.max(prev[1], seg[1]);
        const ov1 = Math.min(prev[2], seg[2]);
        if (
          seg[0] - prev[0] <= maxRunGap &&
          hasHorizontalGridConnection(bhH, img, prev[0], seg[0], ov0, ov1)
        ) {
          runs[runs.length - 1].push(seg);
        } else {
          runs.push([seg]);
        }
      }

      for (const run of runs) {
        if (run.length !== 5) continue;
        const xs = run.map((s) => s[0]);
        const w0 = xs[1] - xs[0];
        const w1 = xs[2] - xs[1];
        const w2 = xs[3] - xs[2];
        const w3 = xs[4] - xs[3];
        if (Math.min(w0, w1, w2, w3) < minColW) continue;
        const ratioSym = w1 / Math.max(1.0, w2);
        if (ratioSym < 0.55 || ratioSym > 1.85) continue;
        const blockY0 = Math.min(...run.map((s) => s[1]));
        const blockY1 = Math.max(...run.map((s) => s[2]));
        blocks.push({ xs, y0: blockY0, y1: blockY1 });
      }
    }

    blocks.sort((a, b) => a.xs[0] - b.xs[0] || a.y0 - b.y0);
    return blocks;
  }

  function isBlankSymbolCell(cell) {
    const { width: w, height: h, data } = cell;
    if (h < 6 || w < 6) return true;
    let dark = 0;
    const total = (h - 4) * (w - 4);
    for (let y = 2; y < h - 2; y++) {
      const rowOff = y * w;
      for (let x = 2; x < w - 2; x++) {
        const p = (rowOff + x) * 4;
        const minRgb = Math.min(data[p], data[p + 1], data[p + 2]);
        if (minRgb < 220) dark++;
      }
    }
    return dark / total < 0.02;
  }

  function cropRgba(img, x0, y0, x1, y1) {
    const cx0 = Math.max(0, Math.min(img.width - 1, x0));
    const cy0 = Math.max(0, Math.min(img.height - 1, y0));
    const cx1 = Math.max(cx0 + 1, Math.min(img.width, x1));
    const cy1 = Math.max(cy0 + 1, Math.min(img.height, y1));
    const cw = cx1 - cx0;
    const ch = cy1 - cy0;
    const out = new Uint8ClampedArray(cw * ch * 4);
    const src = img.data;
    const srcW = img.width;
    for (let y = 0; y < ch; y++) {
      const srcStart = ((cy0 + y) * srcW + cx0) * 4;
      const dstStart = y * cw * 4;
      out.set(src.subarray(srcStart, srcStart + cw * 4), dstStart);
    }
    return { width: cw, height: ch, data: out };
  }

  /**
   * Detect the symbol square [y0, y1, x0, x1] inside a cell while ignoring edge gridline residue.
   * For tall blended cells (h > refRowH * 1.25), first localizes the densest refRowH vertical window.
   */
  function detectCellSymbolBox(cell, refRowH) {
    const { width: w, height: h, data } = cell;
    if (w < 10 || h < 10) return null;

    const marginX = Math.max(2, Math.min(Math.floor(w * 0.2), Math.round(w * 0.08)));
    const marginY = Math.max(2, Math.min(Math.floor(h * 0.2), Math.round(Math.min(h, refRowH) * 0.08)));
    const innerW = w - 2 * marginX;
    if (innerW < 4 || h - 2 * marginY < 4) return null;

    const rowInk = new Int32Array(h);
    for (let y = marginY; y < h - marginY; y++) {
      const rowOff = y * w;
      let cnt = 0;
      for (let x = marginX; x < w - marginX; x++) {
        const p = (rowOff + x) * 4;
        if (Math.min(data[p], data[p + 1], data[p + 2]) < 228) cnt++;
      }
      rowInk[y] = cnt;
    }

    let searchY0 = marginY;
    let searchY1 = h - marginY;
    const winH = Math.round(refRowH);
    if (h > refRowH * 1.25 && winH < searchY1 - searchY0) {
      let curSum = 0;
      for (let y = searchY0; y < searchY0 + winH; y++) curSum += rowInk[y];
      let bestSum = curSum;
      let bestY0 = searchY0;
      for (let y = searchY0 + 1; y + winH <= searchY1; y++) {
        curSum += rowInk[y + winH - 1] - rowInk[y - 1];
        if (curSum > bestSum) {
          bestSum = curSum;
          bestY0 = y;
        }
      }
      searchY0 = bestY0;
      searchY1 = bestY0 + winH;
    }

    const rowThresh = Math.max(3, Math.floor(innerW * 0.16));
    let by0 = -1;
    let by1 = -1;
    for (let y = searchY0; y < searchY1; y++) {
      if (rowInk[y] >= rowThresh) {
        if (by0 < 0) by0 = y;
        by1 = y + 1;
      }
    }
    if (by0 < 0 || by1 - by0 < 6) return null;

    const spanH = by1 - by0;
    const colThresh = Math.max(3, Math.floor(spanH * 0.16));
    let bx0 = -1;
    let bx1 = -1;
    for (let x = marginX; x < w - marginX; x++) {
      let cnt = 0;
      for (let y = by0; y < by1; y++) {
        const p = (y * w + x) * 4;
        if (Math.min(data[p], data[p + 1], data[p + 2]) < 228) cnt++;
      }
      if (cnt >= colThresh) {
        if (bx0 < 0) bx0 = x;
        bx1 = x + 1;
      }
    }
    if (bx0 < 0 || bx1 - bx0 < 6) return null;
    return [by0, by1, bx0, bx1];
  }

  /**
   * Crop a symbol cell into a clean 1:1 white-padded square around the symbol box
   * so symbols from normal rows, blended rows, and sub-tables render at identical visual size.
   */
  function normalizeSymbolCellSquare(cell, box, refBoxSide) {
    const { width: w, height: h, data } = cell;
    let cx, cy, side;
    if (box) {
      const [y0, y1, x0, x1] = box;
      const bh = y1 - y0;
      const bw = x1 - x0;
      cx = (x0 + x1) / 2;
      cy = (y0 + y1) / 2;
      // Floor at 0.85 * refBoxSide so borderless small glyphs don't get over-magnified
      side = Math.max(bh, bw, Math.round(refBoxSide * 0.85));
    } else {
      cx = w / 2;
      cy = h / 2;
      side = Math.max(12, Math.round(refBoxSide));
    }

    const pad = Math.max(2, Math.round(side * 0.10));
    const outSide = side + 2 * pad;
    const xStart = Math.round(cx - outSide / 2);
    const yStart = Math.round(cy - outSide / 2);

    // Copy onto pure white square canvas (handles out-of-bounds cleanly if cell border was tight)
    const out = new Uint8ClampedArray(outSide * outSide * 4);
    out.fill(255);

    const sx0 = Math.max(0, xStart);
    const sy0 = Math.max(0, yStart);
    const sx1 = Math.min(w, xStart + outSide);
    const sy1 = Math.min(h, yStart + outSide);

    // Exclude 1px outer edge of raw cell so adjacent table grid lines never bleed into the square
    const safeX0 = Math.max(1, sx0);
    const safeY0 = Math.max(1, sy0);
    const safeX1 = Math.min(w - 1, sx1);
    const safeY1 = Math.min(h - 1, sy1);

    if (safeX1 > safeX0 && safeY1 > safeY0) {
      const copyW = safeX1 - safeX0;
      for (let sy = safeY0; sy < safeY1; sy++) {
        const dy = sy - yStart;
        const dx = safeX0 - xStart;
        const srcOff = (sy * w + safeX0) * 4;
        const dstOff = (dy * outSide + dx) * 4;
        out.set(data.subarray(srcOff, srcOff + copyW * 4), dstOff);
      }
    }
    return { width: outSide, height: outSide, data: out };
  }

  // Reusable canvas for fast cell PNG encoding
  let _encCanvas = null;
  let _encCtx = null;

  function encodeRgbaToPngDataUrl(cell) {
    if (!_encCanvas) {
      _encCanvas = document.createElement("canvas");
      _encCtx = _encCanvas.getContext("2d");
    }
    _encCanvas.width = cell.width;
    _encCanvas.height = cell.height;
    const imgData = new ImageData(new Uint8ClampedArray(cell.data), cell.width, cell.height);
    _encCtx.putImageData(imgData, 0, 0);
    return _encCanvas.toDataURL("image/png");
  }

  function rowMeanGt10(bhH, width, y0, y1, x0, x1) {
    const h = y1 - y0;
    const w = Math.max(1, x1 - x0);
    const out = new Float32Array(h);
    for (let dy = 0; dy < h; dy++) {
      const rowOff = (y0 + dy) * width;
      let cnt = 0;
      for (let x = x0; x < x1; x++) {
        if (bhH[rowOff + x] > 10) cnt++;
      }
      out[dy] = cnt / w;
    }
    return out;
  }

  function extractTableRows(img) {
    const { width, height, data } = img;
    const scale = Math.max(1.0, width / 800.0);
    const gray = rgbaToGray(img);
    const bhH = detectHorizontalBlackhat(gray, width, height, scale);

    const blocks = detectFourColBlocks(img, gray, bhH);
    if (blocks.length === 0) {
      throw new Error(
        "未检测到标准的 4 列表格（序号 / 印布全针 / 图纸全针 / DMC），请确认上传的是清晰的图例总表图片或 PDF。"
      );
    }

    const mainRows = [];
    const subRows = [];
    let headerImgs = null;

    const minRowH = Math.max(12, Math.round(14 * scale));
    const xPad = Math.max(1, Math.round(scale));
    const yPad = Math.max(1, Math.round(scale));
    const mergeGap = Math.max(2, Math.round(2 * scale));

    const blockData = [];
    const singleHeights = [];

    for (let blockIdx = 0; blockIdx < blocks.length; blockIdx++) {
      const { xs, y0, y1 } = blocks[blockIdx];
      const [x0, x1, x2, x3, x4] = xs;
      const bh = y1 - y0;
      if (bh <= 0) continue;

      const sAll = rowMeanGt10(bhH, width, y0, y1, x0 + 2, x4 - 1);
      const sC0 = rowMeanGt10(bhH, width, y0, y1, x0 + 2, Math.max(x0 + 3, x1 - 1));
      const sC1 = rowMeanGt10(bhH, width, y0, y1, x1 + 2, Math.max(x1 + 3, x2 - 1));
      const sC2 = rowMeanGt10(bhH, width, y0, y1, x2 + 2, Math.max(x2 + 3, x3 - 1));
      const sC3 = rowMeanGt10(bhH, width, y0, y1, x3 + 2, Math.max(x3 + 3, x4 - 1));

      const fullYs = [];
      for (let dy = 0; dy < bh; dy++) {
        if (sAll[dy] > 0.6 && sC1[dy] > 0.55 && sC2[dy] > 0.55) {
          fullYs.push(dy);
        }
      }
      const lines = mergePositions(fullYs, mergeGap);
      if (lines.length === 0) continue;
      if (lines[0] > minRowH) lines.unshift(0);
      if (bh - 1 - lines[lines.length - 1] > minRowH) lines.push(bh - 1);

      const subX0 = x0 + 2;
      const subX1 = x4 - 1;
      const subW = Math.max(1, subX1 - subX0);
      const col0X0 = x0 + 2;
      const col0X1 = Math.max(col0X0 + 1, x1 - 1);
      const col0W = Math.max(1, col0X1 - col0X0);
      const blueRow = new Float32Array(bh);
      const darkBarRow = new Float32Array(bh);
      const satHdrRow = new Float32Array(bh);
      const brightSatRow = new Float32Array(bh);
      const col0SatRow = new Float32Array(bh);

      for (let dy = 0; dy < bh; dy++) {
        const rowOff = (y0 + dy) * width;
        let blueCnt = 0;
        let darkCnt = 0;
        let satCnt = 0;
        let brightSatCnt = 0;
        let col0SatCnt = 0;
        for (let x = subX0; x < subX1; x++) {
          const idx = rowOff + x;
          if (gray[idx] < 155) darkCnt++;
          const p = idx * 4;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];
          if (b - r > 40 && b > 110) blueCnt++;
          const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
          const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
          const sat = maxC === 0 ? 0 : Math.round((255 * (maxC - minC)) / maxC);
          if (sat > 40 && maxC < 215) satCnt++;
          if (sat > 45 && maxC - minC > 30) {
            brightSatCnt++;
            if (x >= col0X0 && x < col0X1) col0SatCnt++;
          }
        }
        blueRow[dy] = blueCnt / subW;
        darkBarRow[dy] = darkCnt / subW;
        satHdrRow[dy] = satCnt / subW;
        brightSatRow[dy] = brightSatCnt / subW;
        col0SatRow[dy] = col0SatCnt / col0W;
      }

      const rawSpans = [];
      const dataHeights = [];
      let midCount = 0;
      let nonHdrCount = 0;

      for (let i = 0; i < lines.length - 1; i++) {
        const ry0 = lines[i];
        const ry1 = lines[i + 1];
        const rh = ry1 - ry0;
        if (rh < minRowH) continue;

        let bSum = 0, dSum = 0, sSum = 0, bsSum = 0, c0sSum = 0;
        for (let dy = ry0; dy < ry1; dy++) {
          bSum += blueRow[dy];
          dSum += darkBarRow[dy];
          sSum += satHdrRow[dy];
          bsSum += brightSatRow[dy];
          c0sSum += col0SatRow[dy];
        }
        const isHdr =
          bSum / rh > 0.38 ||
          dSum / rh > 0.55 ||
          sSum / rh > 0.45 ||
          (bsSum / rh > 0.50 && c0sSum / rh > 0.35);

        let hasMid = false;
        if (!isHdr) {
          nonHdrCount++;
          const m0 = ry0 + Math.floor(rh / 4);
          const m1 = ry1 - Math.floor(rh / 4);
          if (m1 > m0) {
            for (let dy = m0; dy < m1; dy++) {
              if (sC0[dy] > 0.75 && sC3[dy] > 0.75 && sC1[dy] < 0.45) {
                hasMid = true;
                break;
              }
            }
          }
          if (hasMid) midCount++;
          else singleHeights.push(rh);
          dataHeights.push(rh);
        }
        rawSpans.push({ ry0, ry1, isHdr, hasMid });
      }

      if (dataHeights.length === 0) continue;
      const blockHasBlended = nonHdrCount > 0 && midCount / nonHdrCount >= 0.5;
      blockData.push({
        blockIdx,
        xs,
        y0,
        rawSpans,
        medH: median(dataHeights),
        blockHasBlended,
      });
    }

    if (blockData.length === 0) {
      throw new Error("已检测到表格结构，但未提取到有效的印布全针数据行。");
    }

    const globalSingleH =
      singleHeights.length > 0
        ? median(singleHeights)
        : Math.min(...blockData.map((b) => b.medH));

    let rowCounter = 0;
    let subCounter = 0;
    const rawMainEntries = [];
    const rawSubEntries = [];

    for (const blk of blockData) {
      const { blockIdx, xs, y0, rawSpans, medH, blockHasBlended } = blk;
      const blkEntries = [];

      for (const { ry0, ry1, isHdr, hasMid } of rawSpans) {
        if (isHdr) {
          if (headerImgs === null) {
            const hy0 = Math.max(0, y0 + ry0 + yPad);
            const hy1 = Math.min(height, y0 + ry1);
            if (hy1 > hy0 + 4) {
              headerImgs = {
                seq_url: encodeRgbaToPngDataUrl(cropRgba(img, xs[0] + xPad, hy0, xs[1], hy1)),
                fabric_url: encodeRgbaToPngDataUrl(cropRgba(img, xs[1] + xPad, hy0, xs[2], hy1)),
                chart_url: encodeRgbaToPngDataUrl(cropRgba(img, xs[2] + xPad, hy0, xs[3], hy1)),
                dmc_url: encodeRgbaToPngDataUrl(cropRgba(img, xs[3] + xPad, hy0, xs[4], hy1)),
              };
            }
          }
          continue;
        }

        const rh = ry1 - ry0;
        const isTallBlended = (hasMid || blockHasBlended) && rh >= globalSingleH * 1.45;
        const isBlended = !!(hasMid || isTallBlended);
        const nSplit = isBlended || rh < medH * 1.65 ? 1 : Math.max(1, Math.round(rh / medH));

        for (let k = 0; k < nSplit; k++) {
          let sy0 = y0 + Math.round(ry0 + (k * rh) / nSplit) + yPad;
          let sy1 = y0 + Math.round(ry0 + ((k + 1) * rh) / nSplit) - Math.max(0, yPad - 1);
          sy0 = Math.max(0, Math.min(sy0, height - 2));
          sy1 = Math.max(sy0 + 2, Math.min(sy1, height));

          const seqCell = cropRgba(img, xs[0] + xPad, sy0, Math.max(xs[0] + xPad + 2, xs[1] - Math.max(0, xPad - 1)), sy1);
          const rawFabricCell = cropRgba(img, xs[1] + xPad, sy0, Math.max(xs[1] + xPad + 2, xs[2] - Math.max(0, xPad - 1)), sy1);
          const rawChartCell = cropRgba(img, xs[2] + xPad, sy0, Math.max(xs[2] + xPad + 2, xs[3] - Math.max(0, xPad - 1)), sy1);
          const dmcCell = cropRgba(img, xs[3] + xPad, sy0, Math.max(xs[3] + xPad + 2, xs[4] - Math.max(0, xPad - 1)), sy1);

          const blankFabric = isBlankSymbolCell(rawFabricCell);
          const fabBox = blankFabric ? null : detectCellSymbolBox(rawFabricCell, globalSingleH);
          const chtBox = detectCellSymbolBox(rawChartCell, globalSingleH);

          blkEntries.push({
            blankFabric,
            blockIdx,
            isBlended,
            seqCell,
            rawFabricCell,
            rawChartCell,
            dmcCell,
            fabBox,
            chtBox,
          });
        }
      }

      // Compute this block's median symbol square size so all symbols in this block normalize cleanly
      const boxSides = [];
      for (const e of blkEntries) {
        for (const bx of [e.fabBox, e.chtBox]) {
          if (!bx) continue;
          const bh = bx[1] - bx[0];
          const bw = bx[3] - bx[2];
          if (Math.min(bh, bw) >= Math.max(bh, bw) * 0.72) {
            boxSides.push(Math.round((bh + bw) / 2));
          }
        }
      }
      const fallbackSide = Math.max(14, Math.round(Math.min(xs[2] - xs[1], globalSingleH) * 0.72));
      const blkRefSide = boxSides.length > 0 ? median(boxSides) : fallbackSide;

      for (const e of blkEntries) {
        e.refSide = blkRefSide;
        if (e.blankFabric) rawSubEntries.push(e);
        else rawMainEntries.push(e);
      }
    }

    function stripDmcBackground(cell) {
      const w = cell.width;
      const h = cell.height;
      const src = cell.data;
      if (w < 4 || h < 4) return cell;

      const rs = [];
      const gs = [];
      const bs = [];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (x < 2 || x >= w - 2 || y < 2 || y >= h - 2) {
            const off = (y * w + x) * 4;
            rs.push(src[off]);
            gs.push(src[off + 1]);
            bs.push(src[off + 2]);
          }
        }
      }
      const bgR = median(rs);
      const bgG = median(gs);
      const bgB = median(bs);
      const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
      const denom = Math.max(35.0, bgLum - 22.0);

      const out = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h * 4; i += 4) {
        const r = src[i];
        const g = src[i + 1];
        const b = src[i + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const dr = r - bgR;
        const dg = g - bgG;
        const db = b - bgB;
        const dist = Math.sqrt(dr * dr + dg * dg + db * db);

        if (lum >= bgLum - 12.0 && dist < 30.0) {
          out[i] = 255;
          out[i + 1] = 255;
          out[i + 2] = 255;
          out[i + 3] = 0;
        } else {
          const ink = Math.min(1.0, Math.max(0.0, ((bgLum - lum) / denom) * 1.18));
          const alpha = Math.round(ink * 255);
          out[i] = 24;
          out[i + 1] = 24;
          out[i + 2] = 28;
          out[i + 3] = alpha;
        }
      }
      return { width: w, height: h, data: out };
    }

    for (const e of rawSubEntries) {
      subCounter++;
      const normChart = normalizeSymbolCellSquare(e.rawChartCell, e.chtBox, e.refSide);
      subRows.push({
        row_index: subCounter,
        block_index: e.blockIdx + 1,
        is_blended: e.isBlended,
        seq_url: encodeRgbaToPngDataUrl(e.seqCell),
        fabric_url: encodeRgbaToPngDataUrl(e.rawFabricCell),
        chart_url: encodeRgbaToPngDataUrl(normChart),
        dmc_url: encodeRgbaToPngDataUrl(stripDmcBackground(e.dmcCell)),
      });
    }

    for (const e of rawMainEntries) {
      rowCounter++;
      const normFabric = normalizeSymbolCellSquare(e.rawFabricCell, e.fabBox, e.refSide);
      const normChart = normalizeSymbolCellSquare(e.rawChartCell, e.chtBox, e.refSide);
      mainRows.push({
        row_index: rowCounter,
        block_index: e.blockIdx + 1,
        is_blended: e.isBlended,
        fabric_rgba: normFabric,
        seq_url: encodeRgbaToPngDataUrl(e.seqCell),
        fabric_url: encodeRgbaToPngDataUrl(normFabric),
        chart_url: encodeRgbaToPngDataUrl(normChart),
        dmc_url: encodeRgbaToPngDataUrl(stripDmcBackground(e.dmcCell)),
      });
    }

    if (mainRows.length === 0) {
      throw new Error("已识别到表格结构，但未提取到有效的印布全针数据行。");
    }

    return {
      image_size: [width, height],
      block_count: blocks.length,
      header_urls: headerImgs,
      main_rows: mainRows,
      sub_rows: subRows,
    };
  }

  global.StitchParser = { extractTableRows };
})(window);
