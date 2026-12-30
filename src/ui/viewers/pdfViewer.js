import * as pdfjsLib from 'pdfjs-dist/build/pdf.min.mjs';
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs';
import { t } from '../i18n.js';
import { createPdfVirtualizer } from '../richFormatViews.js';

globalThis.pdfjsWorker = pdfjsWorker;

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function loadChunkedBinary(file, ctx) {
  const parts = [];
  if (file.firstChunkB64) parts.push(b64ToBytes(file.firstChunkB64));
  let offset = parts.reduce((acc, p) => acc + p.length, 0);
  while (offset < file.size) {
    const chunk = await ctx.callTool('studio_read_chunk', {
      workingDir: ctx.workingDir,
      path: file.path,
      offset,
      length: file.chunkSize || 360000,
    });
    if (!chunk.base64) break;
    const bytes = b64ToBytes(chunk.base64);
    parts.push(bytes);
    offset += bytes.length;
    if (chunk.done) break;
  }
  const full = new Uint8Array(offset);
  let pos = 0;
  for (const p of parts) {
    full.set(p, pos);
    pos += p.length;
  }
  return full;
}

export function mountPdfViewer({ file, toolbar, body, ctx }) {
  let destroyed = false;
  let pdfDoc = null;
  let scale = 1.25;
  let currentPage = 1;
  let renderSession = 0;
  let observer = null;
  const pageTextCache = new Map();
  const pageBaseDims = new Map();
  const pageEntries = new Map();
  const activeRenderTasks = new Map();
  const visiblePages = new Set();
  const virtualizer = createPdfVirtualizer({ totalPages: 0, overscan: 3, maxActiveCanvases: 11 });

  toolbar.hidden = false;
  toolbar.replaceChildren();

  const zoomOut = document.createElement('button');
  zoomOut.className = 'mini-btn';
  zoomOut.textContent = '−';
  const zoomLabel = document.createElement('span');
  zoomLabel.className = 'toolbar-info';
  zoomLabel.textContent = '125%';
  const zoomIn = document.createElement('button');
  zoomIn.className = 'mini-btn';
  zoomIn.textContent = '+';
  const fitBtn = document.createElement('button');
  fitBtn.className = 'mini-btn';
  fitBtn.textContent = t('pdfZoomFit');

  const pageInfo = document.createElement('span');
  pageInfo.className = 'toolbar-info';
  pageInfo.textContent = t('pdfLoading');

  const quotePageBtn = document.createElement('button');
  quotePageBtn.className = 'mini-btn';
  quotePageBtn.textContent = t('pdfQuotePage');
  quotePageBtn.disabled = true;
  quotePageBtn.onclick = async () => {
    const txt = pageTextCache.get(currentPage) || '';
    if (txt.trim()) {
      ctx.quoteToDraft(txt.trim(), `${file.path} · ${t('page', { n: currentPage })}`);
    }
  };

  const spacer = document.createElement('span');
  spacer.className = 'toolbar-spacer';

  toolbar.append(zoomOut, zoomLabel, zoomIn, fitBtn, document.createElement('span'), quotePageBtn, spacer, pageInfo);

  const pagesWrap = document.createElement('div');
  pagesWrap.className = 'pdf-pages';
  pagesWrap.textContent = t('pdfLoading');
  body.replaceChildren(pagesWrap);

  const evictPageCanvas = (num) => {
    const entry = pageEntries.get(num);
    if (!entry) return;
    const task = activeRenderTasks.get(num);
    if (task) {
      try { task.cancel?.(); } catch {}
      activeRenderTasks.delete(num);
    }
    const canvas = entry.box.querySelector('canvas');
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas.remove();
    }
    entry.box.dataset.renderedSession = '';
    virtualizer.markEvicted(num);
  };

  async function renderSinglePage(num, mySession) {
    const entry = pageEntries.get(num);
    if (!entry || !pdfDoc || destroyed || mySession !== renderSession) return;
    const { box, textLayer } = entry;
    if (box.dataset.renderedSession === String(mySession) && box.querySelector('canvas')) return;
    box.dataset.renderedSession = String(mySession);

    const page = await pdfDoc.getPage(num);
    if (destroyed || mySession !== renderSession) return;
    const baseVp = page.getViewport({ scale: 1 });
    pageBaseDims.set(num, { width: baseVp.width, height: baseVp.height });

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
    const context = canvas.getContext('2d');
    context.setTransform(dpr, 0, 0, dpr, 0, 0);

    const task = page.render({ canvasContext: context, viewport });
    activeRenderTasks.set(num, task);
    try {
      await task.promise;
    } catch (err) {
      if (err?.name === 'RenderingCancelledException') return;
      throw err;
    } finally {
      if (activeRenderTasks.get(num) === task) activeRenderTasks.delete(num);
    }
    if (destroyed || mySession !== renderSession) return;
    virtualizer.markRendered(num);

    if (textLayer.dataset.textScale === String(scale) && textLayer.childNodes.length > 0) return;
    const textContent = await page.getTextContent();
    if (destroyed || mySession !== renderSession) return;
    textLayer.replaceChildren();
    const plainParts = [];
    for (const item of textContent.items) {
      if (!item.str) continue;
      plainParts.push(item.str);
      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
      const fontHeight = Math.hypot(tx[2], tx[3]);
      const span = document.createElement('span');
      span.textContent = item.str;
      span.style.left = `${tx[4]}px`;
      span.style.top = `${tx[5] - fontHeight}px`;
      span.style.fontSize = `${Math.max(6, fontHeight)}px`;
      span.style.fontFamily = 'sans-serif';
      if (item.width > 0) span.style.letterSpacing = '0px';
      textLayer.append(span);
    }
    textLayer.dataset.textScale = String(scale);
    pageTextCache.set(num, plainParts.join(' '));
  }

  const syncWindow = (mySession, anchorPage = currentPage) => {
    if (!pdfDoc || destroyed || mySession !== renderSession) return;
    const plan = virtualizer.planUpdate(visiblePages, anchorPage);
    for (const p of plan.toEvict) evictPageCanvas(p);
    for (const p of plan.toRender) void renderSinglePage(p, mySession).catch(() => {});
  };

  async function renderAllPages(keepPage = currentPage) {
    if (!pdfDoc || destroyed) return;
    const mySession = ++renderSession;
    for (const task of activeRenderTasks.values()) {
      try { task.cancel?.(); } catch {}
    }
    activeRenderTasks.clear();
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    visiblePages.clear();
    pageEntries.clear();
    virtualizer.setTotalPages(pdfDoc.numPages);
    virtualizer.clearRendered();
    pagesWrap.replaceChildren();
    zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    pageInfo.textContent = `${pdfDoc.numPages} ${t('pdfPage')}`;

    const p1 = await pdfDoc.getPage(1);
    if (destroyed || mySession !== renderSession) return;
    const base1 = p1.getViewport({ scale: 1 });
    if (!pageBaseDims.has(1)) pageBaseDims.set(1, { width: base1.width, height: base1.height });

    for (let num = 1; num <= pdfDoc.numPages; num++) {
      const dim = pageBaseDims.get(num) || { width: base1.width, height: base1.height };
      const box = document.createElement('div');
      box.className = 'pdf-page-box';
      box.style.width = `${dim.width * scale}px`;
      box.style.height = `${dim.height * scale}px`;
      box.dataset.pageNum = String(num);
      box.dataset.quoteLoc = `${file.path} · ${t('page', { n: num })}`;
      box.addEventListener('mouseenter', () => { currentPage = num; });

      const textLayer = document.createElement('div');
      textLayer.className = 'pdf-text-layer';
      box.append(textLayer);

      const label = document.createElement('div');
      label.className = 'pdf-page-label';
      label.textContent = `${t('page', { n: num })} / ${pdfDoc.numPages}`;

      pagesWrap.append(box, label);
      pageEntries.set(num, { num, box, textLayer });
    }

    const targetPage = Math.max(1, Math.min(pdfDoc.numPages, Number(keepPage) || 1));
    currentPage = targetPage;
    const anchorEntry = pageEntries.get(targetPage);
    if (anchorEntry && targetPage > 1) {
      body.scrollTop = Math.max(0, anchorEntry.box.offsetTop - 16);
    }

    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          if (destroyed || mySession !== renderSession) return;
          for (const ent of entries) {
            const pNum = Number(ent.target.dataset.pageNum);
            if (!Number.isInteger(pNum)) continue;
            if (ent.isIntersecting) {
              visiblePages.add(pNum);
              if (ent.intersectionRatio >= 0.25) currentPage = pNum;
            } else {
              visiblePages.delete(pNum);
            }
          }
          syncWindow(mySession, currentPage);
        },
        { root: body, rootMargin: '400px 0px', threshold: [0.01, 0.25] }
      );
      for (const entry of pageEntries.values()) observer.observe(entry.box);
    }

    visiblePages.add(targetPage);
    if (targetPage + 1 <= pdfDoc.numPages) visiblePages.add(targetPage + 1);
    syncWindow(mySession, targetPage);
    quotePageBtn.disabled = false;
  }

  zoomOut.onclick = () => { scale = Math.max(0.5, scale - 0.2); void renderAllPages(currentPage); };
  zoomIn.onclick = () => { scale = Math.min(2.8, scale + 0.2); void renderAllPages(currentPage); };
  fitBtn.onclick = async () => {
    if (!pdfDoc) return;
    const p1 = await pdfDoc.getPage(1);
    const vp = p1.getViewport({ scale: 1 });
    const avail = Math.max(280, body.clientWidth - 48);
    scale = Math.max(0.5, Math.min(2.2, avail / vp.width));
    void renderAllPages(currentPage);
  };

  (async () => {
    try {
      const bytes = await loadChunkedBinary(file, ctx);
      if (destroyed) return;
      const loadingTask = pdfjsLib.getDocument({ data: bytes });
      pdfDoc = await loadingTask.promise;
      if (destroyed) {
        await pdfDoc.destroy();
        return;
      }
      const p1 = await pdfDoc.getPage(1);
      const vp = p1.getViewport({ scale: 1 });
      const avail = Math.max(280, body.clientWidth - 48);
      scale = Math.max(0.65, Math.min(1.6, avail / vp.width));
      await renderAllPages(1);
    } catch (err) {
      if (!destroyed) {
        pagesWrap.textContent = `PDF error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
  })();

  return {
    save: async () => {},
    getSelectionLocation(selNode) {
      const el = selNode?.nodeType === 1 ? selNode : selNode?.parentElement;
      return el?.closest?.('[data-quote-loc]')?.dataset?.quoteLoc || `${file.path} · ${t('page', { n: currentPage })}`;
    },
    destroy() {
      destroyed = true;
      renderSession++;
      for (const task of activeRenderTasks.values()) {
        try { task.cancel?.(); } catch {}
      }
      activeRenderTasks.clear();
      for (const p of virtualizer.getRenderedPages()) evictPageCanvas(p);
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      if (pdfDoc) void pdfDoc.destroy().catch(() => {});
    },
  };
}
