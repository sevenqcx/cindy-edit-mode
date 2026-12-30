// SRT subtitle parser & serializer with strict timeline/index preservation.

const TIMECODE_LINE_RE =
  /^\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{3})(.*)$/;

export function detectLineEnding(raw = '') {
  const str = String(raw || '');
  const crlfIdx = str.indexOf('\r\n');
  const lfIdx = str.indexOf('\n');
  if (crlfIdx >= 0 && (lfIdx < 0 || crlfIdx < lfIdx)) {
    return '\r\n';
  }
  return '\n';
}

export function parseTimecodeMs(tc = '') {
  const m = String(tc || '').trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!m) return 0;
  return (
    Number(m[1]) * 3600_000 +
    Number(m[2]) * 60_000 +
    Number(m[3]) * 1000 +
    Number(m[4])
  );
}

export function formatDurationMs(ms = 0) {
  const totalSec = Math.max(0, Math.round(Number(ms) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function countSubtitleChars(text = '') {
  const clean = String(text || '').replace(/[\r\n\s]+/g, '');
  return [...clean].length;
}

export function parseSrt(raw = '') {
  const str = String(raw || '');
  const hasBom = str.startsWith('\uFEFF');
  const body = hasBom ? str.slice(1) : str;
  const eol = detectLineEnding(body);
  const hasTrailingNewline = /(?:\r\n|\n)$/.test(body);
  const normalized = body.replace(/\r\n/g, '\n');

  // Preserve leading blank lines if any
  const leadingMatch = normalized.match(/^(\n*)/);
  const leadingBlanks = leadingMatch ? leadingMatch[1].length : 0;
  const trimmedHead = normalized.slice(leadingBlanks);
  const trimmed = trimmedHead.replace(/\n+$/, '');
  const trailingBlanks = Math.max(0, trimmedHead.length - trimmed.length);

  if (!trimmed) {
    return {
      hasBom,
      eol,
      hasTrailingNewline,
      leadingBlanks,
      trailingBlanks,
      cues: [],
      unparsedBlocks: [],
      totalDurationMs: 0,
      overLimitCount: 0,
    };
  }

  // Split blocks while preserving exact blank-line separator counts between blocks
  const rawChunks = trimmed.split(/(\n{2,})/);
  const cues = [];
  const unparsedBlocks = [];
  let maxEndMs = 0;
  let overLimitCount = 0;

  for (let i = 0; i < rawChunks.length; i += 2) {
    const blockText = rawChunks[i];
    const separatorAfter = i + 1 < rawChunks.length ? rawChunks[i + 1] : '';
    const lines = blockText.split('\n');
    let tcLineIdx = -1;
    let tcMatch = null;
    for (let li = 0; li < Math.min(lines.length, 3); li++) {
      const m = lines[li].match(TIMECODE_LINE_RE);
      if (m) {
        tcLineIdx = li;
        tcMatch = m;
        break;
      }
    }

    if (tcLineIdx < 0 || !tcMatch) {
      unparsedBlocks.push({
        blockOrder: cues.length + unparsedBlocks.length,
        raw: blockText,
        separatorAfter,
      });
      continue;
    }

    const headerLines = lines.slice(0, tcLineIdx);
    const indexLabel = headerLines.length > 0 ? headerLines[headerLines.length - 1].trim() : String(cues.length + 1);
    const timecodeLine = lines[tcLineIdx];
    const startTc = tcMatch[1];
    const endTc = tcMatch[2];
    const startMs = parseTimecodeMs(startTc);
    const endMs = parseTimecodeMs(endTc);
    if (endMs > maxEndMs) maxEndMs = endMs;

    const text = lines.slice(tcLineIdx + 1).join('\n');
    const charCount = countSubtitleChars(text);
    const isOverLimit = charCount > 20;
    if (isOverLimit) overLimitCount++;

    cues.push({
      cueIndex: cues.length,
      blockOrder: cues.length + unparsedBlocks.length,
      indexLabel,
      headerLines,
      timecodeLine,
      startTc,
      endTc,
      startMs,
      endMs,
      durationMs: Math.max(0, endMs - startMs),
      text,
      charCount,
      isOverLimit,
      separatorAfter,
    });
  }

  return {
    hasBom,
    eol,
    hasTrailingNewline,
    leadingBlanks,
    trailingBlanks,
    cues,
    unparsedBlocks,
    totalDurationMs: maxEndMs,
    overLimitCount,
  };
}

export function serializeSrt(parsed) {
  if (!parsed || typeof parsed !== 'object') return '';
  const eol = parsed.eol === '\r\n' ? '\r\n' : '\n';
  const items = [
    ...(parsed.cues || []).map((c) => ({
      order: c.blockOrder,
      separatorAfter: c.separatorAfter ?? '\n\n',
      text: [
        ...(Array.isArray(c.headerLines) ? c.headerLines : [c.indexLabel]),
        c.timecodeLine,
        ...String(c.text ?? '').replace(/\r\n/g, '\n').split('\n'),
      ].join('\n'),
    })),
    ...(parsed.unparsedBlocks || []).map((u) => ({
      order: u.blockOrder,
      separatorAfter: u.separatorAfter ?? '\n\n',
      text: String(u.raw ?? '').replace(/\r\n/g, '\n'),
    })),
  ].sort((a, b) => a.order - b.order);

  const parts = [];
  if (parsed.leadingBlanks > 0) parts.push('\n'.repeat(parsed.leadingBlanks));
  for (let i = 0; i < items.length; i++) {
    parts.push(items[i].text);
    if (i < items.length - 1) {
      parts.push(items[i].separatorAfter || '\n\n');
    }
  }
  if (parsed.trailingBlanks > 0) {
    parts.push('\n'.repeat(parsed.trailingBlanks));
  } else if (parsed.hasTrailingNewline && items.length > 0) {
    parts.push('\n');
  }

  const joined = parts.join('').replace(/\n/g, eol);
  return (parsed.hasBom ? '\uFEFF' : '') + joined;
}

export function updateSrtCueText(raw, cueIndex, newText) {
  const parsed = parseSrt(raw);
  const cue = parsed.cues[cueIndex];
  if (!cue) {
    throw new Error(`Subtitle cue #${cueIndex + 1} not found`);
  }
  // Never allow blank-line injection that would split an SRT block and corrupt timeline structure
  const sanitized = String(newText ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{2,}/g, '\n');
  cue.text = sanitized;
  cue.charCount = countSubtitleChars(sanitized);
  cue.isOverLimit = cue.charCount > 20;
  return {
    content: serializeSrt(parsed),
    cue,
    parsed,
  };
}

export function patchSrtCues(raw, patches = []) {
  const parsed = parseSrt(raw);
  const appliedIds = [];
  const unmatchedIds = [];
  const failedIds = [];
  const results = [];

  if (parsed.cues.length === 0) {
    const allIds = patches.map((p, idx) => (p?.id !== undefined && p?.id !== null ? String(p.id) : String(idx)));
    return {
      ok: false,
      appliedCount: 0,
      appliedIds: [],
      unmatchedIds: allIds,
      failedIds: [],
      results: allIds.map((id) => ({ id, status: 'unmatched', reason: 'no-cues' })),
      message: '未解析到标准 SRT 字幕条目，请切到「源码直编」修改',
    };
  }

  const applyAt = (cue, start, end, newText) => {
    cue.text = cue.text.slice(0, start) + newText + cue.text.slice(end);
    cue.charCount = countSubtitleChars(cue.text);
    cue.isOverLimit = cue.charCount > 20;
  };

  let appliedCount = 0;
  for (let patchIdx = 0; patchIdx < patches.length; patchIdx++) {
    const patch = patches[patchIdx];
    const patchId = patch?.id !== undefined && patch?.id !== null ? String(patch.id) : String(patchIdx);
    const oldText = String(patch?.oldText ?? '');
    const newText = String(patch?.newText ?? '')
      .replace(/\r\n/g, '\n')
      .replace(/\n{2,}/g, '\n');
    if (!oldText) {
      unmatchedIds.push(patchId);
      results.push({ id: patchId, status: 'unmatched', reason: 'empty', message: '原台词为空' });
      continue;
    }

    // Protect timeline/index: reject patches targeting a timecode pattern
    if (TIMECODE_LINE_RE.test(oldText.trim())) {
      failedIds.push(patchId);
      results.push({ id: patchId, status: 'failed', reason: 'timecode-locked', message: '序号与时间码已锁定禁止修改' });
      continue;
    }

    // Strict coordinate targeting: when cueIndex is provided, NEVER fall back to searching other cues!
    const hasCueCoord = patch?.cueIndex !== undefined && patch?.cueIndex !== null;
    if (hasCueCoord) {
      const cueIdx = Number(patch.cueIndex);
      const cue = Number.isInteger(cueIdx) ? parsed.cues[cueIdx] : null;
      if (!cue) {
        unmatchedIds.push(patchId);
        results.push({ id: patchId, status: 'unmatched', reason: 'cue-not-found', message: `未找到指定字幕条 #${cueIdx + 1}` });
        continue;
      }

      const hasOffsets = Number.isInteger(patch?.startOffset) && Number.isInteger(patch?.endOffset);
      if (hasOffsets) {
        const s = patch.startOffset;
        const e = patch.endOffset;
        if (s >= 0 && e >= s && e <= cue.text.length && cue.text.slice(s, e) === oldText) {
          applyAt(cue, s, e, newText);
          appliedCount++;
          appliedIds.push(patchId);
          results.push({ id: patchId, status: 'applied' });
        } else {
          unmatchedIds.push(patchId);
          results.push({ id: patchId, status: 'unmatched', reason: 'offset-mismatch', message: `字幕条 #${cueIdx + 1} 选区偏移失配，已保留待改项` });
        }
        continue;
      }

      const cueHits = [];
      let from = 0;
      while (true) {
        const idx = cue.text.indexOf(oldText, from);
        if (idx < 0) break;
        cueHits.push(idx);
        from = idx + 1;
      }

      const rawOcc = patch?.occurrence !== undefined && patch?.occurrence !== null
        ? patch.occurrence
        : (patch?.occurrenceIndex !== undefined && patch?.occurrenceIndex !== null ? patch.occurrenceIndex : null);
      const hasOcc = rawOcc !== null;
      const occ = hasOcc ? Number(rawOcc) : null;

      if (hasOcc) {
        if (Number.isInteger(occ) && occ >= 0 && occ < cueHits.length) {
          applyAt(cue, cueHits[occ], cueHits[occ] + oldText.length, newText);
          appliedCount++;
          appliedIds.push(patchId);
          results.push({ id: patchId, status: 'applied' });
        } else {
          unmatchedIds.push(patchId);
          results.push({
            id: patchId,
            status: 'unmatched',
            reason: 'occurrence-out-of-range',
            message: `字幕条 #${cueIdx + 1} 内指定次序超出匹配数量（共 ${cueHits.length} 处），已保留待改项`,
          });
        }
        continue;
      }

      if (cueHits.length === 1) {
        applyAt(cue, cueHits[0], cueHits[0] + oldText.length, newText);
        appliedCount++;
        appliedIds.push(patchId);
        results.push({ id: patchId, status: 'applied' });
        continue;
      }

      if (cueHits.length > 1) {
        unmatchedIds.push(patchId);
        results.push({ id: patchId, status: 'unmatched', reason: 'ambiguous-in-cue', message: `字幕条 #${cueIdx + 1} 内有 ${cueHits.length} 处相同文案且无精确次序，已保留待改项` });
        continue;
      }

      // Full-cue trim fallback only when no occurrence constraint was requested
      if (cue.text.trim() === oldText.trim()) {
        cue.text = newText;
        cue.charCount = countSubtitleChars(cue.text);
        cue.isOverLimit = cue.charCount > 20;
        appliedCount++;
        appliedIds.push(patchId);
        results.push({ id: patchId, status: 'applied' });
        continue;
      }

      unmatchedIds.push(patchId);
      results.push({ id: patchId, status: 'unmatched', reason: 'not-found-in-cue', message: `指定字幕条 #${cueIdx + 1} 中未找到原文，已保留待改项（禁止误改其他字幕条）` });
      continue;
    }

    // No cueIndex specified: search only inside cue dialogue texts (never index/timecode), require unique match
    const matches = [];
    for (const cue of parsed.cues) {
      let from = 0;
      while (true) {
        const idx = cue.text.indexOf(oldText, from);
        if (idx < 0) break;
        matches.push({ cue, idx });
        from = idx + 1;
      }
    }
    if (matches.length === 0) {
      unmatchedIds.push(patchId);
      results.push({ id: patchId, status: 'unmatched', reason: 'not-found', message: '未在字幕台词中找到原文本' });
      continue;
    }

    const rawGlobalOcc = patch?.occurrence !== undefined && patch?.occurrence !== null
      ? patch.occurrence
      : (patch?.occurrenceIndex !== undefined && patch?.occurrenceIndex !== null ? patch.occurrenceIndex : null);
    const hasGlobalOcc = rawGlobalOcc !== null;
    const globalOcc = hasGlobalOcc ? Number(rawGlobalOcc) : null;

    let chosen = null;
    if (hasGlobalOcc) {
      if (Number.isInteger(globalOcc) && globalOcc >= 0 && globalOcc < matches.length) {
        chosen = matches[globalOcc];
      } else {
        unmatchedIds.push(patchId);
        results.push({
          id: patchId,
          status: 'unmatched',
          reason: 'occurrence-out-of-range',
          message: `指定字幕匹配次序超出范围（共 ${matches.length} 处），已保留待改项`,
        });
        continue;
      }
    } else if (matches.length === 1) {
      chosen = matches[0];
    } else if (patch?.context) {
      const ctxNorm = String(patch.context).trim();
      const ctxHits = matches.filter((m) => m.cue.text.includes(ctxNorm) || ctxNorm.includes(m.cue.text.trim()));
      if (ctxHits.length === 1) chosen = ctxHits[0];
    }

    if (chosen) {
      applyAt(chosen.cue, chosen.idx, chosen.idx + oldText.length, newText);
      appliedCount++;
      appliedIds.push(patchId);
      results.push({ id: patchId, status: 'applied' });
    } else {
      unmatchedIds.push(patchId);
      results.push({ id: patchId, status: 'unmatched', reason: 'ambiguous', message: `共有 ${matches.length} 条字幕包含相同文本且无法唯一定位` });
    }
  }

  if (appliedCount === 0) {
    return {
      ok: false,
      appliedCount: 0,
      appliedIds,
      unmatchedIds,
      failedIds,
      results,
      message: results[0]?.message || '未能在字幕台词正文中唯一定位目标文案（序号与时间码已锁定防误改）',
    };
  }

  return {
    ok: true,
    appliedCount,
    appliedIds,
    unmatchedIds,
    failedIds,
    results,
    content: serializeSrt(parsed),
    parsed,
  };
}

export function extractSrtPlainText(rawOrParsed) {
  const parsed = typeof rawOrParsed === 'string' ? parseSrt(rawOrParsed) : rawOrParsed;
  if (!parsed || !Array.isArray(parsed.cues)) return '';
  return parsed.cues
    .map((c) => String(c.text || '').trim())
    .filter(Boolean)
    .join('\n');
}
