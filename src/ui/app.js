import { App } from '@modelcontextprotocol/ext-apps';
import { marked } from 'marked';

const app = new App({ name: '编辑模式', version: '2.4.0' }, {}, { autoResize: false });
const lifetime = new AbortController();
const LONG_TIMEOUT = { timeout: 30 * 60 * 1000, maxTotalTimeout: 30 * 60 * 1000, signal: lifetime.signal };

// Topbar & custom document picker DOM
const docPickerBtn = document.querySelector('#doc-picker-btn');
const docKindBadge = document.querySelector('#doc-kind-badge');
const docTriggerName = document.querySelector('#doc-trigger-name');
const docPopover = document.querySelector('#doc-popover');
const docSearch = document.querySelector('#doc-search');
const docFilters = document.querySelector('#doc-filters');
const filterSessionBtn = document.querySelector('#filter-session-btn');
const docListEl = document.querySelector('#doc-list');
const docRepoFooter = document.querySelector('#doc-repo-footer');
const btnToggleRepo = document.querySelector('#btn-toggle-repo');

const dirtyBadge = document.querySelector('#dirty-badge');
const aiBusyPill = document.querySelector('#ai-busy-pill');
const btnUndo = document.querySelector('#btn-undo');
const btnSave = document.querySelector('#btn-save');
const btnSaveMd = document.querySelector('#btn-save-md');
const btnOpenLocal = document.querySelector('#btn-open-local');
const docScroll = document.querySelector('#doc-scroll');
const docStage = document.querySelector('#doc-stage');
const rightRail = document.querySelector('#right-rail');
const optWord = document.querySelector('#opt-word');
const optMd = document.querySelector('#opt-md');
const optModeHint = document.querySelector('#opt-mode-hint');
const mdSubmode = document.querySelector('#md-submode');
const subMdRead = document.querySelector('#sub-md-read');
const subMdSource = document.querySelector('#sub-md-source');
const engSession = document.querySelector('#eng-session');
const engFast = document.querySelector('#eng-fast');
const engineDesc = document.querySelector('#engine-desc');

// Right-rail stash DOM
const railStashCount = document.querySelector('#rail-stash-count');
const btnStashClear = document.querySelector('#btn-stash-clear');
const stashEmpty = document.querySelector('#stash-empty');
const stashBody = document.querySelector('#stash-body');
const stashList = document.querySelector('#stash-list');
const stashGlobalNote = document.querySelector('#stash-global-note');
const btnStashDraft = document.querySelector('#btn-stash-draft');
const btnStashSendAll = document.querySelector('#btn-stash-send-all');

// Floating selection popover DOM
const selPopover = document.querySelector('#sel-popover');
const selPreview = document.querySelector('#sel-preview');
const selChips = document.querySelector('#sel-chips');
const selForm = document.querySelector('#sel-form');
const selNoteInput = document.querySelector('#sel-note-input');
const selBtnAi = document.querySelector('#sel-btn-ai');
const selBtnStash = document.querySelector('#sel-btn-stash');
const selCancelBtn = document.querySelector('#sel-cancel-btn');
const toastEl = document.querySelector('#toast');

const QUICK_CHIPS = ['改得更精炼', '语气更正式', '表达更自然', '扩写补充细节', '修正错别字'];

function loadSavedEngine() {
  try {
    const v = localStorage.getItem('editMode.aiEngine');
    if (v === 'fast' || v === 'session') return v;
  } catch {}
  return 'session';
}

function saveEngine(val) {
  try { localStorage.setItem('editMode.aiEngine', val); } catch {}
}

const state = {
  workingDir: null,
  sessionId: null,
  capabilities: [],
  docs: [],
  docFilter: 'session',  // 'session' (default) | 'docx' | 'md' | 'all'
  docQuery: '',
  showRepoDocs: false,
  sessionPaths: new Set(), // paths explicitly opened/saved in this session
  activeDoc: null,       // { path, name, kind, doc?, content?, canUndo?, mtimeMs? }
  viewMode: 'word',      // 'word' | 'md'
  mdSub: 'read',         // 'read' | 'source'
  aiEngine: loadSavedEngine(), // 'session' | 'fast'
  mdDraft: '',
  mdDirty: false,
  mdUndoStack: [],       // string[]
  canUndoDisk: false,
  docxParagraphEdits: new Map(),
  docxTableEdits: new Map(),
  stash: [],             // [{ id, text, location, context, target, note }]
  pendingSelection: null,
  requestedPath: null,
  aiBusy: false,
  flashPIndices: new Set(),
};

let toastTimer = null;
function toast(msg, ms = 2600) {
  toastEl.textContent = String(msg || '');
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, ms);
}

