import {
  countSubtitleChars,
  extractSrtPlainText,
  formatDurationMs,
  parseSrt,
  updateSrtCueText,
} from '../worker/srtUtils.js';

// Pure-text statistics (character count + spoken-word duration estimate)
export function computeTextStats(content = '', wpm = 240) {
  const str = String(content || '');
  const compact = str.replace(/\s+/g, '');
  const charCount = [...compact].length;
  const totalLines = str ? str.replace(/\r\n/g, '\n').split('\n').length : 0;
  const speed = Math.max(60, Number(wpm) || 240);
  const totalSeconds = charCount > 0 ? Math.max(1, Math.round((charCount / speed) * 60)) : 0;
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  const durationLabel = mins > 0
    ? (secs > 0 ? `约 ${mins} 分 ${secs} 秒` : `约 ${mins} 分钟`)
    : `约 ${secs} 秒`;
  return { charCount, totalLines, speed, totalSeconds, durationLabel };
}

// Render frameless pure-text (.txt) view preserving paragraphs and empty lines without Markdown distortion
export function renderTxtReadView({
  content,
  wpm,
  paper,
  readOnly = false,
  onCommitContent,
  onCancelEdit,
  onCycleWpm,
  readInlineEditableText,
  placeCaretAtPoint,
  hidePopover,
}) {
  const rawContent = String(content || '');
  const normalized = rawContent.replace(/\r\n/g, '\n');
  const eol = rawContent.includes('\r\n') ? '\r\n' : '\n';
  const eolLen = eol.length;
  const stats = computeTextStats(content, wpm);

  const eyebrow = document.createElement('div');
  eyebrow.className = 'paper-eyebrow';
  const left = document.createElement('span');
  const dot = document.createElement('span');
  dot.className = 'eyebrow-dot';
  left.append(
    dot,
    document.createTextNode(
      `${readOnly ? '纯文本只读预览' : '纯文本直编'} · ${stats.charCount} 字 · ${stats.durationLabel}（${stats.speed}字/分）`
    )
  );
  left.style.cursor = 'pointer';
  left.title = '点击切换口播参考语速（220 / 240 / 280 字/分）';
  left.onclick = () => onCycleWpm?.();

  const right = document.createElement('span');
  right.textContent = readOnly ? '超长截断只读保护 · 仅支持浏览' : '划词即改 · 双击段落原地直改';
  eyebrow.append(left, right);
  paper.append(eyebrow);

  const container = document.createElement('div');
  container.className = 'txt-doc';

  const lines = normalized.split('\n');
  // Track exact character offset of each line in the original rawContent
  const lineOffsets = [];
  let rawCursor = 0;
  for (let li = 0; li < lines.length; li++) {
    lineOffsets.push(rawCursor);
    rawCursor += lines[li].length + (li < lines.length - 1 ? eolLen : 0);
  }

  // Group contiguous non-empty lines into editable paragraph blocks while preserving exact blank-line runs
  const segments = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].trim() === '') {
      let blankCount = 0;
      const startLine = i;
      while (i < lines.length && lines[i].trim() === '') {
        blankCount++;
        i++;
      }
      segments.push({ type: 'blank', startLine, count: blankCount });
    } else {
      const startLine = i;
      const blockLines = [];
      while (i < lines.length && lines[i].trim() !== '') {
        blockLines.push(lines[i]);
        i++;
      }
      const endLine = i - 1;
      const srcStart = lineOffsets[startLine];
      const srcEnd = lineOffsets[endLine] + lines[endLine].length;
      segments.push({ type: 'para', startLine, srcStart, srcEnd, text: blockLines.join('\n') });
    }
  }

  let paraOrder = 0;
  segments.forEach((seg, segIdx) => {
    if (seg.type === 'blank') {
      // One blank line between paragraphs is natural spacing; extra blank lines get visible spacers
      const extra = segIdx === 0 || segIdx === segments.length - 1 ? seg.count : Math.max(0, seg.count - 1);
      for (let b = 0; b < extra; b++) {
        const sp = document.createElement('div');
        sp.className = 'txt-blank-spacer';
        container.append(sp);
      }
      return;
    }

    paraOrder++;
    const currentParaIdx = paraOrder;
    const pEl = document.createElement('div');
    pEl.className = 'txt-block';
    pEl.dataset.loc = `第 ${currentParaIdx} 段`;
    pEl.dataset.txtSegIdx = String(segIdx);
    pEl.dataset.srcStart = String(seg.srcStart);
    pEl.dataset.srcEnd = String(seg.srcEnd);
    pEl.dataset.eolLen = String(eolLen);
    pEl.textContent = seg.text;

    if (!readOnly) pEl.addEventListener('dblclick', (dblEvent) => {
      if (pEl.classList.contains('editing')) return;
      hidePopover();
      const initialVal = seg.text;
      pEl.classList.add('editing');
      pEl.dataset.hadTrailingNewline = initialVal.endsWith('\n') ? '1' : '0';
      try {
        pEl.contentEditable = 'plaintext-only';
      } catch {
        pEl.contentEditable = 'true';
      }
      if (pEl.contentEditable !== 'plaintext-only') pEl.contentEditable = 'true';
      pEl.spellcheck = false;

      let finished = false;
      const cleanup = () => {
        pEl.removeEventListener('blur', onBlur);
        pEl.removeEventListener('keydown', onKeydown);
        pEl.removeEventListener('paste', onPaste);
        pEl.contentEditable = 'false';
        pEl.classList.remove('editing');
      };

      const onPaste = (ev) => {
        ev.preventDefault();
        const plain = ev.clipboardData?.getData('text/plain') ?? '';
        if (!plain) return;
        if (typeof document.execCommand === 'function') {
          document.execCommand('insertText', false, plain);
        }
      };

      const commit = () => {
        if (finished) return;
        finished = true;
        const nextVal = readInlineEditableText(pEl);
        cleanup();
        if (nextVal === initialVal) return;
        const rebuiltLines = [];
        segments.forEach((s, idx) => {
          if (s.type === 'blank') {
            for (let k = 0; k < s.count; k++) rebuiltLines.push('');
          } else {
            const txt = idx === segIdx ? nextVal : s.text;
            rebuiltLines.push(...txt.replace(/\r\n/g, '\n').split('\n'));
          }
        });
        onCommitContent(rebuiltLines.join(eol));
      };

      const cancel = () => {
        if (finished) return;
        finished = true;
        cleanup();
        onCancelEdit();
      };

      const onBlur = () => commit();
      const onKeydown = (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault();
          commit();
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          cancel();
        }
      };

      pEl.addEventListener('blur', onBlur);
      pEl.addEventListener('keydown', onKeydown);
      pEl.addEventListener('paste', onPaste);
      placeCaretAtPoint(pEl, dblEvent.clientX, dblEvent.clientY);
    });

    container.append(pEl);
  });

  if (paraOrder === 0) {
    const emptyP = document.createElement('div');
    emptyP.className = 'txt-block';
    emptyP.style.color = 'var(--text-2)';
    emptyP.textContent = '（空文本文件，可切到「源码直编」开始输入）';
    container.append(emptyP);
  }

  paper.append(container);
}

