import * as pdfjsLib from 'pdfjs-dist/build/pdf.min.mjs';
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs';
import { t } from '../i18n.js';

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
  const pageTextCache = new Map();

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

  async function renderAllPages() {
    if (!pdfDoc || destroyed) return;
    pagesWrap.replaceChildren();
    zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    pageInfo.textContent = `${pdfDoc.numPages} ${t('pdfPage')}`;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const maxRender = Math.min(pdfDoc.numPages, 60);
    for (let num = 1; num <= maxRender; num++) {
      if (destroyed) return;
      const page = await pdfDoc.getPage(num);
      const viewport = page.getViewport({ scale });

      const box = document.createElement('div');
      box.className = 'pdf-page-box';
      box.style.width = `${viewport.width}px`;
      box.style.height = `${viewport.height}px`;
      box.dataset.pageNum = String(num);
      box.dataset.quoteLoc = `${file.path} · ${t('page', { n: num })}`;
      box.addEventListener('mouseenter', () => { currentPage = num; });

      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      const context = canvas.getContext('2d');
      context.setTransform(dpr, 0, 0, dpr, 0, 0);

      const textLayer = document.createElement('div');
      textLayer.className = 'pdf-text-layer';
      box.append(canvas, textLayer);

      const label = document.createElement('div');
      label.className = 'pdf-page-label';
      label.textContent = `${t('page', { n: num })} / ${pdfDoc.numPages}`;

      pagesWrap.append(box, label);

      await page.render({ canvasContext: context, viewport }).promise;
      if (destroyed) return;

      // Build selectable text layer
      const textContent = await page.getTextContent();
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
        if (item.width > 0) {
          span.style.letterSpacing = '0px';
        }
        textLayer.append(span);
      }
      pageTextCache.set(num, plainParts.join(' '));
    }
    quotePageBtn.disabled = false;
  }

  zoomOut.onclick = () => { scale = Math.max(0.5, scale - 0.2); void renderAllPages(); };
  zoomIn.onclick = () => { scale = Math.min(2.8, scale + 0.2); void renderAllPages(); };
  fitBtn.onclick = async () => {
    if (!pdfDoc) return;
    const p1 = await pdfDoc.getPage(1);
    const vp = p1.getViewport({ scale: 1 });
    const avail = Math.max(280, body.clientWidth - 48);
    scale = Math.max(0.5, Math.min(2.2, avail / vp.width));
    void renderAllPages();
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
      // Initial fit width
      const p1 = await pdfDoc.getPage(1);
      const vp = p1.getViewport({ scale: 1 });
      const avail = Math.max(280, body.clientWidth - 48);
      scale = Math.max(0.65, Math.min(1.6, avail / vp.width));
      await renderAllPages();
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
      if (pdfDoc) void pdfDoc.destroy().catch(() => {});
    },
  };
}