function formatRelativeTime(ms) {
  if (!ms || !Number.isFinite(ms)) return '';
  const now = Date.now();
  const diff = Math.max(0, now - ms);
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min}分钟前`;
  const d = new Date(ms);
  const today = new Date(now);
  const pad = (n) => String(n).padStart(2, '0');
  const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === today.toDateString()) return `今天 ${hhmm}`;
  const yest = new Date(now - 86400000);
  if (d.toDateString() === yest.toDateString()) return `昨天 ${hhmm}`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

async function callStudio(tool, op, payload = {}) {
  const res = await app.callServerTool({ name: tool, arguments: { op, payload } }, LONG_TIMEOUT);
  if (res.isError) {
    const errText = res.content?.find((b) => b.type === 'text')?.text || '操作失败';
    throw new Error(errText);
  }
  if (res.structuredContent && typeof res.structuredContent === 'object') {
    return res.structuredContent;
  }
  const text = res.content?.find((b) => b.type === 'text')?.text;
  if (text) {
    try { return JSON.parse(text); } catch { return { text }; }
  }
  return {};
}

async function callAiEdit(items, globalInstruction = '', includeSessionContext = true) {
  const res = await app.callServerTool({
    name: 'studio_ai_edit',
    arguments: {
      items,
      globalInstruction,
      docKind: state.activeDoc?.kind || 'markdown',
      includeSessionContext: Boolean(includeSessionContext),
      ...(state.sessionId ? { sessionId: state.sessionId } : {}),
    },
  }, LONG_TIMEOUT);
  if (res.isError) {
    const errText = res.content?.find((b) => b.type === 'text')?.text || '智能修改失败';
    throw new Error(errText);
  }
  if (res.structuredContent && typeof res.structuredContent === 'object') {
    return res.structuredContent;
  }
  const text = res.content?.find((b) => b.type === 'text')?.text;
  if (text) {
    try { return JSON.parse(text); } catch { return { edits: [] }; }
  }
  return { edits: [] };
}

function sanitizeHtmlToFragment(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  doc.querySelectorAll('script, iframe, object, embed, style, link, meta, form, base').forEach((n) => n.remove());
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT);
  let node;
  while ((node = walker.nextNode())) {
    for (const attr of [...node.attributes]) {
      const k = attr.name.toLowerCase();
      const v = attr.value.trim().toLowerCase();
      if (k.startsWith('on') || ((k === 'href' || k === 'src') && v.startsWith('javascript:'))) {
        node.removeAttribute(attr.name);
      }
    }
  }
  const frag = document.createDocumentFragment();
  while (doc.body.firstChild) frag.appendChild(doc.body.firstChild);
  return frag;
}

function isDirty() {
  if (state.viewMode === 'word') {
    return state.docxParagraphEdits.size > 0 || state.docxTableEdits.size > 0;
  }
  return state.mdDirty;
}

function setAiBusy(busy, label = '🤖 智能修改中…') {
  state.aiBusy = busy;
  aiBusyPill.textContent = label;
  aiBusyPill.hidden = !busy;
  btnStashSendAll.disabled = busy || state.stash.length === 0;
  if (selBtnAi) selBtnAi.disabled = busy;
}

function updateTopActions() {
  const dirty = isDirty();
  dirtyBadge.hidden = !dirty;

  const canUndo = state.canUndoDisk || state.mdUndoStack.length > 0;
  btnUndo.hidden = !canUndo;

  if (!state.activeDoc) {
    btnSave.hidden = true;
    btnSaveMd.hidden = true;
    btnUndo.hidden = true;
    btnOpenLocal.hidden = true;
    return;
  }
  btnOpenLocal.hidden = false;

  if (state.activeDoc.kind === 'docx') {
    if (state.viewMode === 'word') {
      btnSave.hidden = !dirty;
      btnSave.textContent = '保存 Word';
      btnSaveMd.hidden = true;
    } else {
      btnSave.hidden = true;
      btnSaveMd.hidden = false;
      btnSaveMd.textContent = state.mdDirty ? '保存为 .md *' : '保存为 .md';
    }
  } else {
    btnSave.hidden = !dirty;
    btnSave.textContent = '保存 MD';
    btnSaveMd.hidden = true;
  }
}

function syncTriggerHeader() {
  if (!state.activeDoc) {
    docKindBadge.hidden = true;
    docTriggerName.textContent = state.docs.length ? '选择文档' : '暂无文档';
    return;
  }
  const isDocx = state.activeDoc.kind === 'docx';
  docKindBadge.hidden = false;
  docKindBadge.className = `kind-badge ${isDocx ? 'docx' : 'md'}`;
  docKindBadge.textContent = isDocx ? 'DOCX' : 'MD';
  docTriggerName.textContent = state.activeDoc.name;
}

function syncEngineRail() {
  engSession.classList.toggle('active', state.aiEngine === 'session');
  engFast.classList.toggle('active', state.aiEngine === 'fast');
  engineDesc.textContent = state.aiEngine === 'session'
    ? '静默参考当前对话语境，不发主对话'
    : '仅看选中词句极速原地改，不发主对话';
}

function syncModeRail() {
  if (!state.activeDoc) {
    rightRail.hidden = true;
    return;
  }
  rightRail.hidden = false;
  const isDocx = state.activeDoc.kind === 'docx';
  optWord.disabled = !isDocx;
  optWord.classList.toggle('active', isDocx && state.viewMode === 'word');
  optMd.classList.toggle('active', !isDocx || state.viewMode === 'md');
  mdSubmode.hidden = isDocx && state.viewMode === 'word';
  subMdRead.classList.toggle('active', state.mdSub === 'read');
  subMdSource.classList.toggle('active', state.mdSub === 'source');

  if (!isDocx) {
    optModeHint.textContent = '当前为 MD 文件，打开 .docx 可切回 Word 排版';
  } else if (state.viewMode === 'word') {
    optModeHint.textContent = '保留原 Word 格式，双击段落或点击表格可改字';
  } else {
    optModeHint.textContent = '转为简洁 Markdown 排版，方便划词润色与另存';
  }

  syncEngineRail();
  updateTopActions();
}

// Categorized Custom Document Picker
function closeDocPopover() {
  docPopover.hidden = true;
  docPickerBtn.setAttribute('aria-expanded', 'false');
}

let docListRefreshing = false;
async function refreshDocListOnly() {
  if (!state.workingDir || docListRefreshing) return;
  docListRefreshing = true;
  try {
    const res = await callStudio('studio_read', 'listDocs', {
      workingDir: state.workingDir,
      ...(state.sessionId ? { sessionId: state.sessionId } : {}),
    });
    state.docs = (Array.isArray(res.docs) ? res.docs : []).map((d) =>
      state.sessionPaths.has(d.path) ? { ...d, inSession: true } : d
    );
    if (!docPopover.hidden) renderDocPickerList();
  } catch {
    // Non-fatal background refresh
  } finally {
    docListRefreshing = false;
  }
}

function openDocPopover() {
  renderDocPickerList();
  docPopover.hidden = false;
  docPickerBtn.setAttribute('aria-expanded', 'true');
  docSearch.focus();
  void refreshDocListOnly();
}

docPickerBtn.onclick = (e) => {
  e.stopPropagation();
  if (docPopover.hidden) openDocPopover();
  else closeDocPopover();
};

docSearch.oninput = () => {
  state.docQuery = docSearch.value.trim().toLowerCase();
  renderDocPickerList();
};

function setDocFilter(filter) {
  state.docFilter = filter;
  docFilters.querySelectorAll('.filter-pill').forEach((el) => {
    el.classList.toggle('active', el.dataset.filter === filter);
  });
  renderDocPickerList();
}

docFilters.onclick = (e) => {
  const btn = e.target.closest('.filter-pill');
  if (!btn) return;
  setDocFilter(btn.dataset.filter || 'session');
};

function renderDocPickerList() {
  const q = state.docQuery;
  const userWorkspaceDocs = state.docs.filter((d) => !d.isRepoDoc || state.sessionPaths.has(d.path));
  const otherWorkspaceCount = userWorkspaceDocs.filter((d) => !d.inSession).length;
  const repoDocsAll = state.docs.filter((d) => d.isRepoDoc && !state.sessionPaths.has(d.path));

  // Keep pill active state aligned with state.docFilter
  filterSessionBtn.hidden = false;
  docFilters.querySelectorAll('.filter-pill').forEach((el) => {
    el.classList.toggle('active', el.dataset.filter === state.docFilter);
  });

  // Filter matching query + active tab
  const matchesQuery = (d) =>
    !q || d.name.toLowerCase().includes(q) || d.path.toLowerCase().includes(q);
  const matchesTab = (d) => {
    if (state.docFilter === 'session') return Boolean(d.inSession);
    if (state.docFilter === 'docx') return d.kind === 'docx';
    if (state.docFilter === 'md') return d.kind === 'markdown';
    return true;
  };

  // When searching by keyword, include repo docs automatically so search always finds what you type
  const includeRepo = state.showRepoDocs || Boolean(q);
  const visible = state.docs.filter(
    (d) =>
      matchesQuery(d) &&
      matchesTab(d) &&
      (includeRepo || !d.isRepoDoc || state.sessionPaths.has(d.path))
  );

  // Every group preserves strict newest-first order (state.docs is already sorted by mtimeMs desc)
  const groups = [];
  if (state.docFilter === 'session') {
    const wordDocs = visible.filter((d) => d.kind === 'docx');
    const mdDocs = visible.filter((d) => d.kind === 'markdown' && (!d.isRepoDoc || state.sessionPaths.has(d.path)));
    const repoDocs = visible.filter((d) => d.isRepoDoc && !state.sessionPaths.has(d.path));

    if (wordDocs.length) groups.push({ label: 'Word 文档', items: wordDocs });
    if (mdDocs.length) groups.push({ label: 'Markdown 文稿', items: mdDocs });
    if (repoDocs.length) groups.push({ label: '工程 / 代码仓文档', items: repoDocs });
  } else if (state.docFilter === 'all') {
    const sessionDocs = visible.filter((d) => d.inSession);
    const sessionSet = new Set(sessionDocs.map((d) => d.path));
    const wordDocs = visible.filter((d) => !sessionSet.has(d.path) && d.kind === 'docx');
    const mdDocs = visible.filter((d) => !sessionSet.has(d.path) && d.kind === 'markdown' && !d.isRepoDoc);
    const repoDocs = visible.filter((d) => !sessionSet.has(d.path) && d.isRepoDoc);

    if (sessionDocs.length) groups.push({ label: '💬 本对话相关', items: sessionDocs });
    if (wordDocs.length) groups.push({ label: 'Word 文档', items: wordDocs });
    if (mdDocs.length) groups.push({ label: 'Markdown 文稿', items: mdDocs });
    if (repoDocs.length) groups.push({ label: '工程 / 代码仓文档', items: repoDocs });
  } else {
    const labelMap = {
      docx: 'Word 文档（按最新排序）',
      md: 'Markdown 文稿（按最新排序）',
    };
    if (visible.length) groups.push({ label: labelMap[state.docFilter] || '文档列表', items: visible });
  }

  docListEl.replaceChildren();
  if (groups.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'doc-empty-hint';
    const msg = document.createElement('div');
    if (q) {
      msg.textContent = `未找到包含「${docSearch.value.trim()}」的文档`;
    } else if (state.docFilter === 'session') {
      msg.textContent = '当前会话暂未涉及文档';
    } else {
      msg.textContent = '当前分类暂无文档';
    }
    empty.append(msg);

    if (state.docFilter === 'session' && state.docs.length > 0) {
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'doc-empty-action';
      action.textContent = q
        ? '在工作区全部文档中搜索'
        : `查看工作区全部文档（${userWorkspaceDocs.length || state.docs.length}）`;
      action.onclick = () => setDocFilter('all');
      empty.append(action);
    }
    docListEl.append(empty);
  } else {
    for (const g of groups) {
      const header = document.createElement('div');
      header.className = 'doc-group-label';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = g.label;
      const countSpan = document.createElement('span');
      countSpan.textContent = `${g.items.length}`;
      header.append(titleSpan, countSpan);
      docListEl.append(header);

      for (const d of g.items) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'doc-row';
        row.setAttribute('role', 'option');
        const isActive = state.activeDoc?.path === d.path;
        if (isActive) row.classList.add('active');

        const badge = document.createElement('span');
        badge.className = `kind-badge ${d.kind === 'docx' ? 'docx' : 'md'}`;
        badge.textContent = d.kind === 'docx' ? 'DOCX' : 'MD';

        const main = document.createElement('div');
        main.className = 'doc-row-main';
        const title = document.createElement('div');
        title.className = 'doc-row-title';
        title.textContent = d.name;
        main.append(title);
        if (d.folder) {
          const meta = document.createElement('div');
          meta.className = 'doc-row-meta';
          meta.textContent = d.folder;
          main.append(meta);
        }

        const time = document.createElement('span');
        time.className = 'doc-row-time';
        time.textContent = formatRelativeTime(d.mtimeMs);

        row.append(badge, main, time);
        if (isActive) {
          const chk = document.createElement('span');
          chk.className = 'doc-row-check';
          chk.textContent = '✓';
          row.append(chk);
        }

        row.onclick = () => {
          closeDocPopover();
          if (state.activeDoc?.path !== d.path) void openDocument(d.path);
        };
        docListEl.append(row);
      }
    }
  }

  if (state.docFilter === 'session' && !q && groups.length > 0 && otherWorkspaceCount > 0) {
    docRepoFooter.hidden = false;
    btnToggleRepo.textContent = `查看工作区其他文档（+${otherWorkspaceCount}）`;
    btnToggleRepo.onclick = () => setDocFilter('all');
  } else if (repoDocsAll.length > 0 && !q && state.docFilter !== 'docx' && state.docFilter !== 'session') {
    docRepoFooter.hidden = false;
    btnToggleRepo.textContent = state.showRepoDocs
      ? `收起工程 / 代码仓文档（${repoDocsAll.length}）`
      : `显示工程 / 代码仓文档（${repoDocsAll.length}）`;
    btnToggleRepo.onclick = () => {
      state.showRepoDocs = !state.showRepoDocs;
      renderDocPickerList();
    };
  } else {
    docRepoFooter.hidden = true;
  }
}

function renderEmpty(title, desc) {
  rightRail.hidden = true;
  docStage.replaceChildren();
  const card = document.createElement('div');
  card.className = 'paper empty-card';
  const h3 = document.createElement('h3');
  h3.textContent = title;
  const p = document.createElement('p');
  p.textContent = desc;
  card.append(h3, p);
  docStage.append(card);
}

function renderWordMode() {
  const doc = state.activeDoc.doc;
  const paper = document.createElement('article');
  paper.className = 'paper';

  const eyebrow = document.createElement('div');
  eyebrow.className = 'paper-eyebrow';
  const left = document.createElement('span');
  const dot = document.createElement('span');
  dot.className = 'eyebrow-dot';
  left.append(dot, document.createTextNode('保持 Word 原排版'));
  const right = document.createElement('span');
  right.textContent = '划词即改 · 双击段落可手动编辑';
  eyebrow.append(left, right);
  paper.append(eyebrow);

  for (const block of doc.blocks) {
    if (block.kind === 'paragraph') {
      const edit = state.docxParagraphEdits.get(block.pIndex);
      const el = document.createElement('div');
      el.className = 'word-block';
      el.dataset.loc = `第 ${block.pIndex + 1} 段`;
      el.dataset.pIndex = String(block.pIndex);
      if (state.flashPIndices.has(block.pIndex)) el.classList.add('just-updated');
      if (block.heading === 1) el.classList.add('word-h1');
      else if (block.heading === 2) el.classList.add('word-h2');
      else if (block.heading >= 3) el.classList.add('word-h3');
      if (block.listLevel !== null && block.listLevel !== undefined) {
        el.classList.add('word-list');
        el.style.marginLeft = `${block.listLevel * 18 - 10}px`;
      }
      if (block.align === 'center') el.style.textAlign = 'center';
      else if (block.align === 'right') el.style.textAlign = 'right';
      if (edit) el.classList.add('dirty');

      if (block.images?.length) {
        for (const src of block.images) {
          const img = document.createElement('img');
          img.className = 'word-img';
          img.src = src;
          el.append(img);
        }
      }

      const contentWrap = document.createElement('div');
      if (edit) {
        contentWrap.textContent = edit.text;
      } else if (block.runs?.length) {
        for (const run of block.runs) {
          const span = document.createElement('span');
          span.textContent = run.text;
          const st = run.style || {};
          if (st.bold || block.styleBold) span.style.fontWeight = '700';
          if (st.italic) span.style.fontStyle = 'italic';
          if (st.underline) span.style.textDecoration = 'underline';
          if (st.color || block.styleColor) span.style.color = st.color || block.styleColor;
          contentWrap.append(span);
        }
      } else {
        contentWrap.textContent = block.text || '';
      }
      el.append(contentWrap);

      el.addEventListener('dblclick', () => {
        if (el.classList.contains('editing')) return;
        el.classList.add('editing');
        const ta = document.createElement('textarea');
        ta.className = 'inline-editor';
        ta.value = edit ? edit.text : block.text;
        ta.rows = Math.max(2, Math.min(8, ta.value.split('\n').length + 1));

        const commit = () => {
          if (ta.value !== block.text) {
            state.docxParagraphEdits.set(block.pIndex, { pIndex: block.pIndex, text: ta.value });
          } else {
            state.docxParagraphEdits.delete(block.pIndex);
          }
          updateTopActions();
          renderActiveDocument();
        };
        ta.addEventListener('blur', commit);
        ta.addEventListener('keydown', (e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); commit(); }
          if (e.key === 'Escape') renderActiveDocument();
        });
        contentWrap.replaceChildren(ta);
        ta.focus();
      });

      paper.append(el);
    } else if (block.kind === 'table') {
      const wrap = document.createElement('div');
      wrap.className = 'word-table-wrap';
      const tbl = document.createElement('table');
      tbl.className = 'word-table';
      block.rows.forEach((row, rIdx) => {
        const tr = document.createElement('tr');
        row.forEach((cell, cIdx) => {
          const td = document.createElement('td');
          if (cell.colSpan > 1) td.colSpan = cell.colSpan;
          const key = `${block.tIndex}:${rIdx}:${cIdx}`;
          const cEdit = state.docxTableEdits.get(key);
          if (cEdit) td.classList.add('dirty');
          td.dataset.loc = `表格 ${block.tIndex + 1}（第 ${rIdx + 1} 行第 ${cIdx + 1} 列）`;
          td.dataset.tIndex = String(block.tIndex);
          td.dataset.rowIndex = String(rIdx);
          td.dataset.colIndex = String(cIdx);

          const ta = document.createElement('textarea');
          ta.className = 'cell-input';
          ta.value = cEdit ? cEdit.text : cell.text;
          ta.rows = Math.max(1, ta.value.split('\n').length);
          ta.addEventListener('input', () => {
            if (ta.value !== cell.text) {
              state.docxTableEdits.set(key, {
                tIndex: block.tIndex,
                rowIndex: rIdx,
                colIndex: cIdx,
                text: ta.value,
              });
              td.classList.add('dirty');
            } else {
              state.docxTableEdits.delete(key);
              td.classList.remove('dirty');
            }
            updateTopActions();
          });
          ta.addEventListener('mouseup', () => {
            if (ta.selectionStart !== ta.selectionEnd) {
              const selected = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
              if (selected.length >= 1) {
                const rect = ta.getBoundingClientRect();
                showSelectionPopover(rect.left + rect.width / 2, rect.top, rect.bottom, {
                  text: selected,
                  location: td.dataset.loc,
                  context: ta.value,
                  target: { kind: 'docx-cell', tIndex: block.tIndex, rowIndex: rIdx, colIndex: cIdx },
                });
              }
            }
          });
          td.append(ta);
          tr.append(td);
        });
        tbl.append(tr);
      });
      wrap.append(tbl);
      paper.append(wrap);
    }
  }

  docStage.replaceChildren(paper);
  state.flashPIndices.clear();
}

function renderMarkdownMode() {
  const paper = document.createElement('article');
  paper.className = 'paper';

  const eyebrow = document.createElement('div');
  eyebrow.className = 'paper-eyebrow';
  const left = document.createElement('span');
  const dot = document.createElement('span');
  dot.className = 'eyebrow-dot';
  left.append(dot, document.createTextNode(state.mdSub === 'read' ? 'Markdown 划词润色' : 'Markdown 源码直编'));
  const right = document.createElement('span');
  right.textContent = state.mdSub === 'read' ? '拖选词句即改 · ⌘↵ 暂存多处' : '自由编辑原文 · 支持划词智能修改';
  eyebrow.append(left, right);
  paper.append(eyebrow);

  if (state.mdSub === 'read') {
    const article = document.createElement('div');
    article.className = 'md-article';
    const rawHtml = marked.parse(state.mdDraft || '', { gfm: true, breaks: true });
    article.appendChild(sanitizeHtmlToFragment(rawHtml));
    let segIdx = 0;
    article.querySelectorAll('h1, h2, h3, h4, p, li, blockquote, td, th').forEach((node) => {
      segIdx++;
      node.dataset.loc = `第 ${segIdx} 节`;
    });
    paper.append(article);
  } else {
    const ta = document.createElement('textarea');
    ta.className = 'md-source-area';
    ta.value = state.mdDraft;
    ta.spellcheck = false;
    ta.addEventListener('input', () => {
      state.mdDraft = ta.value;
      state.mdDirty = true;
      updateTopActions();
    });
    ta.addEventListener('mouseup', () => {
      if (ta.selectionStart !== ta.selectionEnd) {
        const selected = ta.value.slice(ta.selectionStart, ta.selectionEnd);
        if (selected.trim().length >= 1) {
          const line = ta.value.slice(0, ta.selectionStart).split('\n').length;
          const lineStart = ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1;
          const lineEndIdx = ta.value.indexOf('\n', ta.selectionEnd);
          const lineEnd = lineEndIdx < 0 ? ta.value.length : lineEndIdx;
          const rect = ta.getBoundingClientRect();
          showSelectionPopover(rect.left + rect.width / 2, rect.top + 80, rect.top + 104, {
            text: selected,
            location: `第 ${line} 行`,
            context: ta.value.slice(lineStart, lineEnd),
            target: { kind: 'md-source', selStart: ta.selectionStart, selEnd: ta.selectionEnd },
          });
        }
      }
    });
    paper.append(ta);
  }

  docStage.replaceChildren(paper);
}

function renderActiveDocument() {
  if (!state.activeDoc) return;
  syncTriggerHeader();
  syncModeRail();
  if (state.viewMode === 'word' && state.activeDoc.kind === 'docx') {
    renderWordMode();
  } else {
    renderMarkdownMode();
  }
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceSurgicalInMarkdown(md, original, replacement, context = '', target = null) {
  if (!original) return { next: md, matched: false };

  if (target?.kind === 'md-source' && typeof target.selStart === 'number' && typeof target.selEnd === 'number') {
    if (md.slice(target.selStart, target.selEnd) === original) {
      return {
        next: md.slice(0, target.selStart) + replacement + md.slice(target.selEnd),
        matched: true,
      };
    }
  }

  if (context && context.includes(original)) {
    const ctxIdx = md.indexOf(context);
    if (ctxIdx >= 0) {
      const innerIdx = context.indexOf(original);
      const absIdx = ctxIdx + innerIdx;
      return {
        next: md.slice(0, absIdx) + replacement + md.slice(absIdx + original.length),
        matched: true,
      };
    }
  }

  const directIdx = md.indexOf(original);
  if (directIdx >= 0) {
    return {
      next: md.slice(0, directIdx) + replacement + md.slice(directIdx + original.length),
      matched: true,
    };
  }

  const chars = [...original.trim()];
  if (chars.length > 0 && chars.length <= 240) {
    const pattern = chars.map((ch) => (/\s/.test(ch) ? '\\s+' : escapeRegex(ch))).join('(?:[*_`~]{1,3})?');
    try {
      const re = new RegExp(pattern);
      const m = re.exec(md);
      if (m) {
        return {
          next: md.slice(0, m.index) + replacement + md.slice(m.index + m[0].length),
          matched: true,
        };
      }
    } catch {}
  }

  return { next: md, matched: false };
}

