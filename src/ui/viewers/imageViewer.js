import { t } from '../i18n.js';
import { loadChunkedBinary } from './pdfViewer.js';

const COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#ffffff', '#111827'];

function drawArrow(ctx, x1, y1, x2, y2, width) {
  const headLen = Math.max(10, width * 4);
  const angle = Math.atan2(y2 - y1, x2 - x1);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}

export function mountImageViewer({ file, toolbar, body, ctx }) {
  let destroyed = false;
  let blobUrl = null;
  let baseCanvas = document.createElement('canvas');
  let baseCtx = baseCanvas.getContext('2d');
  let displayCanvas = document.createElement('canvas');
  let displayCtx = displayCanvas.getContext('2d');

  let tool = 'pen'; // select | pen | arrow | rect | text | crop
  let color = '#ef4444';
  let strokeWidth = 4;
  let zoom = 1;
  let annotations = [];
  let redoStack = [];
  let draftAction = null;
  let cropRect = null;
  let dirty = false;

  const setDirty = (val) => {
    dirty = val;
    ctx.setDirty(dirty);
    saveBtn.disabled = !dirty;
    saveAsBtn.disabled = !baseCanvas.width;
  };

  toolbar.hidden = false;
  toolbar.replaceChildren();

  const toolBtns = [];
  const tools = [
    ['pen', t('imgToolPen')],
    ['arrow', t('imgToolArrow')],
    ['rect', t('imgToolRect')],
    ['text', t('imgToolText')],
    ['crop', t('imgToolCrop')],
  ];
  for (const [id, label] of tools) {
    const b = document.createElement('button');
    b.className = 'mini-btn tool-btn' + (id === tool ? ' active' : '');
    b.textContent = label;
    b.onclick = () => {
      tool = id;
      cropRect = null;
      applyCropBtn.hidden = true;
      toolBtns.forEach((x) => x.classList.toggle('active', x.dataset.tool === id));
      redraw();
    };
    b.dataset.tool = id;
    toolBtns.push(b);
    toolbar.append(b);
  }

  const applyCropBtn = document.createElement('button');
  applyCropBtn.className = 'primary-btn small';
  applyCropBtn.textContent = t('imgApplyCrop');
  applyCropBtn.hidden = true;
  applyCropBtn.onclick = () => applyCrop();
  toolbar.append(applyCropBtn);

  const sep1 = document.createElement('span');
  sep1.className = 'toolbar-sep';
  toolbar.append(sep1);

  const colorDots = [];
  for (const c of COLORS) {
    const dot = document.createElement('button');
    dot.className = 'color-dot' + (c === color ? ' active' : '');
    dot.style.background = c;
    dot.onclick = () => {
      color = c;
      colorDots.forEach((d) => d.classList.toggle('active', d.dataset.color === c));
    };
    dot.dataset.color = c;
    colorDots.push(dot);
    toolbar.append(dot);
  }

  const undoBtn = document.createElement('button');
  undoBtn.className = 'mini-btn';
  undoBtn.textContent = t('imgUndo');
  undoBtn.onclick = () => {
    if (!annotations.length) return;
    redoStack.push(annotations.pop());
    setDirty(annotations.length > 0 || dirty);
    redraw();
  };

  const redoBtn = document.createElement('button');
  redoBtn.className = 'mini-btn';
  redoBtn.textContent = t('imgRedo');
  redoBtn.onclick = () => {
    if (!redoStack.length) return;
    annotations.push(redoStack.pop());
    setDirty(true);
    redraw();
  };

  const zoomOut = document.createElement('button');
  zoomOut.className = 'mini-btn';
  zoomOut.textContent = '−';
  zoomOut.onclick = () => { zoom = Math.max(0.25, zoom - 0.2); applyZoom(); };

  const zoomIn = document.createElement('button');
  zoomIn.className = 'mini-btn';
  zoomIn.textContent = '+';
  zoomIn.onclick = () => { zoom = Math.min(3, zoom + 0.2); applyZoom(); };

  const dimInfo = document.createElement('span');
  dimInfo.className = 'toolbar-info';

  const spacer = document.createElement('span');
  spacer.className = 'toolbar-spacer';

  const saveAsBtn = document.createElement('button');
  saveAsBtn.className = 'mini-btn';
  saveAsBtn.textContent = t('saveAs');
  saveAsBtn.disabled = true;
  saveAsBtn.onclick = () => saveImage(true);

  const saveBtn = document.createElement('button');
  saveBtn.className = 'primary-btn small';
  saveBtn.textContent = t('save');
  saveBtn.disabled = true;
  saveBtn.onclick = () => saveImage(false);

  toolbar.append(undoBtn, redoBtn, zoomOut, zoomIn, dimInfo, spacer, saveAsBtn, saveBtn);

  const stage = document.createElement('div');
  stage.className = 'img-stage';
  const wrap = document.createElement('div');
  wrap.className = 'img-canvas-wrap';
  wrap.append(displayCanvas);
  stage.append(wrap);
  body.replaceChildren(stage);

  function applyZoom() {
    if (!baseCanvas.width) return;
    displayCanvas.style.width = `${Math.round(baseCanvas.width * zoom)}px`;
    displayCanvas.style.height = `${Math.round(baseCanvas.height * zoom)}px`;
    dimInfo.textContent = `${baseCanvas.width}×${baseCanvas.height} · ${Math.round(zoom * 100)}%`;
  }

  function renderAnnotationsTo(targetCtx, list) {
    for (const a of list) {
      targetCtx.save();
      targetCtx.strokeStyle = a.color;
      targetCtx.fillStyle = a.color;
      targetCtx.lineWidth = a.width;
      targetCtx.lineCap = 'round';
      targetCtx.lineJoin = 'round';
      if (a.type === 'pen' && a.points.length > 1) {
        targetCtx.beginPath();
        targetCtx.moveTo(a.points[0].x, a.points[0].y);
        for (let i = 1; i < a.points.length; i++) targetCtx.lineTo(a.points[i].x, a.points[i].y);
        targetCtx.stroke();
      } else if (a.type === 'arrow') {
        drawArrow(targetCtx, a.x1, a.y1, a.x2, a.y2, a.width);
      } else if (a.type === 'rect') {
        targetCtx.strokeRect(a.x, a.y, a.w, a.h);
      } else if (a.type === 'text') {
        const fontSize = Math.max(16, Math.round(baseCanvas.width / 32));
        targetCtx.font = `700 ${fontSize}px sans-serif`;
        targetCtx.lineWidth = 3;
        targetCtx.strokeStyle = 'rgba(0,0,0,0.6)';
        targetCtx.strokeText(a.text, a.x, a.y);
        targetCtx.fillText(a.text, a.x, a.y);
      }
      targetCtx.restore();
    }
  }

  function redraw() {
    if (!baseCanvas.width) return;
    displayCtx.clearRect(0, 0, displayCanvas.width, displayCanvas.height);
    displayCtx.drawImage(baseCanvas, 0, 0);
    renderAnnotationsTo(displayCtx, annotations);
    if (draftAction) renderAnnotationsTo(displayCtx, [draftAction]);
    if (cropRect) {
      displayCtx.save();
      displayCtx.fillStyle = 'rgba(0,0,0,0.45)';
      displayCtx.fillRect(0, 0, displayCanvas.width, displayCanvas.height);
      displayCtx.clearRect(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
      displayCtx.drawImage(
        baseCanvas,
        cropRect.x, cropRect.y, cropRect.w, cropRect.h,
        cropRect.x, cropRect.y, cropRect.w, cropRect.h
      );
      displayCtx.strokeStyle = '#3b82f6';
      displayCtx.lineWidth = Math.max(2, Math.round(2 / zoom));
      displayCtx.setLineDash([6, 4]);
      displayCtx.strokeRect(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
      displayCtx.restore();
    }
  }

  function applyCrop() {
    if (!cropRect || Math.abs(cropRect.w) < 8 || Math.abs(cropRect.h) < 8) return;
    const x = Math.max(0, Math.round(Math.min(cropRect.x, cropRect.x + cropRect.w)));
    const y = Math.max(0, Math.round(Math.min(cropRect.y, cropRect.y + cropRect.h)));
    const w = Math.min(baseCanvas.width - x, Math.round(Math.abs(cropRect.w)));
    const h = Math.min(baseCanvas.height - y, Math.round(Math.abs(cropRect.h)));
    if (w < 4 || h < 4) return;

    // Flatten current annotations before cropping
    const merged = document.createElement('canvas');
    merged.width = baseCanvas.width;
    merged.height = baseCanvas.height;
    const mctx = merged.getContext('2d');
    mctx.drawImage(baseCanvas, 0, 0);
    renderAnnotationsTo(mctx, annotations);

    baseCanvas.width = w;
    baseCanvas.height = h;
    baseCtx = baseCanvas.getContext('2d');
    baseCtx.drawImage(merged, x, y, w, h, 0, 0, w, h);

    displayCanvas.width = w;
    displayCanvas.height = h;
    displayCtx = displayCanvas.getContext('2d');
    annotations = [];
    redoStack = [];
    cropRect = null;
    applyCropBtn.hidden = true;
    setDirty(true);
    applyZoom();
    redraw();
  }

  function canvasPoint(e) {
    const r = displayCanvas.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * displayCanvas.width,
      y: ((e.clientY - r.top) / r.height) * displayCanvas.height,
    };
  }

  let drawing = false;
  displayCanvas.addEventListener('mousedown', (e) => {
    const pt = canvasPoint(e);
    if (tool === 'text') {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'search-input';
      input.placeholder = t('imgTextPlaceholder');
      input.style.cssText = `position:absolute;left:${e.offsetX}px;top:${e.offsetY}px;width:180px;z-index:20;`;
      wrap.append(input);
      input.focus();
      const finish = () => {
        const val = input.value.trim();
        input.remove();
        if (val) {
          annotations.push({ type: 'text', x: pt.x, y: pt.y, text: val, color, width: strokeWidth });
          redoStack = [];
          setDirty(true);
          redraw();
        }
      };
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); finish(); }
        if (ev.key === 'Escape') input.remove();
      });
      input.addEventListener('blur', finish);
      return;
    }

    drawing = true;
    const scaledWidth = Math.max(2, Math.round(strokeWidth / Math.min(zoom, 1)));
    if (tool === 'pen') {
      draftAction = { type: 'pen', points: [pt], color, width: scaledWidth };
    } else if (tool === 'arrow') {
      draftAction = { type: 'arrow', x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, color, width: scaledWidth };
    } else if (tool === 'rect') {
      draftAction = { type: 'rect', x: pt.x, y: pt.y, w: 0, h: 0, color, width: scaledWidth };
    } else if (tool === 'crop') {
      cropRect = { x: pt.x, y: pt.y, w: 0, h: 0 };
      applyCropBtn.hidden = true;
    }
  });

  displayCanvas.addEventListener('mousemove', (e) => {
    if (!drawing) return;
    const pt = canvasPoint(e);
    if (tool === 'pen' && draftAction) {
      draftAction.points.push(pt);
    } else if (tool === 'arrow' && draftAction) {
      draftAction.x2 = pt.x;
      draftAction.y2 = pt.y;
    } else if (tool === 'rect' && draftAction) {
      draftAction.w = pt.x - draftAction.x;
      draftAction.h = pt.y - draftAction.y;
    } else if (tool === 'crop' && cropRect) {
      cropRect.w = pt.x - cropRect.x;
      cropRect.h = pt.y - cropRect.y;
    }
    redraw();
  });

  const endDraw = () => {
    if (!drawing) return;
    drawing = false;
    if (tool === 'crop' && cropRect) {
      applyCropBtn.hidden = Math.abs(cropRect.w) < 8 || Math.abs(cropRect.h) < 8;
      redraw();
      return;
    }
    if (draftAction) {
      annotations.push(draftAction);
      draftAction = null;
      redoStack = [];
      setDirty(true);
      redraw();
    }
  };
  window.addEventListener('mouseup', endDraw);

  async function saveImage(asNew) {
    if (!baseCanvas.width) return;
    let targetPath = file.path;
    if (asNew) {
      const dot = file.path.lastIndexOf('.');
      targetPath = dot > 0
        ? `${file.path.slice(0, dot)}-annotated.png`
        : `${file.path}-annotated.png`;
    }

    saveBtn.disabled = true;
    saveAsBtn.disabled = true;
    try {
      const outCanvas = document.createElement('canvas');
      outCanvas.width = baseCanvas.width;
      outCanvas.height = baseCanvas.height;
      const octx = outCanvas.getContext('2d');
      octx.drawImage(baseCanvas, 0, 0);
      renderAnnotationsTo(octx, annotations);

      const mime = !asNew && (file.ext === '.jpg' || file.ext === '.jpeg') ? 'image/jpeg' : 'image/png';
      const dataUrl = outCanvas.toDataURL(mime, 0.92);
      const b64 = dataUrl.split(',')[1];

      const begin = await ctx.callTool('studio_write_binary', {
        op: 'begin',
        workingDir: ctx.workingDir,
        path: targetPath,
      });

      const CHUNK_LEN = 120_000; // safely under 256 KB params budget
      for (let i = 0; i < b64.length; i += CHUNK_LEN) {
        await ctx.callTool('studio_write_binary', {
          op: 'chunk',
          uploadId: begin.uploadId,
          base64: b64.slice(i, i + CHUNK_LEN),
        });
      }

      await ctx.callTool('studio_write_binary', {
        op: 'commit',
        uploadId: begin.uploadId,
      });

      setDirty(false);
      ctx.toast(`${t('saved')}: ${targetPath}`);
      if (asNew) await ctx.refreshTree();
    } catch (err) {
      ctx.toast(err.message);
      setDirty(true);
    } finally {
      saveAsBtn.disabled = false;
    }
  }

  (async () => {
    try {
      const bytes = await loadChunkedBinary(file, ctx);
      if (destroyed) return;
      const blob = new Blob([bytes], { type: file.mimeType || 'image/png' });
      blobUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        if (destroyed) return;
        baseCanvas.width = img.naturalWidth || 800;
        baseCanvas.height = img.naturalHeight || 600;
        baseCtx = baseCanvas.getContext('2d');
        baseCtx.drawImage(img, 0, 0);

        displayCanvas.width = baseCanvas.width;
        displayCanvas.height = baseCanvas.height;
        displayCtx = displayCanvas.getContext('2d');

        const availW = Math.max(260, body.clientWidth - 48);
        const availH = Math.max(240, body.clientHeight - 48);
        zoom = Math.min(1, availW / baseCanvas.width, availH / baseCanvas.height);
        applyZoom();
        redraw();
        saveAsBtn.disabled = false;
      };
      img.src = blobUrl;
    } catch (err) {
      if (!destroyed) stage.textContent = `Image error: ${err instanceof Error ? err.message : String(err)}`;
    }
  })();

  return {
    save: () => saveImage(false),
    getSelectionLocation: () => file.path,
    destroy() {
      destroyed = true;
      window.removeEventListener('mouseup', endDraw);
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    },
  };
}
