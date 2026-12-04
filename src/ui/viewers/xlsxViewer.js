import { t } from '../i18n.js';

function colLetter(index) {
  let n = index;
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

export function mountXlsxViewer({ file, toolbar, body, ctx }) {
  let sheet = file.sheet;
  const dirtyEdits = new Map(); // `${r}:${c}` -> { r, c, value }
  let selStart = { r: 0, c: 0 };
  let selEnd = { r: 0, c: 0 };
  let isDragging = false;
  let appendedRows = 0;

  const isDirty = () => dirtyEdits.size > 0 || appendedRows > 0;
  const syncDirty = () => {
    ctx.setDirty(isDirty());
    saveBtn.disabled = !isDirty();
  };

  toolbar.hidden = false;
  toolbar.replaceChildren();

  const quoteRangeBtn = document.createElement('button');
  quoteRangeBtn.className = 'primary-btn small';
  quoteRangeBtn.textContent = t('xlsxQuoteRange');
  quoteRangeBtn.onclick = () => {
    const md = buildSelectionMarkdown();
    if (md) ctx.quoteToDraft(md.text, md.location);
  };
  toolbar.append(quoteRangeBtn);

  const sendRangeBtn = document.createElement('button');
  sendRangeBtn.className = 'mini-btn';
  sendRangeBtn.textContent = t('sendToAi');
  sendRangeBtn.onclick = () => {
    const md = buildSelectionMarkdown();
    if (md) ctx.sendQuoteToAi(md.text, md.location);
  };
  toolbar.append(sendRangeBtn);

  const addRowBtn = document.createElement('button');
  addRowBtn.className = 'mini-btn';
  addRowBtn.textContent = `+ ${t('xlsxAddRow')}`;
  addRowBtn.onclick = () => {
    const emptyRow = Array.from({ length: Math.max(1, sheet.totalCols) }, () => ({ v: '', f: null }));
    sheet.rows.push(emptyRow);
    sheet.totalRows++;
    appendedRows++;
    syncDirty();
    renderGrid();
  };
  toolbar.append(addRowBtn);

  const spacer = document.createElement('span');
  spacer.className = 'toolbar-spacer';
  toolbar.append(spacer);

  const pageInfo = document.createElement('span');
  pageInfo.className = 'toolbar-info';
  toolbar.append(pageInfo);

  const prevBtn = document.createElement('button');
  prevBtn.className = 'mini-btn';
  prevBtn.textContent = t('xlsxPrevPage');
  prevBtn.onclick = () => loadSheet(sheet.activeSheet, Math.max(0, sheet.rowOffset - 250));
  toolbar.append(prevBtn);

  const nextBtn = document.createElement('button');
  nextBtn.className = 'mini-btn';
  nextBtn.textContent = t('xlsxNextPage');
  nextBtn.onclick = () => loadSheet(sheet.activeSheet, sheet.rowOffset + 250);
  toolbar.append(nextBtn);

  const saveBtn = document.createElement('button');
  saveBtn.className = 'primary-btn small';
  saveBtn.textContent = t('save');
  saveBtn.disabled = true;
  saveBtn.onclick = () => doSave();
  toolbar.append(saveBtn);

  function getRangeBounds() {
    return {
      r1: Math.min(selStart.r, selEnd.r),
      r2: Math.max(selStart.r, selEnd.r),
      c1: Math.min(selStart.c, selEnd.c),
      c2: Math.max(selStart.c, selEnd.c),
    };
  }

  function cellDisplay(localR, c) {
    const absR = sheet.rowOffset + localR;
    const edit = dirtyEdits.get(`${absR}:${c}`);
    if (edit) return edit.value;
    return sheet.rows[localR]?.[c]?.v ?? '';
  }

  function cellFormulaOrValue(localR, c) {
    const absR = sheet.rowOffset + localR;
    const edit = dirtyEdits.get(`${absR}:${c}`);
    if (edit) return edit.value;
    const cell = sheet.rows[localR]?.[c];
    return cell?.f || cell?.v || '';
  }

  function buildSelectionMarkdown() {
    if (!sheet.rows.length) return null;
    const { r1, r2, c1, c2 } = getRangeBounds();
    const absR1 = sheet.rowOffset + r1 + 1;
    const absR2 = sheet.rowOffset + r2 + 1;
    const rangeLabel = r1 === r2 && c1 === c2
      ? `${colLetter(c1)}${absR1}`
      : `${colLetter(c1)}${absR1}:${colLetter(c2)}${absR2}`;
    const location = `${file.path} · ${sheet.activeSheet}!${rangeLabel}`;

    const lines = [];
    const cols = [];
    for (let c = c1; c <= c2; c++) cols.push(colLetter(c));
    lines.push(`| Row | ${cols.join(' | ')} |`);
    lines.push(`| --- | ${cols.map(() => '---').join(' | ')} |`);
    for (let r = r1; r <= r2; r++) {
      const vals = [];
      for (let c = c1; c <= c2; c++) {
        vals.push(String(cellDisplay(r, c)).replace(/\|/g, '\\|').replace(/\n/g, ' '));
      }
      lines.push(`| ${sheet.rowOffset + r + 1} | ${vals.join(' | ')} |`);
    }
    return { text: lines.join('\n'), location };
  }

  async function loadSheet(sheetName, rowOffset = 0) {
    const opened = await ctx.callTool('studio_open_file', {
      workingDir: ctx.workingDir,
      path: file.path,
      sheetName,
      rowOffset,
    });
    sheet = opened.sheet;
    dirtyEdits.clear();
    appendedRows = 0;
    selStart = { r: 0, c: 0 };
    selEnd = { r: 0, c: 0 };
    syncDirty();
    renderAll();
  }

  async function doSave() {
    if (!isDirty()) return;
    saveBtn.disabled = true;
    saveBtn.textContent = t('saving');
    try {
      await ctx.callTool('studio_save_xlsx', {
        workingDir: ctx.workingDir,
        path: file.path,
        sheetName: sheet.activeSheet,
        edits: [...dirtyEdits.values()],
        appendRows,
      });
      dirtyEdits.clear();
      appendedRows = 0;
      syncDirty();
      ctx.toast(t('saved'));
      await loadSheet(sheet.activeSheet, sheet.rowOffset);
    } catch (err) {
      ctx.toast(err.message);
      saveBtn.disabled = false;
    } finally {
      saveBtn.textContent = t('save');
    }
  }

  const shell = document.createElement('div');
  shell.className = 'xlsx-shell';

  const formulaBar = document.createElement('div');
  formulaBar.className = 'xlsx-formula-bar';
  const refBadge = document.createElement('span');
  refBadge.className = 'cell-ref-badge';
  const formulaInput = document.createElement('input');
  formulaInput.className = 'formula-input';
  formulaInput.addEventListener('change', () => {
    const absR = sheet.rowOffset + selStart.r;
    dirtyEdits.set(`${absR}:${selStart.c}`, { r: absR, c: selStart.c, value: formulaInput.value });
    syncDirty();
    renderGrid();
  });
  formulaBar.append(refBadge, formulaInput);

  const gridWrap = document.createElement('div');
  gridWrap.className = 'xlsx-grid-wrap';

  const tabsBar = document.createElement('div');
  tabsBar.className = 'xlsx-sheet-tabs';

  shell.append(formulaBar, gridWrap, tabsBar);
  body.replaceChildren(shell);

  const onMouseUp = () => { isDragging = false; };
  window.addEventListener('mouseup', onMouseUp);

  function updateFormulaBar() {
    const { r1, r2, c1, c2 } = getRangeBounds();
    const absR1 = sheet.rowOffset + r1 + 1;
    const absR2 = sheet.rowOffset + r2 + 1;
    refBadge.textContent = r1 === r2 && c1 === c2
      ? `${colLetter(c1)}${absR1}`
      : `${colLetter(c1)}${absR1}:${colLetter(c2)}${absR2}`;
    formulaInput.value = cellFormulaOrValue(selStart.r, selStart.c);
  }

  function renderGrid() {
    gridWrap.replaceChildren();
    const cols = Math.max(1, sheet.totalCols);
    const tbl = document.createElement('table');
    tbl.className = 'xlsx-table';

    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    const corner = document.createElement('th');
    corner.className = 'row-num';
    hr.append(corner);
    for (let c = 0; c < cols; c++) {
      const th = document.createElement('th');
      th.textContent = colLetter(c);
      hr.append(th);
    }
    thead.append(hr);
    tbl.append(thead);

    const tbody = document.createElement('tbody');
    const bounds = getRangeBounds();

    sheet.rows.forEach((row, rIdx) => {
      const tr = document.createElement('tr');
      const rn = document.createElement('td');
      rn.className = 'row-num';
      rn.textContent = String(sheet.rowOffset + rIdx + 1);
      tr.append(rn);

      for (let c = 0; c < cols; c++) {
        const td = document.createElement('td');
        const absR = sheet.rowOffset + rIdx;
        const val = cellDisplay(rIdx, c);
        td.textContent = val;
        if (dirtyEdits.has(`${absR}:${c}`)) td.classList.add('dirty');
        if (rIdx >= bounds.r1 && rIdx <= bounds.r2 && c >= bounds.c1 && c <= bounds.c2) {
          td.classList.add('selected');
        }
        td.addEventListener('mousedown', () => {
          selStart = { r: rIdx, c };
          selEnd = { r: rIdx, c };
          isDragging = true;
          updateFormulaBar();
          highlightCells(tbody);
        });
        td.addEventListener('mouseenter', () => {
          if (!isDragging) return;
          selEnd = { r: rIdx, c };
          updateFormulaBar();
          highlightCells(tbody);
        });
        td.addEventListener('dblclick', () => {
          const inp = document.createElement('input');
          inp.className = 'formula-input';
          inp.style.width = '100%';
          inp.value = cellFormulaOrValue(rIdx, c);
          const commit = () => {
            dirtyEdits.set(`${absR}:${c}`, { r: absR, c, value: inp.value });
            syncDirty();
            renderGrid();
          };
          inp.addEventListener('blur', commit);
          inp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(); }
            if (e.key === 'Escape') renderGrid();
          });
          td.replaceChildren(inp);
          inp.focus();
          inp.select();
        });
        tr.append(td);
      }
      tbody.append(tr);
    });

    tbl.append(tbody);
    gridWrap.append(tbl);
    updateFormulaBar();
  }

  function highlightCells(tbody) {
    const b = getRangeBounds();
    const trs = tbody.children;
    for (let r = 0; r < trs.length; r++) {
      const tds = trs[r].children;
      for (let c = 1; c < tds.length; c++) {
        const colIdx = c - 1;
        tds[c].classList.toggle('selected', r >= b.r1 && r <= b.r2 && colIdx >= b.c1 && colIdx <= b.c2);
      }
    }
  }

  function renderTabs() {
    tabsBar.replaceChildren();
    for (const name of sheet.sheetNames) {
      const b = document.createElement('button');
      b.className = 'sheet-tab' + (name === sheet.activeSheet ? ' active' : '');
      b.textContent = name;
      b.onclick = () => { if (name !== sheet.activeSheet) loadSheet(name, 0); };
      tabsBar.append(b);
    }
    const endRow = Math.min(sheet.totalRows, sheet.rowOffset + sheet.rows.length);
    pageInfo.textContent = `${sheet.rowOffset + 1}-${endRow} / ${sheet.totalRows}`;
    prevBtn.disabled = sheet.rowOffset <= 0;
    nextBtn.disabled = endRow >= sheet.totalRows;
  }

  function renderAll() {
    renderGrid();
    renderTabs();
  }

  renderAll();

  return {
    save: doSave,
    getSelectionLocation: () => `${file.path} · ${sheet.activeSheet}!${refBadge.textContent}`,
    destroy() {
      window.removeEventListener('mouseup', onMouseUp);
    },
  };
}