// Inline AI surgical edit (BOTH modes run 100% silently in-place, NEVER posting to the main chat!)
async function runInlineAiEdits(entries, globalInstruction = '') {
  if (!state.activeDoc || entries.length === 0 || state.aiBusy) return false;

  const useContext = state.aiEngine === 'session';
  setAiBusy(true, useContext ? '🤖 结合上下文修改中…' : '⚡ 快速局部修改中…');
  toast(
    entries.length > 1
      ? `🤖 正在静默局部修改 ${entries.length} 处…`
      : '🤖 正在静默局部修改…',
    15000
  );

  try {
    const payloadItems = entries.map((e, i) => ({
      id: e.id || `item-${i}`,
      selectedText: e.text,
      context: e.context || '',
      instruction: e.note || '',
    }));

    const aiResult = await callAiEdit(payloadItems, globalInstruction, useContext);
    const edits = Array.isArray(aiResult.edits) ? aiResult.edits : [];
    const ctxTag = aiResult.usedChatContext ? '已结合对话上下文 · ' : '';
    const modelTag = aiResult.model ? `（${ctxTag}${aiResult.model}）` : (ctxTag ? '（已结合对话上下文）' : '');
    if (edits.length === 0) {
      toast('未生成有效修改内容，请重试');
      return false;
    }

    const byId = new Map(entries.map((e, i) => [e.id || `item-${i}`, e]));
    const savedScroll = docScroll.scrollTop;

    if (state.activeDoc.kind === 'docx' && state.viewMode === 'word') {
      if (state.docxParagraphEdits.size > 0 || state.docxTableEdits.size > 0) {
        await callStudio('studio_write', 'saveDocx', {
          workingDir: state.workingDir,
          path: state.activeDoc.path,
          paragraphEdits: [...state.docxParagraphEdits.values()],
          tableEdits: [...state.docxTableEdits.values()],
        });
        state.docxParagraphEdits.clear();
        state.docxTableEdits.clear();
      }

      const patches = [];
      const touchedP = new Set();
      for (const ed of edits) {
        const entry = byId.get(ed.id);
        if (!entry) continue;
        const patch = { oldText: entry.text, newText: ed.replacement };
        if (entry.target?.kind === 'docx-p') {
          patch.pIndex = entry.target.pIndex;
          touchedP.add(entry.target.pIndex);
        } else if (entry.target?.kind === 'docx-cell') {
          patch.tIndex = entry.target.tIndex;
        }
        patches.push(patch);
      }

      const patchRes = await callStudio('studio_write', 'patchDocx', {
        workingDir: state.workingDir,
        path: state.activeDoc.path,
        patches,
      });

      if (!patchRes.ok || !patchRes.appliedCount) {
        toast(patchRes.message || '未能定位到原词句，请刷新文档后重试');
        return false;
      }

      state.canUndoDisk = Boolean(patchRes.canUndo);
      state.flashPIndices = touchedP;
      await openDocument(state.activeDoc.path, 'word', savedScroll);
      toast(`已原地修改 ${patchRes.appliedCount} 处${modelTag}，可随时撤销`, 3200);
      return true;
    }

    const prevDraft = state.mdDraft;
    let nextDraft = state.mdDraft;
    let applied = 0;

    const orderedEdits = [...edits].sort((a, b) => {
      const ea = byId.get(a.id)?.target?.selStart ?? -1;
      const eb = byId.get(b.id)?.target?.selStart ?? -1;
      return eb - ea;
    });

    for (const ed of orderedEdits) {
      const entry = byId.get(ed.id);
      if (!entry) continue;
      const res = replaceSurgicalInMarkdown(nextDraft, entry.text, ed.replacement, entry.context, entry.target);
      if (res.matched) {
        nextDraft = res.next;
        applied++;
      }
    }

    if (applied === 0) {
      toast('未能匹配到原 Markdown 片段，可切到「源码直编」后划词重试');
      return false;
    }

    state.mdUndoStack.push(prevDraft);
    if (state.mdUndoStack.length > 20) state.mdUndoStack.shift();
    state.mdDraft = nextDraft;

    if (state.activeDoc.kind === 'markdown') {
      const saveRes = await callStudio('studio_write', 'saveText', {
        workingDir: state.workingDir,
        path: state.activeDoc.path,
        content: state.mdDraft,
      });
      state.mdDirty = false;
      state.canUndoDisk = Boolean(saveRes.canUndo);
      if (saveRes.mtimeMs) state.activeDoc.mtimeMs = saveRes.mtimeMs;
    } else {
      state.mdDirty = true;
    }

    renderActiveDocument();
    docScroll.scrollTop = savedScroll;
    toast(`已原地修改 ${applied} 处${modelTag}，可随时撤销`, 3200);
    return true;
  } catch (err) {
    toast(err instanceof Error ? err.message : '智能修改失败', 4000);
    return false;
  } finally {
    setAiBusy(false);
  }
}

