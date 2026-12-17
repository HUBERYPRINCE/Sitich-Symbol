"""Local FastAPI server for cross-stitch printed-fabric symbol grouping."""

from __future__ import annotations

import base64
import io
import os
import threading
import urllib.parse
import uuid
import zipfile
from collections import OrderedDict
from typing import Dict, List

import uvicorn
from fastapi import Body, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import HTMLResponse, JSONResponse, Response

from core.clusterer import cluster_symbol_rows
from core.exporter import (
    LAYOUT_LABELS,
    ORIENTATION_LABELS,
    PAGE_MODE_LABELS,
    render_pdf_bytes,
    render_png_bytes,
)
from core.grouper import group_files_for_merge
from core.parser import extract_table_rows, load_input_images

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
INDEX_HTML_PATH = os.path.join(BASE_DIR, "static", "index.html")
MAX_CACHED_JOBS = 20

app = FastAPI(title="印布全针符号自动归类工具")

_JOB_LOCK = threading.Lock()
_JOB_STORE: "OrderedDict[str, List[Dict[str, object]]]" = OrderedDict()


def _b64_png(png_bytes: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii")


def _serialize_item_for_ui(item: Dict[str, object]) -> Dict[str, object]:
    return {
        "row_index": item["row_index"],
        "block_index": item["block_index"],
        "is_blended": bool(item.get("is_blended", False)),
        "suggestion": item.get("suggestion"),
        "seq_url": _b64_png(item["seq_png"]),
        "fabric_url": _b64_png(item["fabric_png"]),
        "chart_url": _b64_png(item["chart_png"]),
        "dmc_url": _b64_png(item["dmc_png"]),
    }


def _store_job(job_id: str, records: List[Dict[str, object]]) -> None:
    with _JOB_LOCK:
        _JOB_STORE[job_id] = records
        _JOB_STORE.move_to_end(job_id)
        while len(_JOB_STORE) > MAX_CACHED_JOBS:
            _JOB_STORE.popitem(last=False)


def _get_job_record(job_id: str, file_idx: int) -> Dict[str, object]:
    with _JOB_LOCK:
        records = _JOB_STORE.get(job_id)
    if records is None:
        raise HTTPException(status_code=404, detail="分析会话已过期或不存在，请重新上传图纸。")
    if file_idx < 0 or file_idx >= len(records):
        raise HTTPException(status_code=404, detail="指定的文件序号不存在。")
    rec = records[file_idx]
    if not rec.get("ok"):
        raise HTTPException(status_code=400, detail=str(rec.get("error") or "该文件未能成功解析"))
    return rec


def _attachment_headers(filename: str) -> Dict[str, str]:
    quoted = urllib.parse.quote(filename, safe="")
    return {"Content-Disposition": f"attachment; filename*=UTF-8''{quoted}"}


@app.get("/", response_class=HTMLResponse)
def index() -> HTMLResponse:
    with open(INDEX_HTML_PATH, "r", encoding="utf-8") as f:
        return HTMLResponse(f.read())


@app.post("/api/analyze")
async def analyze_files(
    files: List[UploadFile] = File(...),
    auto_merge: bool = Form(True),
) -> JSONResponse:
    if not files:
        raise HTTPException(status_code=400, detail="请至少上传一个图纸文件。")

    job_id = uuid.uuid4().hex[:12]
    stored_records: List[Dict[str, object]] = []
    ui_files: List[Dict[str, object]] = []

    raw_uploads: List[Dict[str, object]] = []
    for idx, upload in enumerate(files):
        filename = os.path.basename(upload.filename or f"图纸_{idx + 1}.png")
        raw_bytes = await upload.read()
        raw_uploads.append({"filename": filename, "bytes": raw_bytes})

    if auto_merge:
        file_groups = group_files_for_merge(raw_uploads)
    else:
        file_groups = [
            {"display_name": u["filename"], "is_merged": False, "items": [{"file": u, "filename": u["filename"]}]}
            for u in raw_uploads
        ]

    for g_idx, grp in enumerate(file_groups):
        display_name = str(grp["display_name"])
        try:
            merged_main_rows: List[Dict[str, object]] = []
            merged_sub_rows: List[Dict[str, object]] = []
            source_labels: List[str] = []
            total_blocks = 0
            first_header_imgs = None
            next_source_id = 1
            main_counter = 0
            sub_counter = 0
            last_parse_err: Exception | None = None

            for item in grp["items"]:
                u = item["file"]
                fname = str(item["filename"])
                raw_bytes = u["bytes"]
                if not raw_bytes:
                    raise ValueError(f"上传的文件为空: {fname}")

                pages = load_input_images(raw_bytes, fname)
                for page_bgr, page_label in pages:
                    sid = next_source_id
                    next_source_id += 1
                    try:
                        parsed = extract_table_rows(page_bgr)
                        total_blocks += int(parsed["block_count"])
                        if first_header_imgs is None and parsed["header_imgs"] is not None:
                            first_header_imgs = parsed["header_imgs"]
                        for r in parsed["main_rows"]:
                            main_counter += 1
                            merged_main_rows.append(
                                {
                                    **r,
                                    "source_id": sid,
                                    "row_index": main_counter,
                                }
                            )
                        for sr in parsed["sub_rows"]:
                            sub_counter += 1
                            merged_sub_rows.append(
                                {
                                    **sr,
                                    "source_id": sid,
                                    "row_index": sub_counter,
                                }
                            )
                        source_labels.append(page_label)
                    except Exception as page_err:
                        last_parse_err = page_err
                        if len(pages) == 1 and len(grp["items"]) == 1:
                            raise

            if not merged_main_rows:
                if last_parse_err is not None:
                    raise last_parse_err
                raise ValueError("未检测到有效的 4 列表格数据行。")

            clustered = cluster_symbol_rows(merged_main_rows)

            rec = {
                "ok": True,
                "filename": display_name,
                "page_count": len(source_labels),
                "source_files": source_labels,
                "block_count": total_blocks,
                "header_imgs": first_header_imgs,
                "groups": clustered["groups"],
                "singles": clustered["singles"],
                "sub_rows": merged_sub_rows,
            }
            stored_records.append(rec)

            header_urls = None
            if first_header_imgs:
                header_urls = {
                    "seq_url": _b64_png(first_header_imgs["seq_png"]),
                    "fabric_url": _b64_png(first_header_imgs["fabric_png"]),
                    "chart_url": _b64_png(first_header_imgs["chart_png"]),
                    "dmc_url": _b64_png(first_header_imgs["dmc_png"]),
                }

            total_main = len(merged_main_rows)
            blended_count = sum(1 for r in merged_main_rows if r.get("is_blended"))
            ui_files.append(
                {
                    "file_idx": g_idx,
                    "ok": True,
                    "filename": display_name,
                    "source_files": source_labels,
                    "stats": {
                        "page_count": len(source_labels),
                        "block_count": total_blocks,
                        "total_main": total_main,
                        "blended_count": blended_count,
                        "group_count": len(clustered["groups"]),
                        "grouped_items": total_main - len(clustered["singles"]),
                        "single_count": len(clustered["singles"]),
                        "sub_count": len(merged_sub_rows),
                    },
                    "header_urls": header_urls,
                    "groups": [
                        {
                            "group_id": g["group_id"],
                            "tag": g["tag"],
                            "count": g["count"],
                            "items": [_serialize_item_for_ui(it) for it in g["items"]],
                        }
                        for g in clustered["groups"]
                    ],
                    "singles": [_serialize_item_for_ui(it) for it in clustered["singles"]],
                    "sub_rows": [_serialize_item_for_ui(it) for it in merged_sub_rows],
                }
            )
        except Exception as exc:
            err_msg = str(exc)
            stored_records.append({"ok": False, "filename": display_name, "error": err_msg})
            ui_files.append(
                {
                    "file_idx": g_idx,
                    "ok": False,
                    "filename": display_name,
                    "error": err_msg,
                }
            )

    _store_job(job_id, stored_records)
    return JSONResponse({"job_id": job_id, "files": ui_files})


@app.post("/api/merge-singleton/{job_id}/{file_idx}")
def merge_singleton(
    job_id: str,
    file_idx: int,
    payload: Dict[str, object] = Body(...),
) -> JSONResponse:
    row_index = payload.get("row_index")
    target_group_id = payload.get("target_group_id")
    if row_index is None or not target_group_id:
        raise HTTPException(status_code=400, detail="缺少 row_index 或 target_group_id 参数。")
    try:
        row_index_int = int(row_index)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="row_index 必须是整数。")

    with _JOB_LOCK:
        records = _JOB_STORE.get(job_id)
        if records is None:
            raise HTTPException(status_code=404, detail="分析会话已过期或不存在，请重新上传图纸。")
        if file_idx < 0 or file_idx >= len(records):
            raise HTTPException(status_code=404, detail="指定的文件序号不存在。")
        rec = records[file_idx]
        if not rec.get("ok"):
            raise HTTPException(status_code=400, detail=str(rec.get("error") or "该文件未能成功解析"))

        singles: List[Dict[str, object]] = rec["singles"]
        groups: List[Dict[str, object]] = rec["groups"]
        s_idx = next((i for i, it in enumerate(singles) if int(it["row_index"]) == row_index_int), -1)
        if s_idx < 0:
            raise HTTPException(status_code=404, detail="未在独立符号区找到该条目。")
        target_grp = next((g for g in groups if g["group_id"] == str(target_group_id)), None)
        if target_grp is None:
            raise HTTPException(status_code=404, detail="目标分组不存在。")

        moved = singles.pop(s_idx)
        moved["_prev_suggestion"] = moved.get("suggestion")
        moved["suggestion"] = None
        target_grp["items"].append(moved)
        target_grp["items"].sort(key=lambda it: int(it["row_index"]))
        target_grp["count"] = len(target_grp["items"])

    return JSONResponse({"ok": True})