// Render dedicated SRT subtitle view with locked index/timecode and editable dialogue lines
export function renderSrtStructuredView({
  content,
  paper,
  readOnly = false,
  onCommitContent,
  onCancelEdit,
  onSwitchToSource,
  readInlineEditableText,
  placeCaretAtPoint,
  hidePopover,
}) {
  const parsed = parseSrt(content);

  const eyebrow = document.createElement('div');
  eyebrow.className = 'paper-eyebrow';
  const left = document.createElement('span');
  const dot = document.createElement('span');
  dot.className = 'eyebrow-dot';
  left.append(dot, document.createTextNode(readOnly ? 'SRT 字幕只读预览' : 'SRT 字幕专享视图'));
  const right = document.createElement('span');
  right.textContent = readOnly ? '超长截断只读保护 · 仅支持浏览' : '🔒 序号与时间码已锁定 · 双击台词原地改';
  eyebrow.append(left, right);
  paper.append(eyebrow);

  const summary = document.createElement('div');
  summary.className = 'srt-summary-bar';
  const statCount = document.createElement('span');
  statCount.className = 'srt-summary-stat';
  statCount.textContent = `共 ${parsed.cues.length} 条字幕`;
  const statDur = document.createElement('span');
  statDur.className = 'srt-summary-stat';
  statDur.textContent = `· 总时长 ${formatDurationMs(parsed.totalDurationMs)}`;
  summary.append(statCount, statDur);

  if (parsed.overLimitCount > 0) {
    const statOver = document.createElement('span');
    statOver.className = 'srt-summary-stat srt-summary-warn';
    statOver.textContent = `· ${parsed.overLimitCount} 条超 20 字`;
    summary.append(statOver);
  }
  const lockTip = document.createElement('span');
  lockTip.className = 'srt-summary-lock-tip';
  lockTip.textContent = parsed.eol === '\r\n' ? '保持 CRLF' : '保持 LF';
  summary.append(lockTip);
  paper.append(summary);

  if (parsed.cues.length === 0) {
    const hint = document.createElement('div');
    hint.className = 'empty-card';
    hint.style.padding = '36px 20px';
    const h3 = document.createElement('h3');
    h3.textContent = '未检测到标准 SRT 时间轴格式';
    const p = document.createElement('p');
    p.textContent = '可切到右侧「源码直编」查看并修复原始字幕内容。';
    const actions = document.createElement('div');
    actions.className = 'empty-card-actions';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn subtle small';
    btn.textContent = '切到源码直编';
    btn.onclick = () => onSwitchToSource?.();
    actions.append(btn);
    hint.append(h3, p, actions);
    paper.append(hint);
    return;
  }

  const list = document.createElement('div');
  list.className = 'srt-list';

  for (const cue of parsed.cues) {
    const card = document.createElement('div');
    card.className = `srt-cue${cue.isOverLimit ? ' over-limit' : ''}`;
    card.dataset.srtCueIndex = String(cue.cueIndex);

    const head = document.createElement('div');
    head.className = 'srt-cue-head';

    const idxBadge = document.createElement('span');
    idxBadge.className = 'srt-index-badge';
    idxBadge.textContent = `#${cue.indexLabel}`;
    idxBadge.title = '序号已锁定防误改（如需改时间轴请切「源码直编」）';

    const tcLock = document.createElement('span');
    tcLock.className = 'srt-timecode-lock';
    tcLock.textContent = `🔒 ${cue.startTc} → ${cue.endTc}`;
    tcLock.title = '时间码默认锁定防误改，切右侧「源码直编」可应急调整';

    const durTag = document.createElement('span');
    durTag.className = 'srt-dur-tag';
    durTag.textContent = `${(cue.durationMs / 1000).toFixed(1)}s`;

    const charPill = document.createElement('span');
    charPill.className = `srt-char-pill${cue.isOverLimit ? ' over' : ''}`;
    charPill.textContent = cue.isOverLimit ? `${cue.charCount} 字 · 超 20 字` : `${cue.charCount} 字`;
    if (cue.isOverLimit) {
      charPill.title = '单条字幕超过 20 字，播出可能偏长或折行';
    }

    head.append(idxBadge, tcLock, durTag, charPill);

    const textEl = document.createElement('div');
    textEl.className = 'srt-cue-text';
    textEl.dataset.loc = `字幕 #${cue.indexLabel}（${cue.startTc}）`;
    textEl.dataset.srtCueIndex = String(cue.cueIndex);
    textEl.textContent = cue.text;

    if (!readOnly) textEl.addEventListener('dblclick', (dblEvent) => {
      if (card.classList.contains('editing')) return;
      hidePopover();
      const initialVal = cue.text;
      card.classList.add('editing');
      textEl.dataset.hadTrailingNewline = initialVal.endsWith('\n') ? '1' : '0';
      try {
        textEl.contentEditable = 'plaintext-only';
      } catch {
        textEl.contentEditable = 'true';
      }
      if (textEl.contentEditable !== 'plaintext-only') textEl.contentEditable = 'true';
      textEl.spellcheck = false;

      let finished = false;
      const updateLiveCount = () => {
        const curText = readInlineEditableText(textEl);
        const cnt = countSubtitleChars(curText);
        const over = cnt > 20;
        charPill.className = `srt-char-pill${over ? ' over' : ''}`;
        charPill.textContent = over ? `${cnt} 字 · 超 20 字` : `${cnt} 字`;
        card.classList.toggle('over-limit', over);
      };

      const cleanup = () => {
        textEl.removeEventListener('input', updateLiveCount);
        textEl.removeEventListener('blur', onBlur);
        textEl.removeEventListener('keydown', onKeydown);
        textEl.removeEventListener('paste', onPaste);
        textEl.contentEditable = 'false';
        card.classList.remove('editing');
      };

      const onPaste = (ev) => {
        ev.preventDefault();
        const plain = (ev.clipboardData?.getData('text/plain') ?? '').replace(/\r\n/g, '\n').replace(/\n{2,}/g, '\n');
        if (!plain) return;
        if (typeof document.execCommand === 'function') {
          document.execCommand('insertText', false, plain);
        }
        updateLiveCount();
      };

      const commit = () => {
        if (finished) return;
        finished = true;
        const nextVal = readInlineEditableText(textEl).replace(/\r\n/g, '\n').replace(/\n{2,}/g, '\n');
        cleanup();
        if (nextVal === initialVal) return;
        const updated = updateSrtCueText(content, cue.cueIndex, nextVal);
        onCommitContent(updated.content);
      };

      const cancel = () => {
        if (finished) return;
        finished = true;
        cleanup();
        onCancelEdit();
      };

      const onBlur = () => commit();
      const onKeydown = (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault();
          commit();
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          cancel();
        }
      };

      textEl.addEventListener('input', updateLiveCount);
      textEl.addEventListener('blur', onBlur);
      textEl.addEventListener('keydown', onKeydown);
      textEl.addEventListener('paste', onPaste);
      placeCaretAtPoint(textEl, dblEvent.clientX, dblEvent.clientY);
    });

    card.append(head, textEl);
    list.append(card);
  }

  paper.append(list);
}