// Undo handler
btnUndo.onclick = async () => {
  if (!state.activeDoc || state.aiBusy) return;
  const savedScroll = docScroll.scrollTop;
  if (state.activeDoc.kind === 'docx' && state.viewMode === 'word') {
    if (!state.canUndoDisk) return;
    try {
      const res = await callStudio('studio_write', 'undoDocx', {
        workingDir: state.workingDir,
        path: state.activeDoc.path,
      });
      state.canUndoDisk = Boolean(res.canUndo);
      await openDocument(state.activeDoc.path, 'word', savedScroll);
      toast('已撤销上一次修改');
    } catch (err) {
      toast(err instanceof Error ? err.message : '撤销失败');
    }
  } else if (state.mdUndoStack.length > 0) {
    state.mdDraft = state.mdUndoStack.pop();
    if (state.activeDoc.kind === 'markdown') {
      try {
        await callStudio('studio_write', 'saveText', {
          workingDir: state.workingDir,
          path: state.activeDoc.path,
          content: state.mdDraft,
        });
        state.mdDirty = false;
      } catch (err) {
        toast(err instanceof Error ? err.message : '撤销保存失败');
      }
    } else {
      state.mdDirty = true;
    }
    renderActiveDocument();
    docScroll.scrollTop = savedScroll;
    toast('已撤销上一次修改');
  } else if (state.activeDoc.kind === 'markdown' && state.canUndoDisk) {
    try {
      const res = await callStudio('studio_write', 'undoText', {
        workingDir: state.workingDir,
        path: state.activeDoc.path,
      });
      state.canUndoDisk = Boolean(res.canUndo);
      await openDocument(state.activeDoc.path, 'md', savedScroll);
      toast('已撤销上一次修改');
    } catch (err) {
      toast(err instanceof Error ? err.message : '撤销失败');
    }
  }
};