@app.post("/api/unmerge-singleton/{job_id}/{file_idx}")
def unmerge_singleton(
    job_id: str,
    file_idx: int,
    payload: Dict[str, object] = Body(...),
) -> JSONResponse:
    row_index = payload.get("row_index")
    from_group_id = payload.get("from_group_id")
    if row_index is None or not from_group_id:
        raise HTTPException(status_code=400, detail="缺少 row_index 或 from_group_id 参数。")
    try:
        row_index_int = int(row_index)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="row_index 必须是整数。")

    with _JOB_LOCK:
        records = _JOB_STORE.get(job_id)
        if records is None:
            raise HTTPException(status_code=404, detail="分析会话已过期或不存在，请重新上传图纸。")
        if file_idx < 0 or file_idx >= len(records):
            raise HTTPException(status_code=404, detail="指定的文件序号不存在。")
        rec = records[file_idx]
        if not rec.get("ok"):
            raise HTTPException(status_code=400, detail=str(rec.get("error") or "该文件未能成功解析"))

        singles: List[Dict[str, object]] = rec["singles"]
        groups: List[Dict[str, object]] = rec["groups"]
        src_grp = next((g for g in groups if g["group_id"] == str(from_group_id)), None)
        if src_grp is None:
            raise HTTPException(status_code=404, detail="源分组不存在。")
        m_idx = next((i for i, it in enumerate(src_grp["items"]) if int(it["row_index"]) == row_index_int), -1)
        if m_idx < 0:
            raise HTTPException(status_code=404, detail="未在该分组中找到该条目。")

        restored = src_grp["items"].pop(m_idx)
        restored["suggestion"] = restored.pop("_prev_suggestion", None)
        src_grp["count"] = len(src_grp["items"])
        singles.append(restored)
        singles.sort(key=lambda it: int(it["row_index"]))

    return JSONResponse({"ok": True})