export { extractSrtPlainText };

// Build a strictly sanitized HTML document for isolated preview (preserves layout CSS, strips all scripts/handlers)
function sanitizeHtmlForIsolatedPreview(rawHtml = '') {
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(rawHtml || ''), 'text/html');
  doc.querySelectorAll('script, iframe, object, embed, base, meta[http-equiv="refresh" i]').forEach((el) => el.remove());

  const walker = doc.createTreeWalker(doc.documentElement, NodeFilter.SHOW_ELEMENT);
  let node;
  while ((node = walker.nextNode())) {
    for (const attr of [...node.attributes]) {
      const k = attr.name.toLowerCase();
      const v = attr.value.replace(/[\x00-\x20\x7f]/g, '').toLowerCase();
      if (
        k.startsWith('on') ||
        k === 'srcdoc' ||
        ((k === 'href' || k === 'xlink:href' || k === 'src' || k === 'action' || k === 'formaction') &&
          (v.startsWith('javascript:') || v.startsWith('vbscript:')))
      ) {
        node.removeAttribute(attr.name);
      }
    }
    if (node.tagName === 'FORM') {
      node.removeAttribute('action');
    }
  }

  const helperStyle = doc.createElement('style');
  helperStyle.textContent = `
    html, body { max-width: 100%; overflow-x: auto; }
    ::selection { background: rgba(250, 204, 21, 0.42); }
  `;
  (doc.head || doc.documentElement).appendChild(helperStyle);

  return {
    srcdoc: '<!doctype html>\n' + doc.documentElement.outerHTML,
    styles: [...doc.querySelectorAll('style')].map((s) => s.textContent || ''),
    bodyHtml: doc.body ? doc.body.innerHTML : '',
  };
}

function extractSelectionContextFromRoot(rootEl, range, selectedText) {
  let contextBefore = '';
  let contextAfter = '';
  let blockContext = '';
  let occurrenceIndex = -1;

  try {
    const startEl = range.startContainer.nodeType === 1
      ? range.startContainer
      : range.startContainer.parentElement;
    const blockEl = startEl?.closest?.('p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote, figcaption, div, section, article') || rootEl;
    blockContext = (blockEl?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 260);

    const pre = document.createRange();
    pre.selectNodeContents(rootEl);
    pre.setEnd(range.startContainer, range.startOffset);
    const beforeAll = pre.toString();
    contextBefore = beforeAll.slice(-100);

    const post = document.createRange();
    post.selectNodeContents(rootEl);
    post.setStart(range.endContainer, range.endOffset);
    contextAfter = post.toString().slice(0, 100);

    // Count exact occurrence index among visible text occurrences before this range
    const cleanNeedle = selectedText.trim();
    if (cleanNeedle) {
      let count = 0;
      let from = 0;
      while (true) {
        const idx = beforeAll.indexOf(cleanNeedle, from);
        if (idx < 0) break;
        count++;
        from = idx + 1;
      }
      occurrenceIndex = count;
    }
  } catch {}

  return { contextBefore, contextAfter, context: blockContext, occurrenceIndex };
}

