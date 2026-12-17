/**
 * Client-side multi-page legend file grouper.
 * Automatically groups split legend pages (-1/-2/-3, A/B/C, 01/02/03, 第1页/第2页, etc.)
 * using base-stem normalization, digit-safe similarity, and page suffix ordering.
 */
(function (global) {
  "use strict";

  function toHalfWidth(str) {
    let out = "";
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code === 0x3000) {
        out += " ";
      } else if (code >= 0xff01 && code <= 0xff5e) {
        out += String.fromCharCode(code - 0xfee0);
      } else {
        out += str[i];
      }
    }
    return out;
  }

  function trimBase(raw) {
    return String(raw || "")
      .replace(/[-_\s.~—–·•,，。()\[\]{}（）【】]+$/g, "")
      .replace(/^[-_\s.~—–·•]+/g, "")
      .trim();
  }

  function parseFilenamePart(filename) {
    const rawName = String(filename || "图纸.png");
    const lastDot = rawName.lastIndexOf(".");
    const stemRaw = lastDot > 0 ? rawName.slice(0, lastDot) : rawName;
    const stem = toHalfWidth(stemRaw).trim();

    let rawBase = stem;
    let kind = "bare";
    let val = 0;
    let suffixLabel = "";

    const patterns = [
      // Chinese page/part markers: 第1页 / 第02张 / 表1 / 图2
      {
        re: /^(.*?)(?:[-_\s()\[\]]*)第\s*0*(\d{1,3})\s*[页张表图部分卷]$/,
        kind: "num",
        parse: (m) => parseInt(m[2], 10),
        label: (m) => `第${m[2]}页`,
      },
      {
        re: /^(.*?)[-_\s]+[页表图]\s*0*(\d{1,3})$/,
        kind: "num",
        parse: (m) => parseInt(m[2], 10),
        label: (m) => m[0].slice(m[1].length).trim(),
      },
      // English page/part markers: -P1, _page02, part3
      {
        re: /^(.*?)(?:[-_\s()\[\]]+)(?:page|part|pg|p)\s*0*(\d{1,3})$/i,
        kind: "num",
        parse: (m) => parseInt(m[2], 10),
        label: (m) => `P${m[2]}`,
      },
      // Bracketed number: (1), [02]
      {
        re: /^(.*?)\s*[\(\[]\s*0*(\d{1,3})\s*[\)\]]$/,
        kind: "num",
        parse: (m) => parseInt(m[2], 10),
        label: (m) => m[2],
      },
      // Bracketed single letter: (A), [b]
      {
        re: /^(.*?)\s*[\(\[]\s*([A-Za-z])\s*[\)\]]$/,
        kind: "alpha",
        parse: (m) => m[2].toUpperCase().charCodeAt(0) - 64,
        label: (m) => m[2].toUpperCase(),
      },
      // Separator + number: -1, _02, " 3"
      {
        re: /^(.+?)[-_\s.~—–]+0*(\d{1,3})$/,
        kind: "num",
        parse: (m) => parseInt(m[2], 10),
        label: (m) => m[2],
      },
      // Separator + single letter: -A, _B, " c"
      {
        re: /^(.+?)[-_\s.~—–]+([A-Za-z])$/,
        kind: "alpha",
        parse: (m) => m[2].toUpperCase().charCodeAt(0) - 64,
        label: (m) => m[2].toUpperCase(),
      },
      // Directly attached trailing 1-2 digits (1..29) preceded by non-digit: 兰亭曲水01, 花鸟2
      {
        re: /^(.+?[^\d])0*(\d{1,2})$/,
        kind: "num",
        parse: (m) => parseInt(m[2], 10),
        validate: (m) => {
          const n = parseInt(m[2], 10);
          return n >= 1 && n <= 29;
        },
        label: (m) => m[2],
      },
      // Directly attached trailing single letter A-H preceded by non-ASCII-letter: 兰亭曲水A, 1234B
      {
        re: /^(.+?[^A-Za-z])([A-Ha-h])$/,
        kind: "alpha",
        parse: (m) => m[2].toUpperCase().charCodeAt(0) - 64,
        label: (m) => m[2].toUpperCase(),
      },
    ];

    for (const pat of patterns) {
      const m = stem.match(pat.re);
      if (!m) continue;
      if (pat.validate && !pat.validate(m)) continue;
      const candidateBase = trimBase(m[1]);
      if (!candidateBase) continue;
      rawBase = candidateBase;
      kind = pat.kind;
      val = pat.parse(m);
      suffixLabel = pat.label(m);
      break;
    }

    if (kind === "bare") {
      rawBase = trimBase(stem) || stemRaw;
    }

    const normBase = rawBase
      .toLowerCase()
      .replace(/[-_\s.,~—–()\[\]{}（）【】·•、，。:：]+/g, "");
    const digitMatches = normBase.match(/\d+/g);
    const baseDigits = digitMatches ? digitMatches.join("|") : "";

    return {
      filename: rawName,
      stem: stemRaw,
      rawBase,
      normBase,
      baseDigits,
      kind,
      val,
      suffixLabel,
    };
  }

  function lcsSimilarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const m = a.length;
    const n = b.length;
    const dp = new Uint16Array((m + 1) * (n + 1));
    const stride = n + 1;
    for (let i = 1; i <= m; i++) {
      const ai = a.charCodeAt(i - 1);
      const row = i * stride;
      const prevRow = (i - 1) * stride;
      for (let j = 1; j <= n; j++) {
        if (ai === b.charCodeAt(j - 1)) {
          dp[row + j] = dp[prevRow + j - 1] + 1;
        } else {
          const up = dp[prevRow + j];
          const left = dp[row + j - 1];
          dp[row + j] = up >= left ? up : left;
        }
      }
    }
    const lcs = dp[m * stride + n];
    return (2.0 * lcs) / (m + n);
  }

  function canPairMerge(pa, pb) {
    if (pa.normBase === pb.normBase && pa.normBase.length > 0) {
      // Exact base match: cannot merge two bare files or identical suffix values
      if (pa.kind === "bare" && pb.kind === "bare") return false;
      if (pa.kind === pb.kind && pa.val === pb.val) return false;
      // Allow same non-bare kind, or one bare + one suffixed
      if (pa.kind === pb.kind || pa.kind === "bare" || pb.kind === "bare") {
        return true;
      }
      return false;
    }

    // Fuzzy base match: require same non-bare suffix kind, distinct values, minLen >= 2, identical baseDigits
    if (pa.kind === "bare" || pb.kind === "bare") return false;
    if (pa.kind !== pb.kind || pa.val === pb.val) return false;
    if (Math.min(pa.normBase.length, pb.normBase.length) < 2) return false;
    if (pa.baseDigits !== pb.baseDigits) return false;

    return lcsSimilarity(pa.normBase, pb.normBase) >= 0.80;
  }

  function commonBaseDisplayName(items) {
    if (items.length === 1) {
      return items[0].parsed.filename;
    }
    const bases = items.map((it) => it.parsed.rawBase).filter(Boolean);
    if (!bases.length) return items[0].parsed.filename;
    let prefix = bases[0];
    for (let i = 1; i < bases.length; i++) {
      const b = bases[i];
      let k = 0;
      while (k < prefix.length && k < b.length && prefix[k] === b[k]) k++;
      prefix = prefix.slice(0, k);
    }
    prefix = trimBase(prefix);
    if (prefix.length >= 2) return prefix;
    // Fallback to shortest rawBase
    bases.sort((a, b) => a.length - b.length);
    return bases[0] || items[0].parsed.filename;
  }

  /**
   * Group an array of { file, filename } (or File objects) into logical designs.
   * Returns [{ displayName, isMerged, items: [{ file, filename, origIdx, parsed }] }]
   */
  function groupFilesForMerge(rawList) {
    const entries = Array.from(rawList || []).map((entry, idx) => {
      const filename = typeof entry === "string" ? entry : entry.filename || entry.name || `图纸_${idx + 1}.png`;
      return {
        file: entry.file || entry,
        filename,
        origIdx: idx,
        parsed: parseFilenamePart(filename),
      };
    });

    const n = entries.length;
    if (n <= 1) {
      return entries.map((e) => ({
        displayName: e.filename,
        isMerged: false,
        items: [e],
      }));
    }

    const adj = Array.from({ length: n }, () => []);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (canPairMerge(entries[i].parsed, entries[j].parsed)) {
          adj[i].push(j);
          adj[j].push(i);
        }
      }
    }

    const visited = new Uint8Array(n);
    const groups = [];

    function validateComponent(compIndices) {
      if (compIndices.length <= 1) return true;
      const seenKeys = new Set();
      const nonBareKinds = new Set();
      const nonBareVals = [];
      for (const idx of compIndices) {
        const p = entries[idx].parsed;
        const key = p.kind === "bare" ? "bare" : `${p.kind}:${p.val}`;
        if (seenKeys.has(key)) return false;
        seenKeys.add(key);
        if (p.kind !== "bare") {
          nonBareKinds.add(p.kind);
          nonBareVals.push(p.val);
        }
      }
      if (nonBareKinds.size > 1) return false;
      if (nonBareVals.length > 0) {
        const minV = Math.min(...nonBareVals);
        const maxV = Math.max(...nonBareVals);
        if (maxV - minV > Math.max(2, nonBareVals.length + 1)) return false;
      }
      return true;
    }

    for (let i = 0; i < n; i++) {
      if (visited[i]) continue;
      const comp = [];
      const queue = [i];
      visited[i] = 1;
      while (queue.length > 0) {
        const cur = queue.shift();
        comp.push(cur);
        for (const nxt of adj[cur]) {
          if (!visited[nxt]) {
            visited[nxt] = 1;
            queue.push(nxt);
          }
        }
      }

      if (validateComponent(comp)) {
        const items = comp.map((idx) => entries[idx]);
        items.sort((a, b) => {
          const ka = a.parsed.kind === "bare" ? 0 : 1;
          const kb = b.parsed.kind === "bare" ? 0 : 1;
          if (ka !== kb) return ka - kb;
          if (a.parsed.val !== b.parsed.val) return a.parsed.val - b.parsed.val;
          return a.origIdx - b.origIdx;
        });
        groups.push({
          displayName: commonBaseDisplayName(items),
          isMerged: items.length > 1,
          minOrigIdx: Math.min(...items.map((it) => it.origIdx)),
          items,
        });
      } else {
        // Conflict inside component (e.g. duplicate suffix): keep them separate
        for (const idx of comp) {
          const it = entries[idx];
          groups.push({
            displayName: it.filename,
            isMerged: false,
            minOrigIdx: it.origIdx,
            items: [it],
          });
        }
      }
    }

    groups.sort((a, b) => a.minOrigIdx - b.minOrigIdx);
    return groups.map(({ displayName, isMerged, items }) => ({
      displayName,
      isMerged,
      items,
    }));
  }

  const api = { parseFilenamePart, lcsSimilarity, groupFilesForMerge };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.StitchFileGrouper = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
