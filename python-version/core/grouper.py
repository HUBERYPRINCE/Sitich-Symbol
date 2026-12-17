"""Multi-page legend file grouper.

Mirrors js/file-grouper.js: automatically groups split legend pages
(-1/-2/-3, A/B/C, 01/02/03, 第1页/第2页, etc.) via base-stem normalization,
digit-safe similarity, and page suffix ordering.
"""

from __future__ import annotations

import os
import re
from typing import Any, Dict, List, Optional, Tuple


def _to_half_width(text: str) -> str:
    out: List[str] = []
    for ch in text:
        code = ord(ch)
        if code == 0x3000:
            out.append(" ")
        elif 0xFF01 <= code <= 0xFF5E:
            out.append(chr(code - 0xFEE0))
        else:
            out.append(ch)
    return "".join(out)


def _trim_base(raw: str) -> str:
    cleaned = re.sub(r"[-_\s.~—–·•,，。()\[\]{}（）【】]+$", "", raw or "")
    cleaned = re.sub(r"^[-_\s.~—–·•]+", "", cleaned)
    return cleaned.strip()


_NORM_PUNCT_RE = re.compile(r"[-_\s.,~—–()\[\]{}（）【】·•、，。:：]+")
_PATTERNS: List[Tuple[re.Pattern[str], str, str]] = [
    (re.compile(r"^(.*?)(?:[-_\s()\[\]]*)第\s*0*(\d{1,3})\s*[页张表图部分卷]$"), "num", "zh_part"),
    (re.compile(r"^(.*?)[-_\s]+[页表图]\s*0*(\d{1,3})$"), "num", "raw_tail"),
    (re.compile(r"^(.*?)(?:[-_\s()\[\]]+)(?:page|part|pg|p)\s*0*(\d{1,3})$", re.IGNORECASE), "num", "p_num"),
    (re.compile(r"^(.*?)\s*[\(\[]\s*0*(\d{1,3})\s*[\)\]]$"), "num", "g2"),
    (re.compile(r"^(.*?)\s*[\(\[]\s*([A-Za-z])\s*[\)\]]$"), "alpha", "g2_alpha"),
    (re.compile(r"^(.+?)[-_\s.~—–]+0*(\d{1,3})$"), "num", "g2"),
    (re.compile(r"^(.+?)[-_\s.~—–]+([A-Za-z])$"), "alpha", "g2_alpha"),
    (re.compile(r"^(.+?[^\d])0*(\d{1,2})$"), "num", "num_1_29"),
    (re.compile(r"^(.+?[^A-Za-z])([A-Ha-h])$"), "alpha", "g2_alpha"),
]


def parse_filename_part(filename: str) -> Dict[str, Any]:
    """Parse a filename stem into normalized base, digit signature, and trailing page suffix."""
    raw_name = os.path.basename(filename or "图纸.png")
    stem_raw, _ = os.path.splitext(raw_name)
    if not stem_raw:
        stem_raw = raw_name
    stem = _to_half_width(stem_raw).strip()

    raw_base = stem
    kind = "bare"
    val = 0
    suffix_label = ""

    for pattern, p_kind, mode in _PATTERNS:
        m = pattern.match(stem)
        if not m:
            continue
        if mode == "num_1_29":
            n_val = int(m.group(2))
            if not (1 <= n_val <= 29):
                continue
        candidate_base = _trim_base(m.group(1))
        if not candidate_base:
            continue

        raw_base = candidate_base
        kind = p_kind
        if p_kind == "num":
            val = int(m.group(2))
            if mode == "zh_part":
                suffix_label = f"第{m.group(2)}页"
            elif mode == "p_num":
                suffix_label = f"P{m.group(2)}"
            elif mode == "raw_tail":
                suffix_label = m.group(0)[len(m.group(1)) :].strip()
            else:
                suffix_label = m.group(2)
        else:
            ch = m.group(2).upper()
            val = ord(ch) - 64
            suffix_label = ch
        break

    if kind == "bare":
        raw_base = _trim_base(stem) or stem_raw

    norm_base = _NORM_PUNCT_RE.sub("", raw_base.lower())
    base_digits = "|".join(re.findall(r"\d+", norm_base))

    return {
        "filename": raw_name,
        "stem": stem_raw,
        "raw_base": raw_base,
        "norm_base": norm_base,
        "base_digits": base_digits,
        "kind": kind,
        "val": val,
        "suffix_label": suffix_label,
    }


def lcs_similarity(a: str, b: str) -> float:
    """Order-preserving longest-common-subsequence similarity in [0, 1]."""
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    m, n = len(a), len(b)
    dp = [0] * (n + 1)
    for i in range(1, m + 1):
        ai = a[i - 1]
        prev_diag = 0
        for j in range(1, n + 1):
            tmp = dp[j]
            if ai == b[j - 1]:
                dp[j] = prev_diag + 1
            elif dp[j - 1] > dp[j]:
                dp[j] = dp[j - 1]
            prev_diag = tmp
    return (2.0 * dp[n]) / float(m + n)