// Render HTML sandboxed preview (iframe srcdoc with automatic Shadow DOM isolation fallback if host CSP sets frame-src 'none')
export function renderHtmlSandboxedPreview({
  content,
  paper,
  readOnly = false,
  onSelectText,
  onClearSelection,
}) {
  paper.classList.add('html-paper');
  const sanitized = sanitizeHtmlForIsolatedPreview(content);

  const meta = document.createElement('div');
  meta.className = 'html-preview-meta';
  const badge = document.createElement('span');
  badge.className = 'html-sandbox-badge';
  badge.textContent = readOnly ? '沙箱只读预览' : '沙箱预览 · 划词原地改字';
  const tip = document.createElement('span');
  tip.textContent = readOnly ? '超长截断只读保护 · 已禁用修改写回' : '仅改可见正文，保护样式、脚本与标签属性';
  meta.append(badge, tip);
  paper.append(meta);

  const shell = document.createElement('div');
  shell.className = 'html-preview-shell';
  paper.append(shell);

  let destroyed = false;
  let fallbackUsed = false;
  let resizeTimer = null;

  const mountShadowFallback = () => {
    if (destroyed || fallbackUsed) return;
    fallbackUsed = true;
    shell.replaceChildren();
    const host = document.createElement('div');
    host.className = 'html-shadow-sandbox';
    shell.append(host);
    const shadow = host.attachShadow({ mode: 'open' });

    const resetStyle = document.createElement('style');
    resetStyle.textContent = `:host { display: block; padding: 24px 28px; color: #17191e; background: #ffffff; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; }`;
    shadow.appendChild(resetStyle);

    for (const cssText of sanitized.styles) {
      const st = document.createElement('style');
      st.textContent = cssText;
      shadow.appendChild(st);
    }

    const wrap = document.createElement('div');
    wrap.className = 'html-shadow-body';
    const tmpDoc = new DOMParser().parseFromString(sanitized.bodyHtml, 'text/html');
    while (tmpDoc.body.firstChild) wrap.appendChild(tmpDoc.body.firstChild);
    shadow.appendChild(wrap);

    badge.textContent = '隔离预览 · 划词原地改字';

    const handleShadowMouseUp = () => {
      if (destroyed || readOnly) return;
      let sel = typeof shadow.getSelection === 'function' ? shadow.getSelection() : null;
      let range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
      let rawTxt = sel ? sel.toString() : '';

      if (!rawTxt.trim()) {
        const winSel = window.getSelection();
        if (winSel && typeof winSel.getComposedRanges === 'function') {
          try {
            const cr = winSel.getComposedRanges(shadow);
            if (cr && cr.length > 0 && !cr[0].collapsed) {
              const r = document.createRange();
              r.setStart(cr[0].startContainer, cr[0].startOffset);
              r.setEnd(cr[0].endContainer, cr[0].endOffset);
              range = r;
              rawTxt = r.toString();
            }
          } catch {}
        } else if (winSel && winSel.rangeCount > 0) {
          rawTxt = winSel.toString();
          range = winSel.getRangeAt(0);
        }
      }

      const txt = String(rawTxt || '').trim();
      if (!txt || !range) {
        onClearSelection?.();
        return;
      }
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const ctxInfo = extractSelectionContextFromRoot(wrap, range, txt);
      onSelectText({
        text: txt,
        location: 'HTML 页面预览',
        context: ctxInfo.context,
        target: {
          kind: 'html-preview',
          contextBefore: ctxInfo.contextBefore,
          contextAfter: ctxInfo.contextAfter,
          occurrenceIndex: ctxInfo.occurrenceIndex,
        },
        cx: rect.left + rect.width / 2,
        topY: rect.top,
        bottomY: rect.bottom,
      });
    };

    wrap.addEventListener('mouseup', handleShadowMouseUp);
    wrap.addEventListener('click', (ev) => {
      const a = ev.target?.closest?.('a');
      if (a) ev.preventDefault();
    });
  };

  // Attempt isolated <iframe sandbox="allow-same-origin" srcdoc="..."> first
  const iframe = document.createElement('iframe');
  iframe.className = 'html-preview-frame';
  iframe.setAttribute('sandbox', 'allow-same-origin');
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.title = 'HTML 单页沙箱预览';

  const onCspViolation = (ev) => {
    if (destroyed || fallbackUsed) return;
    if (ev.violatedDirective?.includes('frame-src') || ev.effectiveDirective?.includes('frame-src')) {
      mountShadowFallback();
    }
  };
  window.addEventListener('securitypolicyviolation', onCspViolation);

  const fallbackTimer = setTimeout(() => {
    if (destroyed || fallbackUsed) return;
    try {
      const idoc = iframe.contentDocument;
      if (!idoc || !idoc.body || idoc.body.childNodes.length === 0) {
        mountShadowFallback();
      }
    } catch {
      mountShadowFallback();
    }
  }, 240);

  iframe.addEventListener('load', () => {
    clearTimeout(fallbackTimer);
    if (destroyed || fallbackUsed) return;
    let idoc = null;
    try {
      idoc = iframe.contentDocument;
    } catch {
      mountShadowFallback();
      return;
    }
    if (!idoc || !idoc.body) {
      mountShadowFallback();
      return;
    }

    const syncIframeHeight = () => {
      if (destroyed || !iframe.isConnected) return;
      try {
        const h = Math.max(
          520,
          idoc.documentElement?.scrollHeight || 0,
          idoc.body?.scrollHeight || 0
        );
        iframe.style.height = `${Math.min(h + 28, 12000)}px`;
      } catch {}
    };
    syncIframeHeight();
    resizeTimer = setTimeout(syncIframeHeight, 260);

    idoc.addEventListener('click', (ev) => {
      const a = ev.target?.closest?.('a');
      if (a) ev.preventDefault();
    });

    idoc.addEventListener('mouseup', () => {
      if (destroyed || readOnly) return;
      const isel = idoc.getSelection?.();
      const rawTxt = isel?.toString() || '';
      const txt = rawTxt.trim();
      if (!txt || !isel || isel.rangeCount === 0) {
        onClearSelection?.();
        return;
      }
      const range = isel.getRangeAt(0);
      const localRect = range.getBoundingClientRect();
      const frameRect = iframe.getBoundingClientRect();
      const ctxInfo = extractSelectionContextFromRoot(idoc.body, range, txt);
      onSelectText({
        text: txt,
        location: 'HTML 页面预览',
        context: ctxInfo.context,
        target: {
          kind: 'html-preview',
          contextBefore: ctxInfo.contextBefore,
          contextAfter: ctxInfo.contextAfter,
          occurrenceIndex: ctxInfo.occurrenceIndex,
        },
        cx: frameRect.left + localRect.left + localRect.width / 2,
        topY: frameRect.top + localRect.top,
        bottomY: frameRect.top + localRect.bottom,
      });
    });
  });

  iframe.srcdoc = sanitized.srcdoc;
  shell.append(iframe);

  return {
    destroy() {
      destroyed = true;
      clearTimeout(fallbackTimer);
      clearTimeout(resizeTimer);
      window.removeEventListener('securitypolicyviolation', onCspViolation);
    },
  };
}

// Decode base64 chunks safely into Uint8Array
function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

let pdfEnginePromise = null;
async function loadPdfEngineLazy() {
  if (!pdfEnginePromise) {
    pdfEnginePromise = import('./pdf-engine.mjs')
      .then((mod) => {
        if (!mod?.pdfjsLib) throw new Error('PDF 引擎模块缺少 pdfjsLib 导出');
        return mod.pdfjsLib;
      })
      .catch((err) => {
        pdfEnginePromise = null;
        throw err;
      });
  }
  return pdfEnginePromise;
}

