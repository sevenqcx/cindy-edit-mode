import { t } from '../i18n.js';

export function mountDocxViewer({ file, toolbar, body, ctx }) {
  const doc = file.doc;
  const paragraphEdits = new Map(); // pIndex -> { pIndex, text, deleted? }
  const tableEdits = new Map(); // `${tIndex}:${r}:${c}` -> { tIndex, rowIndex, colIndex, text }
  const appendedParagraphs = [];
  let editMode = false;

  const isDirty = () => paragraphEdits.size > 0 || tableEdits.size > 0 || appendedParagraphs.length > 0;
  const syncDirty = () => {
    const d = isDirty();
    ctx.setDirty(d);
    saveBtn.disabled = !d;
  };

  toolbar.hidden = false;
  toolbar.replaceChildren();

  const modeBtn = document.createElement('button');
  modeBtn.className = 'mini-btn tool-btn';
  const syncModeBtn = () => {
    modeBtn.textContent = editMode ? t('previewMode') : t('editMode');
    modeBtn.classList.toggle('active', editMode);
  };
  syncModeBtn();
  modeBtn.onclick = () => {
    editMode = !editMode;
    syncModeBtn();
    renderDocument();
  };
  toolbar.append(modeBtn);

  const addPBtn = document.createElement('button');
  addPBtn.className = 'mini-btn';
  addPBtn.textContent = `+ ${t('addParagraph')}`;
  addPBtn.onclick = () => {
    appendedParagraphs.push('');
    syncDirty();
    renderDocument(true);
  };
  toolbar.append(addPBtn);

  const spacer = document.createElement('span');
  spacer.className = 'toolbar-spacer';
  toolbar.append(spacer);

  const info = document.createElement('span');
  info.className = 'toolbar-info';
  info.textContent = `DOCX · ${doc.paragraphCount} P · ${doc.tableCount} T`;
  toolbar.append(info);

  const saveBtn = document.createElement('button');
  saveBtn.className = 'primary-btn small';
  saveBtn.textContent = t('save');
  saveBtn.disabled = true;
  saveBtn.onclick = () => doSave();
  toolbar.append(saveBtn);

  async function doSave() {
    if (!isDirty()) return;
    saveBtn.disabled = true;
    saveBtn.textContent = t('saving');
    try {
      await ctx.callTool('studio_save_docx', {
        workingDir: ctx.workingDir,
        path: file.path,
        paragraphEdits: [...paragraphEdits.values()],
        tableEdits: [...tableEdits.values()],
        appendParagraphs: appendedParagraphs.filter((s) => s.length > 0),
      });
      paragraphEdits.clear();
      tableEdits.clear();
      appendedParagraphs.length = 0;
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

  function renderParagraphRuns(el, block, overrideText) {
    el.replaceChildren();
    if (overrideText !== undefined) {
      el.textContent = overrideText || ' ';
      return;
    }
    if (block.runs && block.runs.length > 0) {
      for (const run of block.runs) {
        const span = document.createElement('span');
        span.textContent = run.text;
        const st = run.style || {};
        if (st.bold || block.styleBold) span.style.fontWeight = '700';
        if (st.italic) span.style.fontStyle = 'italic';
        if (st.underline) span.style.textDecoration = 'underline';
        if (st.strike) span.style.textDecoration = (span.style.textDecoration ? span.style.textDecoration + ' ' : '') + 'line-through';
        if (st.color || block.styleColor) span.style.color = st.color || block.styleColor;
        if (st.fontSize) span.style.fontSize = `${Math.max(11, Math.min(36, st.fontSize))}px`;
        if (st.highlight) span.style.backgroundColor = st.highlight;
        el.append(span);
      }
    } else {
      el.textContent = block.text || ' ';
    }
  }

  function renderDocument(focusLastAppended = false) {
    body.replaceChildren();
    const canvas = document.createElement('div');
    canvas.className = 'docx-canvas';

    const hint = document.createElement('div');
    hint.className = 'docx-hint-bar';
    hint.textContent = t('docxHint');
    canvas.append(hint);

    const page = document.createElement('article');
    page.className = 'docx-page';

    for (const block of doc.blocks) {
      if (block.kind === 'paragraph') {
        const edit = paragraphEdits.get(block.pIndex);
        if (edit?.deleted) continue;

        const pEl = document.createElement('div');
        pEl.className = 'docx-block editable';
        pEl.dataset.quoteLoc = `${file.path} · ${t('paragraph', { n: block.pIndex + 1 })}`;
        if (block.heading === 1) pEl.classList.add('docx-h1');
        else if (block.heading === 2) pEl.classList.add('docx-h2');
        else if (block.heading >= 3) pEl.classList.add('docx-h3');
        if (block.listLevel !== null && block.listLevel !== undefined) {
          pEl.classList.add('docx-list');
          pEl.style.marginLeft = `${block.listLevel * 18}px`;
        }
        if (block.align === 'center') pEl.style.textAlign = 'center';
        else if (block.align === 'right') pEl.style.textAlign = 'right';
        if (edit) pEl.classList.add('dirty');

        if (block.images && block.images.length > 0) {
          for (const src of block.images) {
            const img = document.createElement('img');
            img.className = 'docx-img';
            img.src = src;
            pEl.append(img);
          }
        }

        const textWrap = document.createElement('div');
        renderParagraphRuns(textWrap, block, edit ? edit.text : undefined);
        pEl.append(textWrap);

        const openParaEditor = () => {
          if (pEl.classList.contains('editing')) return;
          pEl.classList.add('editing');
          const currentVal = edit ? edit.text : block.text;
          const ta = document.createElement('textarea');
          ta.className = 'docx-edit-input';
          ta.value = currentVal;
          ta.rows = Math.max(1, Math.min(8, currentVal.split('\n').length + 1));

          const actions = document.createElement('div');
          actions.style.cssText = 'display:flex;gap:6px;margin-top:6px;justify-content:flex-end;';
          const delBtn = document.createElement('button');
          delBtn.className = 'mini-btn';
          delBtn.textContent = t('deleteParagraph');
          delBtn.onclick = (e) => {
            e.stopPropagation();
            paragraphEdits.set(block.pIndex, { pIndex: block.pIndex, deleted: true });
            syncDirty();
            renderDocument();
          };
          const doneBtn = document.createElement('button');
          doneBtn.className = 'primary-btn small';
          doneBtn.textContent = 'OK';
          const commitEdit = () => {
            const next = ta.value;
            if (next !== block.text) {
              paragraphEdits.set(block.pIndex, { pIndex: block.pIndex, text: next });
            } else {
              paragraphEdits.delete(block.pIndex);
            }
            syncDirty();
            renderDocument();
          };
          doneBtn.onclick = (e) => {
            e.stopPropagation();
            commitEdit();
          };
          ta.addEventListener('keydown', (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              commitEdit();
            }
            if (e.key === 'Escape') renderDocument();
          });

          actions.append(delBtn, doneBtn);
          textWrap.replaceChildren(ta, actions);
          ta.focus();
        };

        if (editMode) {
          pEl.addEventListener('click', () => {
            if (!window.getSelection()?.toString()) openParaEditor();
          });
        }
        pEl.addEventListener('dblclick', openParaEditor);

        page.append(pEl);
      } else if (block.kind === 'table') {
        const wrap = document.createElement('div');
        wrap.className = 'docx-table-wrap';
        const tbl = document.createElement('table');
        tbl.className = 'docx-table';

        block.rows.forEach((row, rIdx) => {
          const tr = document.createElement('tr');
          row.forEach((cell, cIdx) => {
            const td = document.createElement('td');
            if (cell.colSpan > 1) td.colSpan = cell.colSpan;
            const key = `${block.tIndex}:${rIdx}:${cIdx}`;
            const cellEdit = tableEdits.get(key);
            if (cellEdit) td.classList.add('dirty');
            td.dataset.quoteLoc = `${file.path} · Table ${block.tIndex + 1} (${rIdx + 1},${cIdx + 1})`;

            const ta = document.createElement('textarea');
            ta.className = 'docx-cell-edit';
            ta.value = cellEdit ? cellEdit.text : cell.text;
            ta.rows = Math.max(1, ta.value.split('\n').length);
            ta.addEventListener('input', () => {
              if (ta.value !== cell.text) {
                tableEdits.set(key, {
                  tIndex: block.tIndex,
                  rowIndex: rIdx,
                  colIndex: cIdx,
                  text: ta.value,
                });
                td.classList.add('dirty');
              } else {
                tableEdits.delete(key);
                td.classList.remove('dirty');
              }
              syncDirty();
            });
            td.append(ta);
            tr.append(td);
          });
          tbl.append(tr);
        });

        wrap.append(tbl);
        page.append(wrap);
      }
    }

    // Newly appended paragraphs
    appendedParagraphs.forEach((val, idx) => {
      const pEl = document.createElement('div');
      pEl.className = 'docx-block editing dirty';
      const ta = document.createElement('textarea');
      ta.className = 'docx-edit-input';
      ta.value = val;
      ta.placeholder = t('addParagraph');
      ta.addEventListener('input', () => {
        appendedParagraphs[idx] = ta.value;
        syncDirty();
      });
      pEl.append(ta);
      page.append(pEl);
      if (focusLastAppended && idx === appendedParagraphs.length - 1) {
        setTimeout(() => ta.focus(), 0);
      }
    });

    canvas.append(page);
    body.append(canvas);
  }

  renderDocument();

  return {
    save: doSave,
    getSelectionLocation(selNode) {
      const el = selNode?.nodeType === 1 ? selNode : selNode?.parentElement;
      return el?.closest?.('[data-quote-loc]')?.dataset?.quoteLoc || file.path;
    },
    destroy() {},
  };
}