def _validate_export_params(layout: str, orientation: str, page_mode: str) -> str:
    if layout not in LAYOUT_LABELS:
        raise HTTPException(status_code=400, detail=f"无效的版式参数: {layout}")
    if orientation not in ORIENTATION_LABELS:
        raise HTTPException(status_code=400, detail=f"无效的方向参数: {orientation}")
    if page_mode not in PAGE_MODE_LABELS:
        raise HTTPException(status_code=400, detail=f"无效的分页参数: {page_mode}")
    return f"{LAYOUT_LABELS[layout]}_{PAGE_MODE_LABELS[page_mode]}{ORIENTATION_LABELS[orientation]}"


@app.get("/api/export/{job_id}/{file_idx}/png")
def export_single_png(
    job_id: str,
    file_idx: int,
    layout: str = Query("vertical4"),
    orientation: str = Query("portrait"),
    page_mode: str = Query("single"),
) -> Response:
    suffix = _validate_export_params(layout, orientation, page_mode)
    rec = _get_job_record(job_id, file_idx)
    png_bytes = render_png_bytes(rec, layout=layout, orientation=orientation, page_mode=page_mode)
    stem = os.path.splitext(str(rec["filename"]))[0]
    out_name = f"{stem}_印布符号归类_{suffix}.png"
    return Response(content=png_bytes, media_type="image/png", headers=_attachment_headers(out_name))