async function fetchPdfBytesChunked(file, callReadChunk, onProgress) {
  const parts = [];
  if (file.firstChunkB64) {
    parts.push(b64ToBytes(file.firstChunkB64));
  }
  let offset = parts.reduce((acc, p) => acc + p.length, 0);
  const totalSize = Number(file.size) || offset;
  const chunkSize = Math.min(360_000, Number(file.chunkSize) || 360_000);

  if (totalSize > 0) onProgress?.(Math.min(1, offset / totalSize));

  while (offset < totalSize) {
    const chunk = await callReadChunk({
      path: file.path,
      offset,
      length: chunkSize,
    });
    if (!chunk?.base64) break;
    const bytes = b64ToBytes(chunk.base64);
    parts.push(bytes);
    offset += bytes.length;
    if (totalSize > 0) onProgress?.(Math.min(1, offset / totalSize));
    if (chunk.done || bytes.length === 0) break;
  }

  const full = new Uint8Array(offset);
  let pos = 0;
  for (const p of parts) {
    full.set(p, pos);
    pos += p.length;
  }
  return full;
}

// Pure viewport-window virtualizer for long PDF documents (优化-4)
// Keeps only viewport-adjacent canvases resident in memory while preserving exact dimensions & text cache.
export function createPdfVirtualizer({ totalPages = 0, overscan = 3, maxActiveCanvases = 11 } = {}) {
  const renderedPages = new Set();
  let currentAnchor = 1;
  let total = Math.max(0, Number(totalPages) || 0);
  const margin = Math.max(1, Number(overscan) || 3);
  const maxCap = Math.max(3, Number(maxActiveCanvases) || 11);

  const computeActiveWindow = (visibleIterable, anchorPage = currentAnchor) => {
    if (total <= 0) return [];
    const vis = [];
    for (const p of visibleIterable || []) {
      const n = Number(p);
      if (Number.isInteger(n) && n >= 1 && n <= total) vis.push(n);
    }
    const anchor = Math.max(1, Math.min(total, Number(anchorPage) || vis[0] || currentAnchor || 1));
    currentAnchor = anchor;

    const minPage = vis.length ? Math.min(...vis) : anchor;
    const maxPage = vis.length ? Math.max(...vis) : anchor;
    const low = Math.max(1, minPage - margin);
    const high = Math.min(total, maxPage + margin);

    const windowPages = [];
    for (let p = low; p <= high; p++) windowPages.push(p);

    if (windowPages.length <= maxCap) {
      return windowPages;
    }

    // Prioritize pages closest to the active reading anchor
    windowPages.sort((a, b) => {
      const da = Math.abs(a - anchor);
      const db = Math.abs(b - anchor);
      if (da !== db) return da - db;
      return a - b;
    });
    return windowPages.slice(0, maxCap).sort((a, b) => a - b);
  };

  return {
    setTotalPages(n) {
      total = Math.max(0, Number(n) || 0);
    },
    getAnchor() {
      return currentAnchor;
    },
    markRendered(pageNum) {
      if (Number.isInteger(pageNum) && pageNum >= 1 && pageNum <= total) {
        renderedPages.add(pageNum);
      }
    },
    markEvicted(pageNum) {
      renderedPages.delete(pageNum);
    },
    clearRendered() {
      renderedPages.clear();
    },
    getRenderedPages() {
      return [...renderedPages].sort((a, b) => a - b);
    },
    planUpdate(visibleIterable, anchorPage = currentAnchor) {
      const activeWindow = computeActiveWindow(visibleIterable, anchorPage);
      const keepSet = new Set(activeWindow);
      const toRender = activeWindow.filter((p) => !renderedPages.has(p));
      const toEvict = [...renderedPages].filter((p) => !keepSet.has(p)).sort((a, b) => a - b);
      return { activeWindow, toRender, toEvict };
    },
  };
}

