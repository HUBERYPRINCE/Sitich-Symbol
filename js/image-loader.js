/**
 * Client-side image & PDF loader.
 * Mirrors load_input_image() from python-version/core/parser.py.
 * Returns { width, height, data } where data is RGBA Uint8ClampedArray.
 */
(function (global) {
  "use strict";

  function getFileExt(filename) {
    if (!filename || !filename.includes(".")) return "";
    return "." + filename.split(".").pop().toLowerCase();
  }

  async function loadPdfAllPages(arrayBuffer, filename, maxPages = 20) {
    const pdfjsLib = global.pdfjsLib;
    if (!pdfjsLib) {
      throw new Error("PDF 解析库 (pdf.js) 尚未加载，请检查网络连接后刷新页面。");
    }
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
    const doc = await loadingTask.promise;
    try {
      if (!doc || doc.numPages === 0) {
        throw new Error(`PDF 文件不包含任何页面: ${filename}`);
      }
      const total = Math.min(doc.numPages, maxPages);
      const pagesOut = [];
      for (let pageNo = 1; pageNo <= total; pageNo++) {
        const page = await doc.getPage(pageNo);
        const baseViewport = page.getViewport({ scale: 1.0 });
        const maxDim = Math.max(baseViewport.width, baseViewport.height, 1.0);
        let zoom = Math.min(300.0 / 72.0, 4800.0 / maxDim);
        zoom = Math.max(zoom, 2.0);
        const viewport = page.getViewport({ scale: zoom });

        const width = Math.max(1, Math.round(viewport.width));
        const height = Math.max(1, Math.round(viewport.height));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);

        await page.render({ canvasContext: ctx, viewport }).promise;
        const imageData = ctx.getImageData(0, 0, width, height);
        canvas.width = 0;
        canvas.height = 0;
        pagesOut.push({
          width: imageData.width,
          height: imageData.height,
          data: imageData.data,
          pageLabel: doc.numPages > 1 ? `${filename}#P${pageNo}` : filename,
        });
      }
      return pagesOut;
    } finally {
      await doc.destroy();
    }
  }

  function loadTiff(arrayBuffer, filename) {
    const UTIF = global.UTIF;
    if (!UTIF) {
      throw new Error("TIFF 解析库 (UTIF.js) 尚未加载，请检查网络连接后刷新页面。");
    }
    const ifds = UTIF.decode(arrayBuffer);
    if (!ifds || ifds.length === 0) {
      throw new Error(`无法解码 TIFF 文件: ${filename}`);
    }
    UTIF.decodeImage(arrayBuffer, ifds[0]);
    const rgba = UTIF.toRGBA8(ifds[0]);
    const width = ifds[0].width;
    const height = ifds[0].height;
    if (!width || !height) {
      throw new Error(`TIFF 文件尺寸无效: ${filename}`);
    }
    // Composite against white background in case TIFF has transparency
    const out = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < out.length; i += 4) {
      const a = rgba[i + 3] / 255;
      out[i] = Math.round(rgba[i] * a + 255 * (1 - a));
      out[i + 1] = Math.round(rgba[i + 1] * a + 255 * (1 - a));
      out[i + 2] = Math.round(rgba[i + 2] * a + 255 * (1 - a));
      out[i + 3] = 255;
    }
    return { width, height, data: out };
  }

  async function loadRasterImage(file, filename) {
    let source = null;
    let closeBitmap = false;
    let objectUrl = null;
    try {
      if (typeof createImageBitmap === "function") {
        source = await createImageBitmap(file);
        closeBitmap = true;
      } else {
        objectUrl = URL.createObjectURL(file);
        source = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error(`无法解码图像文件: ${filename}`));
          img.src = objectUrl;
        });
      }
      const width = source.width;
      const height = source.height;
      if (!width || !height) {
        throw new Error(`图像尺寸无效: ${filename}`);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(source, 0, 0);
      const imageData = ctx.getImageData(0, 0, width, height);
      canvas.width = 0;
      canvas.height = 0;
      return { width: imageData.width, height: imageData.height, data: imageData.data };
    } finally {
      if (closeBitmap && source && typeof source.close === "function") {
        source.close();
      }
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    }
  }

  async function loadInputImages(file) {
    const filename = file.name || "图纸.png";
    if (!file.size) {
      throw new Error("上传的文件为空");
    }
    const ext = getFileExt(filename);
    if (ext === ".pdf") {
      const buf = await file.arrayBuffer();
      return loadPdfAllPages(buf, filename);
    }
    if (ext === ".tif" || ext === ".tiff") {
      const buf = await file.arrayBuffer();
      const img = loadTiff(buf, filename);
      return [{ ...img, pageLabel: filename }];
    }
    const img = await loadRasterImage(file, filename);
    return [{ ...img, pageLabel: filename }];
  }

  async function loadInputImage(file) {
    const imgs = await loadInputImages(file);
    return imgs[0];
  }

  global.StitchImageLoader = { loadInputImage, loadInputImages };
})(window);
