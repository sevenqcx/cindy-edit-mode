// Safe HTML visible-text-node surgical patcher.
// Strictly skips <style>, <script>, <head>, <template>, <textarea>, <title>, comments, and all tag attributes.
// Uses before/after context disambiguation and refuses ambiguous writes instead of corrupting markup.

const SKIP_RAW_TAGS = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'template']);

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00A0',
  copy: '©',
  reg: '®',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  middot: '·',
  laquo: '«',
  raquo: '»',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

function decodeHtmlEntityToken(token) {
  const hex = token.match(/^&#x([0-9a-fA-F]+);$/);
  if (hex) {
    try { return String.fromCodePoint(parseInt(hex[1], 16)); } catch { return token; }
  }
  const dec = token.match(/^&#(\d+);$/);
  if (dec) {
    try { return String.fromCodePoint(parseInt(dec[1], 10)); } catch { return token; }
  }
  const named = token.match(/^&([a-zA-Z]+);$/);
  if (named && Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, named[1])) {
    return NAMED_ENTITIES[named[1]];
  }
  return token;
}

export function escapeHtmlText(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function normalizeWs(s = '') {
  return String(s || '')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Decode a raw HTML text node into decoded text + per-UTF-16-code-unit source offset map (start/end inside raw)
function buildDecodedMap(raw, baseOffset) {
  const parts = [];
  const starts = [];
  const ends = [];
  const entityRe = /&(?:#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g;
  let i = 0;
  while (i < raw.length) {
    if (raw[i] === '&') {
      entityRe.lastIndex = i;
      const m = entityRe.exec(raw);
      if (m && m.index === i) {
        const decoded = decodeHtmlEntityToken(m[0]);
        parts.push(decoded);
        const spanStart = baseOffset + i;
        const spanEnd = baseOffset + i + m[0].length;
        // Map every UTF-16 code unit (including both halves of surrogate pairs like Emoji)
        // to the full entity span so JS string indices always align 1:1 with starts/ends.
        for (let k = 0; k < decoded.length; k++) {
          starts.push(spanStart);
          ends.push(spanEnd);
        }
        i += m[0].length;
        continue;
      }
    }
    const code = raw.charCodeAt(i);
    if (
      code >= 0xD800 &&
      code <= 0xDBFF &&
      i + 1 < raw.length
    ) {
      const low = raw.charCodeAt(i + 1);
      if (low >= 0xDC00 && low <= 0xDFFF) {
        const spanStart = baseOffset + i;
        const spanEnd = baseOffset + i + 2;
        parts.push(raw.slice(i, i + 2));
        starts.push(spanStart, spanStart);
        ends.push(spanEnd, spanEnd);
        i += 2;
        continue;
      }
    }
    parts.push(raw[i]);
    starts.push(baseOffset + i);
    ends.push(baseOffset + i + 1);
    i++;
  }
  return {
    decoded: parts.join(''),
    starts,
    ends,
  };
}

// Scan HTML into visible text nodes strictly outside <script>/<style>/<head>/comments/tags/attributes
export function scanVisibleHtmlTextNodes(html = '') {
  const src = String(html || '');
  const len = src.length;
  const hasBodyTag = /<body(?:\s|>|$)/i.test(src);
  let inBody = !hasBodyTag;
  let headDepth = 0;
  let skipDepth = 0;
  let skipTagName = '';
  const nodes = [];

  let i = 0;
  let textStart = 0;

  const flushText = (endIdx) => {
    if (endIdx <= textStart) return;
    if (!inBody || headDepth > 0 || skipDepth > 0) return;
    const raw = src.slice(textStart, endIdx);
    if (!raw.trim()) return;
    const map = buildDecodedMap(raw, textStart);
    nodes.push({
      start: textStart,
      end: endIdx,
      raw,
      decoded: map.decoded,
      starts: map.starts,
      ends: map.ends,
    });
  };

  while (i < len) {
    if (src[i] !== '<') {
      i++;
      continue;
    }

    flushText(i);

    // Comment <!-- ... -->
    if (src.startsWith('<!--', i)) {
      const closeIdx = src.indexOf('-->', i + 4);
      i = closeIdx >= 0 ? closeIdx + 3 : len;
      textStart = i;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (src.startsWith('<![CDATA[', i)) {
      const closeIdx = src.indexOf(']]>', i + 9);
      i = closeIdx >= 0 ? closeIdx + 3 : len;
      textStart = i;
      continue;
    }

    // Doctype / Processing instruction <!...> or <?...>
    if (src[i + 1] === '!' || src[i + 1] === '?') {
      const closeIdx = src.indexOf('>', i + 2);
      i = closeIdx >= 0 ? closeIdx + 1 : len;
      textStart = i;
      continue;
    }

    // Tag start or end: <tag ...> or </tag>
    const tagHeader = src.slice(i + 1, Math.min(len, i + 48)).match(/^(\/?)([a-zA-Z][a-zA-Z0-9:-]*)/);
    if (!tagHeader) {
      // Stray '<' inside text
      i++;
      continue;
    }

    const isClosing = tagHeader[1] === '/';
    const tagName = tagHeader[2].toLowerCase();

    // Scan to matching unquoted '>'
    let j = i + 1 + tagHeader[0].length;
    let quote = '';
    while (j < len) {
      const ch = src[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= len) {
      i = len;
      textStart = i;
      break;
    }
    const selfClosing = !isClosing && src[j - 1] === '/';
    const tagEnd = j + 1;

    if (tagName === 'head') {
      if (!isClosing && !selfClosing) headDepth++;
      else if (isClosing && headDepth > 0) headDepth--;
    } else if (tagName === 'body') {
      if (!isClosing) inBody = true;
      else inBody = false;
    } else if (SKIP_RAW_TAGS.has(tagName)) {
      if (!isClosing && !selfClosing) {
        // For rawtext tags like <script>/<style>, fast-forward directly to matching </tagName>
        const closeRe = new RegExp(`</${tagName}\\s*>`, 'ig');
        closeRe.lastIndex = tagEnd;
        const closeMatch = closeRe.exec(src);
        i = closeMatch ? closeMatch.index + closeMatch[0].length : len;
        textStart = i;
        continue;
      } else if (isClosing && skipDepth > 0 && tagName === skipTagName) {
        skipDepth--;
      }
    }

    i = tagEnd;
    textStart = i;
  }

  flushText(len);
  return nodes;
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Find all occurrences of needle inside a single visible text node (exact first, then whitespace-collapsed)
function buildSafeHit(node, idx, len) {
  const endCodeUnit = idx + len - 1;
  if (
    idx < 0 ||
    len <= 0 ||
    endCodeUnit >= node.starts.length ||
    endCodeUnit >= node.ends.length
  ) {
    return null;
  }
  const srcStart = node.starts[idx];
  const srcEnd = node.ends[endCodeUnit];
  if (
    !Number.isInteger(srcStart) ||
    !Number.isInteger(srcEnd) ||
    srcStart < node.start ||
    srcEnd < srcStart ||
    srcEnd > node.end
  ) {
    return null;
  }
  // Never slice through the middle of a surrogate pair or multi-code-unit HTML entity
  if (idx > 0 && node.starts[idx] === node.starts[idx - 1]) {
    return null;
  }
  if (endCodeUnit + 1 < node.ends.length && node.ends[endCodeUnit] === node.ends[endCodeUnit + 1]) {
    return null;
  }
  return {
    node,
    decodedStart: idx,
    decodedEnd: idx + len,
    srcStart,
    srcEnd,
  };
}

function findMatchesInNode(node, needle) {
  const hits = [];
  const text = node.decoded;
  if (!needle) return hits;

  let from = 0;
  while (true) {
    const idx = text.indexOf(needle, from);
    if (idx < 0) break;
    const hit = buildSafeHit(node, idx, needle.length);
    if (hit) hits.push(hit);
    from = idx + 1;
  }

  if (hits.length > 0) return hits;

  // Fallback: tolerate HTML source line breaks / multiple spaces collapsed in rendered view
  const normalizedNeedle = normalizeWs(needle);
  if (!normalizedNeedle || normalizedNeedle.length > 500) return hits;
  const parts = normalizedNeedle.split(' ').filter(Boolean).map(escapeRegex);
  if (parts.length === 0) return hits;
  try {
    const re = new RegExp(parts.join('[\\s\\u00A0]+'), 'g');
    let m;
    while ((m = re.exec(text)) !== null) {
      if (!m[0].length) break;
      const hit = buildSafeHit(node, m.index, m[0].length);
      if (hit) hits.push(hit);
      if (hits.length > 80) break;
    }
  } catch {}
  return hits;
}

function buildStreamContext(nodes) {
  const parts = [];
  const nodeOffsets = [];
  let cursor = 0;
  for (let i = 0; i < nodes.length; i++) {
    nodeOffsets.push(cursor);
    parts.push(nodes[i].decoded);
    cursor += nodes[i].decoded.length;
    if (i < nodes.length - 1) {
      parts.push(' ');
      cursor += 1;
    }
  }
  return { fullStream: parts.join(''), nodeOffsets };
}

function scoreContextMatch(hit, nodeIndex, streamCtx, patch) {
  const base = streamCtx.nodeOffsets[nodeIndex];
  const absStart = base + hit.decodedStart;
  const absEnd = base + hit.decodedEnd;
  const beforeWin = normalizeWs(streamCtx.fullStream.slice(Math.max(0, absStart - 120), absStart));
  const afterWin = normalizeWs(streamCtx.fullStream.slice(absEnd, Math.min(streamCtx.fullStream.length, absEnd + 120)));
  const aroundWin = normalizeWs(streamCtx.fullStream.slice(Math.max(0, absStart - 160), Math.min(streamCtx.fullStream.length, absEnd + 160)));

  let score = 0;
  const wantBefore = normalizeWs(patch.contextBefore || '');
  const wantAfter = normalizeWs(patch.contextAfter || '');
  const wantCtx = normalizeWs(patch.context || '');

  if (wantBefore) {
    const probe = wantBefore.slice(-48);
    if (beforeWin.endsWith(probe)) score += 100 + probe.length;
    else if (beforeWin.includes(probe)) score += 45 + Math.min(probe.length, 30);
    else {
      const tail = probe.slice(-16);
      if (tail.length >= 3 && beforeWin.endsWith(tail)) score += 35 + tail.length;
    }
  }

  if (wantAfter) {
    const probe = wantAfter.slice(0, 48);
    if (afterWin.startsWith(probe)) score += 100 + probe.length;
    else if (afterWin.includes(probe)) score += 45 + Math.min(probe.length, 30);
    else {
      const head = probe.slice(0, 16);
      if (head.length >= 3 && afterWin.startsWith(head)) score += 35 + head.length;
    }
  }

  if (wantCtx) {
    const probe = wantCtx.slice(0, 120);
    if (aroundWin.includes(probe)) score += 60;
    else if (probe.includes(normalizeWs(hit.node.decoded)) && normalizeWs(hit.node.decoded).length >= 4) {
      score += 30;
    }
  }

  return score;
}

export function patchHtmlVisibleText(html, patches = []) {
  let current = String(html ?? '');
  let appliedCount = 0;
  const appliedIds = [];
  const unmatchedIds = [];
  const failedIds = [];
  const results = [];
  let lastFailReason = '';
  let lastFailMessage = '';
  let lastMatchCount = 0;

  for (let idx = 0; idx < patches.length; idx++) {
    const patch = patches[idx];
    const patchId = patch?.id !== undefined && patch?.id !== null ? String(patch.id) : String(idx);
    const oldText = String(patch?.oldText ?? '');
    const newText = String(patch?.newText ?? '');
    if (!oldText) {
      unmatchedIds.push(patchId);
      results.push({ id: patchId, status: 'unmatched', reason: 'empty', message: '原文本为空' });
      continue;
    }

    const nodes = scanVisibleHtmlTextNodes(current);
    const streamCtx = buildStreamContext(nodes);

    const candidates = [];
    for (let ni = 0; ni < nodes.length; ni++) {
      const hits = findMatchesInNode(nodes[ni], oldText);
      for (const h of hits) {
        candidates.push({ ...h, nodeIndex: ni });
      }
    }

    if (candidates.length === 0) {
      // Detect whether selection spans across multiple inline tags (e.g., <b>关键</b>指标 or <b>foo</b> bar)
      const normNeedle = normalizeWs(oldText);
      const normStream = normalizeWs(streamCtx.fullStream);
      const compactNeedle = normNeedle.replace(/\s+/g, '');
      const compactStream = normStream.replace(/\s+/g, '');
      if (
        (normNeedle && normStream.includes(normNeedle)) ||
        (compactNeedle.length >= 2 && compactStream.includes(compactNeedle))
      ) {
        lastFailReason = 'cross-tag';
        lastFailMessage = '所选文字横跨多个 HTML 标签，为保护版式未写入；请缩小选词范围或切到「源码直编」修改';
        failedIds.push(patchId);
        results.push({ id: patchId, status: 'failed', reason: 'cross-tag', message: lastFailMessage });
        continue;
      }
      lastFailReason = 'not-found';
      lastFailMessage = '未在 HTML 可见正文中找到对应文字（样式、脚本与标签属性受保护不可改）';
      unmatchedIds.push(patchId);
      results.push({ id: patchId, status: 'unmatched', reason: 'not-found', message: lastFailMessage });
      continue;
    }

    let chosen = null;
    if (candidates.length === 1) {
      chosen = candidates[0];
    } else {
      const scored = candidates.map((c, cIdx) => ({
        candidate: c,
        idx: cIdx,
        score: scoreContextMatch(c, c.nodeIndex, streamCtx, patch),
      }));
      scored.sort((a, b) => b.score - a.score);

      if (scored[0].score > 0 && scored[0].score > scored[1].score) {
        chosen = scored[0].candidate;
      } else if (
        Number.isInteger(patch?.occurrenceIndex) &&
        patch.occurrenceIndex >= 0 &&
        patch.occurrenceIndex < candidates.length &&
        (scored[0].score === 0 || scored.some((s) => s.idx === patch.occurrenceIndex && s.score === scored[0].score))
      ) {
        chosen = candidates[patch.occurrenceIndex];
      } else {
        lastFailReason = 'ambiguous';
        lastMatchCount = candidates.length;
        lastFailMessage = `页面正文中共有 ${candidates.length} 处相同文案且无法唯一定位，为避免误改已取消写入；请扩大选词范围或切到「源码直编」修改`;
        unmatchedIds.push(patchId);
        results.push({
          id: patchId,
          status: 'unmatched',
          reason: 'ambiguous',
          matchCount: candidates.length,
          message: lastFailMessage,
        });
        continue;
      }
    }

    if (
      !Number.isInteger(chosen.srcStart) ||
      !Number.isInteger(chosen.srcEnd) ||
      chosen.srcStart < 0 ||
      chosen.srcEnd < chosen.srcStart ||
      chosen.srcEnd > current.length
    ) {
      lastFailReason = 'bounds-error';
      lastFailMessage = 'HTML 文本偏移校验越界，已阻止写入以保护原文件';
      failedIds.push(patchId);
      results.push({ id: patchId, status: 'failed', reason: 'bounds-error', message: lastFailMessage });
      continue;
    }

    const escapedReplacement = escapeHtmlText(newText);
    const nextHtml =
      current.slice(0, chosen.srcStart) +
      escapedReplacement +
      current.slice(chosen.srcEnd);

    // Round-trip consistency verification: re-scan visible text nodes and verify expected node text & structure
    const expectedNodeDecoded =
      chosen.node.decoded.slice(0, chosen.decodedStart) +
      newText +
      chosen.node.decoded.slice(chosen.decodedEnd);
    const verifyNodes = scanVisibleHtmlTextNodes(nextHtml);
    let roundTripOk = false;
    if (!expectedNodeDecoded.trim()) {
      roundTripOk = verifyNodes.length === nodes.length - 1;
    } else if (verifyNodes.length === nodes.length) {
      const targetAfter = verifyNodes[chosen.nodeIndex];
      roundTripOk = Boolean(targetAfter && targetAfter.decoded === expectedNodeDecoded);
    }

    if (!roundTripOk) {
      lastFailReason = 'verify-failed';
      lastFailMessage = 'HTML 局部替换回读校验未通过，已阻止写入以防止页面错位';
      failedIds.push(patchId);
      results.push({ id: patchId, status: 'failed', reason: 'verify-failed', message: lastFailMessage });
      continue;
    }

    current = nextHtml;
    appliedCount++;
    appliedIds.push(patchId);
    results.push({ id: patchId, status: 'applied' });
  }

  if (appliedCount === 0) {
    return {
      ok: false,
      reason: lastFailReason || 'empty',
      ...(lastMatchCount > 0 ? { matchCount: lastMatchCount } : {}),
      appliedCount: 0,
      appliedIds,
      unmatchedIds,
      failedIds,
      results,
      message: lastFailMessage || '没有需要替换的 HTML 文案',
    };
  }

  return {
    ok: true,
    appliedCount,
    appliedIds,
    unmatchedIds,
    failedIds,
    results,
    content: current,
  };
}

export function extractHtmlVisibleText(html = '') {
  const src = String(html || '');
  const titleMatch = src.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? normalizeWs(buildDecodedMap(titleMatch[1], 0).decoded) : '';
  const nodes = scanVisibleHtmlTextNodes(src);
  const bodyLines = nodes.map((n) => normalizeWs(n.decoded)).filter(Boolean);
  return title ? `${title}\n${bodyLines.join('\n')}` : bodyLines.join('\n');
}