// Right-rail Stash UI
function renderStash() {
  const n = state.stash.length;
  railStashCount.textContent = String(n);
  railStashCount.classList.toggle('has-items', n > 0);
  btnStashClear.hidden = n === 0;
  stashEmpty.hidden = n > 0;
  stashBody.hidden = n === 0;
  btnStashSendAll.textContent = `🤖 智能修改 (${n})`;
  btnStashSendAll.disabled = state.aiBusy || n === 0;

  stashList.replaceChildren();
  state.stash.forEach((item, idx) => {
    const card = document.createElement('div');
    card.className = 'stash-item';

    const head = document.createElement('div');
    head.className = 'stash-item-head';
    const meta = document.createElement('span');
    meta.textContent = `#${idx + 1} · ${item.location || state.activeDoc?.name || ''}`;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'link-btn';
    rm.textContent = '移除';
    rm.onclick = () => {
      state.stash.splice(idx, 1);
      renderStash();
    };
    head.append(meta, rm);

    const quote = document.createElement('div');
    quote.className = 'stash-item-quote';
    quote.textContent = item.text;

    const noteInput = document.createElement('input');
    noteInput.className = 'text-input';
    noteInput.type = 'text';
    noteInput.placeholder = '填写修改要求（可选）…';
    noteInput.value = item.note || '';
    noteInput.addEventListener('input', () => { item.note = noteInput.value; });

    card.append(head, quote, noteInput);
    stashList.append(card);
  });

  if (n > 0) {
    stashList.scrollTop = stashList.scrollHeight;
  }
}

