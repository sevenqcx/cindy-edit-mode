import { t } from '../i18n.js';

export function mountPptxViewer({ file, toolbar, body, ctx }) {
  const deck = file.deck;
  let activeIdx = 0;
  const shapeEditsBySlide = new Map(); // slideIdx -> Map(spIndex -> text)
  const notesEditsBySlide = new Map(); // slideIdx -> text

  const hasSlideChanges = (idx) => {
    const se = shapeEditsBySlide.get(idx);
    return (se && se.size > 0) || notesEditsBySlide.has(idx);
  };
  const anyChanges = () => {
    for (let i = 0; i < deck.slides.length; i++) if (hasSlideChanges(i)) return true;
    return false;
  };
  const syncDirty = () => {
    const d = anyChanges();
    ctx.setDirty(d);
    saveBtn.disabled = !hasSlideChanges(activeIdx);
  };

  toolbar.hidden = false;
  toolbar.replaceChildren();

  const quoteBtn = document.createElement('button');
  quoteBtn.className = 'mini-btn';
  quoteBtn.textContent = t('pptxQuoteSlide');
  quoteBtn.onclick = () => {
    const slide = deck.slides[activeIdx];
    if (!slide) return;
    const text = slide.elements
      .filter((el) => el.kind === 'text')
      .map((el) => shapeEditsBySlide.get(activeIdx)?.get(el.spIndex) ?? el.text)
      .filter(Boolean)
      .join('\n\n');
    const notes = notesEditsBySlide.get(activeIdx) ?? slide.notes;
    const combined = notes ? `${text}\n\n[${t('pptxNotes')}]\n${notes}` : text;
    ctx.quoteToDraft(combined || '(Empty slide)', `${file.path} · ${t('slide', { n: activeIdx + 1 })}`);
  };
  toolbar.append(quoteBtn);

  const hint = document.createElement('span');
  hint.className = 'toolbar-info';
  hint.textContent = t('pptxEditHint');
  toolbar.append(hint);

  const spacer = document.createElement('span');
  spacer.className = 'toolbar-spacer';
  toolbar.append(spacer);

  const counter = document.createElement('span');
  counter.className = 'toolbar-info';
  toolbar.append(counter);

  const saveBtn = document.createElement('button');
  saveBtn.className = 'primary-btn small';
  saveBtn.textContent = t('save');
  saveBtn.disabled = true;
  saveBtn.onclick = () => doSave();
  toolbar.append(saveBtn);

  async function doSave() {
    const slide = deck.slides[activeIdx];
    if (!slide || !hasSlideChanges(activeIdx)) return;
    saveBtn.disabled = true;
    saveBtn.textContent = t('saving');
    try {
      const seMap = shapeEditsBySlide.get(activeIdx);
      const shapeEdits = seMap ? [...seMap.entries()].map(([spIndex, text]) => ({ spIndex, text })) : [];
      const notesText = notesEditsBySlide.has(activeIdx) ? notesEditsBySlide.get(activeIdx) : null;
      await ctx.callTool('studio_save_pptx', {
        workingDir: ctx.workingDir,
        path: file.path,
        slidePath: slide.slidePath,
        shapeEdits,
        notesPath: slide.notesPath,
        notesText,
      });
      shapeEditsBySlide.delete(activeIdx);
      notesEditsBySlide.delete(activeIdx);
      syncDirty();
      ctx.toast(t('saved'));
      await ctx.reopenCurrentFile();
    } catch (err) {
      ctx.toast(err.message);
      saveBtn.disabled = false;
    } finally {
      saveBtn.textContent = t('save');
    }
  }

  const shell = document.createElement('div');
  shell.className = 'pptx-shell';
  const stageWrap = document.createElement('div');
  stageWrap.className = 'pptx-stage-wrap';
  const thumbs = document.createElement('div');
  thumbs.className = 'pptx-thumbs';
  shell.append(stageWrap, thumbs);
  body.replaceChildren(shell);

  function renderActiveSlide() {
    stageWrap.replaceChildren();
    const slide = deck.slides[activeIdx];
    counter.textContent = `${activeIdx + 1} / ${deck.slides.length}`;
    if (!slide) return;

    const stage = document.createElement('div');
    stage.className = 'pptx-slide';
    stage.style.aspectRatio = String(deck.aspectRatio || 16 / 9);
    if (slide.bgColor) stage.style.background = slide.bgColor;
    stage.dataset.quoteLoc = `${file.path} · ${t('slide', { n: activeIdx + 1 })}`;

    const editsMap = shapeEditsBySlide.get(activeIdx) || new Map();

    slide.elements.forEach((el, idx) => {
      const box = document.createElement('div');
      box.className = 'pptx-el' + (el.kind === 'text' ? ' text-el' : '');
      if (el.rect) {
        box.style.left = `${el.rect.xPct}%`;
        box.style.top = `${el.rect.yPct}%`;
        box.style.width = `${el.rect.wPct}%`;
        box.style.height = `${el.rect.hPct}%`;
      } else {
        box.style.position = 'relative';
        box.style.margin = '12px 24px';
      }
      if (el.fill) box.style.background = el.fill;

      if (el.kind === 'image' && el.src) {
        const img = document.createElement('img');
        img.src = el.src;
        box.append(img);
      } else if (el.kind === 'text') {
        const currentText = editsMap.has(el.spIndex) ? editsMap.get(el.spIndex) : el.text;
        const firstP = el.paragraphs?.[0] || {};
        if (firstP.fontSize) box.style.fontSize = `${Math.max(10, Math.min(34, Math.round(firstP.fontSize * 0.72)))}px`;
        else if (el.phType === 'title' || el.phType === 'ctrTitle') {
          box.style.fontSize = '22px';
          box.style.fontWeight = '700';
        }
        if (firstP.bold) box.style.fontWeight = '700';
        if (firstP.color) box.style.color = firstP.color;
        if (firstP.align === 'ctr') box.style.textAlign = 'center';

        const viewDiv = document.createElement('div');
        viewDiv.style.whiteSpace = 'pre-wrap';
        viewDiv.textContent = currentText;
        box.append(viewDiv);

        box.addEventListener('dblclick', () => {
          if (box.classList.contains('editing')) return;
          box.classList.add('editing');
          const ta = document.createElement('textarea');
          ta.className = 'pptx-textarea';
          ta.value = currentText;
          const commit = () => {
            if (!shapeEditsBySlide.has(activeIdx)) shapeEditsBySlide.set(activeIdx, new Map());
            const m = shapeEditsBySlide.get(activeIdx);
            if (ta.value !== el.text) m.set(el.spIndex, ta.value);
            else m.delete(el.spIndex);
            syncDirty();
            renderActiveSlide();
          };
          ta.addEventListener('blur', commit);
          ta.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') renderActiveSlide();
          });
          box.replaceChildren(ta);
          ta.focus();
        });
      }
      stage.append(box);
    });

    stageWrap.append(stage);

    // Speaker notes
    const notesCard = document.createElement('div');
    notesCard.className = 'pptx-notes-card';
    const lbl = document.createElement('label');
    lbl.textContent = t('pptxNotes');
    const nta = document.createElement('textarea');
    nta.value = notesEditsBySlide.has(activeIdx) ? notesEditsBySlide.get(activeIdx) : (slide.notes || '');
    nta.readOnly = !slide.notesPath;
    nta.addEventListener('input', () => {
      if (nta.value !== (slide.notes || '')) notesEditsBySlide.set(activeIdx, nta.value);
      else notesEditsBySlide.delete(activeIdx);
      syncDirty();
    });
    notesCard.append(lbl, nta);
    stageWrap.append(notesCard);
    syncDirty();
  }

  function renderThumbs() {
    thumbs.replaceChildren();
    deck.slides.forEach((slide, i) => {
      const btn = document.createElement('button');
      btn.className = 'pptx-thumb' + (i === activeIdx ? ' active' : '');
      const num = document.createElement('strong');
      num.textContent = `#${i + 1}`;
      const snippet = document.createElement('span');
      const titleText = slide.elements.find((e) => e.kind === 'text' && e.text.trim())?.text.trim() || '';
      snippet.textContent = titleText.slice(0, 32);
      btn.append(num, snippet);
      btn.onclick = () => {
        activeIdx = i;
        renderThumbs();
        renderActiveSlide();
      };
      thumbs.append(btn);
    });
  }

  renderThumbs();
  renderActiveSlide();

  return {
    save: doSave,
    getSelectionLocation: () => `${file.path} · ${t('slide', { n: activeIdx + 1 })}`,
    destroy() {},
  };
}
