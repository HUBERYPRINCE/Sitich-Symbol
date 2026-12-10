/**
 * Pure-frontend UI controller for Sitich-Symbol.
 * Preserves 100% of the original static/index.html interaction and preview rendering.
 */
(function () {
  "use strict";

  const dropzone = document.getElementById("dropzone");
  const fileInput = document.getElementById("fileInput");
  const pickBtn = document.getElementById("pickBtn");
  const loadingBar = document.getElementById("loadingBar");
  const loadingText = document.getElementById("loadingText");
  const workspace = document.getElementById("workspace");
  const fileTabs = document.getElementById("fileTabs");
  const statsRow = document.getElementById("statsRow");
  const layoutSwitch = document.getElementById("layoutSwitch");
  const orientationSwitch = document.getElementById("orientationSwitch");
  const pageModeSwitch = document.getElementById("pageModeSwitch");
  const exportPngBtn = document.getElementById("exportPngBtn");
  const exportPdfBtn = document.getElementById("exportPdfBtn");
  const batchPngBtn = document.getElementById("batchPngBtn");
  const batchPdfBtn = document.getElementById("batchPdfBtn");
  const previewArea = document.getElementById("previewArea");

  let filesData = [];
  let activeIdx = 0;
  let activeLayout = "vertical4";
  let activeOrientation = "portrait";
  let activePageMode = "single";
  let busy = false;

  function yieldFrame() {
    return new Promise((resolve) => setTimeout(resolve, 16));
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function setExportButtonsDisabled(disabled) {
    const curOk = filesData[activeIdx] && filesData[activeIdx].ok;
    exportPngBtn.disabled = disabled || !curOk;
    exportPdfBtn.disabled = disabled || !curOk;
    batchPngBtn.disabled = disabled;
    batchPdfBtn.disabled = disabled;
  }

  pickBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!busy) fileInput.click();
  });
  dropzone.addEventListener("click", () => {
    if (!busy) fileInput.click();
  });
  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("dragover");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("dragover");
    if (!busy && e.dataTransfer.files && e.dataTransfer.files.length) {
      analyzeFilesLocally(e.dataTransfer.files);
    }
  });
  fileInput.addEventListener("change", () => {
    if (!busy && fileInput.files && fileInput.files.length) {
      analyzeFilesLocally(fileInput.files);
      fileInput.value = "";
    }
  });

  layoutSwitch.addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    activeLayout = btn.dataset.layout;
    for (const el of layoutSwitch.querySelectorAll(".seg-btn")) {
      el.classList.toggle("active", el === btn);
    }
    renderActiveFile();
  });

  orientationSwitch.addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    activeOrientation = btn.dataset.orientation;
    for (const el of orientationSwitch.querySelectorAll(".seg-btn")) {
      el.classList.toggle("active", el === btn);
    }
  });

  pageModeSwitch.addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    activePageMode = btn.dataset.pagemode;
    for (const el of pageModeSwitch.querySelectorAll(".seg-btn")) {
      el.classList.toggle("active", el === btn);
    }
  });

  async function runExport(taskLabel, fn) {
    if (busy) return;
    busy = true;
    setExportButtonsDisabled(true);
    loadingText.textContent = taskLabel;
    loadingBar.classList.add("active");
    try {
      await yieldFrame();
      await fn();
    } catch (err) {
      alert("导出出错：" + (err && err.message ? err.message : String(err)));
    } finally {
      busy = false;
      loadingBar.classList.remove("active");
      setExportButtonsDisabled(false);
    }
  }

  exportPngBtn.addEventListener("click", () => {
    const rec = filesData[activeIdx];
    if (!rec || !rec.ok) return;
    const opts = { layout: activeLayout, orientation: activeOrientation, pageMode: activePageMode };
    const suffix = window.StitchExporter.buildExportSuffix(opts.layout, opts.orientation, opts.pageMode);
    const stem = window.StitchExporter.getStem(rec.filename);
    runExport("正在本地渲染 300 DPI 高清 PNG，请稍候...", async () => {
      const blob = await window.StitchExporter.renderPngBlob(rec, opts);
      triggerDownload(blob, `${stem}_印布符号归类_${suffix}.png`);
    });
  });

  exportPdfBtn.addEventListener("click", () => {
    const rec = filesData[activeIdx];
    if (!rec || !rec.ok) return;
    const opts = { layout: activeLayout, orientation: activeOrientation, pageMode: activePageMode };
    const suffix = window.StitchExporter.buildExportSuffix(opts.layout, opts.orientation, opts.pageMode);
    const stem = window.StitchExporter.getStem(rec.filename);
    runExport("正在本地生成 300 DPI 可打印 A4 PDF，请稍候...", async () => {
      const blob = await window.StitchExporter.renderPdfBlob(rec, opts);
      triggerDownload(blob, `${stem}_印布符号归类_${suffix}.pdf`);
    });
  });

  batchPngBtn.addEventListener("click", () => {
    const okRecords = filesData.filter((f) => f.ok);
    if (!okRecords.length) return;
    const opts = { fmt: "png", layout: activeLayout, orientation: activeOrientation, pageMode: activePageMode };
    const suffix = window.StitchExporter.buildExportSuffix(opts.layout, opts.orientation, opts.pageMode);
    runExport(`正在批量生成 ${okRecords.length} 个高清 PNG 并打包 ZIP...`, async () => {
      const blob = await window.StitchExporter.renderBatchZipBlob(okRecords, opts, (cur, total, name) => {
        loadingText.textContent = `正在渲染 PNG (${cur}/${total})：${name}`;
      });
      triggerDownload(blob, `批量印布符号归类_${suffix}_PNG.zip`);
    });
  });

  batchPdfBtn.addEventListener("click", () => {
    const okRecords = filesData.filter((f) => f.ok);
    if (!okRecords.length) return;
    const opts = { fmt: "pdf", layout: activeLayout, orientation: activeOrientation, pageMode: activePageMode };
    const suffix = window.StitchExporter.buildExportSuffix(opts.layout, opts.orientation, opts.pageMode);
    runExport(`正在批量生成 ${okRecords.length} 个 A4 PDF 并打包 ZIP...`, async () => {
      const blob = await window.StitchExporter.renderBatchZipBlob(okRecords, opts, (cur, total, name) => {
        loadingText.textContent = `正在生成 PDF (${cur}/${total})：${name}`;
      });
      triggerDownload(blob, `批量印布符号归类_${suffix}_PDF.zip`);
    });
  });

  async function analyzeFilesLocally(fileList) {
    busy = true;
    const files = Array.from(fileList);
    loadingText.textContent = `正在全自动识别 ${files.length} 个图纸文件并归类符号，请稍候...`;
    loadingBar.classList.add("active");
    workspace.classList.remove("active");

    const results = [];
    try {
      for (let idx = 0; idx < files.length; idx++) {
        const file = files[idx];
        const filename = file.name || `图纸_${idx + 1}.png`;
        loadingText.textContent = `正在解析 (${idx + 1}/${files.length})：${filename} ...`;
        await yieldFrame();

        try {
          const img = await window.StitchImageLoader.loadInputImage(file);
          const parsed = window.StitchParser.extractTableRows(img);
          const clustered = window.StitchClusterer.clusterSymbolRows(parsed.main_rows);

          const totalMain = parsed.main_rows.length;
          const blendedCount = parsed.main_rows.filter((r) => r.is_blended).length;

          results.push({
            file_idx: idx,
            ok: true,
            filename,
            stats: {
              block_count: parsed.block_count,
              total_main: totalMain,
              blended_count: blendedCount,
              group_count: clustered.groups.length,
              grouped_items: totalMain - clustered.singles.length,
              single_count: clustered.singles.length,
              sub_count: parsed.sub_rows.length,
            },
            header_urls: parsed.header_urls,
            groups: clustered.groups,
            singles: clustered.singles,
            sub_rows: parsed.sub_rows,
          });
        } catch (err) {
          results.push({
            file_idx: idx,
            ok: false,
            filename,
            error: err && err.message ? err.message : String(err),
          });
        }
      }

      filesData = results;
      const firstOk = filesData.findIndex((f) => f.ok);
      activeIdx = firstOk >= 0 ? firstOk : 0;
      renderFileTabs();
      renderActiveFile();
      workspace.classList.add("active");
    } catch (err) {
      alert("处理出错：" + (err && err.message ? err.message : String(err)));
    } finally {
      busy = false;
      loadingBar.classList.remove("active");
      setExportButtonsDisabled(false);
    }
  }

  function renderFileTabs() {
    fileTabs.innerHTML = "";
    const okCount = filesData.filter((f) => f.ok).length;
    batchPngBtn.style.display = okCount >= 2 ? "inline-flex" : "none";
    batchPdfBtn.style.display = okCount >= 2 ? "inline-flex" : "none";

    if (filesData.length <= 1) return;
    filesData.forEach((f, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "file-tab" + (idx === activeIdx ? " active" : "") + (!f.ok ? " error" : "");
      const badge = f.ok ? `${f.stats.total_main}色 / ${f.stats.group_count}组` : "失败";
      btn.innerHTML = `<span>${escapeHtml(f.filename)}</span><span class="pill">${badge}</span>`;
      btn.addEventListener("click", () => {
        activeIdx = idx;
        renderFileTabs();
        renderActiveFile();
      });
      fileTabs.appendChild(btn);
    });
  }

  function renderActiveFile() {
    const file = filesData[activeIdx];
    if (!file) return;

    exportPngBtn.disabled = !file.ok;
    exportPdfBtn.disabled = !file.ok;

    if (!file.ok) {
      statsRow.innerHTML = `<div class="stat-chip"><b>${escapeHtml(file.filename)}</b></div>`;
      previewArea.innerHTML = `<div class="error-banner">解析失败：${escapeHtml(file.error || "未知错误")}</div>`;
      return;
    }

    const st = file.stats;
    statsRow.innerHTML = `
      <div class="stat-chip">识别分栏：<b>${st.block_count}</b> 栏</div>
      <div class="stat-chip">主表总数：<b>${st.total_main}</b> 色</div>
      ${st.blended_count > 0 ? `<div class="stat-chip">含合股：<b>${st.blended_count}</b> 色</div>` : ""}
      <div class="stat-chip">同形分组：<b>${st.group_count}</b> 组（共 <b>${st.grouped_items}</b> 色）</div>
      <div class="stat-chip">独立符号：<b>${st.single_count}</b> 色</div>
      ${st.sub_count > 0 ? `<div class="stat-chip">副表（勾边）：<b>${st.sub_count}</b> 行</div>` : ""}
    `;

    let html = "";

    // 1. Groups section
    if (file.groups.length > 0) {
      html += `<div class="section-box">`;
      html += `<h2 class="section-title"><span class="section-bar"></span>同形状成组区（共 ${file.groups.length} 组）</h2>`;
      if (activeLayout === "vertical4") {
        html += `<div class="grid-vertical4">`;
        for (const g of file.groups) {
          const tag = g.tag ? ` · ${escapeHtml(g.tag)}` : "";
          html += renderVertical4Card(`${g.group_id}（${g.count}色${tag}）`, g.items, file.header_urls, "");
        }
        html += `</div>`;
      } else {
        html += `<div class="grid-strips">`;
        const compact = activeLayout === "compact2";
        for (const g of file.groups) {
          const tag = g.tag ? ` · ${escapeHtml(g.tag)}` : "";
          html += renderStripCard(`${g.group_id}（${g.count}色${tag}）`, g.items, compact, "");
        }
        html += `</div>`;
      }
      html += `</div>`;
    }

    // 2. Singles section
    if (file.singles.length > 0) {
      html += `<div class="section-box">`;
      html += `<h2 class="section-title"><span class="section-bar slate"></span>独立符号区（仅出现 1 次，共 ${file.singles.length} 色）</h2>`;
      if (activeLayout === "vertical4") {
        html += `<div class="grid-vertical4">`;
        const nCols = Math.min(4, Math.max(1, Math.ceil(file.singles.length / 8)));
        const chunkSz = Math.ceil(file.singles.length / nCols);
        for (let i = 0; i < file.singles.length; i += chunkSz) {
          const chunk = file.singles.slice(i, i + chunkSz);
          html += renderVertical4Card(`独立符号 ${i + 1}~${i + chunk.length}`, chunk, file.header_urls, "slate");
        }
        html += `</div>`;
      } else {
        html += `<div class="grid-strips">`;
        html += renderStripCard(`独立符号汇总（共 ${file.singles.length} 色）`, file.singles, activeLayout === "compact2", "slate");
        html += `</div>`;
      }
      html += `</div>`;
    }

    // 3. Secondary sub-table section (e.g. 印布勾边)
    if (file.sub_rows.length > 0) {
      html += `<div class="section-box">`;
      html += `<h2 class="section-title"><span class="section-bar teal"></span>副表区（印布勾边 / 空白印布，共 ${file.sub_rows.length} 行）</h2>`;
      html += `<div class="grid-vertical4">`;
      html += renderVertical4Card(`副表（${file.sub_rows.length} 行）`, file.sub_rows, null, "teal");
      html += `</div></div>`;
    }

    previewArea.innerHTML = html;
  }

  function renderVertical4Card(title, items, headerUrls, headVariant) {
    const hClass = headVariant ? ` ${headVariant}` : "";
    let thead = `<thead><tr>`;
    if (headerUrls) {
      thead += `<th><img src="${headerUrls.seq_url}" alt="序号" /></th>`;
      thead += `<th><img src="${headerUrls.fabric_url}" alt="印布全针" /></th>`;
      thead += `<th><img src="${headerUrls.chart_url}" alt="图纸全针" /></th>`;
      thead += `<th><img src="${headerUrls.dmc_url}" alt="DMC" /></th>`;
    } else {
      thead += `<th>序号</th><th>印布全针</th><th>图纸全针</th><th>DMC</th>`;
    }
    thead += `</tr></thead>`;

    let tbody = `<tbody>`;
    for (const it of items) {
      const b = !!it.is_blended;
      tbody += `<tr class="${b ? "blended-row" : ""}">
        <td><img class="${b ? "tall" : ""}" src="${it.seq_url}" alt="序号" /></td>
        <td>${b ? `<span class="blend-badge">合股</span>` : ""}<img class="${b ? "sym-tall" : ""}" src="${it.fabric_url}" alt="印布" /></td>
        <td><img class="${b ? "sym-tall" : ""}" src="${it.chart_url}" alt="图纸" /></td>
        <td><img class="${b ? "tall" : ""}" src="${it.dmc_url}" alt="DMC" /></td>
      </tr>`;
    }
    tbody += `</tbody>`;

    return `<div class="v4-card">
      <div class="v4-card-head${hClass}"><span>${escapeHtml(title)}</span></div>
      <table class="v4-table">${thead}${tbody}</table>
    </div>`;
  }

  function renderStripCard(title, items, compact, headVariant) {
    const hClass = headVariant ? ` ${headVariant}` : "";
    const maxCols = 16;
    let bodyHtml = "";
    for (let start = 0; start < items.length; start += maxCols) {
      const chunk = items.slice(start, start + maxCols);
      bodyHtml += `<table class="strip-table"><tbody>`;
      bodyHtml +=
        `<tr>${compact ? "" : `<th class="row-lbl">印布</th>`}` +
        chunk
          .map((it) => {
            const b = !!it.is_blended;
            return `<td class="${b ? "blended-cell" : ""}">${b ? `<span class="blend-badge">合股</span>` : ""}<img class="sym" src="${it.fabric_url}" alt="印布" /></td>`;
          })
          .join("") +
        `</tr>`;
      bodyHtml +=
        `<tr class="sub-band">${compact ? "" : `<th class="row-lbl">序号</th>`}` +
        chunk
          .map((it) => {
            const b = !!it.is_blended;
            return `<td class="${b ? "blended-cell" : ""}"><img class="txt${b ? " tall" : ""}" src="${it.seq_url}" alt="序号" /></td>`;
          })
          .join("") +
        `</tr>`;
      if (!compact) {
        bodyHtml +=
          `<tr><th class="row-lbl">图纸</th>` +
          chunk
            .map((it) => `<td class="${it.is_blended ? "blended-cell" : ""}"><img class="sym" src="${it.chart_url}" alt="图纸" /></td>`)
            .join("") +
          `</tr>`;
        bodyHtml +=
          `<tr class="sub-band"><th class="row-lbl">DMC</th>` +
          chunk
            .map((it) => {
              const b = !!it.is_blended;
              return `<td class="${b ? "blended-cell" : ""}"><img class="txt${b ? " tall" : ""}" src="${it.dmc_url}" alt="DMC" /></td>`;
            })
            .join("") +
          `</tr>`;
      }
      bodyHtml += `</tbody></table>`;
    }
    return `<div class="strip-card">
      <div class="strip-card-head${hClass}">${escapeHtml(title)}</div>
      <div class="strip-scroll">${bodyHtml}</div>
    </div>`;
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[ch]);
  }
})();