// Mount lazy-loaded PDF read-only viewer with viewport-window canvas virtualization + aligned transparent TextLayer
export function mountPdfReviewView({
  file,
  stage,
  scrollContainer,
  isDarkTheme,
  callReadChunk,
  onSelectText,
  onClearSelection,
  onReady,
}) {
  let destroyed = false;
  let pdfDoc = null;
  let pdfjsLib = null;
  let scale = 1.2;
  let currentPage = 1;
  let darkSoftPaper = Boolean(isDarkTheme);
  let renderSession = 0;
  let observer = null;
  const pageTextCache = new Map();       // pageNum -> extracted plain text (preserved across canvas evictions)
  const pageBaseDimensions = new Map();  // pageNum -> { width, height } at scale=1
  const pageCards = new Map();           // pageNum -> card element
  const pageEntriesByNum = new Map();    // pageNum -> { num, card, box, textLayer }
  const activeRenderTasks = new Map();   // pageNum -> pdfjs RenderTask
  const visiblePages = new Set();        // pageNums currently intersecting viewport
  const virtualizer = createPdfVirtualizer({ totalPages: 0, overscan: 3, maxActiveCanvases: 11 });

  const root = document.createElement('div');
  root.className = 'pdf-viewer-root';

  // Sticky PDF toolbar
  const toolbar = document.createElement('div');
  toolbar.className = 'pdf-toolbar';

  const btnZoomOut = document.createElement('button');
  btnZoomOut.type = 'button';
  btnZoomOut.className = 'pdf-tool-btn';
  btnZoomOut.textContent = '−';
  btnZoomOut.title = '缩小';

  const zoomLabel = document.createElement('span');
  zoomLabel.className = 'pdf-tool-label';
  zoomLabel.textContent = '120%';

  const btnZoomIn = document.createElement('button');
  btnZoomIn.type = 'button';
  btnZoomIn.className = 'pdf-tool-btn';
  btnZoomIn.textContent = '+';
  btnZoomIn.title = '放大';

  const btnFit = document.createElement('button');
  btnFit.type = 'button';
  btnFit.className = 'pdf-tool-btn';
  btnFit.textContent = '适合宽度';

  const pageJump = document.createElement('div');
  pageJump.className = 'pdf-page-jump';
  const btnPrev = document.createElement('button');
  btnPrev.type = 'button';
  btnPrev.className = 'pdf-tool-btn';
  btnPrev.textContent = '‹';
  btnPrev.title = '上一页';

  const pageInput = document.createElement('input');
  pageInput.type = 'number';
  pageInput.min = '1';
  pageInput.value = '1';
  pageInput.className = 'pdf-page-input';
  pageInput.ariaLabel = '跳转页码';

  const pageTotalLabel = document.createElement('span');
  pageTotalLabel.className = 'pdf-tool-label';
  pageTotalLabel.textContent = '/ —';

  const btnNext = document.createElement('button');
  btnNext.type = 'button';
  btnNext.className = 'pdf-tool-btn';
  btnNext.textContent = '›';
  btnNext.title = '下一页';

  pageJump.append(btnPrev, pageInput, pageTotalLabel, btnNext);

  const spacer = document.createElement('span');
  spacer.className = 'pdf-tool-spacer';

  const btnDarkPaper = document.createElement('button');
  btnDarkPaper.type = 'button';
  btnDarkPaper.className = `pdf-tool-btn${darkSoftPaper ? ' active' : ''}`;
  btnDarkPaper.textContent = darkSoftPaper ? '护眼深底' : '原色纸白';
  btnDarkPaper.title = '切换 PDF 页面深浅阅读底色';

  toolbar.append(btnZoomOut, zoomLabel, btnZoomIn, btnFit, pageJump, spacer, btnDarkPaper);

  const pagesWrap = document.createElement('div');
  pagesWrap.className = `pdf-pages${darkSoftPaper ? ' dark-soft-paper' : ''}`;

  const loadingCard = document.createElement('div');
  loadingCard.className = 'pdf-loading-card';
  loadingCard.textContent = '正在按需加载 PDF 渲染引擎…';
  pagesWrap.append(loadingCard);

  root.append(toolbar, pagesWrap);
  stage.replaceChildren(root);

  const setToolbarEnabled = (enabled) => {
    [btnZoomOut, btnZoomIn, btnFit, btnPrev, btnNext, pageInput, btnDarkPaper].forEach((el) => {
      el.disabled = !enabled;
    });
  };
  setToolbarEnabled(false);

  const scrollToPage = (num) => {
    if (!pdfDoc) return;
    const clamped = Math.max(1, Math.min(pdfDoc.numPages, Math.round(Number(num) || 1)));
    currentPage = clamped;
    pageInput.value = String(clamped);
    const card = pageCards.get(clamped);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  btnPrev.onclick = () => scrollToPage(currentPage - 1);
  btnNext.onclick = () => scrollToPage(currentPage + 1);
  pageInput.addEventListener('change', () => scrollToPage(pageInput.value));
  pageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      scrollToPage(pageInput.value);
    }
  });
  btnDarkPaper.onclick = () => {
    darkSoftPaper = !darkSoftPaper;
    pagesWrap.classList.toggle('dark-soft-paper', darkSoftPaper);
    btnDarkPaper.classList.toggle('active', darkSoftPaper);
    btnDarkPaper.textContent = darkSoftPaper ? '护眼深底' : '原色纸白';
  };

  const cancelAllRenderTasks = () => {
    for (const task of activeRenderTasks.values()) {
      try { task.cancel?.(); } catch {}
    }
    activeRenderTasks.clear();
  };

  const evictPageCanvas = (num) => {
    const item = pageEntriesByNum.get(num);
    if (!item) return;
    const inflight = activeRenderTasks.get(num);
    if (inflight) {
      try { inflight.cancel?.(); } catch {}
      activeRenderTasks.delete(num);
    }
    const existingCanvas = item.box.querySelector('canvas');
    if (existingCanvas) {
      // Zero canvas backing store to release GPU/RAM immediately while preserving box width/height placeholder & textLayer/cache
      existingCanvas.width = 0;
      existingCanvas.height = 0;
      existingCanvas.remove();
    }
    item.box.dataset.renderedSession = '';
    item.box.dataset.canvasState = 'evicted';
    virtualizer.markEvicted(num);
  };

  async function renderSinglePage(num, mySession) {
    const item = pageEntriesByNum.get(num);
    if (!item || !pdfDoc || destroyed || mySession !== renderSession) return;
    const { box, textLayer } = item;
    if (box.dataset.renderedSession === String(mySession) && box.querySelector('canvas')) return;
    box.dataset.renderedSession = String(mySession);
    box.dataset.canvasState = 'rendering';

    const page = await pdfDoc.getPage(num);
    if (destroyed || mySession !== renderSession) return;

    const baseVp = page.getViewport({ scale: 1 });
    pageBaseDimensions.set(num, { width: baseVp.width, height: baseVp.height });

    const viewport = page.getViewport({ scale });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    box.style.width = `${viewport.width}px`;
    box.style.height = `${viewport.height}px`;

    let canvas = box.querySelector('canvas');
    if (!canvas) {
      canvas = document.createElement('canvas');
      box.insertBefore(canvas, textLayer);
    }
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    const ctx2d = canvas.getContext('2d');
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    const renderTask = page.render({ canvasContext: ctx2d, viewport });
    activeRenderTasks.set(num, renderTask);
    try {
      await renderTask.promise;
    } catch (err) {
      if (err?.name === 'RenderingCancelledException') return;
      throw err;
    } finally {
      if (activeRenderTasks.get(num) === renderTask) {
        activeRenderTasks.delete(num);
      }
    }
    if (destroyed || mySession !== renderSession) return;
    box.dataset.canvasState = 'active';
    virtualizer.markRendered(num);

    // Build selectable transparent TextLayer aligned with rendered PDF glyphs (skip rebuilding if already built for this scale)
    if (textLayer.dataset.textScale === String(scale) && textLayer.childNodes.length > 0) {
      return;
    }
    const textContent = await page.getTextContent();
    if (destroyed || mySession !== renderSession) return;
    textLayer.replaceChildren();
    const frag = document.createDocumentFragment();
    const plainLines = [];
    let lastY = null;
    let lineBuf = [];

    for (const tItem of textContent.items) {
      if (typeof tItem.str !== 'string' || !tItem.str) continue;
      const tx = pdfjsLib.Util.transform(viewport.transform, tItem.transform);
      const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(tx[0]) || 12;
      const angle = Math.atan2(tx[1], tx[0]);
      const y = tx[5];

      if (lastY !== null && Math.abs(y - lastY) > fontHeight * 0.6) {
        if (lineBuf.length) plainLines.push(lineBuf.join(''));
        lineBuf = [tItem.str];
      } else {
        lineBuf.push(tItem.str);
      }
      lastY = y;

      const span = document.createElement('span');
      span.textContent = tItem.str;
      span.style.left = `${tx[4]}px`;
      span.style.top = `${y - fontHeight}px`;
      span.style.fontSize = `${Math.max(6, fontHeight)}px`;
      span.style.fontFamily = 'sans-serif';
      if (Math.abs(angle) > 0.01) {
        span.style.transform = `rotate(${angle}rad)`;
      }
      if (tItem.width > 0) {
        const expectedWidth = tItem.width * viewport.scale;
        span.style.width = `${expectedWidth}px`;
      }
      frag.append(span);
    }
    if (lineBuf.length) plainLines.push(lineBuf.join(''));
    textLayer.append(frag);
    textLayer.dataset.textScale = String(scale);
    pageTextCache.set(num, plainLines.join('\n').trim());
  }

  const syncVirtualizedWindow = (mySession, anchorPage = currentPage) => {
    if (!pdfDoc || destroyed || mySession !== renderSession) return;
    const plan = virtualizer.planUpdate(visiblePages, anchorPage);
    for (const evictNum of plan.toEvict) {
      evictPageCanvas(evictNum);
    }
    // Render anchor page first, then closest neighbors
    const prioritized = [...plan.toRender].sort((a, b) => Math.abs(a - anchorPage) - Math.abs(b - anchorPage));
    for (const renderNum of prioritized) {
      void renderSinglePage(renderNum, mySession).catch(() => {});
    }
  };

  const captureReadingAnchor = () => {
    if (!scrollContainer) return { pageNum: currentPage, offsetRatio: 0 };
    const containerRect = scrollContainer.getBoundingClientRect();
    let bestPage = currentPage;
    let bestDist = Infinity;
    let bestRatio = 0;

    const candidates = visiblePages.size > 0 ? [...visiblePages] : [currentPage];
    for (const pNum of candidates) {
      const card = pageCards.get(pNum);
      if (!card) continue;
      const rect = card.getBoundingClientRect();
      const dist = Math.abs(rect.top - containerRect.top);
      if (dist < bestDist) {
        bestDist = dist;
        bestPage = pNum;
        const h = Math.max(1, rect.height);
        bestRatio = Math.max(0, Math.min(1, (containerRect.top - rect.top) / h));
      }
    }
    return { pageNum: bestPage, offsetRatio: bestRatio };
  };

  async function buildPageShells({ anchorPage = null, anchorRatio = 0 } = {}) {
    if (!pdfDoc || destroyed) return;
    const mySession = ++renderSession;
    cancelAllRenderTasks();
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    visiblePages.clear();
    virtualizer.setTotalPages(pdfDoc.numPages);
    virtualizer.clearRendered();
    pageCards.clear();
    pageEntriesByNum.clear();
    pagesWrap.replaceChildren();
    zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    pageTotalLabel.textContent = `/ ${pdfDoc.numPages} 页`;
    pageInput.max = String(pdfDoc.numPages);

    const firstPage = await pdfDoc.getPage(1);
    if (destroyed || mySession !== renderSession) return;
    const firstBase = firstPage.getViewport({ scale: 1 });
    if (!pageBaseDimensions.has(1)) {
      pageBaseDimensions.set(1, { width: firstBase.width, height: firstBase.height });
    }

    for (let num = 1; num <= pdfDoc.numPages; num++) {
      const baseDim = pageBaseDimensions.get(num) || { width: firstBase.width, height: firstBase.height };
      const widthPx = baseDim.width * scale;
      const heightPx = baseDim.height * scale;

      const card = document.createElement('div');
      card.className = 'pdf-page-card';
      card.dataset.pageNum = String(num);

      const box = document.createElement('div');
      box.className = 'pdf-page-box';
      box.style.width = `${widthPx}px`;
      box.style.height = `${heightPx}px`;
      box.dataset.pageNum = String(num);
      box.dataset.loc = `第 ${num} 页`;
      box.dataset.canvasState = 'placeholder';

      const textLayer = document.createElement('div');
      textLayer.className = 'pdf-text-layer';
      textLayer.dataset.pageNum = String(num);
      textLayer.dataset.loc = `第 ${num} 页`;
      box.append(textLayer);

      const label = document.createElement('div');
      label.className = 'pdf-page-label';
      label.textContent = `第 ${num} 页 / 共 ${pdfDoc.numPages} 页`;

      card.append(box, label);
      pagesWrap.append(card);
      pageCards.set(num, card);
      pageEntriesByNum.set(num, { num, card, box, textLayer });
    }

    const targetPage = Math.max(1, Math.min(pdfDoc.numPages, Number(anchorPage) || currentPage || 1));
    currentPage = targetPage;
    if (document.activeElement !== pageInput) {
      pageInput.value = String(targetPage);
    }

    // Restore exact reading page scroll position immediately after zoom/rebuild
    if (anchorPage !== null && scrollContainer) {
      const targetCard = pageCards.get(targetPage);
      if (targetCard) {
        const cardTop = targetCard.offsetTop;
        const cardH = targetCard.offsetHeight || 0;
        const toolbarH = toolbar.offsetHeight || 0;
        scrollContainer.scrollTop = Math.max(0, cardTop - toolbarH - 12 + Math.round(cardH * anchorRatio));
      }
    }

    // Observe visible pages: render viewport window and evict far-away canvases to bound memory
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          if (destroyed || mySession !== renderSession) return;
          let highestRatio = -1;
          let bestVisiblePage = null;
          for (const ent of entries) {
            const pNum = Number(ent.target.dataset.pageNum);
            if (!Number.isInteger(pNum)) continue;
            if (ent.isIntersecting) {
              visiblePages.add(pNum);
              if (ent.intersectionRatio > highestRatio) {
                highestRatio = ent.intersectionRatio;
                bestVisiblePage = pNum;
              }
            } else {
              visiblePages.delete(pNum);
            }
          }
          if (bestVisiblePage !== null && highestRatio >= 0.2) {
            currentPage = bestVisiblePage;
            if (document.activeElement !== pageInput) {
              pageInput.value = String(bestVisiblePage);
            }
          } else if (visiblePages.size > 0 && !visiblePages.has(currentPage)) {
            currentPage = Math.min(...visiblePages);
            if (document.activeElement !== pageInput) {
              pageInput.value = String(currentPage);
            }
          }
          syncVirtualizedWindow(mySession, currentPage);
        },
        {
          root: scrollContainer || null,
          rootMargin: '420px 0px',
          threshold: [0.01, 0.2, 0.5],
        }
      );
      for (const item of pageEntriesByNum.values()) observer.observe(item.card);
    }

    // Immediately render the target reading page and its immediate neighbor
    visiblePages.add(targetPage);
    if (targetPage + 1 <= pdfDoc.numPages) visiblePages.add(targetPage + 1);
    syncVirtualizedWindow(mySession, targetPage);
  }

  const handleMouseUp = () => {
    if (destroyed) return;
    const sel = window.getSelection();
    const rawTxt = sel?.toString() || '';
    const txt = rawTxt.trim();
    if (!txt || !sel || sel.rangeCount === 0) {
      onClearSelection?.();
      return;
    }
    if (!pagesWrap.contains(sel.anchorNode)) return;
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    const el = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
    const pageBox = el?.closest?.('[data-page-num]');
    const pageNum = Number(pageBox?.dataset?.pageNum) || currentPage;
    onSelectText({
      text: txt,
      pageNum,
      location: `第 ${pageNum} 页`,
      cx: rect.left + rect.width / 2,
      topY: rect.top,
      bottomY: rect.bottom,
    });
  };
  pagesWrap.addEventListener('mouseup', handleMouseUp);

  const applyZoomKeepingPage = (nextScale) => {
    const anchor = captureReadingAnchor();
    scale = nextScale;
    void buildPageShells({ anchorPage: anchor.pageNum, anchorRatio: anchor.offsetRatio });
  };

  btnZoomOut.onclick = () => {
    applyZoomKeepingPage(Math.max(0.55, Number((scale - 0.15).toFixed(2))));
  };
  btnZoomIn.onclick = () => {
    applyZoomKeepingPage(Math.min(2.6, Number((scale + 0.15).toFixed(2))));
  };
  btnFit.onclick = async () => {
    if (!pdfDoc) return;
    const anchor = captureReadingAnchor();
    const base = pageBaseDimensions.get(anchor.pageNum) || pageBaseDimensions.get(1);
    let baseWidth = base?.width;
    if (!baseWidth) {
      const p1 = await pdfDoc.getPage(1);
      baseWidth = p1.getViewport({ scale: 1 }).width;
    }
    const avail = Math.max(300, (stage.clientWidth || 680) - 24);
    scale = Math.max(0.6, Math.min(2.2, Number((avail / baseWidth).toFixed(2))));
    void buildPageShells({ anchorPage: anchor.pageNum, anchorRatio: anchor.offsetRatio });
  };

  (async () => {
    try {
      pdfjsLib = await loadPdfEngineLazy();
      if (destroyed) return;
      loadingCard.textContent = '正在安全分片读取 PDF…';
      const bytes = await fetchPdfBytesChunked(file, callReadChunk, (pct) => {
        if (!destroyed && loadingCard.isConnected) {
          loadingCard.textContent = `正在读取 PDF（${Math.round(pct * 100)}%）…`;
        }
      });
      if (destroyed) return;
      loadingCard.textContent = '正在解析页面与透明文字层…';
      const task = pdfjsLib.getDocument({
        data: bytes,
        useWorkerFetch: false,
        isEvalSupported: false,
      });
      pdfDoc = await task.promise;
      if (destroyed) {
        await pdfDoc.destroy();
        return;
      }

      const p1 = await pdfDoc.getPage(1);
      const vp = p1.getViewport({ scale: 1 });
      const avail = Math.max(300, (stage.clientWidth || 680) - 24);
      scale = Math.max(0.65, Math.min(1.65, Number((avail / vp.width).toFixed(2))));
      setToolbarEnabled(true);
      await buildPageShells();
      onReady?.({ numPages: pdfDoc.numPages });
    } catch (err) {
      if (destroyed) return;
      loadingCard.textContent = `PDF 加载失败：${err instanceof Error ? err.message : String(err)}（可点击右上角「本地打开」查看）`;
    }
  })();

  return {
    getVirtualizationState() {
      return {
        totalPages: pdfDoc?.numPages || 0,
        currentPage,
        scale,
        activeCanvasPages: virtualizer.getRenderedPages(),
        cachedTextPages: [...pageTextCache.keys()].sort((a, b) => a - b),
      };
    },
    async extractFullMarkdown() {
      if (!pdfDoc) throw new Error('PDF 尚未加载完成');
      const title = String(file.name || 'PDF 文档').replace(/\.pdf$/i, '');
      const sections = [`# ${title}\n`, `> 提取自 \`${file.name}\`（共 ${pdfDoc.numPages} 页）\n`];
      for (let num = 1; num <= pdfDoc.numPages; num++) {
        let text = pageTextCache.get(num);
        if (text === undefined) {
          const page = await pdfDoc.getPage(num);
          const tc = await page.getTextContent();
          const lines = [];
          let lastY = null;
          let buf = [];
          for (const item of tc.items) {
            if (typeof item.str !== 'string' || !item.str) continue;
            const y = item.transform?.[5] ?? 0;
            const h = Math.abs(item.transform?.[3] ?? 12) || 12;
            if (lastY !== null && Math.abs(y - lastY) > h * 0.6) {
              if (buf.length) lines.push(buf.join(''));
              buf = [item.str];
            } else {
              buf.push(item.str);
            }
            lastY = y;
          }
          if (buf.length) lines.push(buf.join(''));
          text = lines.join('\n').trim();
          pageTextCache.set(num, text);
        }
        sections.push(`## 第 ${num} 页\n\n${text || '（本页无可提取文字，可能为扫描图片）'}\n`);
      }
      return sections.join('\n').trim() + '\n';
    },
    destroy() {
      destroyed = true;
      renderSession++;
      cancelAllRenderTasks();
      for (const pNum of virtualizer.getRenderedPages()) {
        evictPageCanvas(pNum);
      }
      pagesWrap.removeEventListener('mouseup', handleMouseUp);
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      if (pdfDoc) {
        void pdfDoc.destroy().catch(() => {});
        pdfDoc = null;
      }
    },
  };
}