def _can_pair_merge(pa: Dict[str, Any], pb: Dict[str, Any]) -> bool:
    if pa["norm_base"] == pb["norm_base"] and len(pa["norm_base"]) > 0:
        if pa["kind"] == "bare" and pb["kind"] == "bare":
            return False
        if pa["kind"] == pb["kind"] and pa["val"] == pb["val"]:
            return False
        return pa["kind"] == pb["kind"] or pa["kind"] == "bare" or pb["kind"] == "bare"

    if pa["kind"] == "bare" or pb["kind"] == "bare":
        return False
    if pa["kind"] != pb["kind"] or pa["val"] == pb["val"]:
        return False
    if min(len(pa["norm_base"]), len(pb["norm_base"])) < 2:
        return False
    if pa["base_digits"] != pb["base_digits"]:
        return False
    return lcs_similarity(pa["norm_base"], pb["norm_base"]) >= 0.80


def _common_base_display_name(items: List[Dict[str, Any]]) -> str:
    if len(items) == 1:
        return str(items[0]["parsed"]["filename"])
    bases = [str(it["parsed"]["raw_base"]) for it in items if it["parsed"]["raw_base"]]
    if not bases:
        return str(items[0]["parsed"]["filename"])
    prefix = bases[0]
    for b in bases[1:]:
        k = 0
        lim = min(len(prefix), len(b))
        while k < lim and prefix[k] == b[k]:
            k += 1
        prefix = prefix[:k]
    prefix = _trim_base(prefix)
    if len(prefix) >= 2:
        return prefix
    bases.sort(key=len)
    return bases[0] or str(items[0]["parsed"]["filename"])


def group_files_for_merge(raw_list: List[Any]) -> List[Dict[str, Any]]:
    """Group files belonging to the same multi-page legend and sort pages naturally."""
    entries: List[Dict[str, Any]] = []
    for idx, entry in enumerate(raw_list):
        if isinstance(entry, str):
            filename = entry
            payload: Any = entry
        elif isinstance(entry, dict):
            filename = str(entry.get("filename") or f"图纸_{idx + 1}.png")
            payload = entry.get("file", entry)
        else:
            filename = str(getattr(entry, "filename", None) or f"图纸_{idx + 1}.png")
            payload = entry
        entries.append(
            {
                "file": payload,
                "filename": os.path.basename(filename),
                "orig_idx": idx,
                "parsed": parse_filename_part(filename),
            }
        )

    n = len(entries)
    if n <= 1:
        return [
            {
                "display_name": e["filename"],
                "is_merged": False,
                "items": [e],
            }
            for e in entries
        ]

    adj: List[List[int]] = [[] for _ in range(n)]
    for i in range(n):
        for j in range(i + 1, n):
            if _can_pair_merge(entries[i]["parsed"], entries[j]["parsed"]):
                adj[i].append(j)
                adj[j].append(i)

    def validate_component(comp_indices: List[int]) -> bool:
        if len(comp_indices) <= 1:
            return True
        seen_keys = set()
        non_bare_kinds = set()
        non_bare_vals: List[int] = []
        for idx in comp_indices:
            p = entries[idx]["parsed"]
            key = "bare" if p["kind"] == "bare" else f"{p['kind']}:{p['val']}"
            if key in seen_keys:
                return False
            seen_keys.add(key)
            if p["kind"] != "bare":
                non_bare_kinds.add(p["kind"])
                non_bare_vals.append(int(p["val"]))
        if len(non_bare_kinds) > 1:
            return False
        if non_bare_vals:
            if max(non_bare_vals) - min(non_bare_vals) > max(2, len(non_bare_vals) + 1):
                return False
        return True

    visited = [False] * n
    groups: List[Dict[str, Any]] = []

    for i in range(n):
        if visited[i]:
            continue
        comp: List[int] = []
        queue = [i]
        visited[i] = True
        while queue:
            cur = queue.pop(0)
            comp.append(cur)
            for nxt in adj[cur]:
                if not visited[nxt]:
                    visited[nxt] = True
                    queue.append(nxt)

        if validate_component(comp):
            items = [entries[idx] for idx in comp]
            items.sort(
                key=lambda it: (
                    0 if it["parsed"]["kind"] == "bare" else 1,
                    int(it["parsed"]["val"]),
                    int(it["orig_idx"]),
                )
            )
            groups.append(
                {
                    "display_name": _common_base_display_name(items),
                    "is_merged": len(items) > 1,
                    "min_orig_idx": min(int(it["orig_idx"]) for it in items),
                    "items": items,
                }
            )
        else:
            for idx in comp:
                it = entries[idx]
                groups.append(
                    {
                        "display_name": it["filename"],
                        "is_merged": False,
                        "min_orig_idx": int(it["orig_idx"]),
                        "items": [it],
                    }
                )

    groups.sort(key=lambda g: g["min_orig_idx"])
    return [
        {
            "display_name": g["display_name"],
            "is_merged": g["is_merged"],
            "items": g["items"],
        }
        for g in groups
    ]