@app.get("/api/export/{job_id}/{file_idx}/pdf")
def export_single_pdf(
    job_id: str,
    file_idx: int,
    layout: str = Query("vertical4"),
    orientation: str = Query("portrait"),
    page_mode: str = Query("single"),
) -> Response:
    suffix = _validate_export_params(layout, orientation, page_mode)
    rec = _get_job_record(job_id, file_idx)
    pdf_bytes = render_pdf_bytes(rec, layout=layout, orientation=orientation, page_mode=page_mode)
    stem = os.path.splitext(str(rec["filename"]))[0]
    out_name = f"{stem}_印布符号归类_{suffix}.pdf"
    return Response(content=pdf_bytes, media_type="application/pdf", headers=_attachment_headers(out_name))


@app.get("/api/export/{job_id}/batch")
def export_batch_zip(
    job_id: str,
    fmt: str = Query("pdf"),
    layout: str = Query("vertical4"),
    orientation: str = Query("portrait"),
    page_mode: str = Query("single"),
) -> Response:
    if fmt not in ("png", "pdf"):
        raise HTTPException(status_code=400, detail=f"不支持的导出格式: {fmt}")
    suffix = _validate_export_params(layout, orientation, page_mode)

    with _JOB_LOCK:
        records = _JOB_STORE.get(job_id)
    if records is None:
        raise HTTPException(status_code=404, detail="分析会话已过期或不存在，请重新上传图纸。")

    ok_records = [r for r in records if r.get("ok")]
    if not ok_records:
        raise HTTPException(status_code=400, detail="当前批次中没有可导出的有效结果。")

    zip_buf = io.BytesIO()
    used_names: Dict[str, int] = {}
    with zipfile.ZipFile(zip_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rec in ok_records:
            stem = os.path.splitext(str(rec["filename"]))[0]
            data = (
                render_png_bytes(rec, layout=layout, orientation=orientation, page_mode=page_mode)
                if fmt == "png"
                else render_pdf_bytes(rec, layout=layout, orientation=orientation, page_mode=page_mode)
            )
            base_name = f"{stem}_印布符号归类_{suffix}.{fmt}"
            count = used_names.get(base_name, 0)
            used_names[base_name] = count + 1
            if count > 0:
                base_name = f"{stem}_{count + 1}_印布符号归类_{suffix}.{fmt}"
            zf.writestr(base_name, data)

    zip_name = f"批量印布符号归类_{suffix}_{fmt.upper()}.zip"
    return Response(
        content=zip_buf.getvalue(),
        media_type="application/zip",
        headers=_attachment_headers(zip_name),
    )


if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "3002"))
    uvicorn.run(app, host=host, port=port)