function buildBatchPrompt() {
  const docPath = state.activeDoc?.path || '当前文档';
  const modeHint = state.activeDoc?.kind === 'docx' && state.viewMode === 'word'
    ? '（请保留原 Word 排版，仅局部修改指定内容）'
    : '（请仅局部修改指定内容，不要重写全文）';
  const lines = [`请帮我局部修改文档 \`${docPath}\` 中的以下 ${state.stash.length} 处内容${modeHint}：\n`];
  state.stash.forEach((item, idx) => {
    lines.push(`${idx + 1}. 【${item.location || `第 ${idx + 1} 处`}】`);
    lines.push(item.text.split('\n').map((l) => `> ${l}`).join('\n'));
    if (item.note?.trim()) {
      lines.push(`修改要求：${item.note.trim()}`);
    }
    lines.push('');
  });
  const globalNote = stashGlobalNote.value.trim();
  if (globalNote) {
    lines.push(`整体补充要求：${globalNote}`);
  }
  return lines.join('\n').trim();
}

async function insertIntoDraft(text) {
  if (state.sessionId && state.capabilities.includes('draft')) {
    try {
      await app.callServerTool({
        name: 'cindy.ui.draft',
        arguments: { mode: 'append', text: `\n${text}\n` },
      }, LONG_TIMEOUT);
      toast('已填入主对话输入框');
      return true;
    } catch {}
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制到剪贴板');
    return true;
  } catch {
    toast('无法写入输入框，请手动复制');
    return false;
  }
}

// Floating Selection Popover + Persistent Amber Highlighter Marks
function initChips() {
  selChips.replaceChildren();
  for (const label of QUICK_CHIPS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = label;
    chip.onclick = () => {
      selNoteInput.value = label;
      selNoteInput.focus();
    };
    selChips.append(chip);
  }
}

let activeMarkEls = [];

function clearSelectionMarks() {
  if (!activeMarkEls.length) return;
  for (const mark of activeMarkEls) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  }
  activeMarkEls = [];
}

function applySelectionMarks(range) {
  clearSelectionMarks();
  if (!range || range.collapsed) return;
  const root = range.commonAncestorContainer.nodeType === 1
    ? range.commonAncestorContainer
    : range.commonAncestorContainer.parentNode;
  if (!root || !docStage.contains(root)) return;

  const textNodes = [];
  if (range.startContainer === range.endContainer && range.startContainer.nodeType === 3) {
    textNodes.push(range.startContainer);
  } else {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (!n.nodeValue) continue;
      if (range.intersectsNode(n)) textNodes.push(n);
    }
  }

  for (const tn of textNodes) {
    const startOff = tn === range.startContainer ? range.startOffset : 0;
    const endOff = tn === range.endContainer ? range.endOffset : tn.nodeValue.length;
    if (endOff <= startOff) continue;

    let targetNode = tn;
    if (endOff < targetNode.nodeValue.length) targetNode.splitText(endOff);
    if (startOff > 0) targetNode = targetNode.splitText(startOff);
    if (!targetNode.nodeValue) continue;

    const mark = document.createElement('mark');
    mark.className = 'active-sel-mark';
    targetNode.parentNode.insertBefore(mark, targetNode);
    mark.appendChild(targetNode);
    activeMarkEls.push(mark);
  }
}

function hidePopover() {
  clearSelectionMarks();
  selPopover.hidden = true;
  selPreview.hidden = true;
  selPreview.textContent = '';
  state.pendingSelection = null;
}

function showSelectionPopover(cx, topY, bottomY, selectionInfo, domRange = null) {
  if (domRange) applySelectionMarks(domRange);
  else clearSelectionMarks();
  state.pendingSelection = selectionInfo;
  selNoteInput.value = '';
  const previewText = String(selectionInfo.text || '').replace(/\s+/g, ' ').trim();
  if (previewText) {
    selPreview.textContent = `已选：${previewText}`;
    selPreview.hidden = false;
  } else {
    selPreview.hidden = true;
  }
  selPopover.hidden = false;

  const popW = selPopover.offsetWidth || 352;
  const popH = selPopover.offsetHeight || 176;
  const left = Math.max(10, Math.min(window.innerWidth - popW - 10, cx - popW / 2));

  let top = topY - popH - 10;
  if (top < 54) {
    top = Math.min(window.innerHeight - popH - 10, bottomY + 10);
  }
  selPopover.style.left = `${left}px`;
  selPopover.style.top = `${Math.max(54, top)}px`;
}

selCancelBtn.onclick = hidePopover;

selForm.onsubmit = async (e) => {
  e.preventDefault();
  if (!state.pendingSelection || state.aiBusy) return;
  const sel = state.pendingSelection;
  const note = selNoteInput.value.trim();
  hidePopover();
  window.getSelection()?.removeAllRanges();
  await runInlineAiEdits([{
    id: `single-${Date.now()}`,
    text: sel.text,
    location: sel.location,
    context: sel.context,
    target: sel.target,
    note,
  }]);
};

