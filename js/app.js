/**
 * Pure-frontend UI controller for Sitich-Symbol.
 * Preserves 100% of the original static/index.html interaction and preview rendering.
 */
(function () {
  "use strict";

  const dropzone = document.getElementById("dropzone");
  const fileInput = document.getElementById("fileInput");
  const pickBtn = document.getElementById("pickBtn");
  const autoMergeToggle = document.getElementById("autoMergeToggle");
  const mergeOptionLabel = document.getElementById("mergeOptionLabel");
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

  if (mergeOptionLabel) {
    mergeOptionLabel.addEventListener("click", (e) => e.stopPropagation());
  }

  async function analyzeFilesLocally(fileList) {
    busy = true;
    const files = Array.from(fileList);
    const shouldAutoMerge = !autoMergeToggle || autoMergeToggle.checked;
    const fileGroups = shouldAutoMerge
      ? window.StitchFileGrouper.groupFilesForMerge(files)
      : files.map((f) => ({ displayName: f.name || "图纸.png", isMerged: false, items: [{ file: f, filename: f.name || "图纸.png" }] }));

    loadingText.textContent = `正在全自动识别 ${files.length} 个文件（${fileGroups.length} 套图纸）并归类符号，请稍候...`;
    loadingBar.classList.add("active");
    workspace.classList.remove("active");

    const results = [];
    try {
      for (let gIdx = 0; gIdx < fileGroups.length; gIdx++) {
        const grp = fileGroups[gIdx];
        const displayName = grp.displayName;
        loadingText.textContent = `正在解析 (${gIdx + 1}/${fileGroups.length})：${displayName} ...`;
        await yieldFrame();

        try {
          const mergedMainRows = [];
          const mergedSubRows = [];
          const sourceLabels = [];
          let totalBlocks = 0;
          let firstHeaderUrls = null;
          let nextSourceId = 1;
          let mainCounter = 0;
          let subCounter = 0;
          let lastParseErr = null;

          for (const item of grp.items) {
            const pages = await window.StitchImageLoader.loadInputImages(item.file);
            for (const pageImg of pages) {
              const sid = nextSourceId++;
              try {
                const parsed = window.StitchParser.extractTableRows(pageImg);
                totalBlocks += parsed.block_count;
                if (!firstHeaderUrls && parsed.header_urls) {
                  firstHeaderUrls = parsed.header_urls;
                }
                for (const r of parsed.main_rows) {
                  mainCounter++;
                  mergedMainRows.push({
                    ...r,
                    source_id: sid,
                    row_index: mainCounter,
                  });
                }
                for (const sr of parsed.sub_rows) {
                  subCounter++;
                  mergedSubRows.push({
                    ...sr,
                    source_id: sid,
                    row_index: subCounter,
                  });
                }
                sourceLabels.push(pageImg.pageLabel || item.filename);
              } catch (pageErr) {
                lastParseErr = pageErr;
                // Multi-page PDF or multi-part group may contain cover/artwork pages; skip non-table pages if others succeed
                if (pages.length === 1 && grp.items.length === 1) {
                  throw pageErr;
                }
              }
            }
          }

          if (mergedMainRows.length === 0) {
            throw lastParseErr || new Error("未检测到有效的 4 列表格数据行。");
          }

          const clustered = window.StitchClusterer.clusterSymbolRows(mergedMainRows);
          const totalMain = mergedMainRows.length;
          const blendedCount = mergedMainRows.filter((r) => r.is_blended).length;

          results.push({
            file_idx: gIdx,
            ok: true,
            filename: displayName,
            source_files: sourceLabels,
            stats: {
              page_count: sourceLabels.length,
              block_count: totalBlocks,
              total_main: totalMain,
              blended_count: blendedCount,
              group_count: clustered.groups.length,
              grouped_items: totalMain - clustered.singles.length,
              single_count: clustered.singles.length,
              sub_count: mergedSubRows.length,
            },
            header_urls: firstHeaderUrls,
            groups: clustered.groups,
            singles: clustered.singles,
            sub_rows: mergedSubRows,
          });
        } catch (err) {
          results.push({
            file_idx: gIdx,
            ok: false,
            filename: displayName,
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
      const pagePrefix = f.ok && f.stats.page_count > 1 ? `合并${f.stats.page_count}页 · ` : "";
      const badge = f.ok ? `${pagePrefix}${f.stats.total_main}色 / ${f.stats.group_count}组` : "失败";
      btn.innerHTML = `<span>${escapeHtml(f.filename)}</span><span class="pill">${badge}</span>`;
      if (f.source_files && f.source_files.length > 1) {
        btn.title = `已合并：${f.source_files.join(" + ")}`;
      }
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
    const mergeTitle = file.source_files && file.source_files.length > 1 ? ` title="${escapeHtml(file.source_files.join(" + "))}"` : "";
    statsRow.innerHTML = `
      ${st.page_count > 1 ? `<div class="stat-chip"${mergeTitle}>合并页数：<b>${st.page_count}</b> 页</div>` : ""}
      <div class="stat-chip">识别分栏：<b>${st.block_count}</b> 栏</div>
      <div class="stat-chip">主表总数：<b>${st.total_main}</b> 色</div>
      ${st.blended_count > 0 ? `<div class="stat-chip">含合股：<b>${st.blended_count}</b> 色</div>` : ""}
      <div class="stat-chip">同形分组：<b>${st.group_count}</b> 组（共 <b>${st.grouped_items}</b> 色）</div>
      <div class="stat-chip">独立符号：<b>${st.single_count}</b> 色</div>
      ${st.sub_count > 0 ? `<div class="stat-chip">副表（勾边）：<b>${st.sub_count}</b> 行</div>` : ""}
    `;

    let html = "";
    const colLegend =
      activeLayout === "vertical4"
        ? "列序：序号 · 印布 · 图纸 · DMC"
        : activeLayout === "compact2"
        ? "行序：印布 · 序号"
        : "行序：印布 · 序号 · 图纸 · DMC";

    // 1. Groups section
    if (file.groups.length > 0) {
      html += `<div class="section-box">`;
      html += `<div class="section-header"><h2 class="section-title">同形状成组 · ${file.groups.length} 组</h2><span class="section-legend">${colLegend}</span></div>`;
      if (activeLayout === "vertical4") {
        html += `<div class="grid-vertical4">`;
        for (const g of file.groups) {
          html += renderVertical4Card(g.group_id, `${g.count} 色`, g.tag || "", g.items, { groupId: g.group_id });
        }
        html += `</div>`;
      } else {
        html += `<div class="grid-strips">`;
        const compact = activeLayout === "compact2";
        for (const g of file.groups) {
          html += renderStripCard(g.group_id, `${g.count} 色`, g.tag || "", g.items, compact, { groupId: g.group_id });
        }
        html += `</div>`;
      }
      html += `</div>`;
    }

    // 2. Singles section
    if (file.singles.length > 0) {
      const suggestCnt = file.singles.filter((it) => it.suggestion).length;
      const singleLegend =
        file.groups.length > 0
          ? `<span class="section-legend">${suggestCnt > 0 ? `发现 ${suggestCnt} 个疑似变体 · ` : ""}可手动选择目标组并合入</span>`
          : "";
      html += `<div class="section-box">`;
      html += `<div class="section-header"><h2 class="section-title">独立符号 · ${file.singles.length} 色</h2>${singleLegend}</div>`;
      if (activeLayout === "vertical4") {
        html += `<div class="grid-vertical4">`;
        const nCols = Math.min(4, Math.max(1, Math.ceil(file.singles.length / 8)));
        const chunkSz = Math.ceil(file.singles.length / nCols);
        for (let i = 0; i < file.singles.length; i += chunkSz) {
          const chunk = file.singles.slice(i, i + chunkSz);
          html += renderVertical4Card(`独立 ${i + 1}~${i + chunk.length}`, `${chunk.length} 色`, "", chunk, {
            isSingles: true,
            allGroups: file.groups,
          });
        }
        html += `</div>`;
      } else {
        html += `<div class="grid-strips">`;
        html += renderStripCard("独立符号汇总", `${file.singles.length} 色`, "", file.singles, activeLayout === "compact2", {
          isSingles: true,
          allGroups: file.groups,
        });
        html += `</div>`;
      }
      html += `</div>`;
    }

    // 3. Secondary sub-table section (e.g. 印布勾边)
    if (file.sub_rows.length > 0) {
      html += `<div class="section-box">`;
      html += `<div class="section-header"><h2 class="section-title">副表（印布勾边 / 空白印布）· ${file.sub_rows.length} 行</h2></div>`;
      html += `<div class="grid-vertical4">`;
      html += renderVertical4Card("副表", `${file.sub_rows.length} 行`, "", file.sub_rows);
      html += `</div></div>`;
    }

    previewArea.innerHTML = html;
  }

  previewArea.addEventListener("click", (e) => {
    const mergeBtn = e.target.closest(".suggest-merge-btn");
    if (mergeBtn) {
      const file = filesData[activeIdx];
      if (!file || !file.ok) return;
      const rowIndex = parseInt(mergeBtn.dataset.rowIndex, 10);
      const wrap = mergeBtn.closest(".merge-controls");
      const sel = wrap ? wrap.querySelector(".merge-group-select") : null;
      const targetGroupId = sel ? sel.value : mergeBtn.dataset.targetGroup;
      if (!targetGroupId) return;

      const sPos = file.singles.findIndex((it) => it.row_index === rowIndex);
      const targetGroup = file.groups.find((g) => g.group_id === targetGroupId);
      if (sPos < 0 || !targetGroup) return;

      const [moved] = file.singles.splice(sPos, 1);
      moved._manual_merged = true;
      moved._prev_suggestion = moved.suggestion || null;
      moved.suggestion = null;
      targetGroup.items.push(moved);
      targetGroup.items.sort((a, b) => a.row_index - b.row_index);
      targetGroup.count = targetGroup.items.length;

      file.stats.single_count = file.singles.length;
      file.stats.grouped_items = file.stats.total_main - file.singles.length;
      renderFileTabs();
      renderActiveFile();
      return;
    }

    const unmergeBtn = e.target.closest(".unmerge-btn");
    if (unmergeBtn) {
      const file = filesData[activeIdx];
      if (!file || !file.ok) return;
      const rowIndex = parseInt(unmergeBtn.dataset.unmergeRow, 10);
      const fromGroupId = unmergeBtn.dataset.fromGroup;
      const grp = file.groups.find((g) => g.group_id === fromGroupId);
      if (!grp) return;
      const mPos = grp.items.findIndex((it) => it.row_index === rowIndex);
      if (mPos < 0) return;

      const [restored] = grp.items.splice(mPos, 1);
      restored.suggestion = restored._prev_suggestion || null;
      delete restored._manual_merged;
      delete restored._prev_suggestion;
      grp.count = grp.items.length;

      file.singles.push(restored);
      file.singles.sort((a, b) => a.row_index - b.row_index);
      file.stats.single_count = file.singles.length;
      file.stats.grouped_items = file.stats.total_main - file.singles.length;
      renderFileTabs();
      renderActiveFile();
    }
  });

  function buildGroupSelectOptions(allGroups, suggestedGroupId) {
    let opts = suggestedGroupId ? "" : `<option value="">选组...</option>`;
    for (const g of allGroups) {
      const selected = g.group_id === suggestedGroupId ? " selected" : "";
      const tag = g.tag ? ` (${g.tag})` : "";
      opts += `<option value="${escapeHtml(g.group_id)}"${selected}>${escapeHtml(g.group_id)}${escapeHtml(tag)}</option>`;
    }
    return opts;
  }

  function renderVertical4Card(title, countLabel, tagText, items, opts = {}) {
    const isSingles = !!opts.isSingles;
    const allGroups = opts.allGroups || [];
    const groupId = opts.groupId || "";

    let tbody = `<tbody>`;
    for (const it of items) {
      const b = !!it.is_blended;
      const unmergeHtml =
        groupId && it._manual_merged
          ? `<button type="button" class="unmerge-btn" data-unmerge-row="${it.row_index}" data-from-group="${escapeHtml(groupId)}">撤回</button>`
          : "";
      tbody += `<tr class="${b ? "blended-row" : ""}">
        <td><img class="${b ? "tall" : ""}" src="${it.seq_url}" alt="序号" />${unmergeHtml}</td>
        <td>${b ? `<span class="blend-badge">合股</span>` : ""}<img class="sym-cell" src="${it.fabric_url}" alt="印布" /></td>
        <td><img class="sym-cell" src="${it.chart_url}" alt="图纸" /></td>
        <td><img class="${b ? "tall" : ""}" src="${it.dmc_url}" alt="DMC" /></td>
      </tr>`;
      if (isSingles && allGroups.length > 0) {
        const sug = it.suggestion;
        const hintHtml = sug
          ? `<span class="suggest-hint">疑似 ${escapeHtml(sug.group_id)}（${sug.score}%）</span>`
          : `<span>手动入组</span>`;
        tbody += `<tr class="suggest-row${sug ? " has-hint" : ""}"><td colspan="4">
          <div class="suggest-inner">
            ${hintHtml}
            <span class="merge-controls">
              <select class="merge-group-select" aria-label="选择目标分组">${buildGroupSelectOptions(allGroups, sug ? sug.group_id : "")}</select>
              <button type="button" class="suggest-merge-btn" data-row-index="${it.row_index}">合入</button>
            </span>
          </div>
        </td></tr>`;
      }
    }
    tbody += `</tbody>`;

    return `<div class="v4-card">
      <div class="v4-card-head">
        <div class="card-title-left">
          <span class="card-title-main">${escapeHtml(title)}</span>
          ${tagText ? `<span class="card-title-tag">· ${escapeHtml(tagText)}</span>` : ""}
        </div>
        <span class="card-count-pill">${escapeHtml(countLabel)}</span>
      </div>
      <table class="v4-table">${tbody}</table>
    </div>`;
  }

  function renderStripCard(title, countLabel, tagText, items, compact, opts = {}) {
    const isSingles = !!opts.isSingles;
    const allGroups = opts.allGroups || [];
    const groupId = opts.groupId || "";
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
        `<tr>${compact ? "" : `<th class="row-lbl">序号</th>`}` +
        chunk
          .map((it) => {
            const b = !!it.is_blended;
            const unmergeHtml =
              groupId && it._manual_merged
                ? `<button type="button" class="unmerge-btn" data-unmerge-row="${it.row_index}" data-from-group="${escapeHtml(groupId)}">撤回</button>`
                : "";
            return `<td class="${b ? "blended-cell" : ""}"><img class="txt${b ? " tall" : ""}" src="${it.seq_url}" alt="序号" />${unmergeHtml}</td>`;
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
          `<tr><th class="row-lbl">DMC</th>` +
          chunk
            .map((it) => {
              const b = !!it.is_blended;
              return `<td class="${b ? "blended-cell" : ""}"><img class="txt${b ? " tall" : ""}" src="${it.dmc_url}" alt="DMC" /></td>`;
            })
            .join("") +
          `</tr>`;
      }
      if (isSingles && allGroups.length > 0) {
        bodyHtml +=
          `<tr>${compact ? "" : `<th class="row-lbl">入组</th>`}` +
          chunk
            .map((it) => {
              const sug = it.suggestion;
              const bg = sug ? "background:#fffbeb;" : "background:#f8fafc;";
              const hint = sug ? `<div class="suggest-hint" style="font-size:10px;margin-bottom:2px;">疑似${escapeHtml(sug.group_id)}(${sug.score}%)</div>` : "";
              return `<td style="${bg}padding:3px 2px;" class="${sug ? "has-hint" : ""}">
                ${hint}
                <span class="merge-controls" style="flex-direction:column;gap:2px;">
                  <select class="merge-group-select" style="max-width:64px;height:20px;font-size:10px;">${buildGroupSelectOptions(allGroups, sug ? sug.group_id : "")}</select>
                  <button type="button" class="suggest-merge-btn" style="height:20px;padding:1px 6px;font-size:10px;" data-row-index="${it.row_index}">合入</button>
                </span>
              </td>`;
            })
            .join("") +
          `</tr>`;
      }
      bodyHtml += `</tbody></table>`;
    }
    return `<div class="strip-card">
      <div class="strip-card-head">
        <div class="card-title-left">
          <span class="card-title-main">${escapeHtml(title)}</span>
          ${tagText ? `<span class="card-title-tag">· ${escapeHtml(tagText)}</span>` : ""}
        </div>
        <span class="card-count-pill">${escapeHtml(countLabel)}</span>
      </div>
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
