/**
 * Color-invariant, orientation-preserving symbol shape clustering.
 * 1:1 pure-JS port of python-version/core/clusterer.py.
 */
(function (global) {
  "use strict";

  function median(arr) {
    if (!arr || arr.length === 0) return 0;
    const sorted = Array.from(arr).sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function percentile(arr, p) {
    if (!arr || arr.length === 0) return 0;
    const sorted = Array.from(arr).sort((a, b) => a - b);
    const idx = (p / 100) * (sorted.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
  }

  /**
   * Exact OpenCV sRGB [0..255] -> 8-bit CIE Lab [L*2.55, a+128, b+128] (D65).
   */
  const _srgbToLinear = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const v = i / 255.0;
    _srgbToLinear[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function labF(t) {
    return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16.0 / 116.0;
  }

  function rgbaToCvLabFloat32(cell) {
    const { width, height, data } = cell;
    const n = width * height;
    const out = new Float32Array(n * 3);
    for (let i = 0, p = 0, q = 0; i < n; i++, p += 4, q += 3) {
      const r = _srgbToLinear[data[p]];
      const g = _srgbToLinear[data[p + 1]];
      const b = _srgbToLinear[data[p + 2]];

      // D65 sRGB -> XYZ normalized by white point (0.950456, 1.0, 1.088754)
      const x = (0.412453 * r + 0.357580 * g + 0.180423 * b) / 0.950456;
      const y = 0.212671 * r + 0.715160 * g + 0.072169 * b;
      const z = (0.019334 * r + 0.119193 * g + 0.950227 * b) / 1.088754;

      const fx = labF(x);
      const fy = labF(y);
      const fz = labF(z);

      const L = y > 0.008856 ? 116.0 * fy - 16.0 : 903.3 * y;
      const a = 500.0 * (fx - fy);
      const bv = 200.0 * (fy - fz);

      // Quantize to OpenCV uint8 Lab range then cast to float32 (exact match to cv2.cvtColor(..., BGR2LAB).astype(float32))
      out[q] = Math.max(0, Math.min(255, Math.round((L * 255.0) / 100.0)));
      out[q + 1] = Math.max(0, Math.min(255, Math.round(a + 128.0)));
      out[q + 2] = Math.max(0, Math.min(255, Math.round(bv + 128.0)));
    }
    return out;
  }

  /**
   * Keys cubic kernel with a = -0.75 (exact OpenCV INTER_CUBIC).
   */
  function cubicWeight(x) {
    const a = -0.75;
    const ax = Math.abs(x);
    if (ax <= 1.0) return ((a + 2.0) * ax - (a + 3.0)) * ax * ax + 1.0;
    if (ax < 2.0) return (((a * ax - 5.0 * a) * ax + 8.0 * a) * ax) - 4.0 * a;
    return 0.0;
  }

  function resizeBicubicRgba(src, dstW, dstH) {
    const { width: srcW, height: srcH, data } = src;
    const tmp = new Float32Array(dstW * srcH * 3);
    const scaleX = srcW / dstW;
    const scaleY = srcH / dstH;

    // Horizontal pass
    for (let dx = 0; dx < dstW; dx++) {
      const sx = (dx + 0.5) * scaleX - 0.5;
      const ix = Math.floor(sx);
      const w0 = cubicWeight(sx - (ix - 1));
      const w1 = cubicWeight(sx - ix);
      const w2 = cubicWeight(sx - (ix + 1));
      const w3 = cubicWeight(sx - (ix + 2));
      const wSum = w0 + w1 + w2 + w3 || 1.0;
      const x0 = Math.max(0, Math.min(srcW - 1, ix - 1));
      const x1 = Math.max(0, Math.min(srcW - 1, ix));
      const x2 = Math.max(0, Math.min(srcW - 1, ix + 1));
      const x3 = Math.max(0, Math.min(srcW - 1, ix + 2));

      for (let y = 0; y < srcH; y++) {
        const rowOff = y * srcW;
        const p0 = (rowOff + x0) * 4;
        const p1 = (rowOff + x1) * 4;
        const p2 = (rowOff + x2) * 4;
        const p3 = (rowOff + x3) * 4;
        const dOff = (y * dstW + dx) * 3;
        tmp[dOff] = (data[p0] * w0 + data[p1] * w1 + data[p2] * w2 + data[p3] * w3) / wSum;
        tmp[dOff + 1] = (data[p0 + 1] * w0 + data[p1 + 1] * w1 + data[p2 + 1] * w2 + data[p3 + 1] * w3) / wSum;
        tmp[dOff + 2] = (data[p0 + 2] * w0 + data[p1 + 2] * w1 + data[p2 + 2] * w2 + data[p3 + 2] * w3) / wSum;
      }
    }

    // Vertical pass
    const out = new Uint8ClampedArray(dstW * dstH * 4);
    for (let dy = 0; dy < dstH; dy++) {
      const sy = (dy + 0.5) * scaleY - 0.5;
      const iy = Math.floor(sy);
      const w0 = cubicWeight(sy - (iy - 1));
      const w1 = cubicWeight(sy - iy);
      const w2 = cubicWeight(sy - (iy + 1));
      const w3 = cubicWeight(sy - (iy + 2));
      const wSum = w0 + w1 + w2 + w3 || 1.0;
      const y0 = Math.max(0, Math.min(srcH - 1, iy - 1));
      const y1 = Math.max(0, Math.min(srcH - 1, iy));
      const y2 = Math.max(0, Math.min(srcH - 1, iy + 1));
      const y3 = Math.max(0, Math.min(srcH - 1, iy + 2));

      for (let x = 0; x < dstW; x++) {
        const p0 = (y0 * dstW + x) * 3;
        const p1 = (y1 * dstW + x) * 3;
        const p2 = (y2 * dstW + x) * 3;
        const p3 = (y3 * dstW + x) * 3;
        const dOff = (dy * dstW + x) * 4;
        out[dOff] = Math.max(0, Math.min(255, Math.round((tmp[p0] * w0 + tmp[p1] * w1 + tmp[p2] * w2 + tmp[p3] * w3) / wSum)));
        out[dOff + 1] = Math.max(0, Math.min(255, Math.round((tmp[p0 + 1] * w0 + tmp[p1 + 1] * w1 + tmp[p2 + 1] * w2 + tmp[p3 + 1] * w3) / wSum)));
        out[dOff + 2] = Math.max(0, Math.min(255, Math.round((tmp[p0 + 2] * w0 + tmp[p1 + 2] * w1 + tmp[p2 + 2] * w2 + tmp[p3 + 2] * w3) / wSum)));
        out[dOff + 3] = 255;
      }
    }
    return { width: dstW, height: dstH, data: out };
  }

  function cropSubRgba(cell, y0, y1, x0, x1) {
    const cw = x1 - x0;
    const ch = y1 - y0;
    const out = new Uint8ClampedArray(cw * ch * 4);
    for (let y = 0; y < ch; y++) {
      const srcStart = ((y0 + y) * cell.width + x0) * 4;
      out.set(cell.data.subarray(srcStart, srcStart + cw * 4), y * cw * 4);
    }
    return { width: cw, height: ch, data: out };
  }

  function detectSquareBox(cell) {
    const { width: w, height: h, data } = cell;
    if (h < 10 || w < 10) return null;

    const edge = Math.max(1, Math.round(Math.min(h, w) * 0.05));
    const rowSum = new Int32Array(h);
    const colSum = new Int32Array(w);

    for (let y = edge; y < h - edge; y++) {
      const rowOff = y * w;
      for (let x = edge; x < w - edge; x++) {
        const p = (rowOff + x) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const minRgb = Math.min(r, g, b);
        const gray = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
        if (minRgb < 220 || gray < 220) {
          rowSum[y]++;
          colSum[x]++;
        }
      }
    }

    const thresh = Math.max(5, Math.floor(Math.min(h, w) * 0.2));
    const ys = [];
    const xs = [];
    for (let y = 0; y < h; y++) if (rowSum[y] >= thresh) ys.push(y);
    for (let x = 0; x < w; x++) if (colSum[x] >= thresh) xs.push(x);
    if (ys.length < 8 || xs.length < 8) return null;
    return [ys[0], ys[ys.length - 1] + 1, xs[0], xs[xs.length - 1] + 1];
  }

  function getInnerPatch(cell, box, medH, medW) {
    const { width: w, height: h } = cell;
    let useMedianBox = false;
    if (!box) {
      useMedianBox = true;
    } else {
      const [y0, y1, x0, x1] = box;
      const bh = y1 - y0;
      const bw = x1 - x0;
      const maxDim = Math.max(bh, bw);
      const isCleanSquare =
        Math.min(bh, bw) >= maxDim * 0.92 &&
        bh >= Math.min(h, w) * 0.45 &&
        bh <= Math.min(h, w) * 0.96;
      if (
        !isCleanSquare &&
        (bh < medH * 0.85 ||
          bh > medH * 1.15 ||
          bw < medW * 0.85 ||
          bw > medW * 1.15 ||
          Math.min(bh, bw) < maxDim * 0.96)
      ) {
        useMedianBox = true;
      }
    }

    let y0, y1, x0, x1;
    if (useMedianBox) {
      const cy = h >> 1;
      const cx = w >> 1;
      y0 = Math.max(0, cy - (medH >> 1));
      y1 = Math.min(h, cy + ((medH + 1) >> 1));
      x0 = Math.max(0, cx - (medW >> 1));
      x1 = Math.min(w, cx + ((medW + 1) >> 1));
    } else {
      [y0, y1, x0, x1] = box;
    }

    const bh = Math.max(1, y1 - y0);
    const bw = Math.max(1, x1 - x0);
    const pad = Math.max(2, Math.round(Math.min(bh, bw) * 0.12));
    const iy0 = Math.min(y1 - 2, y0 + pad);
    const iy1 = Math.max(iy0 + 2, y1 - pad);
    const ix0 = Math.min(x1 - 2, x0 + pad);
    const ix1 = Math.max(ix0 + 2, x1 - pad);
    return cropSubRgba(cell, iy0, iy1, ix0, ix1);
  }

  function bestDiagIou(mask, isSlash) {
    let best = 0.0;
    for (let off = -4; off <= 4; off++) {
      let inter1 = 0, union1 = 0;
      let inter2 = 0, union2 = 0;
      for (let y = 0; y < 48; y++) {
        const rowOff = y * 48;
        for (let x = 0; x < 48; x++) {
          const m = mask[rowOff + x];
          const t = isSlash ? (x + y < 47 + off ? 1 : 0) : (x - y > off ? 1 : 0);
          const invT = 1 - t;
          if (m & t) inter1++;
          if (m | t) union1++;
          if (m & invT) inter2++;
          if (m | invT) union2++;
        }
      }
      const iou1 = inter1 / Math.max(1, union1);
      const iou2 = inter2 / Math.max(1, union2);
      if (iou1 > best) best = iou1;
      if (iou2 > best) best = iou2;
    }
    return best;
  }

  function analyzeSymbolCell(cell, box, medH, medW) {
    const inner = getInnerPatch(cell, box, medH, medW);
    if (inner.width < 4 || inner.height < 4) {
      return { kind: "solid", mask: null };
    }

    const minDim = Math.min(inner.width, inner.height);
    const ins = Math.max(1, Math.floor(minDim / 6));
    const core =
      minDim > 2 * ins + 2
        ? cropSubRgba(inner, ins, inner.height - ins, ins, inner.width - ins)
        : inner;

    const labCore = rgbaToCvLabFloat32(core);
    const nCore = core.width * core.height;
    const cL = new Float32Array(nCore);
    const cA = new Float32Array(nCore);
    const cB = new Float32Array(nCore);
    for (let i = 0, q = 0; i < nCore; i++, q += 3) {
      cL[i] = labCore[q];
      cA[i] = labCore[q + 1];
      cB[i] = labCore[q + 2];
    }
    const medL = median(cL);
    const medA = median(cA);
    const medB = median(cB);

    const distsC = new Float32Array(nCore);
    for (let i = 0, q = 0; i < nCore; i++, q += 3) {
      const dL = labCore[q] - medL;
      const dA = labCore[q + 1] - medA;
      const dB = labCore[q + 2] - medB;
      distsC[i] = Math.hypot(dL, dA, dB);
    }
    if (percentile(distsC, 95) < 15.0) {
      return { kind: "solid", mask: null };
    }

    const up = resizeBicubicRgba(inner, 48, 48);
    const pixels = rgbaToCvLabFloat32(up);
    const N = 48 * 48;
    const pL = new Float32Array(N);
    const pA = new Float32Array(N);
    const pB = new Float32Array(N);
    for (let i = 0, q = 0; i < N; i++, q += 3) {
      pL[i] = pixels[q];
      pA[i] = pixels[q + 1];
      pB[i] = pixels[q + 2];
    }
    const mL = median(pL), mA = median(pA), mB = median(pB);

    let minIdx = 0, maxIdx = 0;
    let minD = Infinity, maxD = -1;
    for (let i = 0, q = 0; i < N; i++, q += 3) {
      const d = Math.hypot(pixels[q] - mL, pixels[q + 1] - mA, pixels[q + 2] - mB);
      if (d < minD) { minD = d; minIdx = i; }
      if (d > maxD) { maxD = d; maxIdx = i; }
    }

    let c0L = pixels[minIdx * 3], c0A = pixels[minIdx * 3 + 1], c0B = pixels[minIdx * 3 + 2];
    let c1L = pixels[maxIdx * 3], c1A = pixels[maxIdx * 3 + 1], c1B = pixels[maxIdx * 3 + 2];

    for (let iter = 0; iter < 15; iter++) {
      let s0L = 0, s0A = 0, s0B = 0, n0 = 0;
      let s1L = 0, s1A = 0, s1B = 0, n1 = 0;
      for (let i = 0, q = 0; i < N; i++, q += 3) {
        const L = pixels[q], A = pixels[q + 1], B = pixels[q + 2];
        const d0 = (L - c0L) * (L - c0L) + (A - c0A) * (A - c0A) + (B - c0B) * (B - c0B);
        const d1 = (L - c1L) * (L - c1L) + (A - c1A) * (A - c1A) + (B - c1B) * (B - c1B);
        if (d1 < d0) {
          s1L += L; s1A += A; s1B += B; n1++;
        } else {
          s0L += L; s0A += A; s0B += B; n0++;
        }
      }
      if (n0 === 0 || n1 === 0) break;
      c0L = s0L / n0; c0A = s0A / n0; c0B = s0B / n0;
      c1L = s1L / n1; c1A = s1A / n1; c1B = s1B / n1;
    }

    const mask = new Uint8Array(N);
    for (let i = 0, q = 0; i < N; i++, q += 3) {
      const L = pixels[q], A = pixels[q + 1], B = pixels[q + 2];
      const d0 = (L - c0L) * (L - c0L) + (A - c0A) * (A - c0A) + (B - c0B) * (B - c0B);
      const d1 = (L - c1L) * (L - c1L) + (A - c1A) * (A - c1A) + (B - c1B) * (B - c1B);
      mask[i] = d1 < d0 ? 1 : 0;
    }

    if (Math.abs(c1L - c0L) > 12.0) {
      if (c1L > c0L) {
        for (let i = 0; i < N; i++) mask[i] = 1 - mask[i];
      }
    } else {
      let cornerSum = 0;
      for (let y = 0; y < 6; y++) {
        for (let x = 0; x < 6; x++) {
          cornerSum += mask[y * 48 + x];
          cornerSum += mask[y * 48 + (42 + x)];
          cornerSum += mask[(42 + y) * 48 + x];
          cornerSum += mask[(42 + y) * 48 + (42 + x)];
        }
      }
      if (cornerSum / 144.0 > 0.5) {
        for (let i = 0; i < N; i++) mask[i] = 1 - mask[i];
      }
    }

    if (bestDiagIou(mask, true) > 0.78) return { kind: "diag_slash", mask };
    if (bestDiagIou(mask, false) > 0.78) return { kind: "diag_bslash", mask };
    return { kind: "symbol", mask };
  }

  function reflect101(i, len) {
    if (i < 0) return -i;
    if (i >= len) return 2 * len - 2 - i;
    return i;
  }

  function gaussianBlur5x5(src, size, sigma) {
    const k = new Float32Array(5);
    let sum = 0;
    for (let i = -2; i <= 2; i++) {
      const v = Math.exp(-(i * i) / (2 * sigma * sigma));
      k[i + 2] = v;
      sum += v;
    }
    for (let i = 0; i < 5; i++) k[i] /= sum;

    const tmp = new Float32Array(size * size);
    const out = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const row = y * size;
      for (let x = 0; x < size; x++) {
        let acc = 0;
        for (let dx = -2; dx <= 2; dx++) {
          acc += src[row + reflect101(x + dx, size)] * k[dx + 2];
        }
        tmp[row + x] = acc;
      }
    }
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let acc = 0;
        for (let dy = -2; dy <= 2; dy++) {
          acc += tmp[reflect101(y + dy, size) * size + x] * k[dy + 2];
        }
        out[y * size + x] = acc;
      }
    }
    return out;
  }

  function sobel3x3(src, size) {
    const gx = new Float32Array(size * size);
    const gy = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      const ym = reflect101(y - 1, size) * size;
      const y0 = y * size;
      const yp = reflect101(y + 1, size) * size;
      for (let x = 0; x < size; x++) {
        const xm = reflect101(x - 1, size);
        const xp = reflect101(x + 1, size);
        const tl = src[ym + xm], tc = src[ym + x], tr = src[ym + xp];
        const ml = src[y0 + xm],                   mr = src[y0 + xp];
        const bl = src[yp + xm], bc = src[yp + x], br = src[yp + xp];
        gx[y0 + x] = -tl + tr - 2 * ml + 2 * mr - bl + br;
        gy[y0 + x] = -tl - 2 * tc - tr + bl + 2 * bc + br;
      }
    }
    return { gx, gy };
  }

  function padZero(src, size, pad) {
    const outSize = size + 2 * pad;
    const out = new Float32Array(outSize * outSize);
    for (let y = 0; y < size; y++) {
      const srcOff = y * size;
      const dstOff = (y + pad) * outSize + pad;
      out.set(src.subarray(srcOff, srcOff + size), dstOff);
    }
    return out;
  }

  function prepareTemplates(mask) {
    const S = 48;
    const pad = 5;
    const maskF = new Float32Array(S * S);
    let maskSum = 0;
    for (let i = 0; i < S * S; i++) {
      maskF[i] = mask[i];
      maskSum += mask[i];
    }

    const f = gaussianBlur5x5(maskF, S, 1.0);
    const fg = gaussianBlur5x5(maskF, S, 1.2);
    const { gx, gy } = sobel3x3(fg, S);

    let gSq = 0;
    for (let i = 0; i < S * S; i++) gSq += gx[i] * gx[i] + gy[i] * gy[i];
    const gNorm = Math.sqrt(gSq) + 1e-6;
    const gxn = new Float32Array(S * S);
    const gyn = new Float32Array(S * S);
    for (let i = 0; i < S * S; i++) {
      gxn[i] = gx[i] / gNorm;
      gyn[i] = gy[i] / gNorm;
    }

    // Precompute zero-mean f and its L2 norm for fast TM_CCOEFF_NORMED
    let fMean = 0;
    for (let i = 0; i < S * S; i++) fMean += f[i];
    fMean /= S * S;
    const fZero = new Float32Array(S * S);
    let fZeroSq = 0;
    for (let i = 0; i < S * S; i++) {
      const v = f[i] - fMean;
      fZero[i] = v;
      fZeroSq += v * v;
    }

    return {
      f,
      fZero,
      fZeroSq,
      gxn,
      gyn,
      fp: padZero(f, S, pad),
      gxp: padZero(gxn, S, pad),
      gyp: padZero(gyn, S, pad),
      area: maskSum / (S * S),
    };
  }

  function maxTemplateSimilarity(t1, t2) {
    const S = 48;
    const P = 58; // 48 + 2*5
    const N = S * S;
    const { fp: fp1, gxp: gxp1, gyp: gyp1 } = t1;
    const { fZero: f2z, fZeroSq: f2zSq, gxn: gx2, gyn: gy2 } = t2;

    let best = 0.0;
    for (let dy = 0; dy <= 10; dy++) {
      for (let dx = 0; dx <= 10; dx++) {
        let sumP = 0;
        let sumPP = 0;
        let sumPT = 0;
        let gCorr = 0;

        for (let y = 0; y < S; y++) {
          const pRow = (y + dy) * P + dx;
          const tRow = y * S;
          for (let x = 0; x < S; x++) {
            const pv = fp1[pRow + x];
            sumP += pv;
            sumPP += pv * pv;
            sumPT += pv * f2z[tRow + x];
            gCorr += gxp1[pRow + x] * gx2[tRow + x] + gyp1[pRow + x] * gy2[tRow + x];
          }
        }

        const pVar = sumPP - (sumP * sumP) / N;
        const denom = Math.sqrt(Math.max(0, pVar * f2zSq));
        const rCc = denom > 1e-12 ? sumPT / denom : 0.0;
        const score = 0.6 * Math.max(0.0, rCc) + 0.4 * Math.max(0.0, gCorr);
        if (score > best) best = score;
      }
    }
    return best;
  }

  function bboxNormMask(mask) {
    const S = 48;
    let y0 = S, y1 = -1, x0 = S, x1 = -1;
    for (let y = 0; y < S; y++) {
      const row = y * S;
      for (let x = 0; x < S; x++) {
        if (mask[row + x]) {
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
        }
      }
    }
    if (y1 < y0 || x1 < x0) return { mask, aspect: 1.0 };
    const ch = y1 - y0 + 1;
    const cw = x1 - x0 + 1;
    const sc = Math.min(38.0 / cw, 38.0 / ch);
    const nw = Math.max(1, Math.round(cw * sc));
    const nh = Math.max(1, Math.round(ch * sc));
    const oy = Math.floor((S - nh) / 2);
    const ox = Math.floor((S - nw) / 2);
    const out = new Uint8Array(S * S);
    for (let dy = 0; dy < nh; dy++) {
      const sy = y0 + Math.min(ch - 1, Math.floor((dy + 0.5) / sc));
      for (let dx = 0; dx < nw; dx++) {
        const sx = x0 + Math.min(cw - 1, Math.floor((dx + 0.5) / sc));
        out[(oy + dy) * S + (ox + dx)] = mask[sy * S + sx];
      }
    }
    return { mask: out, aspect: cw / Math.max(1.0, ch) };
  }

  function prepareSoftTemplates(mask) {
    const S = 48;
    const pad = 5;
    const { mask: normMask, aspect } = bboxNormMask(mask);
    const maskF = new Float32Array(S * S);
    let maskSum = 0;
    for (let i = 0; i < S * S; i++) {
      maskF[i] = normMask[i];
      maskSum += normMask[i];
    }
    // Two passes of 5x5 sigma=1.4 approximates sigma=2.0 stroke-tolerant blur
    const f = gaussianBlur5x5(gaussianBlur5x5(maskF, S, 1.4), S, 1.4);
    const { gx, gy } = sobel3x3(f, S);
    let gSq = 0;
    for (let i = 0; i < S * S; i++) gSq += gx[i] * gx[i] + gy[i] * gy[i];
    const gNorm = Math.sqrt(gSq) + 1e-6;
    const gxn = new Float32Array(S * S);
    const gyn = new Float32Array(S * S);
    for (let i = 0; i < S * S; i++) {
      gxn[i] = gx[i] / gNorm;
      gyn[i] = gy[i] / gNorm;
    }
    let fMean = 0;
    for (let i = 0; i < S * S; i++) fMean += f[i];
    fMean /= S * S;
    const fZero = new Float32Array(S * S);
    let fZeroSq = 0;
    for (let i = 0; i < S * S; i++) {
      const v = f[i] - fMean;
      fZero[i] = v;
      fZeroSq += v * v;
    }
    return {
      f,
      fZero,
      fZeroSq,
      gxn,
      gyn,
      fp: padZero(f, S, pad),
      gxp: padZero(gxn, S, pad),
      gyp: padZero(gyn, S, pad),
      area: maskSum / (S * S),
      aspect,
    };
  }

  function cleanRow(row) {
    return {
      row_index: row.row_index,
      block_index: row.block_index,
      is_blended: !!row.is_blended,
      seq_url: row.seq_url,
      fabric_url: row.fabric_url,
      chart_url: row.chart_url,
      dmc_url: row.dmc_url,
    };
  }

  function clusterSymbolRows(mainRows) {
    const boxes = mainRows.map((row) => detectSquareBox(row.fabric_rgba));

    // Compute median square box size per source_id so merged pages of different resolutions normalize accurately
    const bySource = new Map();
    for (let idx = 0; idx < mainRows.length; idx++) {
      const sid = mainRows[idx].source_id || 0;
      if (!bySource.has(sid)) bySource.set(sid, []);
      bySource.get(sid).push(idx);
    }
    const sourceMedians = new Map();
    for (const [sid, idxs] of bySource.entries()) {
      const valid = idxs.map((i) => boxes[i]).filter((b) => b !== null);
      if (valid.length > 0) {
        sourceMedians.set(sid, [
          Math.round(median(valid.map((b) => b[1] - b[0]))),
          Math.round(median(valid.map((b) => b[3] - b[2]))),
        ]);
      } else {
        const sample = mainRows[idxs[0]].fabric_rgba;
        sourceMedians.set(sid, [
          Math.max(12, Math.round(sample.height * 0.72)),
          Math.max(12, Math.round(sample.width * 0.55)),
        ]);
      }
    }

    const feats = mainRows.map((row, idx) => {
      const [medH, medW] = sourceMedians.get(row.source_id || 0);
      const { kind, mask } = analyzeSymbolCell(row.fabric_rgba, boxes[idx], medH, medW);
      return { idx, kind, mask };
    });

    const symIndices = feats
      .filter((f) => f.kind === "symbol" && f.mask !== null)
      .map((f) => f.idx);
    const prepped = symIndices.map((idx) => prepareTemplates(feats[idx].mask));
    const nSyms = prepped.length;

    const simMat = new Float32Array(nSyms * nSyms);
    for (let i = 0; i < nSyms; i++) {
      simMat[i * nSyms + i] = 1.0;
      const a1 = prepped[i].area;
      for (let j = i + 1; j < nSyms; j++) {
        const a2 = prepped[j].area;
        if (Math.min(a1, a2) / Math.max(a1, a2, 1e-6) < 0.45) continue;
        const score = maxTemplateSimilarity(prepped[i], prepped[j]);
        simMat[i * nSyms + j] = score;
        simMat[j * nSyms + i] = score;
      }
    }

    const clusters = Array.from({ length: nSyms }, (_, i) => [i]);
    while (true) {
      let bestPair = null;
      let bestAvg = -1.0;
      for (let a = 0; a < clusters.length; a++) {
        const ca = clusters[a];
        for (let b = a + 1; b < clusters.length; b++) {
          const cb = clusters[b];
          let minVal = Infinity;
          let sumVal = 0;
          const cnt = ca.length * cb.length;
          for (let ia = 0; ia < ca.length; ia++) {
            const rowOff = ca[ia] * nSyms;
            for (let ib = 0; ib < cb.length; ib++) {
              const v = simMat[rowOff + cb[ib]];
              if (v < minVal) minVal = v;
              sumVal += v;
            }
          }
          if (minVal < 0.72) continue;
          const avgVal = sumVal / cnt;
          if (avgVal > bestAvg) {
            bestAvg = avgVal;
            bestPair = [a, b];
          }
        }
      }
      if (!bestPair || bestAvg < 0.76) break;
      const [a, b] = bestPair;
      clusters[a] = clusters[a].concat(clusters[b]).sort((x, y) => x - y);
      clusters.splice(b, 1);
    }

    const rawGroups = clusters.map((cluster) => ({
      members: cluster.map((i) => symIndices[i]).sort((x, y) => x - y),
      tag: "",
    }));

    const specialTags = [
      ["solid", "纯色方块"],
      ["diag_slash", "斜向二分 /"],
      ["diag_bslash", "斜向二分 \\"],
    ];
    for (const [kind, tag] of specialTags) {
      const members = feats
        .filter((f) => f.kind === kind)
        .map((f) => f.idx)
        .sort((x, y) => x - y);
      if (members.length > 0) rawGroups.push({ members, tag });
    }

    const multiGroups = [];
    const singleIndices = [];
    for (const { members, tag } of rawGroups) {
      if (members.length >= 2) multiGroups.push({ members, tag });
      else singleIndices.push(...members);
    }

    multiGroups.sort(
      (a, b) =>
        b.members.length - a.members.length ||
        mainRows[a.members[0]].row_index - mainRows[b.members[0]].row_index
    );
    singleIndices.sort((a, b) => mainRows[a].row_index - mainRows[b].row_index);

    const groupsOut = multiGroups.map(({ members, tag }, idx) => {
      const items = members.map((m) => cleanRow(mainRows[m]));
      return {
        group_id: `组 ${String(idx + 1).padStart(2, "0")}`,
        tag,
        count: items.length,
        items,
      };
    });

    const softCache = new Map();
    function getSoft(rowIdx) {
      if (!softCache.has(rowIdx)) {
        softCache.set(rowIdx, prepareSoftTemplates(feats[rowIdx].mask));
      }
      return softCache.get(rowIdx);
    }

    const singlesOut = singleIndices.map((idx) => {
      const item = cleanRow(mainRows[idx]);
      item.suggestion = null;
      const feat = feats[idx];
      if (feat.kind === "symbol" && feat.mask && multiGroups.length > 0) {
        const sSoft = getSoft(idx);
        const sSymPos = symIndices.indexOf(idx);
        let bestG = -1;
        let bestScore = 0.0;
        for (let gi = 0; gi < multiGroups.length; gi++) {
          const members = multiGroups[gi].members;
          if (!members.length || feats[members[0]].kind !== "symbol") continue;
          const sampleMembers = members.slice(0, 3);
          let grpBest = 0.0;
          for (const mIdx of sampleMembers) {
            let origScore = 0.0;
            const mSymPos = symIndices.indexOf(mIdx);
            if (sSymPos >= 0 && mSymPos >= 0) {
              origScore = simMat[sSymPos * nSyms + mSymPos];
            }
            const mSoft = getSoft(mIdx);
            let softScore = 0.0;
            const arRatio = Math.min(sSoft.aspect, mSoft.aspect) / Math.max(sSoft.aspect, mSoft.aspect, 1e-6);
            if (arRatio >= 0.65) {
              softScore = maxTemplateSimilarity(sSoft, mSoft);
            }
            const combined = Math.max(origScore, softScore);
            if (combined > grpBest) grpBest = combined;
          }
          if (grpBest > bestScore) {
            bestScore = grpBest;
            bestG = gi;
          }
        }
        if (bestG >= 0 && bestScore >= 0.68) {
          item.suggestion = {
            group_id: groupsOut[bestG].group_id,
            score: Math.round(bestScore * 100),
          };
        }
      }
      return item;
    });
    return { groups: groupsOut, singles: singlesOut };
  }

  global.StitchClusterer = { clusterSymbolRows };
})(window);