selBtnStash.onclick = () => {
  if (!state.pendingSelection) return;
  const sel = state.pendingSelection;
  const note = selNoteInput.value.trim();
  hidePopover();
  window.getSelection()?.removeAllRanges();
  state.stash.push({
    id: `stash-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text: sel.text,
    location: sel.location,
    context: sel.context,
    target: sel.target,
    note,
  });
  renderStash();
  toast(`已暂存到右侧待改清单（共 ${state.stash.length} 处）`);
};

document.addEventListener('mouseup', (e) => {
  if (selPopover.contains(e.target) || docPopover.contains(e.target)) return;
  if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  const sel = window.getSelection();
  const txt = sel?.toString()?.trim();
  if (!txt) {
    hidePopover();
    return;
  }
  if (!docStage.contains(sel.anchorNode)) {
    hidePopover();
    return;
  }
  const range = sel.getRangeAt(0).cloneRange();
  const rect = range.getBoundingClientRect();
  const el = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
  const locEl = el?.closest?.('[data-loc]');
  const loc = locEl?.dataset?.loc || '';
  const context = locEl?.textContent?.trim() || '';

  let target = { kind: 'md-read' };
  const pEl = el?.closest?.('[data-p-index]');
  if (pEl && state.viewMode === 'word') {
    target = { kind: 'docx-p', pIndex: Number(pEl.dataset.pIndex) };
  }

  showSelectionPopover(rect.left + rect.width / 2, rect.top, rect.bottom, {
    text: txt,
    location: loc,
    context,
    target,
  }, range);
  sel.removeAllRanges();
});

document.addEventListener('mousedown', (e) => {
  if (!selPopover.contains(e.target)) hidePopover();
  if (!docPopover.hidden && !docPopover.contains(e.target) && !docPickerBtn.contains(e.target)) {
    closeDocPopover();
  }
});

// Mode & Engine switchers
optWord.onclick = () => {
  if (state.activeDoc?.kind !== 'docx') {
    toast('当前是 Markdown 文档；切到 .docx 文件即可使用 Word 排版');
    return;
  }
  state.viewMode = 'word';
  renderActiveDocument();
};
optMd.onclick = () => {
  state.viewMode = 'md';
  renderActiveDocument();
};
subMdRead.onclick = () => {
  state.mdSub = 'read';
  renderActiveDocument();
};
subMdSource.onclick = () => {
  state.mdSub = 'source';
  renderActiveDocument();
};
engSession.onclick = () => {
  state.aiEngine = 'session';
  saveEngine('session');
  syncEngineRail();
  toast('已切换：静默带对话上下文修改');
};
engFast.onclick = () => {
  state.aiEngine = 'fast';
  saveEngine('fast');
  syncEngineRail();
  toast('已切换：纯局部极速修改');
};

// Stash interactions
btnStashClear.onclick = () => {
  state.stash = [];
  stashGlobalNote.value = '';
  renderStash();
};
btnStashDraft.onclick = async () => {
  if (!state.stash.length) return;
  const ok = await insertIntoDraft(buildBatchPrompt());
  if (ok) {
    state.stash = [];
    stashGlobalNote.value = '';
    renderStash();
  }
};
btnStashSendAll.onclick = async () => {
  if (!state.stash.length || state.aiBusy) return;
  const entries = state.stash.map((s) => ({ ...s }));
  const globalNote = stashGlobalNote.value.trim();
  const ok = await runInlineAiEdits(entries, globalNote);
  if (ok) {
    state.stash = [];
    stashGlobalNote.value = '';
    renderStash();
  }
};

// Save handlers
async function saveCurrent() {
  if (!state.activeDoc) return;
  if (state.activeDoc.kind === 'docx' && state.viewMode === 'word') {
    btnSave.disabled = true;
    try {
      const res = await callStudio('studio_write', 'saveDocx', {
        workingDir: state.workingDir,
        path: state.activeDoc.path,
        paragraphEdits: [...state.docxParagraphEdits.values()],
        tableEdits: [...state.docxTableEdits.values()],
      });
      state.docxParagraphEdits.clear();
      state.docxTableEdits.clear();
      state.canUndoDisk = Boolean(res.canUndo);
      toast('Word 文档已保存（原排版已保留）');
      await openDocument(state.activeDoc.path, 'word', docScroll.scrollTop);
    } catch (err) {
      toast(err.message);
    } finally {
      btnSave.disabled = false;
    }
  } else if (state.activeDoc.kind === 'markdown') {
    btnSave.disabled = true;
    try {
      await callStudio('studio_write', 'saveText', {
        workingDir: state.workingDir,
        path: state.activeDoc.path,
        content: state.mdDraft,
      });
      state.mdDirty = false;
      updateTopActions();
      toast('Markdown 文档已保存');
    } catch (err) {
      toast(err.message);
    } finally {
      btnSave.disabled = false;
    }
  }
}

btnSave.onclick = saveCurrent;
btnSaveMd.onclick = async () => {
  if (!state.activeDoc || !state.workingDir) return;
  const base = state.activeDoc.path.replace(/\.docx$/i, '');
  const mdPath = `${base}.md`;
  btnSaveMd.disabled = true;
  try {
    await callStudio('studio_write', 'saveText', {
      workingDir: state.workingDir,
      path: mdPath,
      content: state.mdDraft,
    });
    state.mdDirty = false;
    state.sessionPaths.add(mdPath);
    updateTopActions();
    toast(`已保存 Markdown：${mdPath}`);
    await loadDocuments(mdPath);
  } catch (err) {
    toast(err.message);
  } finally {
    btnSaveMd.disabled = false;
  }
};

window.addEventListener('keydown', (e) => {
  if (!docPopover.hidden && e.key === 'Escape') {
    e.preventDefault();
    closeDocPopover();
    return;
  }
  if (!selPopover.hidden && state.pendingSelection) {
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      hidePopover();
      return;
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      selBtnStash.click();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && document.activeElement !== selNoteInput) {
      e.preventDefault();
      selForm.requestSubmit();
      return;
    }
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    if (isDirty()) {
      e.preventDefault();
      void saveCurrent();
    }
  }
});

btnOpenLocal.onclick = async (e) => {
  if (!state.activeDoc || !state.workingDir) return;
  const mode = e.altKey ? 'reveal' : 'open';
  btnOpenLocal.disabled = true;
  try {
    await callStudio('studio_read', 'openLocal', {
      workingDir: state.workingDir,
      path: state.activeDoc.path,
      mode,
    });
    if (mode === 'reveal') {
      toast(`已在文件夹中定位：${state.activeDoc.name}`);
    } else if (isDirty()) {
      toast(`已用本地应用打开：${state.activeDoc.name}（注意：侧栏还有未保存改动）`, 3600);
    } else {
      toast(`已用本地应用打开：${state.activeDoc.name}`);
    }
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), 3400);
  } finally {
    btnOpenLocal.disabled = false;
  }
};

let lastAutoSyncAt = 0;
async function syncActiveDocIfChanged() {
  const now = Date.now();
  if (now - lastAutoSyncAt < 1500) return;
  if (!state.workingDir || !state.activeDoc || isDirty() || state.aiBusy) return;
  lastAutoSyncAt = now;
  try {
    const st = await callStudio('studio_read', 'stat', {
      workingDir: state.workingDir,
      path: state.activeDoc.path,
    });
    if (st?.mtimeMs && state.activeDoc.mtimeMs && Math.abs(st.mtimeMs - state.activeDoc.mtimeMs) > 50) {
      await openDocument(state.activeDoc.path, state.viewMode, docScroll.scrollTop);
    }
  } catch {
    // Ignore transient stat errors
  }
}

window.addEventListener('focus', () => { void syncActiveDocIfChanged(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void syncActiveDocIfChanged();
});

// Document loading
async function openDocument(relPath, preserveMode = null, restoreScrollTop = 0) {
  if (!state.workingDir || !relPath) return;
  const switchingDoc = state.activeDoc?.path !== relPath;
  if (switchingDoc) {
    docStage.replaceChildren();
    const loading = document.createElement('div');
    loading.className = 'paper empty-card';
    loading.textContent = '正在打开文档…';
    docStage.append(loading);
  }

  try {
    const file = await callStudio('studio_read', 'open', {
      workingDir: state.workingDir,
      path: relPath,
    });
    state.activeDoc = file;
    state.docxParagraphEdits.clear();
    state.docxTableEdits.clear();
    state.mdDirty = false;
    state.canUndoDisk = Boolean(file.canUndo);
    if (switchingDoc) {
      state.mdUndoStack = [];
      state.stash = [];
      renderStash();
    }

    if (file.kind === 'docx') {
      state.mdDraft = file.doc?.markdown || '';
      state.viewMode = preserveMode || 'word';
    } else {
      state.mdDraft = file.content || '';
      state.viewMode = 'md';
    }
    state.mdSub = 'read';
    renderActiveDocument();
    if (restoreScrollTop > 0) docScroll.scrollTop = restoreScrollTop;
  } catch (err) {
    renderEmpty('打开失败', err instanceof Error ? err.message : String(err));
  }
}

function pickDefaultDoc(docs) {
  return (
    docs.find((d) => d.inSession && (!d.isRepoDoc || state.sessionPaths.has(d.path))) ||
    docs.find((d) => d.inSession) ||
    docs.find((d) => d.kind === 'docx') ||
    docs.find((d) => !d.isRepoDoc) ||
    docs[0]
  );
}

async function loadDocuments(preferredPath = null, preserveMode = null) {
  if (!state.workingDir) {
    renderEmpty('未找到工作目录', '请在已绑定本地目录的 Cindy 任务中打开编辑模式。');
    return;
  }
  try {
    const res = await callStudio('studio_read', 'listDocs', {
      workingDir: state.workingDir,
      ...(state.sessionId ? { sessionId: state.sessionId } : {}),
    });
    const wanted = preferredPath || state.requestedPath || state.activeDoc?.path || null;
    if (preferredPath || state.requestedPath) {
      state.sessionPaths.add(preferredPath || state.requestedPath);
    }
    state.docs = (Array.isArray(res.docs) ? res.docs : []).map((d) =>
      state.sessionPaths.has(d.path) ? { ...d, inSession: true } : d
    );

    if (state.docs.length === 0) {
      state.activeDoc = null;
      syncTriggerHeader();
      renderEmpty('工作区暂无文档', '让 Cindy 生成一份 Word 或 Markdown 文档后，打开左上角文档选择器即可开始编辑。');
      return;
    }

    state.requestedPath = null;
    const matched = (wanted && state.docs.find((d) => d.path === wanted)) || pickDefaultDoc(state.docs);
    await openDocument(matched.path, preserveMode);
  } catch (err) {
    renderEmpty('加载文档列表失败', err instanceof Error ? err.message : String(err));
  }
}

let resolving = false;
async function ensureWorkspace() {
  if (state.workingDir || resolving) return;
  resolving = true;
  try {
    const r = await callStudio('studio_read', 'resolveSession', { sessionId: state.sessionId || '' });
    if (r?.sessionId && !state.sessionId) state.sessionId = r.sessionId;
    if (r?.workingDir) {
      state.workingDir = r.workingDir;
      await loadDocuments();
    } else {
      renderEmpty('未检测到本地工作目录', '请在绑定了本地项目目录的任务中打开编辑模式。');
    }
  } catch (err) {
    renderEmpty('无法读取任务目录', err instanceof Error ? err.message : String(err));
  } finally {
    resolving = false;
  }
}

function syncHostContext() {
  const hc = app.getHostContext() ?? {};
  if (hc.theme) document.documentElement.style.colorScheme = hc.theme;
  for (const [k, v] of Object.entries(hc.styles?.variables ?? {})) {
    document.documentElement.style.setProperty(k, v);
  }
  const cindyCtx = hc.cindy ?? {};
  state.capabilities = Array.isArray(cindyCtx.capabilities) ? cindyCtx.capabilities : [];
  const nextSessionId =
    cindyCtx.source?.sessionId ||
    cindyCtx.context?.sessionId ||
    cindyCtx.context?.task?.id ||
    cindyCtx.context?.task?.sessionId ||
    null;
  if (nextSessionId) state.sessionId = nextSessionId;

  if (cindyCtx.input?.path && !state.activeDoc) {
    state.requestedPath = cindyCtx.input.path;
    state.sessionPaths.add(cindyCtx.input.path);
  }

  const nextDir =
    cindyCtx.context?.workingDir ||
    cindyCtx.context?.workdir ||
    cindyCtx.context?.task?.workingDir ||
    cindyCtx.context?.task?.working_dir ||
    cindyCtx.context?.task?.workdir ||
    null;

  if (nextDir && nextDir !== state.workingDir) {
    state.workingDir = nextDir;
    void loadDocuments();
  } else if (!state.workingDir) {
    void ensureWorkspace();
  }
}

app.onhostcontextchanged = syncHostContext;
app.ontoolresult = (result) => {
  const init = result?._meta?.studioInit;
  if (!init) return;
  if (init.sessionId && !state.sessionId) state.sessionId = init.sessionId;
  if (init.initialPath) {
    state.requestedPath = init.initialPath;
    state.sessionPaths.add(init.initialPath);
  }
  if (init.workingDir && !state.workingDir) {
    state.workingDir = init.workingDir;
    void loadDocuments(init.initialPath);
  } else if (init.initialPath && state.workingDir) {
    void openDocument(init.initialPath);
  }
};
app.onteardown = async () => {
  lifetime.abort();
  return {};
};

async function boot() {
  initChips();
  renderStash();
  syncEngineRail();
  try {
    await app.connect();
    syncHostContext();
    if (!state.workingDir) await ensureWorkspace();
  } catch (err) {
    renderEmpty('连接未完成', err instanceof Error ? err.message : '请重新打开编辑模式');
  }
}

void boot();
