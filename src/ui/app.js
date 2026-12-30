import { App } from '@modelcontextprotocol/ext-apps';
import { organizeDocuments } from './docArchive.js';
import { patchSrtCues } from '../worker/srtUtils.js';

let mdEngineMod = null;
let mdEnginePromise = null;
function ensureMdEngine() {
  if (mdEngineMod) return Promise.resolve(mdEngineMod);
  if (!mdEnginePromise) {
    mdEnginePromise = import('./md-engine.mjs').then((m) => {
      mdEngineMod = m;
      return m;
    }).catch(() => null);
  }
  return mdEnginePromise;
}
import { createFlowViewController } from './flowView.js';
import {
  computeTextStats,
  extractSrtPlainText,
  mountPdfReviewView,
  renderHtmlSandboxedPreview,
  renderSrtStructuredView,
  renderTxtReadView,
} from './richFormatViews.js';

const app = new App({ name: '协同编辑台', version: '3.17.5' }, {}, { autoResize: false });
const lifetime = new AbortController();
const LONG_TIMEOUT = { timeout: 30 * 60 * 1000, maxTotalTimeout: 30 * 60 * 1000, signal: lifetime.signal };

// Unified v3.0.0 studio shell & workflow DOM
const appShell = document.querySelector('#app');
const studioTabFlowBtn = document.querySelector('#studio-tab-flow');
const studioTabDocBtn = document.querySelector('#studio-tab-doc');
const studioTabFlowLabel = document.querySelector('#studio-tab-flow-label');
const studioTabDocLabel = document.querySelector('#studio-tab-doc-label');
const docTabCountBadge = document.querySelector('#doc-tab-count-badge');
const flowTabAlertDot = document.querySelector('#flow-tab-alert-dot');
const docTopbarLeft = document.querySelector('#doc-topbar-left');
const docTopbarRight = document.querySelector('#doc-topbar-right');
const flowTopbarRight = document.querySelector('#flow-topbar-right');
const flowTaskBtn = document.querySelector('#flow-task-btn');
const flowTaskDot = document.querySelector('#flow-task-dot');
const flowTaskLabel = document.querySelector('#flow-task-label');
const flowLockBtn = document.querySelector('#flow-lock-btn');
const flowRefreshBtn = document.querySelector('#flow-refresh-btn');
const flowTaskPopover = document.querySelector('#flow-task-popover');
const flowStageContainer = document.querySelector('#flow-stage-container');
const docStageContainer = document.querySelector('#doc-stage-container');

// Topbar & custom document picker DOM
const docPickerBtn = document.querySelector('#doc-picker-btn');
const docKindBadge = document.querySelector('#doc-kind-badge');
const docTriggerName = document.querySelector('#doc-trigger-name');
const docPopover = document.querySelector('#doc-popover');
const docSearch = document.querySelector('#doc-search');
const btnAddFolder = document.querySelector('#btn-add-folder');
const docFilters = document.querySelector('#doc-filters');
const btnArchiveToggle = document.querySelector('#btn-archive-toggle');
const docListEl = document.querySelector('#doc-list');
const docRepoFooter = document.querySelector('#doc-repo-footer');
const btnToggleRepo = document.querySelector('#btn-toggle-repo');
const dropOverlay = document.querySelector('#drop-overlay');

const dirtyBadge = document.querySelector('#dirty-badge');
const btnGotoLatest = document.querySelector('#btn-goto-latest');
const btnSetLatest = document.querySelector('#btn-set-latest');
const aiBusyPill = document.querySelector('#ai-busy-pill');
const txtStatsPill = document.querySelector('#txt-stats-pill');
const btnCopySrtText = document.querySelector('#btn-copy-srt-text');
const btnPdfExtractMd = document.querySelector('#btn-pdf-extract-md');
const btnUndo = document.querySelector('#btn-undo');
const btnSave = document.querySelector('#btn-save');
const btnSaveMd = document.querySelector('#btn-save-md');
const btnOpenLocal = document.querySelector('#btn-open-local');
const btnRevealLocal = document.querySelector('#btn-reveal-local');
const docScroll = document.querySelector('#doc-scroll');
const docStage = document.querySelector('#doc-stage');
const rightRail = document.querySelector('#right-rail');
const railModeSection = document.querySelector('#rail-mode-section');
const railModeLabel = document.querySelector('#rail-mode-label');
const railEngineDivider = document.querySelector('#rail-engine-divider');
const railEngineSection = document.querySelector('#rail-engine-section');
const railStashIcon = document.querySelector('#rail-stash-icon');
const railStashTitleText = document.querySelector('#rail-stash-title-text');
const optWord = document.querySelector('#opt-word');
const optMd = document.querySelector('#opt-md');
const optModeHint = document.querySelector('#opt-mode-hint');
const mdSubmode = document.querySelector('#md-submode');
const subMdRead = document.querySelector('#sub-md-read');
const subMdSource = document.querySelector('#sub-md-source');
const engSession = document.querySelector('#eng-session');
const engFast = document.querySelector('#eng-fast');
const engineDesc = document.querySelector('#engine-desc');
const railEngineLabel = document.querySelector('#rail-engine-label');

// Right-rail stash DOM
const railStashCount = document.querySelector('#rail-stash-count');
const btnStashClear = document.querySelector('#btn-stash-clear');
const stashEmpty = document.querySelector('#stash-empty');
const stashBody = document.querySelector('#stash-body');
const stashList = document.querySelector('#stash-list');
const stashGlobalNote = document.querySelector('#stash-global-note');
const stashConsentBox = document.querySelector('#stash-consent-box');
const stashCtxCheckbox = document.querySelector('#stash-ctx-checkbox');
const stashCtxLabel = document.querySelector('#stash-ctx-label');
const stashSendNotice = document.querySelector('#stash-send-notice');
const btnStashDraft = document.querySelector('#btn-stash-draft');
const btnStashSendAll = document.querySelector('#btn-stash-send-all');

// Floating selection popover DOM
const selPopover = document.querySelector('#sel-popover');
const selChips = document.querySelector('#sel-chips');
const selForm = document.querySelector('#sel-form');
const selNoteInput = document.querySelector('#sel-note-input');
const selCtxCheckbox = document.querySelector('#sel-ctx-checkbox');
const selCtxLabel = document.querySelector('#sel-ctx-label');
const selSendNotice = document.querySelector('#sel-send-notice');
const selBtnAi = document.querySelector('#sel-btn-ai');
const selBtnStash = document.querySelector('#sel-btn-stash');
const selCancelBtn = document.querySelector('#sel-cancel-btn');
const pdfSelPopover = document.querySelector('#pdf-sel-popover');
const pdfSelAsk = document.querySelector('#pdf-sel-ask');
const pdfSelStash = document.querySelector('#pdf-sel-stash');
const pdfSelCopy = document.querySelector('#pdf-sel-copy');
const pdfSelCancel = document.querySelector('#pdf-sel-cancel');
const toastEl = document.querySelector('#toast');

const QUICK_CHIPS = ['改得更精炼', '语气更正式', '表达更自然', '扩写补充细节', '修正错别字'];
const EDITABLE_TEXT_KINDS = new Set(['markdown', 'text', 'srt', 'html']);
const WPM_PRESETS = [240, 280, 220];

const DOC_KIND_META = {
  docx: { label: 'Word', groupLabel: 'Word 文档', badge: 'DOCX', badgeClass: 'docx' },
  markdown: { label: 'MD', groupLabel: 'Markdown 文稿', badge: 'MD', badgeClass: 'md' },
  text: { label: 'TXT', groupLabel: '纯文本 / 剧本稿', badge: 'TXT', badgeClass: 'txt' },
  srt: { label: 'SRT', groupLabel: 'SRT 字幕文件', badge: 'SRT', badgeClass: 'srt' },
  html: { label: 'HTML', groupLabel: 'HTML 单页报告', badge: 'HTML', badgeClass: 'html' },
  pdf: { label: 'PDF', groupLabel: 'PDF 文档（只读）', badge: 'PDF', badgeClass: 'pdf' },
  xlsx: { label: 'Excel', groupLabel: 'Excel 表格', badge: 'XLSX', badgeClass: 'md' },
  pptx: { label: 'PPT', groupLabel: 'PPT 演示文稿', badge: 'PPTX', badgeClass: 'md' },
};

const DOC_KIND_ORDER = ['docx', 'markdown', 'text', 'srt', 'html', 'pdf', 'xlsx', 'pptx'];

function getKindMeta(kind) {
  return DOC_KIND_META[kind] || {
    label: String(kind || '其他').toUpperCase(),
    groupLabel: `${String(kind || '其他').toUpperCase()} 文档`,
    badge: String(kind || 'DOC').toUpperCase().slice(0, 4),
    badgeClass: 'md',
  };
}

function loadSavedEngine() {
  try {
    const v = localStorage.getItem('editMode.aiEngine.v2');
    if (v === 'fast' || v === 'session') return v;
  } catch {}
  return 'fast';
}

function saveEngine(val) {
  try { localStorage.setItem('editMode.aiEngine.v2', val); } catch {}
}

function loadSavedSmartArchive() {
  try {
    const v = localStorage.getItem('editMode.smartArchive');
    if (v === 'false') return false;
  } catch {}
  return true;
}

function saveSmartArchive(val) {
  try { localStorage.setItem('editMode.smartArchive', val ? 'true' : 'false'); } catch {}
}

function normalizeSessionId(id) {
  if (typeof id !== 'string') return '';
  const trimmed = id.trim();
  if (!trimmed) return '';
  const parts = trimmed.split('::');
  return parts[parts.length - 1].trim() || trimmed;
}

function isSameSession(a, b) {
  const na = normalizeSessionId(a);
  const nb = normalizeSessionId(b);
  return Boolean(na && nb && na === nb);
}

function normalizeDir(dir) {
  if (typeof dir !== 'string') return '';
  const trimmed = dir.trim();
  if (!trimmed) return '';
  return trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, '') : trimmed;
}

function isSameDir(a, b) {
  const na = normalizeDir(a);
  const nb = normalizeDir(b);
  return Boolean(na && nb && na === nb);
}

function getSessionKey(sessionId = state.sessionId, workingDir = state.workingDir) {
  const sid = normalizeSessionId(sessionId);
  if (sid) return `s:${sid}`;
  const dir = normalizeDir(workingDir);
  if (dir) return `d:${dir}`;
  return null;
}

const LOCAL_STATE_PREFIX = 'editMode.sessionState.v1.';
const LOCAL_RENDER_CACHE_PREFIX = 'editMode.docRenderCache.v1.';
const sessionViewCache = new Map(); // sessionKey -> full live view snapshot (max 12)

function readLocalSessionMirror(sessionKey, workingDir) {
  if (!sessionKey) return null;
  try {
    const raw = localStorage.getItem(LOCAL_STATE_PREFIX + sessionKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (workingDir && parsed.workingDir && !isSameDir(parsed.workingDir, workingDir)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeLocalSessionMirror(sessionKey, snapshot) {
  if (!sessionKey || !snapshot) return;
  try {
    const str = JSON.stringify(snapshot);
    if (str.length <= 250000) {
      localStorage.setItem(LOCAL_STATE_PREFIX + sessionKey, str);
    }
  } catch {
    // Ignore sandboxed/quota localStorage errors
  }
}

function readLocalRenderCache(sessionKey, workingDir) {
  if (!sessionKey) return null;
  try {
    const raw = localStorage.getItem(LOCAL_RENDER_CACHE_PREFIX + sessionKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.activeDoc?.path) return null;
    if (workingDir && parsed.workingDir && !isSameDir(parsed.workingDir, workingDir)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveSessionViewCache(sessionKey = getSessionKey()) {
  if (!sessionKey || !state.workingDir || !state.activeDoc) return;
  syncOpenInlineEditorIntoState();
  const snap = {
    savedAt: Date.now(),
    workingDir: normalizeDir(state.workingDir),
    docs: state.docs.slice(),
    simEdges: state.simEdges.slice(),
    externalRoots: state.externalRoots.slice(),
    activeFolder: state.activeFolder,
    activeDoc: state.activeDoc,
    viewMode: state.viewMode,
    mdSub: state.mdSub,
    scrollTop: docScroll ? docScroll.scrollTop : 0,
    docFilter: state.docFilter,
    showRepoDocs: Boolean(state.showRepoDocs),
    sessionPaths: [...state.sessionPaths],
    manualEdits: [...state.manualEdits.entries()],
    promotedLatest: [...state.promotedLatest.entries()],
    docxParagraphEdits: [...state.docxParagraphEdits.entries()],
    docxTableEdits: [...state.docxTableEdits.entries()],
    mdDraft: state.mdDraft,
    mdDirty: Boolean(state.mdDirty),
    mdUndoStack: state.mdUndoStack.slice(-20),
    canUndoDisk: Boolean(state.canUndoDisk),
    stash: state.stash.map((s) => ({ ...s })),
    stashGlobalNote: stashGlobalNote ? stashGlobalNote.value : '',
    docStates: [...state.docStates.entries()],
  };
  sessionViewCache.delete(sessionKey);
  sessionViewCache.set(sessionKey, snap);
  while (sessionViewCache.size > 12) {
    const oldestKey = sessionViewCache.keys().next().value;
    sessionViewCache.delete(oldestKey);
  }
  try {
    const compactActiveDoc = snap.activeDoc?.kind === 'pdf'
      ? { ...snap.activeDoc, firstChunkB64: '' }
      : snap.activeDoc;
    const compact = {
      savedAt: snap.savedAt,
      workingDir: snap.workingDir,
      activeDoc: compactActiveDoc,
      viewMode: snap.viewMode,
      mdSub: snap.mdSub,
      scrollTop: snap.scrollTop,
      docs: snap.docs.slice(0, 60),
      externalRoots: snap.externalRoots,
      activeFolder: snap.activeFolder,
    };
    const str = JSON.stringify(compact);
    if (str.length <= 420000) {
      localStorage.setItem(LOCAL_RENDER_CACHE_PREFIX + sessionKey, str);
    }
  } catch {
    // Ignore quota/sandbox errors
  }
}

function hydrateSessionViewFromCache(sessionKey, workingDir, preferredPath = null) {
  if (!sessionKey || !workingDir) return false;
  const memSnap = sessionViewCache.get(sessionKey) || null;
  const validMem = memSnap && (!memSnap.workingDir || isSameDir(memSnap.workingDir, workingDir)) ? memSnap : null;
  const cached = validMem || readLocalRenderCache(sessionKey, workingDir);
  if (!cached || !cached.activeDoc?.path) return false;
  if (cached.activeDoc.kind === 'pdf' && !cached.activeDoc.firstChunkB64) return false;
  if (preferredPath && cached.activeDoc.path !== preferredPath) return false;

  if (!validMem) {
    const localMirror = readLocalSessionMirror(sessionKey, workingDir);
    if (localMirror) mergeSavedSessionSnapshot(localMirror);
  }

  state.docs = Array.isArray(cached.docs) ? cached.docs.slice() : [];
  state.simEdges = Array.isArray(cached.simEdges) ? cached.simEdges.slice() : [];
  state.externalRoots = Array.isArray(cached.externalRoots) ? cached.externalRoots.slice() : [];
  state.activeFolder = cached.activeFolder || null;
  state.activeDoc = cached.activeDoc;
  state.sessionPaths.add(cached.activeDoc.path);
  state.viewMode = cached.viewMode || (cached.activeDoc.kind === 'docx' ? 'word' : 'md');
  state.mdSub = cached.mdSub || 'read';
  state.docxParagraphEdits.clear();
  state.docxTableEdits.clear();

  if (validMem) {
    state.docFilter = validMem.docFilter || 'all';
    state.showRepoDocs = Boolean(validMem.showRepoDocs);
    state.sessionPaths = new Set(validMem.sessionPaths || [cached.activeDoc.path]);
    state.manualEdits = new Map(validMem.manualEdits || []);
    state.promotedLatest = new Map(validMem.promotedLatest || []);
    state.docxParagraphEdits = new Map(validMem.docxParagraphEdits || []);
    state.docxTableEdits = new Map(validMem.docxTableEdits || []);
    state.mdDraft = typeof validMem.mdDraft === 'string' ? validMem.mdDraft : (cached.activeDoc.kind === 'docx' ? (cached.activeDoc.doc?.markdown || '') : (cached.activeDoc.content || ''));
    state.mdDirty = Boolean(validMem.mdDirty);
    state.mdUndoStack = Array.isArray(validMem.mdUndoStack) ? validMem.mdUndoStack.slice(-20) : [];
    state.canUndoDisk = Boolean(validMem.canUndoDisk);
    state.stash = Array.isArray(validMem.stash) ? validMem.stash.map((s) => ({ ...s })) : [];
    if (stashGlobalNote) {
      stashGlobalNote.value = validMem.stashGlobalNote || '';
      autoGrowNoteTextarea(stashGlobalNote, 120);
    }
    state.docStates = new Map(validMem.docStates || []);
  } else {
    state.mdDraft = cached.activeDoc.kind === 'docx'
      ? (cached.activeDoc.doc?.markdown || '')
      : (cached.activeDoc.content || '');
    state.mdDirty = false;
    state.canUndoDisk = Boolean(cached.activeDoc.canUndo);
    const docSnap = state.docStates.get(cached.activeDoc.path);
    if (docSnap) {
      if (Array.isArray(docSnap.stash)) state.stash = docSnap.stash.map((s) => ({ ...s }));
      if (stashGlobalNote && typeof docSnap.stashGlobalNote === 'string') {
        stashGlobalNote.value = docSnap.stashGlobalNote;
        autoGrowNoteTextarea(stashGlobalNote, 120);
      }
      if (docSnap.mdDirty && typeof docSnap.mdDraft === 'string') {
        state.mdDraft = docSnap.mdDraft;
        state.mdDirty = true;
      }
    }
  }

  renderStash();
  renderActiveDocument();
  updateTopActions();
  const targetScroll = Number.isFinite(Number(cached.scrollTop)) ? Math.max(0, Number(cached.scrollTop)) : 0;
  if (docScroll && targetScroll > 0) {
    docScroll.scrollTop = targetScroll;
    requestAnimationFrame(() => {
      if (state.activeDoc?.path === cached.activeDoc.path && docScroll) {
        docScroll.scrollTop = targetScroll;
      }
    });
  }
  return true;
}

const state = {
  studioTab: 'flow',     // 'flow' (default on manual open) | 'doc' (auto on fileOpener / open_studio with path)
  locale: (typeof navigator !== 'undefined' && navigator.language) || 'zh-CN',
  workingDir: null,
  sessionId: null,
  capabilities: [],
  docs: [],
  simEdges: [],
  externalRoots: [],     // [{ path, label, count, source: 'manual' | 'auto' }]
  activeFolder: null,    // User's locked/active working folder for this session (abs path or workspace subdir)
  manualEdits: new Map(), // path -> timestamp (for subtle "已改" badge)
  promotedLatest: new Map(), // path -> promotedAt timestamp (user explicitly set as latest)
  docFilter: 'all',      // 'all' | dynamic doc kind (e.g. 'docx', 'markdown', ...)
  docQuery: '',
  smartArchive: loadSavedSmartArchive(),
  expandedFamilies: new Set(),
  showArchivedDocs: false,
  splitGroups: new Set(),
  activeLatestPeer: null,
  showRepoDocs: false,
  sessionPaths: new Set(), // paths explicitly opened/saved in this session
  docStates: new Map(),  // relPath -> per-document cached view/draft/stash/scroll state
  activeDoc: null,       // { path, name, kind, doc?, content?, canUndo?, mtimeMs?, version?, hash?, readToken?, truncated?, readOnly? }
  pendingConflict: null, // { docPath, kind, source, diskVersion, diskHash, diskContent, localContent, message, retryPayload }
  viewMode: 'word',      // 'word' | 'md'
  mdSub: 'read',         // 'read' | 'source'
  aiEngine: loadSavedEngine(), // 'session' | 'fast'
  mdDraft: '',
  mdDirty: false,
  mdUndoStack: [],       // Array<{ content, afterVersion, afterHash }>
  canUndoDisk: false,
  docxParagraphEdits: new Map(),
  docxTableEdits: new Map(),
  stash: [],             // [{ id, text, location, context, target, note, lastError? }]
  pendingSelection: null,
  pdfPendingSelection: null,
  spokenWpm: 240,
  requestedPath: null,
  lastConsumedInputPath: null,
  isRestoring: false,
  isSaving: false,
  aiBusy: false,
  flashPIndices: new Set(),
};

// Independent request-ID busy state tracker (P1-10): prevents switching files/sessions from wedging AI/sync/export buttons
let nextBusyReqId = 0;
const busyRequests = {
  ai: new Map(),        // reqId -> { docPath, label }
  save: new Map(),      // reqId -> { docPath }
  exportMd: new Map(),  // reqId -> { docPath }
  pdfExtract: new Map(),// reqId -> { docPath }
  localOpen: new Map(), // reqId -> { mode, docPath }
  sync: new Set(),      // reqId
};

function isActiveDocTruncated() {
  return Boolean(state.activeDoc?.truncated);
}

function isActiveDocReadOnly() {
  return Boolean(!state.activeDoc || state.activeDoc.kind === 'pdf' || state.activeDoc.truncated || state.activeDoc.readOnly);
}

function isAiBusyForDoc(docPath = state.activeDoc?.path) {
  if (!docPath) return false;
  for (const entry of busyRequests.ai.values()) {
    if (entry.docPath === docPath) return true;
  }
  return false;
}

function isSavingDoc(docPath = state.activeDoc?.path) {
  if (!docPath) return false;
  for (const entry of busyRequests.save.values()) {
    if (entry.docPath === docPath) return true;
  }
  return false;
}

function syncBusyUi() {
  const curPath = state.activeDoc?.path || '';
  let curAiLabel = '';
  for (const entry of busyRequests.ai.values()) {
    if (entry.docPath === curPath) {
      curAiLabel = entry.label || '🤖 智能修改中…';
      break;
    }
  }
  const aiBusyNow = Boolean(curAiLabel);
  state.aiBusy = aiBusyNow;
  state.isSaving = isSavingDoc(curPath);

  if (aiBusyPill) {
    aiBusyPill.textContent = curAiLabel || '🤖 智能修改中…';
    aiBusyPill.hidden = !aiBusyNow;
  }
  const readOnly = isActiveDocReadOnly();
  if (btnStashSendAll) {
    btnStashSendAll.disabled = aiBusyNow || readOnly || state.stash.length === 0;
  }
  if (selBtnAi) selBtnAi.disabled = aiBusyNow || readOnly;
  if (selChips) {
    selChips.querySelectorAll('.chip').forEach((btn) => { btn.disabled = aiBusyNow || readOnly; });
  }
  if (btnSave) btnSave.disabled = state.isSaving || readOnly;

  let saveMdBusy = false;
  for (const e of busyRequests.exportMd.values()) {
    if (e.docPath === curPath) { saveMdBusy = true; break; }
  }
  if (btnSaveMd) btnSaveMd.disabled = saveMdBusy;

  let pdfExtractBusy = false;
  for (const e of busyRequests.pdfExtract.values()) {
    if (e.docPath === curPath) { pdfExtractBusy = true; break; }
  }
  if (btnPdfExtractMd) btnPdfExtractMd.disabled = pdfExtractBusy;

  let openLocalBusy = false;
  let revealLocalBusy = false;
  for (const e of busyRequests.localOpen.values()) {
    if (e.docPath === curPath) {
      if (e.mode === 'reveal') revealLocalBusy = true;
      else openLocalBusy = true;
    }
  }
  if (btnOpenLocal) btnOpenLocal.disabled = openLocalBusy;
  if (btnRevealLocal) btnRevealLocal.disabled = revealLocalBusy;
}

function beginBusyRequest(bucket, meta = {}) {
  const reqId = ++nextBusyReqId;
  if (bucket === 'sync') {
    busyRequests.sync.add(reqId);
  } else if (busyRequests[bucket] instanceof Map) {
    busyRequests[bucket].set(reqId, meta);
  }
  syncBusyUi();
  return reqId;
}

function endBusyRequest(bucket, reqId) {
  if (bucket === 'sync') {
    busyRequests.sync.delete(reqId);
  } else if (busyRequests[bucket] instanceof Map) {
    busyRequests[bucket].delete(reqId);
  }
  syncBusyUi();
}

function normalizeUndoEntry(entry) {
  if (typeof entry === 'string') {
    return { content: entry, afterVersion: null, afterHash: null };
  }
  if (entry && typeof entry === 'object' && typeof entry.content === 'string') {
    return {
      content: entry.content,
      afterVersion: typeof entry.afterVersion === 'string' ? entry.afterVersion : null,
      afterHash: typeof entry.afterHash === 'string' ? entry.afterHash : null,
    };
  }
  return null;
}

function pushMdUndoEntry(content, afterVersion = null, afterHash = null) {
  state.mdUndoStack.push({
    content,
    afterVersion: afterVersion || null,
    afterHash: afterHash || null,
  });
  if (state.mdUndoStack.length > 20) state.mdUndoStack.shift();
}

function bindTopMdUndoVersion(version, hash) {
  if (!state.mdUndoStack.length) return;
  const top = normalizeUndoEntry(state.mdUndoStack[state.mdUndoStack.length - 1]);
  if (top) {
    top.afterVersion = version || top.afterVersion;
    top.afterHash = hash || top.afterHash;
    state.mdUndoStack[state.mdUndoStack.length - 1] = top;
  }
}

function getWriteGuardPayload(doc = state.activeDoc) {
  if (!doc) return {};
  return {
    ...(doc.version ? { expectedVersion: doc.version } : {}),
    ...(doc.hash ? { expectedHash: doc.hash } : {}),
    ...(doc.readToken !== undefined ? { readToken: doc.readToken } : {}),
    ...(doc.truncated ? { truncated: true } : {}),
    ...(doc.readOnly ? { readOnly: true } : {}),
  };
}

function applySavedVersionToActiveDoc(res, fallbackPath = null) {
  if (!state.activeDoc) return;
  if (fallbackPath && state.activeDoc.path !== fallbackPath) return;
  if (res?.mtimeMs) state.activeDoc.mtimeMs = res.mtimeMs;
  const nextSize = typeof res?.size === 'number' ? res.size : (typeof res?.bytes === 'number' ? res.bytes : undefined);
  if (typeof nextSize === 'number') state.activeDoc.size = nextSize;
  if (typeof res?.hash === 'string') state.activeDoc.hash = res.hash;
  if (typeof res?.version === 'string') state.activeDoc.version = res.version;
  if (typeof res?.readToken === 'string') state.activeDoc.readToken = res.readToken;
}

let activeViewerHandle = null;

function disposeActiveViewerHandle() {
  if (activeViewerHandle && typeof activeViewerHandle.destroy === 'function') {
    try { activeViewerHandle.destroy(); } catch {}
  }
  activeViewerHandle = null;
}

function autoSizeTextarea(ta, minHeight = 0) {
  if (!ta || !ta.isConnected) return;
  const prevScrollTop = docScroll ? docScroll.scrollTop : 0;
  const style = window.getComputedStyle(ta);
  const borderY =
    (parseFloat(style.borderTopWidth) || 0) +
    (parseFloat(style.borderBottomWidth) || 0);
  const floorHeight = Math.max(minHeight, parseFloat(style.minHeight) || 0);
  ta.style.height = '0px';
  const needed = ta.scrollHeight + (style.boxSizing === 'border-box' ? borderY : 0);
  const nextHeight = Math.ceil(needed) <= floorHeight ? floorHeight : Math.ceil(needed) + 2;
  ta.style.height = `${nextHeight}px`;
  if (docScroll && docScroll.scrollTop !== prevScrollTop) {
    docScroll.scrollTop = prevScrollTop;
  }
}

function autoSizeAllEditorsInStage() {
  if (!docStage) return;
  const editors = docStage.querySelectorAll('textarea.inline-editor, textarea.cell-input, textarea.md-source-area');
  if (!editors.length) return;
  editors.forEach((ta) => {
    const minH = ta.classList.contains('md-source-area') ? 480 : ta.classList.contains('inline-editor') ? 48 : 0;
    autoSizeTextarea(ta, minH);
  });
}

if (typeof ResizeObserver !== 'undefined' && docStage) {
  let lastStageWidth = 0;
  const stageResizeObserver = new ResizeObserver((entries) => {
    const nextWidth = Math.round(entries[0]?.contentRect?.width || 0);
    if (nextWidth > 0 && nextWidth !== lastStageWidth) {
      lastStageWidth = nextWidth;
      autoSizeAllEditorsInStage();
    }
  });
  stageResizeObserver.observe(docStage);
}

function readInlineEditableText(el) {
  if (!el) return '';
  const hasBlockOrBr = Boolean(el.querySelector('br, div, p'));
  let raw = hasBlockOrBr ? (el.innerText ?? el.textContent ?? '') : (el.textContent ?? '');
  raw = raw.replace(/\r\n/g, '\n').replace(/\u00A0/g, ' ');
  if (hasBlockOrBr && raw.endsWith('\n') && el.dataset.hadTrailingNewline !== '1') {
    raw = raw.slice(0, -1);
  }
  return raw;
}

function placeCaretAtPoint(container, x, y) {
  container.focus({ preventScroll: true });
  const sel = window.getSelection();
  if (!sel) return;
  let range = null;
  if (typeof document.caretRangeFromPoint === 'function') {
    range = document.caretRangeFromPoint(x, y);
  } else if (typeof document.caretPositionFromPoint === 'function') {
    const pos = document.caretPositionFromPoint(x, y);
    if (pos) {
      range = document.createRange();
      range.setStart(pos.offsetNode, pos.offset);
      range.collapse(true);
    }
  }
  if (range && container.contains(range.startContainer)) {
    sel.removeAllRanges();
    sel.addRange(range);
    return;
  }
  const fallback = document.createRange();
  fallback.selectNodeContents(container);
  fallback.collapse(false);
  sel.removeAllRanges();
  sel.addRange(fallback);
}

function hasActiveInlineParagraphEditor() {
  return Boolean(docStage?.querySelector?.('.word-block.editing, .md-editable-block.editing, .txt-block.editing, .srt-cue.editing, textarea.inline-editor'));
}

function syncOpenInlineEditorIntoState() {
  if (!state.activeDoc || state.activeDoc.kind !== 'docx') return;
  const activeEditable = docStage?.querySelector?.('.word-block.editing .word-block-content[data-p-index]');
  const inlineTa = activeEditable ? null : docStage?.querySelector?.('textarea.inline-editor[data-p-index]');
  const host = activeEditable || inlineTa;
  if (!host) return;
  const pIndex = Number(host.dataset.pIndex);
  if (!Number.isInteger(pIndex)) return;
  const block = state.activeDoc.doc?.blocks?.find((b) => b.kind === 'paragraph' && b.pIndex === pIndex);
  if (!block) return;
  const val = activeEditable ? readInlineEditableText(activeEditable) : inlineTa.value;
  if (val !== block.text) {
    state.docxParagraphEdits.set(pIndex, { pIndex, text: val });
  } else {
    state.docxParagraphEdits.delete(pIndex);
  }
}

function captureActiveDocState() {
  if (!state.activeDoc?.path) return;
  syncOpenInlineEditorIntoState();
  const docPath = state.activeDoc.path;
  const docxParagraphEdits = [...state.docxParagraphEdits.values()].map((e) => ({
    pIndex: e.pIndex,
    text: e.text,
  }));
  const docxTableEdits = [...state.docxTableEdits.entries()].map(([key, e]) => ({
    key,
    tIndex: e.tIndex,
    rowIndex: e.rowIndex,
    colIndex: e.colIndex,
    text: e.text,
  }));
  const keepMdDraft = state.mdDirty || state.mdUndoStack.length > 0;
  state.docStates.set(docPath, {
    updatedAt: Date.now(),
    viewMode: state.viewMode,
    mdSub: state.mdSub,
    scrollTop: docScroll ? Math.max(0, Math.round(docScroll.scrollTop)) : 0,
    baseMtimeMs: state.activeDoc.mtimeMs ?? null,
    docxParagraphEdits,
    docxTableEdits,
    mdDraft: keepMdDraft ? state.mdDraft : null,
    mdDirty: Boolean(state.mdDirty),
    mdUndoStack: state.mdUndoStack.slice(-20),
    stash: state.stash.map((s) => ({ ...s })),
    stashGlobalNote: stashGlobalNote ? stashGlobalNote.value : '',
  });
}

function getDirtyDocPaths() {
  const dirtySet = new Set();
  if (state.activeDoc?.path && isDirty()) {
    dirtySet.add(state.activeDoc.path);
  }
  for (const [docPath, snap] of state.docStates.entries()) {
    if (!snap) continue;
    const hasDocxEdits =
      (Array.isArray(snap.docxParagraphEdits) && snap.docxParagraphEdits.length > 0) ||
      (Array.isArray(snap.docxTableEdits) && snap.docxTableEdits.length > 0);
    if (snap.mdDirty || hasDocxEdits) {
      dirtySet.add(docPath);
    }
  }
  return dirtySet;
}

function markManualEdited(docPath, ts = Date.now()) {
  if (!docPath) return;
  state.manualEdits.set(docPath, ts);
}

function buildSessionSnapshot() {
  captureActiveDocState();
  const docsObj = {};
  for (const [k, v] of state.docStates.entries()) {
    docsObj[k] = v;
  }
  const manualEditsObj = {};
  for (const [k, v] of state.manualEdits.entries()) {
    if (k && Number.isFinite(v)) manualEditsObj[k] = v;
  }
  const promotedLatestObj = {};
  for (const [k, v] of state.promotedLatest.entries()) {
    if (k && Number.isFinite(v)) promotedLatestObj[k] = v;
  }
  return {
    updatedAt: Date.now(),
    workingDir: normalizeDir(state.workingDir),
    activeDocPath: state.activeDoc?.path || null,
    consumedInputPath: state.lastConsumedInputPath || null,
    sessionPaths: [...state.sessionPaths],
    docFilter: state.docFilter,
    showRepoDocs: Boolean(state.showRepoDocs),
    manualEdits: manualEditsObj,
    promotedLatest: promotedLatestObj,
    docs: docsObj,
  };
}

let persistTimer = null;
function pushSessionSnapshot(sessionKey, workingDir, snapshot) {
  if (!sessionKey || !workingDir || !snapshot) return;
  writeLocalSessionMirror(sessionKey, snapshot);
  if (isColdPausedForCurrentSession()) return;
  void callStudio('studio_write', 'saveSessionState', {
    sessionKey,
    workingDir: normalizeDir(workingDir),
    state: snapshot,
  }).catch(() => {});
}

function canPersistCurrentSession() {
  if (!state.workingDir || state.isRestoring) return false;
  return Boolean(state.activeDoc || state.docStates.size > 0 || state.sessionPaths.size > 0);
}

function flushPersistSessionState() {
  clearTimeout(persistTimer);
  persistTimer = null;
  if (!canPersistCurrentSession()) return;
  const key = getSessionKey();
  if (!key) return;
  const snap = buildSessionSnapshot();
  pushSessionSnapshot(key, state.workingDir, snap);
}

function schedulePersistSessionState(immediate = false) {
  if (!canPersistCurrentSession()) return;
  if (immediate) {
    flushPersistSessionState();
    return;
  }
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    flushPersistSessionState();
  }, 220);
}

async function fetchSavedSessionSnapshot(sessionKey, workingDir) {
  if (!sessionKey) return null;
  const localSnap = readLocalSessionMirror(sessionKey, workingDir);
  if (isColdPausedForCurrentSession()) return localSnap || null;
  let remoteSnap = null;
  try {
    const res = await callStudio('studio_read', 'getSessionState', {
      sessionKey,
      workingDir: normalizeDir(workingDir),
    });
    if (res?.found && res.state && typeof res.state === 'object') {
      remoteSnap = res.state;
    }
  } catch {
    // Fallback to local mirror if available
  }
  if (remoteSnap && localSnap) {
    return (localSnap.updatedAt || 0) > (remoteSnap.updatedAt || 0) ? localSnap : remoteSnap;
  }
  return remoteSnap || localSnap || null;
}

let toastTimer = null;
function clearToast() {
  clearTimeout(toastTimer);
  toastTimer = null;
  if (toastEl) {
    toastEl.hidden = true;
    toastEl.textContent = '';
  }
}

function toast(msg, ms) {
  toastEl.textContent = String(msg || '');
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, ms ?? (toastEl.textContent.length > 28 ? 4200 : 2800));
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

const PLUGIN_ENGINE_COLD_RE = /A plugin provider requires its own engine/i;
const PLUGIN_ENGINE_COLD_TITLE = '当前对话插件引擎休眠中';
const PLUGIN_ENGINE_COLD_MSG = '当前对话的插件引擎正处于休眠状态，请先在左侧对话框发一句话唤醒后再试';

let coldPauseSessionKey = null;
let lastColdProbeAt = 0;

function getColdSessionKey(sessionId = state.sessionId) {
  const norm = normalizeSessionId(sessionId);
  return norm || (state.workingDir ? `dir:${normalizeDir(state.workingDir)}` : '');
}

function isPluginEngineColdError(err) {
  if (!err) return false;
  if (err.isPluginEngineCold) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return PLUGIN_ENGINE_COLD_RE.test(msg);
}

function createPluginEngineColdError(rawErr) {
  const wrapped = new Error(PLUGIN_ENGINE_COLD_MSG);
  wrapped.isPluginEngineCold = true;
  wrapped.rawMessage = rawErr instanceof Error ? rawErr.message : String(rawErr || '');
  return wrapped;
}

function markPluginEngineCold(sessionId = state.sessionId) {
  const key = getColdSessionKey(sessionId);
  if (!key) return;
  coldPauseSessionKey = key;
  lastColdProbeAt = Date.now();
}

function clearPluginEngineColdPause() {
  coldPauseSessionKey = null;
  lastColdProbeAt = 0;
}

function isColdPausedForCurrentSession() {
  if (!coldPauseSessionKey) return false;
  const cur = getColdSessionKey();
  if (!cur || cur !== coldPauseSessionKey) {
    clearPluginEngineColdPause();
    return false;
  }
  return true;
}

async function callStudio(tool, op, payload = {}) {
  const enrichedPayload =
    state.sessionId && !Object.prototype.hasOwnProperty.call(payload, 'sessionId')
      ? { ...payload, sessionId: state.sessionId }
      : payload;
  const reqSessionId = enrichedPayload?.sessionId || state.sessionId;
  let res;
  try {
    res = await app.callServerTool({ name: tool, arguments: { op, payload: enrichedPayload } }, LONG_TIMEOUT);
  } catch (err) {
    if (isPluginEngineColdError(err)) {
      markPluginEngineCold(reqSessionId);
      throw createPluginEngineColdError(err);
    }
    throw err;
  }
  if (res.isError) {
    const errText = res.content?.find((b) => b.type === 'text')?.text || '操作失败';
    if (PLUGIN_ENGINE_COLD_RE.test(errText)) {
      markPluginEngineCold(reqSessionId);
      throw createPluginEngineColdError(errText);
    }
    throw new Error(errText);
  }
  if (coldPauseSessionKey && getColdSessionKey(reqSessionId) === coldPauseSessionKey) {
    clearPluginEngineColdPause();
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

async function callFlowTool(toolName, args = {}) {
  const timeout = args.payload?.foregroundOnly ? 900 : ['flow_node_feed','flow_open_session'].includes(toolName) ? 10000 : toolName === 'flow_snapshot' ? 30000 : 0;
  const res = await app.callServerTool({ name: toolName, arguments: args },
    timeout ? { ...LONG_TIMEOUT, timeout, maxTotalTimeout: timeout } : LONG_TIMEOUT);
  if (res?.isError) {
    const errText = res.content?.find((b) => b.type === 'text')?.text || '工作流请求失败';
    throw new Error(errText);
  }
  if (res?.structuredContent && typeof res.structuredContent === 'object') {
    return res.structuredContent;
  }
  const text = res?.content?.find((b) => b.type === 'text')?.text;
  if (text) {
    try { return JSON.parse(text); } catch { return { text }; }
  }
  return {};
}

let flowController = null;

function updateDocTabCountBadge(explicitCount = null) {
  if (!docTabCountBadge) return;
  let count = explicitCount;
  if (count === null || count === undefined) {
    const docs = Array.isArray(state.docs) ? state.docs : [];
    const userDocs = docs.filter((d) => d && !d.isRepoDoc);
    if (userDocs.length > 0) {
      try {
        const org = organizeDocuments(userDocs, state.simEdges || [], {});
        count = org.current.length || userDocs.length;
      } catch {
        count = userDocs.length;
      }
    } else {
      count = docs.length;
    }
  }
  const n = Math.max(0, Number(count) || 0);
  if (n > 0) {
    docTabCountBadge.textContent = String(n);
    docTabCountBadge.hidden = false;
  } else {
    docTabCountBadge.hidden = true;
  }
}

function applyStudioTabLocale() {
  const isEn = String(state.locale || '').toLowerCase().startsWith('en');
  if (studioTabFlowLabel) studioTabFlowLabel.textContent = isEn ? 'Flow' : '工作流';
  if (studioTabDocLabel) studioTabDocLabel.textContent = isEn ? 'Docs' : '文档';
  syncEngineRail();
}

function setStudioTab(nextTab, opts = {}) {
  const target = nextTab === 'doc' ? 'doc' : 'flow';
  state.studioTab = target;
  if (appShell) appShell.setAttribute('data-studio-tab', target);

  const isFlow = target === 'flow';
  if (studioTabFlowBtn) {
    studioTabFlowBtn.classList.toggle('active', isFlow);
    studioTabFlowBtn.setAttribute('aria-selected', isFlow ? 'true' : 'false');
  }
  if (studioTabDocBtn) {
    studioTabDocBtn.classList.toggle('active', !isFlow);
    studioTabDocBtn.setAttribute('aria-selected', !isFlow ? 'true' : 'false');
  }
  if (flowTopbarRight) flowTopbarRight.hidden = !isFlow;
  if (docTopbarLeft) docTopbarLeft.hidden = isFlow;
  if (docTopbarRight) docTopbarRight.hidden = isFlow;
  if (flowStageContainer) flowStageContainer.hidden = !isFlow;
  if (docStageContainer) docStageContainer.hidden = isFlow;

  if (isFlow) {
    closeDocPopover();
    hidePopover();
    if (flowController) flowController.setActive(true);
  } else {
    if (flowController) flowController.setActive(false);
    if (!opts.skipAutoLoad && !state.workingDir && !state.activeDoc) {
      void ensureWorkspace();
    } else if (!opts.skipAutoLoad && state.workingDir && !state.activeDoc && !state.isRestoring) {
      void loadDocuments();
    }
  }
}

async function openFlowRelatedDocument(rawDocPath) {
  const target = String(rawDocPath || '').trim();
  if (!target || /[\x00-\x1f\x7f]|(?:^|[\\/])\.\.(?:[\\/]|$)|^[a-z][\w+.-]*:|^\/\//i.test(target)) return;
  const gen = loadGeneration;
  const dir = state.workingDir;
  state.requestedPath = target;
  state.sessionPaths.add(target);
  setStudioTab('doc', { skipAutoLoad: true });
  if (!state.workingDir) {
    await ensureWorkspace();
    return;
  }
  if (target.startsWith('/') || target.startsWith('~/')) {
    try {
      await callStudio('studio_write', 'registerExternal', {
        workingDir: state.workingDir,
        paths: [target],
        fileOnly: true,
      });
    } catch {}
  }
  if (gen !== loadGeneration || dir !== state.workingDir) return;
  await refreshDocListOnly();
  if (gen !== loadGeneration || dir !== state.workingDir) return;
  try {
    await openDocument(target);
  } catch (err) {
    toast(err instanceof Error ? err.message : '无法打开关联文档', 3000);
  }
}

async function callAiEdit(items, globalInstruction = '', includeSessionContext = false) {
  const reqSessionId = state.sessionId;
  let res;
  try {
    res = await app.callServerTool({
      name: 'studio_ai_edit',
      arguments: {
        items,
        globalInstruction,
        docKind: state.activeDoc?.kind || 'markdown',
        includeSessionContext: Boolean(includeSessionContext),
        ...(reqSessionId ? { sessionId: reqSessionId } : {}),
      },
    }, LONG_TIMEOUT);
  } catch (err) {
    if (isPluginEngineColdError(err)) {
      markPluginEngineCold(reqSessionId);
      throw createPluginEngineColdError(err);
    }
    throw err;
  }
  if (res.isError) {
    const errText = res.content?.find((b) => b.type === 'text')?.text || '智能修改失败';
    if (PLUGIN_ENGINE_COLD_RE.test(errText)) {
      markPluginEngineCold(reqSessionId);
      throw createPluginEngineColdError(errText);
    }
    throw new Error(errText);
  }
  if (coldPauseSessionKey && getColdSessionKey(reqSessionId) === coldPauseSessionKey) {
    clearPluginEngineColdPause();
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
  doc.querySelectorAll('script, iframe, object, embed, style, link, meta, form, base, svg, math, template').forEach((n) => n.remove());
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT);
  let node;
  while ((node = walker.nextNode())) {
    for (const attr of [...node.attributes]) {
      const k = attr.name.toLowerCase();
      const v = attr.value.replace(/[\x00-\x20\x7f]/g, '').toLowerCase();
      if (k.startsWith('on') || ['srcdoc','formaction','srcset','style','autofocus'].includes(k) ||
          (['href','src','xlink:href'].includes(k) && /^(javascript|vbscript|data):/.test(v) && !(k === 'src' && /^data:image\/(png|gif|webp|jpeg);base64,/.test(v)))) {
        node.removeAttribute(attr.name);
      }
    }
  }
  const frag = document.createDocumentFragment();
  while (doc.body.firstChild) frag.appendChild(doc.body.firstChild);
  return frag;
}

function isDirty() {
  if (!state.activeDoc || isActiveDocReadOnly()) return false;
  if (state.viewMode === 'word' && state.activeDoc.kind === 'docx') {
    return state.docxParagraphEdits.size > 0 || state.docxTableEdits.size > 0;
  }
  return state.mdDirty;
}

function setAiBusy(busy, label = '🤖 智能修改中…') {
  // Kept for compatibility; prefer beginBusyRequest('ai', ...) / endBusyRequest('ai', ...)
  if (!busy) {
    const curPath = state.activeDoc?.path || '';
    for (const [id, entry] of busyRequests.ai.entries()) {
      if (!curPath || entry.docPath === curPath) busyRequests.ai.delete(id);
    }
  } else if (state.activeDoc?.path) {
    busyRequests.ai.set(++nextBusyReqId, { docPath: state.activeDoc.path, label });
  }
  syncBusyUi();
}

function syncTxtStatsPill() {
  if (!txtStatsPill) return;
  if (!state.activeDoc || state.activeDoc.kind !== 'text') {
    txtStatsPill.hidden = true;
    return;
  }
  const st = computeTextStats(state.mdDraft, state.spokenWpm);
  txtStatsPill.hidden = false;
  txtStatsPill.textContent = `${st.charCount} 字 · ${st.durationLabel}`;
  txtStatsPill.title = `当前语速 ${st.speed} 字/分（共 ${st.totalLines} 行），点击切换 220 / 240 / 280 字/分`;
}

function updateTopActions() {
  const truncated = isActiveDocTruncated();
  const dirty = isDirty();
  if (truncated) {
    dirtyBadge.hidden = false;
    dirtyBadge.textContent = '只读保护 (>520KB)';
  } else {
    dirtyBadge.textContent = '未保存';
    dirtyBadge.hidden = !dirty;
  }

  const isPdf = state.activeDoc?.kind === 'pdf';
  const canUndo = !isPdf && !truncated && (state.canUndoDisk || state.mdUndoStack.length > 0);
  btnUndo.hidden = !canUndo;

  syncTxtStatsPill();
  if (btnCopySrtText) btnCopySrtText.hidden = state.activeDoc?.kind !== 'srt';
  if (btnPdfExtractMd) btnPdfExtractMd.hidden = !isPdf;

  if (!state.activeDoc) {
    btnSave.hidden = true;
    btnSaveMd.hidden = true;
    btnUndo.hidden = true;
    btnOpenLocal.hidden = true;
    if (btnRevealLocal) btnRevealLocal.hidden = true;
    syncBusyUi();
    return;
  }
  btnOpenLocal.hidden = false;
  if (btnRevealLocal) btnRevealLocal.hidden = false;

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
  } else if (isPdf || truncated) {
    btnSave.hidden = true;
    btnSaveMd.hidden = true;
  } else {
    const saveLabels = {
      markdown: '保存 MD',
      text: '保存 TXT',
      srt: '保存 SRT',
      html: '保存 HTML',
    };
    btnSave.hidden = !dirty;
    btnSave.textContent = saveLabels[state.activeDoc.kind] || '保存';
    btnSaveMd.hidden = true;
  }
  syncBusyUi();
}

function syncArchiveToggleUi() {
  if (!btnArchiveToggle) return;
  btnArchiveToggle.classList.toggle('active', Boolean(state.smartArchive));
  btnArchiveToggle.setAttribute('aria-pressed', state.smartArchive ? 'true' : 'false');
  btnArchiveToggle.textContent = state.smartArchive ? '视图归档' : '全部展开';
}

function updateHistoryAlertPill() {
  if (!btnGotoLatest && !btnSetLatest) return;
  if (!state.activeDoc || !state.docs.length) {
    state.activeLatestPeer = null;
    if (btnGotoLatest) btnGotoLatest.hidden = true;
    if (btnSetLatest) btnSetLatest.hidden = true;
    return;
  }
  const activeListed = state.docs.find((d) => d.path === state.activeDoc.path);
  if (activeListed?.isRepoDoc) {
    state.activeLatestPeer = null;
    if (btnGotoLatest) btnGotoLatest.hidden = true;
    if (btnSetLatest) btnSetLatest.hidden = true;
    return;
  }
  const userDocs = state.docs.filter((d) => !d.isRepoDoc);
  const org = organizeDocuments(userDocs, state.simEdges, {
    activePath: state.activeDoc.path,
    dirtyPaths: getDirtyDocPaths(),
    manualEditMap: state.manualEdits,
    promotedLatestMap: state.promotedLatest,
    splitGroups: state.splitGroups,
  });
  const isOlderPeer = Boolean(
    org.activeInHistoryOf && org.activeFamilyPrimary && org.activeFamilyPrimary.path !== state.activeDoc.path
  );
  if (isOlderPeer) {
    state.activeLatestPeer = org.activeFamilyPrimary;
    if (btnGotoLatest) {
      btnGotoLatest.hidden = false;
      btnGotoLatest.title = `当前正在查看历史版本，点击切换到最新版：${org.activeFamilyPrimary.name}`;
    }
    if (btnSetLatest) {
      btnSetLatest.hidden = false;
      btnSetLatest.title = `将当前文档「${state.activeDoc.name}」改为最新版本`;
    }
  } else if (org.activeInArchived) {
    state.activeLatestPeer = null;
    if (btnGotoLatest) btnGotoLatest.hidden = true;
    if (btnSetLatest) {
      btnSetLatest.hidden = false;
      btnSetLatest.title = `将当前文档「${state.activeDoc.name}」设为最新版本并置回最新列表`;
    }
  } else {
    state.activeLatestPeer = null;
    if (btnGotoLatest) btnGotoLatest.hidden = true;
    if (btnSetLatest) btnSetLatest.hidden = true;
  }
}

function syncTriggerHeader() {
  if (!state.activeDoc) {
    docKindBadge.hidden = true;
    docTriggerName.textContent = state.docs.length ? '选择文档' : '暂无文档';
    if (docPickerBtn) docPickerBtn.title = '选择文档';
    if (btnRevealLocal) btnRevealLocal.title = '在文件夹中打开并选中当前文档';
    updateHistoryAlertPill();
    return;
  }
  const kindMeta = getKindMeta(state.activeDoc.kind);
  docKindBadge.hidden = false;
  docKindBadge.className = `kind-badge ${kindMeta.badgeClass}`;
  docKindBadge.textContent = kindMeta.badge;
  docTriggerName.textContent = state.activeDoc.name;
  if (docPickerBtn) docPickerBtn.title = state.activeDoc.path || state.activeDoc.name;
  if (btnRevealLocal) btnRevealLocal.title = `在文件夹中打开：${state.activeDoc.path || state.activeDoc.name}`;
  updateHistoryAlertPill();
}

function syncEngineRail() {
  const isEn = String(state.locale || '').toLowerCase().startsWith('en');
  const includeCtx = state.aiEngine === 'session';
  if (railEngineLabel) railEngineLabel.textContent = isEn ? 'AI Rewrite' : '智能修改';
  if (engFast) {
    engFast.textContent = isEn ? '⚡ Local Snippet' : '⚡ 仅局部片段';
    engFast.classList.toggle('active', !includeCtx);
  }
  if (engSession) {
    engSession.textContent = isEn ? '💬 + Recent Chat' : '💬 附带近期对话';
    engSession.classList.toggle('active', includeCtx);
  }
  if (engineDesc) {
    engineDesc.textContent = includeCtx
      ? (isEn
        ? 'Sends selected text, nearby context, and recent chat to Cindy’s model channel (may use remote models).'
        : '将选中文本、上下文与近期对话发往 Cindy 模型通道（可能使用远程模型）')
      : (isEn
        ? 'Sends only selected text & nearby context to Cindy’s model channel (may use remote models); excludes chat.'
        : '仅发送选中文本与邻近上下文至 Cindy 模型通道（可能使用远程模型），不含近期对话');
  }
  if (selCtxCheckbox) selCtxCheckbox.checked = includeCtx;
  if (stashCtxCheckbox) stashCtxCheckbox.checked = includeCtx;
  const optLabel = isEn ? 'Include recent chat context' : '附带近期对话上下文';
  if (selCtxLabel) selCtxLabel.textContent = optLabel;
  if (stashCtxLabel) stashCtxLabel.textContent = optLabel;
  if (selSendNotice) {
    selSendNotice.textContent = isEn
      ? 'Sending submits selected text and nearby context to Cindy’s model channel (may use remote models); recent chat is included only when checked above.'
      : '发送后将把选中文本与上下文交由 Cindy 模型通道处理（可能使用远程模型）；勾选上方开关才会附带近期对话。';
  }
  if (stashSendNotice) {
    stashSendNotice.textContent = isEn
      ? 'Applying sends stashed snippets and nearby context to Cindy’s model channel (may use remote models); recent chat is included only when checked above.'
      : '发送后将把暂存片段与上下文交由 Cindy 模型通道处理（可能使用远程模型）；勾选上方开关才会附带近期对话。';
  }
}

function syncModeRail() {
  if (!state.activeDoc) {
    rightRail.hidden = true;
    return;
  }
  rightRail.hidden = false;
  const kind = state.activeDoc.kind;
  const isPdf = kind === 'pdf';

  if (railModeSection) railModeSection.hidden = isPdf;
  if (railEngineDivider) railEngineDivider.hidden = isPdf;
  if (railEngineSection) railEngineSection.hidden = isPdf;

  if (railStashIcon) railStashIcon.textContent = isPdf ? '📌' : '📬';
  if (railStashTitleText) railStashTitleText.textContent = isPdf ? '摘录 / 待问' : '待改清单';
  if (stashEmpty) {
    stashEmpty.innerHTML = isPdf
      ? '在左侧 PDF 拖选任意文字后点 <strong>📌 收进摘录清单</strong>，可攒多条摘录统一填入主对话追问。'
      : '划选左侧文字后点 <strong>📬 暂存待改</strong>（⌘↵），可攒多处修改一次性智能修改。';
  }
  if (stashGlobalNote) {
    stashGlobalNote.placeholder = isPdf ? '整体追问或汇总要求（可选）…' : '整体补充要求（可选）…';
  }
  if (stashConsentBox) stashConsentBox.hidden = isPdf;
  if (btnStashSendAll) btnStashSendAll.hidden = isPdf;
  if (btnStashDraft) btnStashDraft.textContent = isPdf ? '💬 填入主对话追问' : '填入主对话';

  if (kind === 'docx') {
    if (railModeLabel) railModeLabel.textContent = '排版模式';
    optWord.textContent = 'Word 排版';
    optMd.textContent = 'MD 文档';
    optWord.disabled = false;
    optWord.classList.toggle('active', state.viewMode === 'word');
    optMd.classList.toggle('active', state.viewMode === 'md');
    mdSubmode.hidden = state.viewMode === 'word';
    subMdRead.classList.toggle('active', state.mdSub === 'read');
    subMdSource.classList.toggle('active', state.mdSub === 'source');
    optModeHint.textContent = state.viewMode === 'word'
      ? '保留原 Word 格式，双击段落或点击表格可改字'
      : '转为简洁 Markdown 排版，方便划词润色与另存';
  } else if (kind === 'markdown') {
    if (railModeLabel) railModeLabel.textContent = '排版模式';
    optWord.textContent = 'Word 排版';
    optMd.textContent = 'MD 文档';
    optWord.disabled = true;
    optWord.classList.remove('active');
    optMd.classList.add('active');
    mdSubmode.hidden = false;
    subMdRead.classList.toggle('active', state.mdSub === 'read');
    subMdSource.classList.toggle('active', state.mdSub === 'source');
    optModeHint.textContent = '当前为 MD 文件，打开 .docx 可切回 Word 排版';
  } else if (kind === 'text') {
    if (railModeLabel) railModeLabel.textContent = '纯文本视图';
    optWord.textContent = '无框直编';
    optMd.textContent = '源码全文';
    optWord.disabled = false;
    optWord.classList.toggle('active', state.mdSub !== 'source');
    optMd.classList.toggle('active', state.mdSub === 'source');
    mdSubmode.hidden = true;
    optModeHint.textContent = state.mdSub !== 'source'
      ? '保持纯文本段落与空行，不做 Markdown 渲染，双击原地改'
      : '纯文本全文源码模式，支持自由排版与划词改写';
  } else if (kind === 'srt') {
    if (railModeLabel) railModeLabel.textContent = '字幕视图';
    optWord.textContent = '字幕专享';
    optMd.textContent = '源码直编';
    optWord.disabled = false;
    optWord.classList.toggle('active', state.mdSub !== 'source');
    optMd.classList.toggle('active', state.mdSub === 'source');
    mdSubmode.hidden = true;
    optModeHint.textContent = state.mdSub !== 'source'
      ? '序号与时间码已锁定防误改，只改台词正文并保留原换行'
      : '应急源码模式：可手动调整时间码与原始结构';
  } else if (kind === 'html') {
    if (railModeLabel) railModeLabel.textContent = '网页视图';
    optWord.textContent = '页面预览';
    optMd.textContent = '源码直编';
    optWord.disabled = false;
    optWord.classList.toggle('active', state.mdSub !== 'source');
    optMd.classList.toggle('active', state.mdSub === 'source');
    mdSubmode.hidden = true;
    optModeHint.textContent = state.mdSub !== 'source'
      ? '沙箱隔离预览，划词改字只替换源码中可见文本节点'
      : '直接编辑 HTML 源码，实时双向同步并保留撤销';
  }

  syncEngineRail();
  updateTopActions();
}

// Categorized Custom Document Picker
function closeDocPopover() {
  docPopover.hidden = true;
  docPickerBtn.setAttribute('aria-expanded', 'false');
}

let docListRefreshGen = 0;
let inFlightListRefresh = null; // { key, promise }
async function refreshDocListOnly({ forceHistory = false } = {}) {
  if (!state.workingDir) return;
  const gen = loadGeneration;
  const reqDir = state.workingDir;
  const reqSession = state.sessionId;
  const reqKey = `${reqDir}\0${reqSession || ''}\0${forceHistory ? '1' : '0'}`;

  // Coalesce concurrent in-flight listDocs refreshes for the same directory/session (优化-2)
  if (!forceHistory && inFlightListRefresh && inFlightListRefresh.key === reqKey) {
    return await inFlightListRefresh.promise;
  }

  const refreshId = ++docListRefreshGen;
  const task = (async () => {
    try {
      const res = await callStudio('studio_read', 'listDocs', {
        workingDir: reqDir,
        ...(reqSession ? { sessionId: reqSession } : {}),
        ...(forceHistory ? { forceHistory: true } : {}),
        sessionPaths: [...state.sessionPaths],
      });
      if (
        gen !== loadGeneration ||
        refreshId !== docListRefreshGen ||
        !isSameDir(reqDir, state.workingDir) ||
        (reqSession && !isSameSession(reqSession, state.sessionId))
      ) return;
      state.docs = Array.isArray(res.docs) ? res.docs : [];
      state.simEdges = Array.isArray(res.simEdges) ? res.simEdges : [];
      state.externalRoots = Array.isArray(res.externalRoots) ? res.externalRoots : [];
      updateDocTabCountBadge();
      if (!state.activeDoc) syncTriggerHeader();
      else updateHistoryAlertPill();
      if (!docPopover.hidden) renderDocPickerList();
    } catch {
      // Non-fatal background refresh
    } finally {
      if (inFlightListRefresh?.promise === task) {
        inFlightListRefresh = null;
      }
    }
  })();

  if (!forceHistory) {
    inFlightListRefresh = { key: reqKey, promise: task };
  }
  return await task;
}

function openDocPopover() {
  if (state.smartArchive && state.activeDoc && state.docs.length > 0) {
    const userDocs = state.docs.filter((d) => !d.isRepoDoc);
    const org = organizeDocuments(userDocs, state.simEdges, {
      activePath: state.activeDoc.path,
      dirtyPaths: getDirtyDocPaths(),
      manualEditMap: state.manualEdits,
      promotedLatestMap: state.promotedLatest,
      splitGroups: state.splitGroups,
    });
    if (org.activeInArchived) state.showArchivedDocs = true;
  }
  syncArchiveToggleUi();
  renderDocPickerList();
  docPopover.hidden = false;
  docPickerBtn.setAttribute('aria-expanded', 'true');
  docSearch.focus();
  void refreshDocListOnly({ forceHistory: true });
}

if (btnAddFolder) {
  btnAddFolder.onclick = async (e) => {
    e.stopPropagation();
    if (!state.workingDir) return;
    btnAddFolder.disabled = true;
    try {
      const res = await callStudio('studio_write', 'pickFolder', {
        workingDir: state.workingDir,
      });
      if (res?.ok && res.path) {
        state.activeFolder = res.path;
        await refreshDocListOnly();
        if (!state.activeDoc) {
          const picked = pickDefaultDoc(state.docs);
          if (picked) await openDocument(picked.path);
        }
        if (!docPopover.hidden) renderDocPickerList();
        toast(`已关联文件夹：${res.name || res.path}`);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : '无法打开文件夹选择器', 3200);
    } finally {
      btnAddFolder.disabled = false;
    }
  };
}

if (btnGotoLatest) {
  btnGotoLatest.onclick = () => {
    const latest = state.activeLatestPeer;
    if (!latest || latest.path === state.activeDoc?.path) return;
    state.sessionPaths.add(latest.path);
    void openDocument(latest.path);
  };
}

if (btnSetLatest) {
  btnSetLatest.onclick = () => {
    if (!state.activeDoc?.path) return;
    const docPath = state.activeDoc.path;
    const docName = state.activeDoc.name || docPath;
    let maxExistingTs = Date.now();
    for (const d of state.docs) {
      const m = d?.mtimeMs || 0;
      const p = state.promotedLatest.get(d?.path) || 0;
      if (m > maxExistingTs) maxExistingTs = m;
      if (p > maxExistingTs) maxExistingTs = p;
    }
    const promotedTs = maxExistingTs + 1000;
    state.promotedLatest.set(docPath, promotedTs);
    state.sessionPaths.add(docPath);
    const slashIdx = docPath.lastIndexOf('/');
    if (slashIdx > 0) {
      state.activeFolder = docPath.slice(0, slashIdx);
    }
    updateHistoryAlertPill();
    if (!docPopover.hidden) renderDocPickerList();
    schedulePersistSessionState(true);
    toast(`已将「${docName}」改为最新版本`);
  };
}

if (btnArchiveToggle) {
  btnArchiveToggle.onclick = (e) => {
    e.stopPropagation();
    state.smartArchive = !state.smartArchive;
    saveSmartArchive(state.smartArchive);
    syncArchiveToggleUi();
    renderDocPickerList();
    toast(
      state.smartArchive
        ? '已开启视图归档：仅留最新版，旧版自动收进历史'
        : '已展开全部文档（含所有历史版本）'
    );
  };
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
  schedulePersistSessionState(false);
}

docFilters.onclick = (e) => {
  const btn = e.target.closest('.filter-pill');
  if (!btn) return;
  setDocFilter(btn.dataset.filter || 'all');
};

function isDarkThemeActive() {
  const cs = document.documentElement.style.colorScheme;
  if (cs === 'dark') return true;
  if (cs === 'light') return false;
  return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
}

function parseHexRgb(color) {
  if (typeof color !== 'string') return null;
  const s = color.trim();
  const m6 = s.match(/^#([0-9a-f]{6})$/i);
  if (m6) {
    const n = parseInt(m6[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m3 = s.match(/^#([0-9a-f]{3})$/i);
  if (m3) {
    return [
      parseInt(m3[1][0] + m3[1][0], 16),
      parseInt(m3[1][1] + m3[1][1], 16),
      parseInt(m3[1][2] + m3[1][2], 16),
    ];
  }
  return null;
}

function adaptWordRunColor(rawColor) {
  if (!rawColor || typeof rawColor !== 'string') return '';
  const rgb = parseHexRgb(rawColor);
  if (!rgb) return rawColor;
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = (max - min) / 255;
  const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

  if (isDarkThemeActive()) {
    // Neutral black / dark gray Word text (intended for white paper) should use dark-mode foreground
    if (chroma < 0.16 && luma < 0.58) {
      return luma >= 0.36 ? 'var(--text-1)' : '';
    }
    // Dark saturated accents (e.g. navy headings, dark red) -> lift luminance so they stay legible on dark canvas
    if (luma < 0.48) {
      const targetLuma = 0.68;
      const t = Math.min(0.75, Math.max(0.25, (targetLuma - luma) / Math.max(0.15, 1 - luma)));
      const lr = Math.round(r + (255 - r) * t);
      const lg = Math.round(g + (255 - g) * t);
      const lb = Math.round(b + (255 - b) * t);
      return `rgb(${lr}, ${lg}, ${lb})`;
    }
    return rawColor;
  }

  // Light mode: avoid invisible white text on white paper
  if (chroma < 0.12 && luma > 0.86) return '';
  return rawColor;
}

function refreshWordRunColors() {
  if (!docStage) return;
  docStage.querySelectorAll('span[data-word-color]').forEach((span) => {
    const adapted = adaptWordRunColor(span.dataset.wordColor);
    span.style.color = adapted || '';
  });
}

try {
  window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener?.('change', refreshWordRunColors);
} catch {}

function renderDynamicFilterPills(userDocs) {
  const presentKinds = new Set(userDocs.map((d) => d.kind).filter(Boolean));
  const orderedKinds = [
    ...DOC_KIND_ORDER.filter((k) => presentKinds.has(k)),
    ...[...presentKinds].filter((k) => !DOC_KIND_ORDER.includes(k)).sort(),
  ];

  // Fallback to 'all' if current filter kind no longer exists
  if (state.docFilter !== 'all' && !presentKinds.has(state.docFilter)) {
    state.docFilter = 'all';
  }

  // Rebuild filter pills dynamically while preserving #btn-archive-toggle at the end
  docFilters.querySelectorAll('.filter-pill').forEach((el) => el.remove());

  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = `filter-pill${state.docFilter === 'all' ? ' active' : ''}`;
  allBtn.dataset.filter = 'all';
  allBtn.textContent = '全部';
  docFilters.insertBefore(allBtn, btnArchiveToggle);

  for (const kind of orderedKinds) {
    const meta = getKindMeta(kind);
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = `filter-pill${state.docFilter === kind ? ' active' : ''}`;
    pill.dataset.filter = kind;
    pill.textContent = meta.label;
    docFilters.insertBefore(pill, btnArchiveToggle);
  }
  syncArchiveToggleUi();
}

function createDocRowElement(d, opts = {}) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = opts.isHistory ? 'doc-row doc-history-row' : 'doc-row';
  row.setAttribute('role', 'option');
  const isActive = state.activeDoc?.path === d.path;
  if (isActive && !opts.wrapped) row.classList.add('active');

  const kindMeta = getKindMeta(d.kind);
  const badge = document.createElement('span');
  badge.className = `kind-badge ${kindMeta.badgeClass}`;
  badge.textContent = kindMeta.badge;

  const main = document.createElement('div');
  main.className = 'doc-row-main';
  const title = document.createElement('div');
  title.className = 'doc-row-title';
  title.textContent = d.name;
  main.append(title);

  const tags = [];
  if (opts.isDirty) tags.push({ text: '未保存', cls: 'dirty' });
  else if (opts.isManualEdited) tags.push({ text: '已改', cls: 'manual' });
  if (opts.tagLabel) tags.push({ text: opts.tagLabel, cls: opts.tagSmart ? 'smart' : '' });
  if (d.isExternal && !opts.isHistory) tags.push({ text: '外部', cls: 'ext' });

  if (tags.length > 0 || d.folder) {
    const metaLine = document.createElement('div');
    metaLine.className = 'doc-row-meta-line';
    for (const t of tags) {
      const tag = document.createElement('span');
      tag.className = `history-tag${t.cls ? ` ${t.cls}` : ''}`;
      tag.textContent = t.text;
      metaLine.append(tag);
    }
    if (d.folder) {
      const meta = document.createElement('div');
      meta.className = 'doc-row-meta';
      meta.textContent = d.folder;
      metaLine.append(meta);
    }
    main.append(metaLine);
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
    state.sessionPaths.add(d.path);
    d.inSession = true;
    if (state.activeDoc?.path !== d.path) void openDocument(d.path);
  };
  return row;
}

function createDocFamilyElement(family) {
  const container = document.createElement('div');
  container.className = 'doc-family';

  const primary = family.primary;
  const isPrimaryActive = state.activeDoc?.path === primary.path;
  const hasHistory = family.history.length > 0;
  const activeInHistory = family.history.some((h) => h.doc.path === state.activeDoc?.path);
  const isExpanded = hasHistory && (state.expandedFamilies.has(family.id) || activeInHistory);

  const primaryRowOpts = {
    isDirty: Boolean(family.isDirty),
    isManualEdited: Boolean(family.manualEditedAt > 0),
  };

  if (!hasHistory) {
    container.append(createDocRowElement(primary, primaryRowOpts));
    return container;
  }

  const wrap = document.createElement('div');
  wrap.className = 'doc-row-wrap';
  if (isPrimaryActive) wrap.classList.add('active');

  wrap.append(createDocRowElement(primary, { ...primaryRowOpts, wrapped: true }));

  const histBtn = document.createElement('button');
  histBtn.type = 'button';
  histBtn.className = `history-pill${isExpanded ? ' expanded' : ''}`;
  histBtn.textContent = `历史 ${family.history.length} ${isExpanded ? '▴' : '▾'}`;
  histBtn.title = isExpanded ? '收起历史版本' : `查看 ${family.history.length} 个历史版本`;
  histBtn.onclick = (e) => {
    e.stopPropagation();
    if (state.expandedFamilies.has(family.id)) {
      state.expandedFamilies.delete(family.id);
    } else {
      state.expandedFamilies.add(family.id);
    }
    renderDocPickerList();
  };
  wrap.append(histBtn);
  container.append(wrap);

  if (isExpanded) {
    const histList = document.createElement('div');
    histList.className = 'doc-history-list';
    if (family.canSplit) {
      const splitBar = document.createElement('div');
      splitBar.className = 'doc-history-split-bar';
      const hint = document.createElement('span');
      hint.textContent = `共 ${family.history.length} 份关联历史`;
      const splitBtn = document.createElement('button');
      splitBtn.type = 'button';
      splitBtn.className = 'link-btn';
      splitBtn.textContent = '拆分独立展示';
      splitBtn.title = '将该同名/同源文档组拆开为独立条目';
      splitBtn.onclick = (e) => {
        e.stopPropagation();
        if (family.normalizedStem) state.splitGroups.add(`stem:${family.normalizedStem}`);
        state.splitGroups.add(primary.path);
        for (const h of family.history) state.splitGroups.add(h.doc.path);
        renderDocPickerList();
        toast('已拆分该同名文档组为独立展示');
      };
      splitBar.append(hint, splitBtn);
      histList.append(splitBar);
    }
    for (const h of family.history) {
      const isSmart = h.relation.code === 'content-similar' || h.relation.code === 'content-chain';
      histList.append(
        createDocRowElement(h.doc, {
          isHistory: true,
          tagLabel: h.relation.label,
          tagSmart: isSmart,
        })
      );
    }
    container.append(histList);
  }

  return container;
}

function appendGroupHeader(label, count) {
  const header = document.createElement('div');
  header.className = 'doc-group-label';
  const titleSpan = document.createElement('span');
  titleSpan.textContent = label;
  const countSpan = document.createElement('span');
  countSpan.textContent = `${count}`;
  header.append(titleSpan, countSpan);
  docListEl.append(header);
}

function renderDocPickerList() {
  const q = state.docQuery;
  const userWorkspaceDocs = state.docs.filter((d) => !d.isRepoDoc || state.sessionPaths.has(d.path));
  const repoDocsAll = state.docs.filter((d) => d.isRepoDoc && !state.sessionPaths.has(d.path));
  const dirtyPaths = getDirtyDocPaths();

  renderDynamicFilterPills(userWorkspaceDocs);

  // Filter matching query + active dynamic kind tab
  const matchesQuery = (d) =>
    !q ||
    d.name.toLowerCase().includes(q) ||
    d.path.toLowerCase().includes(q) ||
    (d.docTitle && d.docTitle.toLowerCase().includes(q));
  const matchesTab = (d) => {
    if (state.docFilter === 'all') return true;
    return d.kind === state.docFilter;
  };

  // When searching by keyword, include repo docs automatically so search always finds what you type
  const includeRepo = state.showRepoDocs || Boolean(q);
  const visible = state.docs.filter(
    (d) =>
      matchesQuery(d) &&
      matchesTab(d) &&
      (includeRepo || !d.isRepoDoc || state.sessionPaths.has(d.path))
  );

  docListEl.replaceChildren();

  if (visible.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'doc-empty-hint';
    const msg = document.createElement('div');
    if (q) {
      msg.textContent = `未找到包含「${docSearch.value.trim()}」的文档`;
    } else {
      msg.textContent = '当前目录下暂无可读文档，可直接把文档拖进来或点「+ 文件夹」关联';
    }
    empty.append(msg);
    docListEl.append(empty);
  } else if (state.smartArchive && !q) {
    const userVisible = visible.filter((d) => !d.isRepoDoc || state.sessionPaths.has(d.path));
    const repoVisible = visible.filter((d) => d.isRepoDoc && !state.sessionPaths.has(d.path));

    if (userVisible.length > 0) {
      if (state.splitGroups.size > 0) {
        const resetBar = document.createElement('div');
        resetBar.className = 'doc-split-reset-bar';
        const label = document.createElement('span');
        label.textContent = '已手动拆分同名文档组';
        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'link-btn';
        resetBtn.textContent = '恢复自动归档';
        resetBtn.onclick = (e) => {
          e.stopPropagation();
          state.splitGroups.clear();
          renderDocPickerList();
        };
        resetBar.append(label, resetBtn);
        docListEl.append(resetBar);
      }

      const org = organizeDocuments(userVisible, state.simEdges, {
        activePath: state.activeDoc?.path,
        dirtyPaths,
        manualEditMap: state.manualEdits,
        promotedLatestMap: state.promotedLatest,
        splitGroups: state.splitGroups,
      });

      if (org.current.length > 0) {
        for (const fam of org.current) {
          docListEl.append(createDocFamilyElement(fam));
        }
      }

      if (org.archived.length > 0) {
        const section = document.createElement('div');
        section.className = 'archive-section';

        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'archive-section-toggle';
        const expanded = Boolean(state.showArchivedDocs);
        toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');

        const left = document.createElement('span');
        left.className = 'archive-section-left';
        left.textContent = `${expanded ? '▾' : '▸'} 历史 / 老文档`;

        const right = document.createElement('span');
        right.className = 'archive-section-count';
        right.textContent = `${org.archivedDocCount} 篇`;

        toggle.append(left, right);
        toggle.onclick = (e) => {
          e.stopPropagation();
          state.showArchivedDocs = !state.showArchivedDocs;
          renderDocPickerList();
        };
        section.append(toggle);

        if (expanded) {
          const body = document.createElement('div');
          body.className = 'archive-section-body';
          for (const fam of org.archived) {
            body.append(createDocFamilyElement(fam));
          }
          section.append(body);
        }
        docListEl.append(section);
      }
    }

    if (repoVisible.length > 0) {
      appendGroupHeader('工程 / 代码仓文档', repoVisible.length);
      for (const d of repoVisible) {
        docListEl.append(createDocRowElement(d));
      }
    }
  } else {
    // Full flat view (when user toggles archive off or searches by keyword)
    const historyTagByPath = new Map();
    if (userWorkspaceDocs.length > 0) {
      const fullOrg = organizeDocuments(userWorkspaceDocs, state.simEdges, {
        activePath: state.activeDoc?.path,
        dirtyPaths,
        manualEditMap: state.manualEdits,
        promotedLatestMap: state.promotedLatest,
        splitGroups: state.splitGroups,
      });
      for (const fam of [...fullOrg.current, ...fullOrg.archived]) {
        for (const h of fam.history) {
          historyTagByPath.set(h.doc.path, h.relation.label);
        }
      }
      for (const fam of fullOrg.archived) {
        if (!historyTagByPath.has(fam.primary.path)) {
          historyTagByPath.set(fam.primary.path, '老文档');
        }
      }
    }

    const groups = [];
    if (state.docFilter === 'all') {
      const userDocs = visible.filter((d) => !d.isRepoDoc || state.sessionPaths.has(d.path));
      const repoDocs = visible.filter((d) => d.isRepoDoc && !state.sessionPaths.has(d.path));
      const presentKinds = [...new Set(userDocs.map((d) => d.kind))];
      const orderedKinds = [
        ...DOC_KIND_ORDER.filter((k) => presentKinds.includes(k)),
        ...presentKinds.filter((k) => !DOC_KIND_ORDER.includes(k)).sort(),
      ];
      for (const kind of orderedKinds) {
        const items = userDocs.filter((d) => d.kind === kind);
        if (items.length) groups.push({ label: getKindMeta(kind).groupLabel, items });
      }
      if (repoDocs.length) groups.push({ label: '工程 / 代码仓文档', items: repoDocs });
    } else {
      if (visible.length) {
        groups.push({ label: `${getKindMeta(state.docFilter).groupLabel}（按最新排序）`, items: visible });
      }
    }

    for (const g of groups) {
      appendGroupHeader(g.label, g.items.length);
      for (const d of g.items) {
        const tag = historyTagByPath.get(d.path) || '';
        docListEl.append(
          createDocRowElement(d, {
            tagLabel: tag,
            isDirty: dirtyPaths.has(d.path),
            isManualEdited: (state.manualEdits.get(d.path) || 0) > 0,
          })
        );
      }
    }
  }

  if (repoDocsAll.length > 0 && !q && state.docFilter !== 'docx') {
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

function renderEmpty(title, desc, action = null) {
  rightRail.hidden = true;
  if (!state.activeDoc) {
    syncTriggerHeader();
    updateTopActions();
  }
  docStage.replaceChildren();
  const card = document.createElement('div');
  card.className = 'paper empty-card';
  const h3 = document.createElement('h3');
  h3.textContent = title;
  const p = document.createElement('p');
  p.textContent = desc;
  card.append(h3, p);
  if (action && action.label && typeof action.onClick === 'function') {
    const actions = document.createElement('div');
    actions.className = 'empty-card-actions';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn subtle small';
    btn.textContent = action.label;
    btn.onclick = (e) => {
      e.stopPropagation();
      action.onClick();
    };
    actions.append(btn);
    card.append(actions);
  }
  docStage.append(card);
}

const docxMediaUrlCache = new Map(); // cacheKey -> dataUrl
const docxMediaInflight = new Map(); // cacheKey -> Promise<string>
const MAX_CACHED_DOCX_MEDIA_URLS = 16;

function decodeBase64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function encodeBytesToBase64(bytes) {
  const parts = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + step));
    let bin = '';
    for (let j = 0; j < sub.length; j++) bin += String.fromCharCode(sub[j]);
    parts.push(bin);
  }
  return btoa(parts.join(''));
}

function formatByteSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

async function loadDocxMediaDataUrl(docPath, mtimeMs, zipPath, fallbackMime = 'image/png') {
  const cacheKey = `${docPath}\0${mtimeMs || 0}\0${zipPath}`;
  const hit = docxMediaUrlCache.get(cacheKey);
  if (hit) return hit;
  const existingPromise = docxMediaInflight.get(cacheKey);
  if (existingPromise) return existingPromise;

  const task = (async () => {
    const rawB64Parts = [];
    let canConcatBase64 = true;
    let totalBytes = 0;
    let offset = 0;
    let mime = fallbackMime;
    for (let guard = 0; guard < 120; guard++) {
      const res = await callStudio('studio_read', 'docxMedia', {
        workingDir: state.workingDir,
        ...(state.sessionId ? { sessionId: state.sessionId } : {}),
        path: docPath,
        zipPath,
        offset,
        length: 360000,
      });
      if (res?.mime) mime = res.mime;
      const b64 = typeof res?.base64 === 'string' ? res.base64 : '';
      const bytesRead = Number(res?.bytesRead) || 0;
      const done = Boolean(res?.done);
      if (b64) {
        rawB64Parts.push(b64);
        if (!done && (bytesRead % 3 !== 0 || b64.endsWith('='))) {
          canConcatBase64 = false;
        }
        totalBytes += bytesRead;
      }
      offset += bytesRead;
      if (!res || done || bytesRead <= 0) break;
    }
    if (rawB64Parts.length === 0 || totalBytes === 0) {
      throw new Error('图片内容为空');
    }

    let fullBase64;
    if (canConcatBase64) {
      fullBase64 = rawB64Parts.join('');
    } else {
      const decodedParts = rawB64Parts.map((s) => decodeBase64ToBytes(s));
      const merged = new Uint8Array(decodedParts.reduce((acc, p) => acc + p.length, 0));
      let pos = 0;
      for (const p of decodedParts) {
        merged.set(p, pos);
        pos += p.length;
      }
      fullBase64 = encodeBytesToBase64(merged);
    }

    // Use data: URI (not blob: URL) so sandboxed MCP Apps iframes with strict img-src CSP always render reliably
    const dataUrl = `data:${mime};base64,${fullBase64}`;
    docxMediaUrlCache.set(cacheKey, dataUrl);
    if (docxMediaUrlCache.size > MAX_CACHED_DOCX_MEDIA_URLS) {
      const oldestKey = docxMediaUrlCache.keys().next().value;
      if (oldestKey) docxMediaUrlCache.delete(oldestKey);
    }
    return dataUrl;
  })();

  docxMediaInflight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    docxMediaInflight.delete(cacheKey);
  }
}

function createWordImageElement(imgItem, { align = null, docPath = '', mtimeMs = 0, inTable = false } = {}) {
  const applyAlign = (el) => {
    if (align === 'center') el.classList.add('word-img-center');
    else if (align === 'right') el.classList.add('word-img-right');
    if (inTable) el.classList.add('word-img-table');
    return el;
  };

  const makeImgNode = (src) => {
    const img = document.createElement('img');
    img.className = 'word-img';
    img.addEventListener('error', () => {
      if (!img.isConnected) return;
      const errBox = document.createElement('div');
      errBox.className = 'word-img-loading error';
      errBox.textContent = '图片解码失败（可点击右上角在 Word 中查看）';
      applyAlign(errBox);
      img.replaceWith(errBox);
    });
    img.src = src;
    return applyAlign(img);
  };

  if (typeof imgItem === 'string') {
    return makeImgNode(imgItem);
  }

  if (imgItem && imgItem.kind === 'docx-media' && imgItem.zipPath) {
    const cacheKey = `${docPath}\0${mtimeMs || 0}\0${imgItem.zipPath}`;
    const cachedUrl = docxMediaUrlCache.get(cacheKey);
    if (cachedUrl) {
      return makeImgNode(cachedUrl);
    }

    const placeholder = document.createElement('div');
    placeholder.className = 'word-img-loading';
    placeholder.textContent = imgItem.size
      ? `正在加载图片（${formatByteSize(imgItem.size)}）…`
      : '正在加载图片…';
    applyAlign(placeholder);

    void loadDocxMediaDataUrl(docPath, mtimeMs, imgItem.zipPath, imgItem.mime || 'image/png')
      .then((dataUrl) => {
        if (!placeholder.isConnected) return;
        placeholder.replaceWith(makeImgNode(dataUrl));
      })
      .catch((err) => {
        if (!placeholder.isConnected) return;
        placeholder.classList.add('error');
        placeholder.textContent = isPluginEngineColdError(err)
          ? '图片加载需先在左侧唤醒对话后重试'
          : '图片加载失败';
      });
    return placeholder;
  }

  return null;
}

function renderWordMode() {
  const doc = state.activeDoc.doc;
  const activeDocPath = state.activeDoc.path || '';
  const activeDocMtime = state.activeDoc.mtimeMs || 0;
  const paper = document.createElement('article');
  paper.className = 'paper';

  const eyebrow = document.createElement('div');
  eyebrow.className = 'paper-eyebrow';
  const left = document.createElement('span');
  const dot = document.createElement('span');
  dot.className = 'eyebrow-dot';
  left.append(dot, document.createTextNode('保持 Word 原排版'));
  const right = document.createElement('span');
  right.textContent = '划词即改 · 双击段落原地直改';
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
        for (const item of block.images) {
          const imgEl = createWordImageElement(item, {
            align: block.align,
            docPath: activeDocPath,
            mtimeMs: activeDocMtime,
          });
          if (imgEl) el.append(imgEl);
        }
      }

      const contentWrap = document.createElement('div');
      contentWrap.className = 'word-block-content';
      contentWrap.dataset.pIndex = String(block.pIndex);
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
          const rawColor = st.color || block.styleColor;
          if (rawColor) {
            span.dataset.wordColor = rawColor;
            const adapted = adaptWordRunColor(rawColor);
            if (adapted) span.style.color = adapted;
          }
          contentWrap.append(span);
        }
      } else {
        contentWrap.textContent = block.text || '';
      }
      el.append(contentWrap);

      el.addEventListener('dblclick', (dblEvent) => {
        if (dblEvent.target?.closest?.('.word-img, .word-img-loading')) return;
        if (el.classList.contains('editing')) return;
        hidePopover();
        el.classList.add('editing');
        const currentEdit = state.docxParagraphEdits.get(block.pIndex);
        const initialValue = currentEdit ? currentEdit.text : (block.text ?? '');
        contentWrap.dataset.hadTrailingNewline = initialValue.endsWith('\n') ? '1' : '0';
        try {
          contentWrap.contentEditable = 'plaintext-only';
        } catch {
          contentWrap.contentEditable = 'true';
        }
        if (contentWrap.contentEditable !== 'plaintext-only') {
          contentWrap.contentEditable = 'true';
        }
        contentWrap.spellcheck = false;

        let finished = false;
        const applyDraftValue = (val) => {
          if (val !== block.text) {
            state.docxParagraphEdits.set(block.pIndex, { pIndex: block.pIndex, text: val });
            el.classList.add('dirty');
          } else {
            state.docxParagraphEdits.delete(block.pIndex);
            el.classList.remove('dirty');
          }
          updateTopActions();
        };

        const cleanup = () => {
          contentWrap.removeEventListener('input', onInput);
          contentWrap.removeEventListener('blur', onBlur);
          contentWrap.removeEventListener('keydown', onKeydown);
          contentWrap.removeEventListener('paste', onPaste);
          contentWrap.contentEditable = 'false';
          el.classList.remove('editing');
        };

        const onInput = () => {
          applyDraftValue(readInlineEditableText(contentWrap));
          schedulePersistSessionState(false);
        };

        const onPaste = (ev) => {
          ev.preventDefault();
          const plain = ev.clipboardData?.getData('text/plain') ?? '';
          if (!plain) return;
          if (typeof document.execCommand === 'function') {
            document.execCommand('insertText', false, plain);
          } else {
            const sel = window.getSelection();
            if (sel && sel.rangeCount) {
              const range = sel.getRangeAt(0);
              range.deleteContents();
              const tn = document.createTextNode(plain);
              range.insertNode(tn);
              range.setStartAfter(tn);
              range.collapse(true);
              sel.removeAllRanges();
              sel.addRange(range);
            }
          }
          onInput();
        };

        const commit = () => {
          if (finished) return;
          finished = true;
          const nextValue = readInlineEditableText(contentWrap);
          const changed = nextValue !== initialValue;
          cleanup();
          applyDraftValue(nextValue);
          if (changed) {
            schedulePersistSessionState(true);
            if (canAutoSaveActiveDoc()) {
              void saveCurrent({ auto: true });
            }
          }
        };

        const cancel = () => {
          if (finished) return;
          finished = true;
          const savedScroll = docScroll ? docScroll.scrollTop : 0;
          cleanup();
          applyDraftValue(initialValue);
          schedulePersistSessionState(true);
          renderActiveDocument();
          if (docScroll) docScroll.scrollTop = savedScroll;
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

        contentWrap.addEventListener('input', onInput);
        contentWrap.addEventListener('blur', onBlur);
        contentWrap.addEventListener('keydown', onKeydown);
        contentWrap.addEventListener('paste', onPaste);

        placeCaretAtPoint(contentWrap, dblEvent.clientX, dblEvent.clientY);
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
          ta.rows = 1;
          ta.addEventListener('input', () => {
            autoSizeTextarea(ta, 0);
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
            schedulePersistSessionState(false);
            if (canAutoSaveActiveDoc()) {
              scheduleAutoSave(900, { skipReload: true });
            }
          });
          ta.addEventListener('blur', () => {
            if (state.docxTableEdits.size > 0 && canAutoSaveActiveDoc()) {
              flushAutoSave({ skipReload: true });
            }
          });
          ta.addEventListener('mouseup', () => {
            if (ta.selectionStart !== ta.selectionEnd) {
              const rawSel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
              const leadTrim = rawSel.length - rawSel.trimStart().length;
              const selected = rawSel.trim();
              if (selected.length >= 1) {
                const exactStart = ta.selectionStart + leadTrim;
                const exactEnd = exactStart + selected.length;
                const rect = ta.getBoundingClientRect();
                showSelectionPopover(rect.left + rect.width / 2, rect.top, rect.bottom, {
                  text: selected,
                  location: td.dataset.loc,
                  context: ta.value,
                  target: {
                    kind: 'docx-cell',
                    tIndex: block.tIndex,
                    rowIndex: rIdx,
                    colIndex: cIdx,
                    startOffset: exactStart,
                    endOffset: exactEnd,
                  },
                });
              }
            }
          });
          if (cell.images?.length) {
            for (const item of cell.images) {
              const imgEl = createWordImageElement(item, {
                docPath: activeDocPath,
                mtimeMs: activeDocMtime,
                inTable: true,
              });
              if (imgEl) td.append(imgEl);
            }
          }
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
  injectSafetyBannersIntoStage();
  state.flashPIndices.clear();
  autoSizeAllEditorsInStage();
  renderStashMarksInDoc();
  requestAnimationFrame(() => autoSizeAllEditorsInStage());
}

function splitMarkdownFrontmatter(mdText = '') {
  const raw = String(mdText || '');
  const m = raw.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!m) return { frontmatter: '', body: raw };
  const fmBody = m[1].trim();
  // Only treat as YAML frontmatter when lines look like key: value pairs (not a thematic break before prose)
  const fmLines = fmBody.split(/\r?\n/).filter((l) => l.trim());
  const looksYaml = fmLines.length > 0 && fmLines.every((l) => /^[A-Za-z0-9_\-\u4e00-\u9fa5]+\s*:/.test(l.trim()) || /^\s+-/.test(l));
  if (!looksYaml) return { frontmatter: '', body: raw };
  return { frontmatter: fmBody, body: raw.slice(m[0].length) };
}

function attachMarkdownBlockInlineEditor(node) {
  node.classList.add('md-editable-block');
  node.addEventListener('dblclick', (dblEvent) => {
    if (node.classList.contains('editing')) return;
    hidePopover();
    const initialText = (node.textContent || '').trim();
    if (!initialText) return;
    const rawBeforeText = node.textContent || '';
    node.classList.add('editing');
    try {
      node.contentEditable = 'plaintext-only';
    } catch {
      node.contentEditable = 'true';
    }
    if (node.contentEditable !== 'plaintext-only') {
      node.contentEditable = 'true';
    }
    node.spellcheck = false;

    let finished = false;
    const cleanup = () => {
      node.removeEventListener('blur', onBlur);
      node.removeEventListener('keydown', onKeydown);
      node.removeEventListener('paste', onPaste);
      node.contentEditable = 'false';
      node.classList.remove('editing');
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
      const nextRaw = readInlineEditableText(node);
      const nextText = nextRaw.trim();
      cleanup();
      if (nextText === initialText || isActiveDocReadOnly()) return;

      const prevDraft = state.mdDraft;
      const { next, matched } = replaceSurgicalInMarkdown(prevDraft, initialText, nextText, rawBeforeText);
      const savedScroll = docScroll ? docScroll.scrollTop : 0;
      if (!matched) {
        renderActiveDocument();
        if (docScroll) docScroll.scrollTop = savedScroll;
        toast('该段含复杂 Markdown 语法，请切到「源码直编」修改', 3000);
        return;
      }

      pushMdUndoEntry(prevDraft, state.activeDoc?.version, state.activeDoc?.hash);
      state.mdDraft = next;
      state.mdDirty = true;
      updateTopActions();
      renderActiveDocument();
      if (docScroll) docScroll.scrollTop = savedScroll;
      schedulePersistSessionState(true);
      if (canAutoSaveActiveDoc()) {
        void saveCurrent({ auto: true });
      }
    };

    const cancel = () => {
      if (finished) return;
      finished = true;
      const savedScroll = docScroll ? docScroll.scrollTop : 0;
      cleanup();
      renderActiveDocument();
      if (docScroll) docScroll.scrollTop = savedScroll;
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

    node.addEventListener('blur', onBlur);
    node.addEventListener('keydown', onKeydown);
    node.addEventListener('paste', onPaste);
    placeCaretAtPoint(node, dblEvent.clientX, dblEvent.clientY);
  });
}

function createTruncatedReadOnlyBanner() {
  const banner = document.createElement('div');
  banner.className = 'doc-safety-banner';
  banner.id = 'truncated-readonly-banner';
  const head = document.createElement('div');
  head.className = 'doc-safety-banner-head';
  const isTrunc = isActiveDocTruncated();
  head.textContent = isTrunc ? '🔒 超长文件截断只读保护（>520 KB）' : '🔒 只读保护模式';
  const desc = document.createElement('div');
  desc.textContent = isTrunc
    ? `当前文件大小 ${formatByteSize(state.activeDoc?.size || 0)}，仅预览前 520 KB 内容。为防止截断丢失文件尾部，已自动阻断编辑、保存、撤销与 AI 写入；如需编辑完整文档，请点击右上角「本地打开」。`
    : (state.activeDoc?.readOnlyMessage || '当前文件为受保护只读格式或非 UTF-8 编码，已阻断写入修改以防损坏原件；请点击右上角「本地打开」。');
  banner.append(head, desc);
  return banner;
}

const NO_WRITABLE_CONFLICT_MSG = '无可安全写回的变更，请采用外部新稿或修改选区';

function createVersionConflictBanner() {
  const c = state.pendingConflict;
  if (!c || !state.activeDoc || c.docPath !== state.activeDoc.path) return null;

  const banner = document.createElement('div');
  banner.className = 'doc-safety-banner conflict';
  banner.id = 'version-conflict-banner';

  const head = document.createElement('div');
  head.className = 'doc-safety-banner-head';
  head.textContent = '⚠️ 检测到外部版本冲突（已阻止静默覆盖）';

  const desc = document.createElement('div');
  desc.textContent = c.message || '在你编辑或等待 AI 生成期间，磁盘上的文件已被外部更新。请对比双方版本后选择处理方式：';

  banner.append(head, desc);

  const rightText = typeof c.localContent === 'string' ? c.localContent : (c.proposedSummary || '');
  if (typeof c.diskContent === 'string' && rightText) {
    const grid = document.createElement('div');
    grid.className = 'doc-conflict-compare';

    const leftPane = document.createElement('div');
    leftPane.className = 'doc-conflict-pane';
    const leftTitle = document.createElement('div');
    leftTitle.className = 'doc-conflict-pane-title';
    leftTitle.textContent = `外部磁盘新稿（${formatByteSize(c.diskContent.length)}）`;
    const leftPre = document.createElement('pre');
    leftPre.className = 'doc-conflict-pre';
    leftPre.textContent = c.diskContent.slice(0, 4000);
    leftPane.append(leftTitle, leftPre);

    const rightPane = document.createElement('div');
    rightPane.className = 'doc-conflict-pane';
    const rightTitle = document.createElement('div');
    rightTitle.className = 'doc-conflict-pane-title';
    rightTitle.textContent = c.proposedWritable === false
      ? 'AI 修改说明（无可写回命中，仅展示）'
      : (c.source === 'ai' ? '本地 / AI 建议稿' : '我的本地修改稿');
    const rightPre = document.createElement('pre');
    rightPre.className = 'doc-conflict-pre';
    rightPre.textContent = rightText.slice(0, 4000);
    rightPane.append(rightTitle, rightPre);

    grid.append(leftPane, rightPane);
    banner.append(grid);
  }

  const actions = document.createElement('div');
  actions.className = 'doc-safety-actions';

  const btnUseDisk = document.createElement('button');
  btnUseDisk.type = 'button';
  btnUseDisk.className = 'btn primary small';
  btnUseDisk.textContent = '采用外部新稿';
  btnUseDisk.onclick = async () => {
    const p = c.docPath;
    state.pendingConflict = null;
    state.mdDirty = false;
    state.mdUndoStack = [];
    state.docxParagraphEdits.clear();
    state.docxTableEdits.clear();
    await openDocument(p, state.viewMode, docScroll?.scrollTop || 0, null, { isExternalSync: true, preserveMdSub: true });
    toast('已切换为外部最新磁盘版本');
  };

  const canOverwrite = c.proposedWritable !== false && (
    c.source !== 'ai' ||
    typeof c.onConfirmOverwrite !== 'function' ||
    !Array.isArray(c.pendingStashIds) ||
    c.pendingStashIds.length > 0
  );
  const btnOverwrite = document.createElement('button');
  btnOverwrite.type = 'button';
  btnOverwrite.className = 'btn subtle small';
  btnOverwrite.textContent = c.source === 'ai' ? '覆盖写入 AI 建议稿' : '覆盖写入我的修改';
  if (!canOverwrite) {
    btnOverwrite.disabled = true;
    btnOverwrite.title = NO_WRITABLE_CONFLICT_MSG;
  }
  btnOverwrite.onclick = async () => {
    if (!state.activeDoc || state.activeDoc.path !== c.docPath) return;
    if (!canOverwrite) {
      toast(NO_WRITABLE_CONFLICT_MSG, 3800);
      return;
    }
    const confirmed = {
      version: c.diskVersion || null,
      hash: c.diskHash || null,
      readToken: c.diskReadToken ?? state.activeDoc.readToken ?? null,
    };
    if (!confirmed.hash && !confirmed.version) {
      toast('缺少可确认的外部文件版本信息，请先采用外部新稿刷新后再试', 3600);
      return;
    }
    if (typeof c.onConfirmOverwrite === 'function') {
      await c.onConfirmOverwrite(confirmed);
      return;
    }
    if (typeof c.localContent === 'string' && EDITABLE_TEXT_KINDS.has(state.activeDoc.kind)) {
      state.mdDraft = c.localContent;
      state.mdDirty = true;
    }
    const ok = await saveCurrent({
      auto: false,
      expectedVersion: confirmed.version,
      expectedHash: confirmed.hash,
      readToken: confirmed.readToken,
    });
    if (ok) renderActiveDocument();
  };

  actions.append(btnUseDisk, btnOverwrite);

  if (canOverwrite && typeof c.localContent === 'string' && EDITABLE_TEXT_KINDS.has(c.kind)) {
    const btnSaveCopy = document.createElement('button');
    btnSaveCopy.type = 'button';
    btnSaveCopy.className = 'btn subtle small';
    btnSaveCopy.textContent = '另存建议稿为新文件';
    btnSaveCopy.onclick = async () => {
      try {
        const extIdx = c.docPath.lastIndexOf('.');
        const copyPath = extIdx > 0
          ? `${c.docPath.slice(0, extIdx)}_建议稿${c.docPath.slice(extIdx)}`
          : `${c.docPath}_建议稿.md`;
        const res = await callStudio('studio_write', 'saveText', {
          workingDir: state.workingDir,
          path: copyPath,
          content: c.localContent,
          exclusive: true,
        });
        if (res?.ok && res.path) {
          state.sessionPaths.add(res.path);
          toast(`已另存建议稿，双方版本均已保留：${res.path.split('/').pop()}`, 4000);
          void refreshDocListOnly();
        }
      } catch (err) {
        toast(err instanceof Error ? err.message : '另存建议稿失败', 3400);
      }
    };
    actions.append(btnSaveCopy);
  }

  banner.append(actions);
  return banner;
}

function injectSafetyBannersIntoStage() {
  if (!docStage || !state.activeDoc) return;
  const targetParent = docStage.querySelector('.paper') || docStage;
  const firstChild = targetParent.firstChild;
  if (isActiveDocTruncated() || (state.activeDoc.readOnly && state.activeDoc.kind !== 'pdf')) {
    targetParent.insertBefore(createTruncatedReadOnlyBanner(), firstChild);
  }
  const conflictEl = createVersionConflictBanner();
  if (conflictEl) {
    targetParent.insertBefore(conflictEl, targetParent.firstChild);
  }
}

function renderMarkdownMode() {
  const readOnly = isActiveDocReadOnly();
  const paper = document.createElement('article');
  paper.className = 'paper';

  const eyebrow = document.createElement('div');
  eyebrow.className = 'paper-eyebrow';
  const left = document.createElement('span');
  const dot = document.createElement('span');
  dot.className = 'eyebrow-dot';
  left.append(dot, document.createTextNode(readOnly ? 'Markdown 只读预览' : (state.mdSub === 'read' ? 'Markdown 划词润色' : 'Markdown 源码直编')));
  const right = document.createElement('span');
  right.textContent = readOnly ? '超长截断只读保护 · 仅支持浏览' : (state.mdSub === 'read' ? '划词即改 · 双击段落原地直改' : '自由编辑原文 · 支持划词智能修改');
  eyebrow.append(left, right);
  paper.append(eyebrow);

  if (state.mdSub === 'read') {
    const { frontmatter, body } = splitMarkdownFrontmatter(state.mdDraft || '');
    if (frontmatter) {
      const fmEl = document.createElement('pre');
      fmEl.className = 'md-frontmatter';
      fmEl.textContent = frontmatter;
      paper.append(fmEl);
    }
    const article = document.createElement('div');
    article.className = 'md-article';
    if (!mdEngineMod) {
      article.textContent = body;
      void ensureMdEngine().then((m) => {
        if (m && article.isConnected && state.viewMode === 'md' && state.mdSub === 'read') renderActiveDocument();
      });
    } else {
      const rawHtml = mdEngineMod.parseMarkdown(body);
      article.appendChild(sanitizeHtmlToFragment(rawHtml));
    }
    // Wrap tables in a responsive horizontal scroll container so wide Markdown tables never overflow paper
    article.querySelectorAll('table').forEach((tbl) => {
      if (tbl.parentElement?.classList?.contains('md-table-wrap')) return;
      const wrap = document.createElement('div');
      wrap.className = 'md-table-wrap';
      tbl.parentNode?.insertBefore(wrap, tbl);
      wrap.append(tbl);
    });
    let segIdx = 0;
    article.querySelectorAll('h1, h2, h3, h4, p, li, blockquote, td, th').forEach((node) => {
      segIdx++;
      node.dataset.loc = `第 ${segIdx} 节`;
      // Enable frameless double-click in-place editing on leaf text blocks (skip containers holding nested lists/tables/code)
      const tag = node.tagName;
      if (
        !readOnly &&
        (tag === 'P' || tag === 'H1' || tag === 'H2' || tag === 'H3' || tag === 'H4' || tag === 'LI' || tag === 'BLOCKQUOTE') &&
        !node.querySelector('ul, ol, p, blockquote, pre, table')
      ) {
        attachMarkdownBlockInlineEditor(node);
      }
    });
    paper.append(article);
  } else {
    const ta = document.createElement('textarea');
    ta.className = 'md-source-area';
    ta.value = state.mdDraft;
    ta.spellcheck = false;
    ta.readOnly = readOnly;
    if (!readOnly) {
      ta.addEventListener('input', () => {
        autoSizeTextarea(ta, 480);
        state.mdDraft = ta.value;
        state.mdDirty = true;
        updateTopActions();
        schedulePersistSessionState(false);
        if (canAutoSaveActiveDoc()) {
          scheduleAutoSave(800);
        }
      });
      ta.addEventListener('blur', () => {
        if (state.mdDirty && canAutoSaveActiveDoc()) {
          flushAutoSave();
        }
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
              target: {
                kind: 'md-source',
                selStart: ta.selectionStart,
                selEnd: ta.selectionEnd,
                startOffset: ta.selectionStart,
                endOffset: ta.selectionEnd,
              },
            });
          }
        }
      });
    }
    paper.append(ta);
  }

  docStage.replaceChildren(paper);
  injectSafetyBannersIntoStage();
  autoSizeAllEditorsInStage();
  renderStashMarksInDoc();
  requestAnimationFrame(() => autoSizeAllEditorsInStage());
}

function renderRawSourceMode(titleLabel, subtitleLabel) {
  const readOnly = isActiveDocReadOnly();
  const paper = document.createElement('article');
  paper.className = 'paper';

  const eyebrow = document.createElement('div');
  eyebrow.className = 'paper-eyebrow';
  const left = document.createElement('span');
  const dot = document.createElement('span');
  dot.className = 'eyebrow-dot';
  left.append(dot, document.createTextNode(readOnly ? `${titleLabel}（只读）` : titleLabel));
  const right = document.createElement('span');
  right.textContent = readOnly ? '超长截断只读保护 · 仅支持浏览' : subtitleLabel;
  eyebrow.append(left, right);
  paper.append(eyebrow);

  const ta = document.createElement('textarea');
  ta.className = 'md-source-area';
  ta.value = state.mdDraft;
  ta.spellcheck = false;
  ta.readOnly = readOnly;
  if (!readOnly) {
    ta.addEventListener('input', () => {
      autoSizeTextarea(ta, 480);
      state.mdDraft = ta.value;
      state.mdDirty = true;
      updateTopActions();
      schedulePersistSessionState(false);
      if (canAutoSaveActiveDoc()) {
        scheduleAutoSave(800);
      }
    });
    ta.addEventListener('blur', () => {
      if (state.mdDirty && canAutoSaveActiveDoc()) {
        flushAutoSave();
      }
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
            target: {
              kind: 'md-source',
              selStart: ta.selectionStart,
              selEnd: ta.selectionEnd,
              startOffset: ta.selectionStart,
              endOffset: ta.selectionEnd,
            },
          });
        }
      }
    });
  }
  paper.append(ta);

  docStage.replaceChildren(paper);
  injectSafetyBannersIntoStage();
  autoSizeAllEditorsInStage();
  requestAnimationFrame(() => autoSizeAllEditorsInStage());
}

function commitDraftWithUndoAndAutoSave(nextContent) {
  if (isActiveDocReadOnly()) {
    toast('当前文档处于只读保护状态，禁止写入修改', 3000);
    return;
  }
  const prevDraft = state.mdDraft;
  if (nextContent === prevDraft) return;
  const savedScroll = docScroll ? docScroll.scrollTop : 0;
  pushMdUndoEntry(prevDraft, state.activeDoc?.version, state.activeDoc?.hash);
  state.mdDraft = nextContent;
  state.mdDirty = true;
  updateTopActions();
  renderActiveDocument();
  if (docScroll) docScroll.scrollTop = savedScroll;
  schedulePersistSessionState(true);
  if (canAutoSaveActiveDoc()) {
    void saveCurrent({ auto: true });
  }
}

function cycleSpokenWpm() {
  const idx = WPM_PRESETS.indexOf(state.spokenWpm);
  state.spokenWpm = WPM_PRESETS[(idx + 1) % WPM_PRESETS.length];
  syncTxtStatsPill();
  if (state.activeDoc?.kind === 'text' && state.mdSub !== 'source') {
    const savedScroll = docScroll ? docScroll.scrollTop : 0;
    renderActiveDocument();
    if (docScroll) docScroll.scrollTop = savedScroll;
  }
  toast(`口播语速已切换为 ${state.spokenWpm} 字/分`);
}

function renderTxtPaperMode() {
  if (state.mdSub === 'source') {
    renderRawSourceMode('TXT 源码全文编辑', '自由编辑纯文本 · 支持划词智能修改');
    return;
  }
  const paper = document.createElement('article');
  paper.className = 'paper';
  renderTxtReadView({
    content: state.mdDraft,
    wpm: state.spokenWpm,
    paper,
    readOnly: isActiveDocReadOnly(),
    onCommitContent: commitDraftWithUndoAndAutoSave,
    onCancelEdit: () => {
      const savedScroll = docScroll ? docScroll.scrollTop : 0;
      renderActiveDocument();
      if (docScroll) docScroll.scrollTop = savedScroll;
    },
    onCycleWpm: cycleSpokenWpm,
    readInlineEditableText,
    placeCaretAtPoint,
    hidePopover,
  });
  docStage.replaceChildren(paper);
  injectSafetyBannersIntoStage();
  renderStashMarksInDoc();
}

function renderSrtPaperMode() {
  if (state.mdSub === 'source') {
    renderRawSourceMode('SRT 源码直编（应急改时间码）', '直接编辑完整 SRT 文本 · 自动保留撤销快照');
    return;
  }
  const paper = document.createElement('article');
  paper.className = 'paper';
  renderSrtStructuredView({
    content: state.mdDraft,
    paper,
    readOnly: isActiveDocReadOnly(),
    onCommitContent: commitDraftWithUndoAndAutoSave,
    onCancelEdit: () => {
      const savedScroll = docScroll ? docScroll.scrollTop : 0;
      renderActiveDocument();
      if (docScroll) docScroll.scrollTop = savedScroll;
    },
    onSwitchToSource: () => {
      state.mdSub = 'source';
      renderActiveDocument();
      schedulePersistSessionState(true);
    },
    readInlineEditableText,
    placeCaretAtPoint,
    hidePopover,
  });
  docStage.replaceChildren(paper);
  injectSafetyBannersIntoStage();
  renderStashMarksInDoc();
}

function renderHtmlPreviewMode() {
  if (state.mdSub === 'source') {
    renderRawSourceMode('HTML 源码直编', '直接编辑 HTML 原文 · 支持划词改写与一键撤销');
    return;
  }
  const paper = document.createElement('article');
  paper.className = 'paper';
  activeViewerHandle = renderHtmlSandboxedPreview({
    content: state.mdDraft,
    paper,
    readOnly: isActiveDocReadOnly(),
    onSelectText: (sel) => {
      if (isActiveDocReadOnly()) return;
      showSelectionPopover(sel.cx, sel.topY, sel.bottomY, {
        text: sel.text,
        location: sel.location,
        context: sel.context,
        target: sel.target,
        charOffset: -1,
      });
    },
    onClearSelection: () => {
      hidePopover();
    },
  });
  docStage.replaceChildren(paper);
  injectSafetyBannersIntoStage();
}

function renderPdfReviewMode() {
  const file = state.activeDoc;
  activeViewerHandle = mountPdfReviewView({
    file,
    stage: docStage,
    scrollContainer: docScroll,
    isDarkTheme: isDarkThemeActive(),
    callReadChunk: ({ path: p, offset, length }) =>
      callStudio('studio_read', 'readChunk', {
        workingDir: state.workingDir,
        path: p,
        offset,
        length,
      }),
    onSelectText: (sel) => {
      showPdfSelectionPopover(sel.cx, sel.topY, sel.bottomY, sel);
    },
    onClearSelection: () => {
      hidePdfPopover();
    },
    onReady: ({ numPages }) => {
      if (btnPdfExtractMd && state.activeDoc?.path === file.path) {
        btnPdfExtractMd.title = `提取全部 ${numPages} 页文本存为 .md 草稿并切入编辑`;
      }
    },
  });
}

function renderActiveDocument() {
  if (!state.activeDoc) return;
  disposeActiveViewerHandle();
  hidePdfPopover();
  syncTriggerHeader();
  syncModeRail();
  const kind = state.activeDoc.kind;
  docStage.classList.toggle('wide-stage', kind === 'html' || kind === 'pdf');

  if (state.viewMode === 'word' && kind === 'docx') {
    renderWordMode();
  } else if (kind === 'text') {
    renderTxtPaperMode();
  } else if (kind === 'srt') {
    renderSrtPaperMode();
  } else if (kind === 'html') {
    renderHtmlPreviewMode();
  } else if (kind === 'pdf') {
    renderPdfReviewMode();
  } else {
    renderMarkdownMode();
  }
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findAllSubstrPositions(haystack, needle) {
  const out = [];
  if (!needle) return out;
  let from = 0;
  while (true) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    out.push(idx);
    from = idx + 1;
  }
  return out;
}

function replaceSurgicalInMarkdown(md, original, replacement, context = '', target = null) {
  if (!original) return { next: md, matched: false, reason: 'empty' };

  // 1. Strict offset mode: NEVER fall back to document-wide search on mismatch
  const sOff = Number.isInteger(target?.startOffset) ? target.startOffset : target?.selStart;
  const eOff = Number.isInteger(target?.endOffset) ? target.endOffset : target?.selEnd;
  if (Number.isInteger(sOff) && Number.isInteger(eOff)) {
    if (sOff >= 0 && eOff >= sOff && eOff <= md.length && md.slice(sOff, eOff) === original) {
      return {
        next: md.slice(0, sOff) + replacement + md.slice(eOff),
        matched: true,
      };
    }
    return { next: md, matched: false, reason: 'offset-mismatch' };
  }

  const rawOcc = target?.occurrence !== undefined && target?.occurrence !== null
    ? target.occurrence
    : (target?.occurrenceIndex !== undefined && target?.occurrenceIndex !== null ? target.occurrenceIndex : null);
  const hasOcc = rawOcc !== null;
  const occ = hasOcc ? Number(rawOcc) : null;
  const charOff = Number.isInteger(target?.charOffset) && target.charOffset >= 0 ? target.charOffset : null;

  // 2. Context-scoped match with exact intra-block offset / occurrence
  if (context && context.includes(original)) {
    const ctxHits = findAllSubstrPositions(md, context);
    let ctxIdx = -1;
    if (ctxHits.length === 1) {
      ctxIdx = ctxHits[0];
    } else if (ctxHits.length > 1 && Number.isInteger(target?.blockOccurrence) && target.blockOccurrence >= 0 && target.blockOccurrence < ctxHits.length) {
      ctxIdx = ctxHits[target.blockOccurrence];
    }
    if (ctxIdx >= 0) {
      const innerHits = findAllSubstrPositions(context, original);
      let innerIdx = -1;
      if (charOff !== null && context.slice(charOff, charOff + original.length) === original) {
        innerIdx = charOff;
      } else if (hasOcc) {
        if (Number.isInteger(occ) && occ >= 0 && occ < innerHits.length) {
          innerIdx = innerHits[occ];
        } else {
          return { next: md, matched: false, reason: 'occurrence-out-of-range' };
        }
      } else if (innerHits.length === 1) {
        innerIdx = innerHits[0];
      }
      if (innerIdx >= 0) {
        const absIdx = ctxIdx + innerIdx;
        return {
          next: md.slice(0, absIdx) + replacement + md.slice(absIdx + original.length),
          matched: true,
        };
      }
      return { next: md, matched: false, reason: 'ambiguous-in-context' };
    }
  }

  // 3. Unique or occurrence-targeted match (strictly validate explicit occurrence even when allHits.length === 1)
  const allHits = findAllSubstrPositions(md, original);
  const rawDocOcc = target?.docOccurrence !== undefined && target?.docOccurrence !== null ? target.docOccurrence : rawOcc;
  const hasDocOcc = rawDocOcc !== null;
  const docOcc = hasDocOcc ? Number(rawDocOcc) : null;

  if (allHits.length > 0) {
    if (hasDocOcc) {
      if (Number.isInteger(docOcc) && docOcc >= 0 && docOcc < allHits.length) {
        const idx = allHits[docOcc];
        return {
          next: md.slice(0, idx) + replacement + md.slice(idx + original.length),
          matched: true,
        };
      }
      return { next: md, matched: false, reason: 'occurrence-out-of-range' };
    }
    if (allHits.length === 1) {
      const directIdx = allHits[0];
      return {
        next: md.slice(0, directIdx) + replacement + md.slice(directIdx + original.length),
        matched: true,
      };
    }
    return { next: md, matched: false, reason: 'ambiguous' };
  }

  const chars = [...original.trim()];
  if (chars.length > 0 && chars.length <= 240) {
    const pattern = chars.map((ch) => (/\s/.test(ch) ? '\\s+' : escapeRegex(ch))).join('(?:[*_`~]{1,3})?');
    try {
      const re = new RegExp(pattern, 'g');
      const reHits = [];
      let m;
      while ((m = re.exec(md)) !== null) {
        if (!m[0].length) break;
        reHits.push({ index: m.index, length: m[0].length });
        if (reHits.length > 40) break;
      }
      let chosen = null;
      if (hasDocOcc) {
        if (Number.isInteger(docOcc) && docOcc >= 0 && docOcc < reHits.length) {
          chosen = reHits[docOcc];
        } else if (reHits.length > 0) {
          return { next: md, matched: false, reason: 'occurrence-out-of-range' };
        }
      } else if (reHits.length === 1) {
        chosen = reHits[0];
      }
      if (chosen) {
        return {
          next: md.slice(0, chosen.index) + replacement + md.slice(chosen.index + chosen.length),
          matched: true,
        };
      }
    } catch {}
  }

  return { next: md, matched: false, reason: 'not-found' };
}

function buildDocxSuggestedPreview(docObj, pEdits = [], tEdits = [], aiPatches = []) {
  const blocks = Array.isArray(docObj?.blocks) ? docObj.blocks : [];
  if (blocks.length === 0) {
    if (aiPatches.length > 0) {
      return aiPatches.map((p, i) => `${i + 1}. 原文：${p.oldText}\n   建议：${p.newText}`).join('\n\n');
    }
    return '';
  }
  const pMap = new Map(pEdits.map((e) => [e.pIndex, e.text]));
  const tMap = new Map(tEdits.map((e) => [`${e.tIndex}:${e.rowIndex}:${e.colIndex}`, e.text]));

  const cloned = blocks.map((b) => {
    if (b.kind === 'paragraph') {
      return { ...b, text: pMap.has(b.pIndex) ? pMap.get(b.pIndex) : (b.text || '') };
    }
    if (b.kind === 'table') {
      return {
        ...b,
        rows: (b.rows || []).map((row, ri) =>
          row.map((cell, ci) => {
            const k = `${b.tIndex}:${ri}:${ci}`;
            return { ...cell, text: tMap.has(k) ? tMap.get(k) : (cell.text || '') };
          })
        ),
      };
    }
    return b;
  });

  for (const p of aiPatches) {
    const oldText = String(p?.oldText ?? '');
    const newText = String(p?.newText ?? '');
    if (!oldText) continue;
    if (Number.isInteger(p.pIndex)) {
      const blk = cloned.find((b) => b.kind === 'paragraph' && b.pIndex === p.pIndex);
      if (blk && typeof blk.text === 'string') {
        const idx = Number.isInteger(p.startOffset) && blk.text.slice(p.startOffset, p.endOffset) === oldText
          ? p.startOffset
          : blk.text.indexOf(oldText);
        if (idx >= 0) blk.text = blk.text.slice(0, idx) + newText + blk.text.slice(idx + oldText.length);
      }
    } else if (Number.isInteger(p.tIndex) && Number.isInteger(p.rowIndex) && Number.isInteger(p.colIndex)) {
      const tbl = cloned.find((b) => b.kind === 'table' && b.tIndex === p.tIndex);
      const cell = tbl?.rows?.[p.rowIndex]?.[p.colIndex];
      if (cell && typeof cell.text === 'string') {
        const idx = Number.isInteger(p.startOffset) && cell.text.slice(p.startOffset, p.endOffset) === oldText
          ? p.startOffset
          : cell.text.indexOf(oldText);
        if (idx >= 0) cell.text = cell.text.slice(0, idx) + newText + cell.text.slice(idx + oldText.length);
      }
    }
  }

  const lines = [];
  for (const b of cloned) {
    if (b.kind === 'paragraph') {
      const txt = (b.text || '').trim();
      if (!txt) continue;
      lines.push(b.heading >= 1 && b.heading <= 6 ? `${'#'.repeat(b.heading)} ${txt}` : txt);
      lines.push('');
    } else if (b.kind === 'table' && b.rows?.length) {
      for (const row of b.rows) {
        lines.push(`| ${row.map((c) => String(c.text || '').replace(/\n/g, ' ').trim()).join(' | ')} |`);
      }
      lines.push('');
    }
  }
  return lines.join('\n').trim() + '\n';
}

function buildPatchFallbackDiffPreview(patches = []) {
  return patches
    .map((p, idx) => `#${idx + 1} 原文：${p.oldText}\n   AI 建议：${p.newText}`)
    .join('\n\n');
}

function markStaleStashEntriesForActiveDoc(file) {
  if (!file || !Array.isArray(state.stash) || state.stash.length === 0) return;
  const curHash = file.hash || null;
  const curVersion = file.version || null;
  for (const item of state.stash) {
    if (!item) continue;
    const hashMismatch = Boolean(item.docHash && curHash && item.docHash !== curHash);
    const versionMismatch = Boolean(!item.docHash && item.docVersion && curVersion && item.docVersion !== curVersion);
    const pathMismatch = Boolean(item.docPath && file.path && item.docPath !== file.path);
    if (hashMismatch || versionMismatch || pathMismatch) {
      item.stale = true;
      item.lastError = '原文档已被外部更新，该旧版划词已失效，请核对后重新划词或移除';
    }
  }
}

function deductConfirmedStashIds(appliedIds, reasonMap = null) {
  const appliedSet = new Set(Array.isArray(appliedIds) ? appliedIds.map(String) : []);
  const reasons = reasonMap instanceof Map ? reasonMap : new Map();
  if (appliedSet.size === 0 && reasons.size === 0) return;
  const prevLen = state.stash.length;
  let changed = false;
  state.stash = state.stash
    .filter((item) => {
      const drop = appliedSet.has(String(item.id));
      if (drop) changed = true;
      return !drop;
    })
    .map((item) => {
      const errMsg = reasons.get(String(item.id));
      if (errMsg) {
        changed = true;
        return { ...item, lastError: errMsg };
      }
      return item;
    });
  if (!changed) return;
  if (prevLen > 0 && state.stash.length === 0) {
    stashGlobalNote.value = '';
    autoGrowNoteTextarea(stashGlobalNote, 120);
  }
  renderStash();
  schedulePersistSessionState(true);
}

// Inline AI surgical edit (BOTH modes run 100% silently in-place, NEVER posting to the main chat!)
// Returns structured { ok, appliedIds, unmatchedIds, failedIds, conflict, reasonMap }
async function runInlineAiEdits(entries, globalInstruction = '') {
  const emptyRes = { ok: false, appliedIds: [], unmatchedIds: [], failedIds: [], reasonMap: new Map() };
  if (!state.activeDoc || entries.length === 0) return emptyRes;
  if (isActiveDocReadOnly()) {
    toast('当前文档处于只读保护状态，禁止执行 AI 写入修改', 3600);
    return emptyRes;
  }
  if (isAiBusyForDoc(state.activeDoc.path)) return emptyRes;

  const gen = loadGeneration;
  const targetDir = state.workingDir;
  const targetPath = state.activeDoc.path;
  const targetKind = state.activeDoc.kind;
  const targetViewMode = state.viewMode;
  const baseVersion = state.activeDoc.version || null;
  const baseHash = state.activeDoc.hash || null;
  const baseReadToken = state.activeDoc.readToken ?? null;

  const normalizedEntries = entries.map((e, i) => ({
    ...e,
    id: e.id || `item-${i}`,
  }));
  const reasonMap = new Map();

  // P1-9 guard: Word -> Markdown converted preview is an unsaved in-memory draft (not backed by a .md file on disk).
  // Never deduct stashed items without confirmed disk persistence!
  if (targetKind === 'docx' && targetViewMode !== 'word') {
    const msg = '当前为 Word 转换的 Markdown 未落盘草稿，请先点右上角「保存为 .md」落盘后再执行智能修改，或切回「Word 排版」原地改写';
    for (const e of normalizedEntries) {
      reasonMap.set(e.id, '尚未保存为 .md 文件，未执行落盘写入，暂存已保留');
    }
    toast(msg, 4600);
    return {
      ok: false,
      appliedIds: [],
      unmatchedIds: normalizedEntries.map((e) => e.id),
      failedIds: [],
      reasonMap,
    };
  }

  // P1-2 guard: Verify every stashed/selected entry matches the active file's current hash/version.
  // Refuse to apply stale selections captured on an older version onto a newer external file!
  const validEntries = [];
  const staleVersionIds = [];
  for (const e of normalizedEntries) {
    const hashDrift = Boolean(e.docHash && baseHash && e.docHash !== baseHash);
    const verDrift = Boolean(!e.docHash && e.docVersion && baseVersion && e.docVersion !== baseVersion);
    const pathDrift = Boolean(e.docPath && e.docPath !== targetPath);
    if (e.stale || hashDrift || verDrift || pathDrift) {
      staleVersionIds.push(e.id);
      reasonMap.set(e.id, '原文档版本已更新，该旧版选区已失效，已阻止套用到新稿');
    } else {
      validEntries.push(e);
    }
  }
  if (validEntries.length === 0) {
    toast('原文档已被更新，旧版划词已失效；已阻止写入新稿，请核对后重新划词', 4600);
    return {
      ok: false,
      appliedIds: [],
      unmatchedIds: staleVersionIds,
      failedIds: [],
      reasonMap,
    };
  }

  const isStale = () =>
    gen !== loadGeneration ||
    state.workingDir !== targetDir ||
    state.activeDoc?.path !== targetPath;

  const useContext = state.aiEngine === 'session';
  const busyReqId = beginBusyRequest('ai', {
    docPath: targetPath,
    label: useContext ? '🤖 结合上下文修改中…' : '⚡ 快速局部修改中…',
  });
  toast(
    validEntries.length > 1
      ? `🤖 正在静默局部修改 ${validEntries.length} 处…`
      : '🤖 正在静默局部修改…',
    15000
  );

  try {
    const payloadItems = validEntries.map((e) => ({
      id: e.id,
      selectedText: e.text,
      context: e.context || '',
      instruction: e.note || '',
    }));

    const aiResult = await callAiEdit(payloadItems, globalInstruction, useContext);
    if (isStale()) return emptyRes;

    const edits = Array.isArray(aiResult.edits) ? aiResult.edits : [];
    const missingFromAi = [
      ...staleVersionIds,
      ...(Array.isArray(aiResult.missingIds) ? aiResult.missingIds.map(String) : []),
    ];
    for (const mid of Array.isArray(aiResult.missingIds) ? aiResult.missingIds.map(String) : []) {
      reasonMap.set(mid, '模型未返回该条目的修改建议');
    }

    const ctxTag = aiResult.usedChatContext ? '已结合对话上下文 · ' : '';
    const modelTag = aiResult.model ? `（${ctxTag}${aiResult.model}）` : (ctxTag ? '（已结合对话上下文）' : '');
    if (edits.length === 0) {
      toast('未生成有效修改内容，请重试');
      return {
        ok: false,
        appliedIds: [],
        unmatchedIds: normalizedEntries.map((e) => e.id),
        failedIds: [],
        reasonMap,
      };
    }

    const byId = new Map(validEntries.map((e) => [e.id, e]));
    const savedScroll = docScroll.scrollTop;

    const handleWriteConflict = (res, suggestedLocalContent = null, onConfirmOverwrite = null, pendingStashIds = [], extra = null) => {
      const writable = extra?.proposedWritable !== false && (typeof suggestedLocalContent === 'string' || targetKind === 'docx');
      state.pendingConflict = {
        docPath: targetPath,
        kind: targetKind,
        source: 'ai',
        diskVersion: res?.diskVersion || null,
        diskHash: res?.diskHash || null,
        diskReadToken: res?.diskReadToken ?? null,
        diskContent: typeof res?.diskContent === 'string' ? res.diskContent : '',
        localContent: writable && typeof suggestedLocalContent === 'string' ? suggestedLocalContent : null,
        proposedWritable: writable,
        proposedSummary: typeof extra?.proposedSummary === 'string' ? extra.proposedSummary : '',
        pendingStashIds: Array.isArray(pendingStashIds) ? pendingStashIds.map(String) : [],
        message: writable
          ? 'AI 改稿期间磁盘上的文档已被外部更新，已阻止静默覆盖；请对比外部新稿与 AI 建议稿后决定如何处理。'
          : 'AI 改稿期间磁盘已被外部更新，且本次选区无可安全写回的命中项；已禁用覆盖写盘并保留全部暂存。',
        onConfirmOverwrite: writable ? onConfirmOverwrite : null,
      };
      renderActiveDocument();
      toast(writable ? '检测到外部新稿冲突，已阻止覆盖并在顶部保留双方版本供对比' : NO_WRITABLE_CONFLICT_MSG, 5200);
      return {
        ok: false,
        conflict: true,
        appliedIds: [],
        unmatchedIds: normalizedEntries.map((e) => e.id),
        failedIds: [],
        reasonMap,
      };
    };

    const verFields = (ver) => ({
      ...(ver?.version ? { expectedVersion: ver.version } : {}),
      ...(ver?.hash ? { expectedHash: ver.hash } : {}),
      ...(ver?.readToken !== null && ver?.readToken !== undefined ? { readToken: ver.readToken } : {}),
    });

    const makeTextConflictRetry = (proposedText, successMsg, failMsg, pendingStashIds = []) => {
      const pendingIds = Array.isArray(pendingStashIds) ? pendingStashIds.map(String) : [];
      const retry = async (confirmed) => {
        if (typeof proposedText !== 'string' || !proposedText || pendingIds.length === 0) {
          toast(NO_WRITABLE_CONFLICT_MSG, 3800);
          return;
        }
        const retried = await callStudio('studio_write', 'saveText', {
          workingDir: targetDir,
          path: targetPath,
          content: proposedText,
          ...verFields(confirmed),
        });
        if (isStale()) return;
        if (retried?.conflict) {
          handleWriteConflict(retried, proposedText, retry, pendingIds);
          return;
        }
        if (retried?.ok) {
          const finalText = typeof retried.content === 'string' ? retried.content : proposedText;
          const confirmedIds = Array.isArray(retried.appliedIds) ? retried.appliedIds : pendingIds;
          state.pendingConflict = null;
          state.mdDraft = finalText;
          state.activeDoc.content = finalText;
          state.mdDirty = false;
          applySavedVersionToActiveDoc(retried, targetPath);
          syncListedDocMeta(targetPath, retried.mtimeMs, retried.bytes);
          state.canUndoDisk = Boolean(retried.canUndo);
          deductConfirmedStashIds(confirmedIds);
          renderActiveDocument();
          toast(successMsg, 3200);
        } else {
          toast(retried?.message || failMsg, 3600);
        }
      };
      return retry;
    };

    const flushDirtyTextBeforePatch = async (ver, conflictFallbackContent) => {
      if (!state.mdDirty) return { ver };
      const preSave = await callStudio('studio_write', 'saveText', {
        workingDir: targetDir,
        path: targetPath,
        content: state.mdDraft,
        ...verFields(ver),
      });
      if (isStale()) return { abort: emptyRes };
      if (preSave?.conflict) return { abort: handleWriteConflict(preSave, conflictFallbackContent, null, []) };
      applySavedVersionToActiveDoc(preSave, targetPath);
      state.mdDirty = false;
      return { ver: { version: state.activeDoc.version, hash: state.activeDoc.hash, readToken: state.activeDoc.readToken } };
    };

    const collectPatchResults = (patchRes) => {
      const appliedIds = Array.isArray(patchRes?.appliedIds) ? patchRes.appliedIds.map(String) : [];
      const unmatchedIds = [
        ...missingFromAi,
        ...(Array.isArray(patchRes?.unmatchedIds) ? patchRes.unmatchedIds.map(String) : []),
      ];
      const failedIds = Array.isArray(patchRes?.failedIds) ? patchRes.failedIds.map(String) : [];
      if (Array.isArray(patchRes?.results)) {
        for (const r of patchRes.results) {
          if (r && r.id !== undefined && r.status !== 'applied' && r.message) {
            reasonMap.set(String(r.id), r.message);
          }
        }
      }
      return { appliedIds, unmatchedIds, failedIds };
    };

    if (targetKind === 'docx' && targetViewMode === 'word') {
      let curVersion = state.activeDoc.version || baseVersion;
      let curHash = state.activeDoc.hash || baseHash;
      const pendingPEdits = [...state.docxParagraphEdits.values()];
      const pendingTEdits = [...state.docxTableEdits.values()];

      const patches = [];
      const touchedP = new Set();
      for (const ed of edits) {
        const entry = byId.get(ed.id);
        if (!entry) continue;
        const patch = {
          id: entry.id,
          oldText: entry.text,
          newText: ed.replacement,
          ...(entry.context ? { context: entry.context } : {}),
        };
        if (entry.target?.kind === 'docx-p') {
          patch.pIndex = entry.target.pIndex;
          touchedP.add(entry.target.pIndex);
          if (Number.isInteger(entry.target.startOffset) && Number.isInteger(entry.target.endOffset)) {
            patch.startOffset = entry.target.startOffset;
            patch.endOffset = entry.target.endOffset;
          }
          if (Number.isInteger(entry.target.occurrence)) {
            patch.occurrence = entry.target.occurrence;
          }
        } else if (entry.target?.kind === 'docx-cell') {
          patch.tIndex = entry.target.tIndex;
          if (Number.isInteger(entry.target.rowIndex)) patch.rowIndex = entry.target.rowIndex;
          if (Number.isInteger(entry.target.colIndex)) patch.colIndex = entry.target.colIndex;
          if (Number.isInteger(entry.target.startOffset) && Number.isInteger(entry.target.endOffset)) {
            patch.startOffset = entry.target.startOffset;
            patch.endOffset = entry.target.endOffset;
          }
        }
        patches.push(patch);
      }

      const docxSuggestedPreview = buildDocxSuggestedPreview(state.activeDoc.doc, pendingPEdits, pendingTEdits, patches);

      if (pendingPEdits.length > 0 || pendingTEdits.length > 0) {
        const preSave = await callStudio('studio_write', 'saveDocx', {
          workingDir: targetDir,
          path: targetPath,
          paragraphEdits: pendingPEdits,
          tableEdits: pendingTEdits,
          ...(curVersion ? { expectedVersion: curVersion } : {}),
          ...(curHash ? { expectedHash: curHash } : {}),
        });
        if (isStale()) return emptyRes;
        if (preSave?.conflict) {
          return handleWriteConflict(preSave, docxSuggestedPreview, null);
        }
        applySavedVersionToActiveDoc(preSave, targetPath);
        curVersion = state.activeDoc.version;
        curHash = state.activeDoc.hash;
        state.docxParagraphEdits.clear();
        state.docxTableEdits.clear();
      }

      const submitDocxPatches = async (ver = { version: curVersion, hash: curHash }) =>
        callStudio('studio_write', 'patchDocx', {
          workingDir: targetDir,
          path: targetPath,
          patches,
          ...(ver?.version ? { expectedVersion: ver.version } : {}),
          ...(ver?.hash ? { expectedHash: ver.hash } : {}),
        });

      const patchRes = await submitDocxPatches();
      if (isStale()) return emptyRes;

      if (patchRes?.conflict) {
        const pendingDocxIds = patches.map((p) => String(p.id));
        const retryDocxWithConfirmed = async (confirmed) => {
          const retried = await submitDocxPatches(confirmed);
          if (isStale()) return;
          if (retried?.conflict) {
            handleWriteConflict(retried, docxSuggestedPreview, retryDocxWithConfirmed, pendingDocxIds);
            return;
          }
          if (retried?.ok && retried.appliedCount) {
            const confirmedIds = Array.isArray(retried.appliedIds) ? retried.appliedIds : pendingDocxIds;
            state.pendingConflict = null;
            state.canUndoDisk = Boolean(retried.canUndo);
            applySavedVersionToActiveDoc(retried, targetPath);
            deductConfirmedStashIds(confirmedIds);
            await openDocument(targetPath, 'word', savedScroll, null, { isReloadAfterMutation: true });
            toast(`已覆盖应用 ${retried.appliedCount} 处 Word 修改`, 3200);
          } else {
            toast(retried?.message || '应用 Word 修改失败', 3600);
          }
        };
        return handleWriteConflict(patchRes, docxSuggestedPreview, retryDocxWithConfirmed, pendingDocxIds);
      }

      const summary = collectPatchResults(patchRes);
      if (!patchRes.ok || !patchRes.appliedCount) {
        toast(patchRes.message || '未能精确匹配目标位置，待改项已保留', 4200);
        return { ok: false, ...summary, reasonMap };
      }

      state.pendingConflict = null;
      state.canUndoDisk = Boolean(patchRes.canUndo);
      applySavedVersionToActiveDoc(patchRes, targetPath);
      markManualEdited(targetPath);
      state.flashPIndices = touchedP;
      await openDocument(targetPath, 'word', savedScroll, gen, { isReloadAfterMutation: true });
      if (isStale()) return emptyRes;
      schedulePersistSessionState(true);
      const remainCount = summary.unmatchedIds.length + summary.failedIds.length;
      toast(
        remainCount > 0
          ? `已原地修改 ${patchRes.appliedCount} 处${modelTag}，另有 ${remainCount} 处未匹配已保留`
          : `已原地修改 ${patchRes.appliedCount} 处${modelTag}，可随时撤销`,
        3600
      );
      return { ok: true, ...summary, reasonMap };
    }

    if (targetKind === 'html' && state.mdSub !== 'source') {
      let curVersion = state.activeDoc.version || baseVersion;
      let curHash = state.activeDoc.hash || baseHash;
      let curReadToken = state.activeDoc.readToken ?? baseReadToken;

      const patches = [];
      for (const ed of edits) {
        const entry = byId.get(ed.id);
        if (!entry) continue;
        patches.push({
          id: entry.id,
          oldText: entry.text,
          newText: ed.replacement,
          context: entry.context || '',
          contextBefore: entry.target?.contextBefore || '',
          contextAfter: entry.target?.contextAfter || '',
          ...(Number.isInteger(entry.target?.occurrenceIndex) ? { occurrenceIndex: entry.target.occurrenceIndex } : {}),
        });
      }
      const baseHtmlSnapshot = state.mdDraft;
      const pre = await flushDirtyTextBeforePatch({ version: curVersion, hash: curHash, readToken: curReadToken }, state.mdDraft);
      if (pre.abort) return pre.abort;
      const patchRes = await callStudio('studio_write', 'patchHtml', {
        workingDir: targetDir,
        path: targetPath,
        patches,
        baseContent: baseHtmlSnapshot,
        ...verFields(pre.ver),
      });
      if (isStale()) return emptyRes;

      if (patchRes?.conflict) {
        const proposedAppliedIds = Array.isArray(patchRes.proposedAppliedIds) ? patchRes.proposedAppliedIds.map(String) : [];
        const writableHtml = Boolean(
          patchRes.proposedWritable !== false &&
          typeof patchRes.proposedContent === 'string' &&
          patchRes.proposedContent.length > 0 &&
          proposedAppliedIds.length > 0
        );
        const summary = typeof patchRes.proposedSummary === 'string' && patchRes.proposedSummary
          ? patchRes.proposedSummary
          : buildPatchFallbackDiffPreview(patches);
        return handleWriteConflict(
          patchRes,
          writableHtml ? patchRes.proposedContent : null,
          writableHtml
            ? makeTextConflictRetry(patchRes.proposedContent, '已按确认版本覆盖写入 HTML 建议稿', '应用 HTML 修改失败', proposedAppliedIds)
            : null,
          writableHtml ? proposedAppliedIds : [],
          { proposedWritable: writableHtml, proposedSummary: summary }
        );
      }

      const summary = collectPatchResults(patchRes);
      if (!patchRes?.ok || !patchRes.appliedCount) {
        toast(patchRes?.message || '未能唯一定位 HTML 文本节点，已保留待改项', 4600);
        return { ok: false, ...summary, reasonMap };
      }

      state.pendingConflict = null;
      pushMdUndoEntry(state.mdDraft, patchRes.version, patchRes.hash);
      if (typeof patchRes.content === 'string') {
        state.mdDraft = patchRes.content;
        state.activeDoc.content = patchRes.content;
      }
      state.mdDirty = false;
      state.canUndoDisk = Boolean(patchRes.canUndo);
      applySavedVersionToActiveDoc(patchRes, targetPath);
      syncListedDocMeta(targetPath, patchRes.mtimeMs, patchRes.bytes);
      markManualEdited(targetPath);
      renderActiveDocument();
      docScroll.scrollTop = savedScroll;
      schedulePersistSessionState(true);
      const remainCount = summary.unmatchedIds.length + summary.failedIds.length;
      toast(
        remainCount > 0
          ? `已安全替换 HTML 文案 ${patchRes.appliedCount} 处${modelTag}，另有 ${remainCount} 处已保留`
          : `已安全替换 HTML 可见文案 ${patchRes.appliedCount} 处${modelTag}，可随时撤销`,
        3600
      );
      return { ok: true, ...summary, reasonMap };
    }

    if (targetKind === 'srt' && state.mdSub !== 'source') {
      let curVersion = state.activeDoc.version || baseVersion;
      let curHash = state.activeDoc.hash || baseHash;
      let curReadToken = state.activeDoc.readToken ?? baseReadToken;

      const patches = [];
      for (const ed of edits) {
        const entry = byId.get(ed.id);
        if (!entry) continue;
        patches.push({
          id: entry.id,
          oldText: entry.text,
          newText: ed.replacement,
          context: entry.context || '',
          ...(Number.isInteger(entry.target?.cueIndex) ? { cueIndex: entry.target.cueIndex } : {}),
          ...(Number.isInteger(entry.target?.startOffset) && Number.isInteger(entry.target?.endOffset)
            ? { startOffset: entry.target.startOffset, endOffset: entry.target.endOffset }
            : {}),
          ...(Number.isInteger(entry.target?.occurrence) ? { occurrence: entry.target.occurrence } : {}),
        });
      }
      const srtPreviewRes = patchSrtCues(state.mdDraft, patches);
      const pre = await flushDirtyTextBeforePatch({ version: curVersion, hash: curHash, readToken: curReadToken }, state.mdDraft);
      if (pre.abort) return pre.abort;
      const patchRes = await callStudio('studio_write', 'patchSrt', {
        workingDir: targetDir,
        path: targetPath,
        patches,
        ...verFields(pre.ver),
      });
      if (isStale()) return emptyRes;

      if (patchRes?.conflict) {
        const pendingSrtIds = srtPreviewRes?.ok && Array.isArray(srtPreviewRes.appliedIds)
          ? srtPreviewRes.appliedIds.map(String)
          : [];
        const writableSrt = Boolean(srtPreviewRes?.ok && typeof srtPreviewRes.content === 'string' && pendingSrtIds.length > 0);
        return handleWriteConflict(
          patchRes,
          writableSrt ? srtPreviewRes.content : null,
          writableSrt
            ? makeTextConflictRetry(srtPreviewRes.content, '已按确认版本覆盖写入字幕建议稿', '应用字幕修改失败', pendingSrtIds)
            : null,
          writableSrt ? pendingSrtIds : [],
          { proposedWritable: writableSrt, proposedSummary: buildPatchFallbackDiffPreview(patches) }
        );
      }

      const summary = collectPatchResults(patchRes);
      if (!patchRes?.ok || !patchRes.appliedCount) {
        toast(patchRes?.message || '未能在指定字幕条中精确匹配原文（已保留待改项）', 4000);
        return { ok: false, ...summary, reasonMap };
      }

      state.pendingConflict = null;
      pushMdUndoEntry(state.mdDraft, patchRes.version, patchRes.hash);
      if (typeof patchRes.content === 'string') {
        state.mdDraft = patchRes.content;
        state.activeDoc.content = patchRes.content;
      }
      state.mdDirty = false;
      state.canUndoDisk = Boolean(patchRes.canUndo);
      applySavedVersionToActiveDoc(patchRes, targetPath);
      syncListedDocMeta(targetPath, patchRes.mtimeMs, patchRes.bytes);
      markManualEdited(targetPath);
      renderActiveDocument();
      docScroll.scrollTop = savedScroll;
      schedulePersistSessionState(true);
      const remainCount = summary.unmatchedIds.length + summary.failedIds.length;
      toast(
        remainCount > 0
          ? `已原地修改 ${patchRes.appliedCount} 条字幕${modelTag}，另有 ${remainCount} 条未匹配已保留`
          : `已原地修改 ${patchRes.appliedCount} 条字幕台词（时间轴已锁定）${modelTag}`,
        3600
      );
      return { ok: true, ...summary, reasonMap };
    }

    // Markdown / TXT / Source mode: compute suggested draft with strict coordinate matching
    const prevDraft = state.mdDraft;
    let nextDraft = state.mdDraft;
    const localAppliedIds = [];
    const localUnmatchedIds = [...missingFromAi];

    const orderedEdits = [...edits].sort((a, b) => {
      const ea = byId.get(a.id)?.target?.startOffset ?? byId.get(a.id)?.target?.selStart ?? -1;
      const eb = byId.get(b.id)?.target?.startOffset ?? byId.get(b.id)?.target?.selStart ?? -1;
      return eb - ea;
    });

    for (const ed of orderedEdits) {
      const entry = byId.get(ed.id);
      if (!entry) continue;
      const res = replaceSurgicalInMarkdown(nextDraft, entry.text, ed.replacement, entry.context, entry.target);
      if (res.matched) {
        nextDraft = res.next;
        localAppliedIds.push(entry.id);
      } else {
        localUnmatchedIds.push(entry.id);
        reasonMap.set(
          entry.id,
          res.reason === 'ambiguous' || res.reason === 'ambiguous-in-context'
            ? '原文存在多处重复且无法唯一定位，已保留待改项'
            : '指定选区偏移或原文失配，已保留待改项'
        );
      }
    }

    if (localAppliedIds.length === 0) {
      toast('未能精确匹配到原文片段（已保留待改项），可切到「源码直编」后划词重试', 4000);
      return { ok: false, appliedIds: [], unmatchedIds: localUnmatchedIds, failedIds: [], reasonMap };
    }

    const saveRes = await callStudio('studio_write', 'saveText', {
      workingDir: targetDir,
      path: targetPath,
      content: nextDraft,
      ...verFields({ version: baseVersion, hash: baseHash, readToken: baseReadToken }),
    });
    if (isStale()) return emptyRes;

    if (saveRes?.conflict) {
      return handleWriteConflict(
        saveRes,
        nextDraft,
        makeTextConflictRetry(nextDraft, '已按确认版本覆盖写入 AI 建议稿', '覆盖写入失败', localAppliedIds),
        localAppliedIds
      );
    }

    state.pendingConflict = null;
    pushMdUndoEntry(prevDraft, saveRes.version, saveRes.hash);
    state.mdDraft = nextDraft;
    state.mdDirty = false;
    state.activeDoc.content = nextDraft;
    state.canUndoDisk = Boolean(saveRes.canUndo);
    applySavedVersionToActiveDoc(saveRes, targetPath);
    syncListedDocMeta(targetPath, saveRes.mtimeMs, saveRes.bytes);
    markManualEdited(targetPath);

    renderActiveDocument();
    docScroll.scrollTop = savedScroll;
    schedulePersistSessionState(true);
    const remainCount = localUnmatchedIds.length;
    toast(
      remainCount > 0
        ? `已原地修改 ${localAppliedIds.length} 处${modelTag}，另有 ${remainCount} 处未匹配已保留`
        : `已原地修改 ${localAppliedIds.length} 处${modelTag}，可随时撤销`,
      3600
    );
    return { ok: true, appliedIds: localAppliedIds, unmatchedIds: localUnmatchedIds, failedIds: [], reasonMap };
  } catch (err) {
    if (!isStale()) {
      toast(err instanceof Error ? err.message : '智能修改失败', 4000);
    }
    return {
      ok: false,
      appliedIds: [],
      unmatchedIds: normalizedEntries.map((e) => e.id),
      failedIds: [],
      reasonMap,
    };
  } finally {
    // Always release this request's busy lock regardless of loadGeneration or file switch (P1-10)
    endBusyRequest('ai', busyReqId);
  }
}

// Undo handler (P1-8: version-bound undo chain, pop ONLY after disk save confirmed)
btnUndo.onclick = async () => {
  if (!state.activeDoc || isAiBusyForDoc(state.activeDoc.path)) return;
  if (isActiveDocReadOnly()) {
    toast('当前文档处于只读保护状态，禁止撤销回写', 3000);
    return;
  }
  const gen = loadGeneration;
  const targetDir = state.workingDir;
  const targetPath = state.activeDoc.path;
  const savedScroll = docScroll.scrollTop;
  const isStale = () =>
    gen !== loadGeneration ||
    state.workingDir !== targetDir ||
    state.activeDoc?.path !== targetPath;

  if (state.activeDoc.kind === 'docx' && state.viewMode === 'word') {
    if (!state.canUndoDisk) return;
    try {
      const res = await callStudio('studio_write', 'undoDocx', {
        workingDir: targetDir,
        path: targetPath,
        ...getWriteGuardPayload(),
      });
      if (isStale()) return;
      if (res?.conflict || !res?.ok) {
        if (res?.conflict) {
          state.canUndoDisk = false;
          updateTopActions();
        }
        toast(res?.message || '撤销失败：文件已被外部修改', 4200);
        return;
      }
      state.pendingConflict = null;
      state.canUndoDisk = Boolean(res.canUndo);
      applySavedVersionToActiveDoc(res, targetPath);
      await openDocument(targetPath, 'word', savedScroll, gen, { isReloadAfterMutation: true });
      if (!isStale()) {
        schedulePersistSessionState(true);
        toast('已撤销上一次修改');
      }
    } catch (err) {
      if (!isStale()) toast(err instanceof Error ? err.message : '撤销失败', 3800);
    }
  } else if (state.mdUndoStack.length > 0) {
    // Peek first — NEVER pop before confirming write succeeded!
    const topEntry = normalizeUndoEntry(state.mdUndoStack[state.mdUndoStack.length - 1]);
    if (!topEntry) {
      state.mdUndoStack.pop();
      updateTopActions();
      return;
    }

    if (EDITABLE_TEXT_KINDS.has(state.activeDoc.kind)) {
      if (topEntry.afterHash && state.activeDoc.hash && topEntry.afterHash !== state.activeDoc.hash) {
        state.mdUndoStack = [];
        updateTopActions();
        toast('检测到文档已被外部修改，旧撤销链已失效，未覆盖外部新稿', 4200);
        return;
      }
      try {
        const res = await callStudio('studio_write', 'saveText', {
          workingDir: targetDir,
          path: targetPath,
          content: topEntry.content,
          ...getWriteGuardPayload(),
        });
        if (isStale()) return;
        if (res?.conflict || !res?.ok) {
          if (res?.conflict) {
            state.mdUndoStack = [];
            state.canUndoDisk = false;
            updateTopActions();
          }
          toast(res?.message || '撤销保存失败：检测到外部版本冲突，已保留外部新稿', 4400);
          return;
        }
        // Save confirmed: NOW pop the undo entry and update UI
        state.mdUndoStack.pop();
        state.pendingConflict = null;
        state.mdDraft = topEntry.content;
        state.mdDirty = false;
        state.activeDoc.content = topEntry.content;
        applySavedVersionToActiveDoc(res, targetPath);
        syncListedDocMeta(targetPath, res?.mtimeMs, res?.bytes);
        state.canUndoDisk = Boolean(res?.canUndo);
        renderActiveDocument();
        docScroll.scrollTop = savedScroll;
        schedulePersistSessionState(true);
        toast('已撤销上一次修改');
      } catch (err) {
        if (!isStale()) toast(err instanceof Error ? err.message : '撤销保存失败，已保留撤销记录', 4000);
      }
    } else {
      // Unsaved Word->MD draft mode (in-memory only)
      state.mdUndoStack.pop();
      state.mdDraft = topEntry.content;
      state.mdDirty = true;
      renderActiveDocument();
      docScroll.scrollTop = savedScroll;
      schedulePersistSessionState(true);
      toast('已撤销上一次修改');
    }
  } else if (EDITABLE_TEXT_KINDS.has(state.activeDoc.kind) && state.canUndoDisk) {
    try {
      const res = await callStudio('studio_write', 'undoText', {
        workingDir: targetDir,
        path: targetPath,
        ...getWriteGuardPayload(),
      });
      if (isStale()) return;
      if (res?.conflict || !res?.ok) {
        if (res?.conflict) {
          state.canUndoDisk = false;
          updateTopActions();
        }
        toast(res?.message || '撤销失败：文件已被外部修改', 4200);
        return;
      }
      state.pendingConflict = null;
      state.canUndoDisk = Boolean(res.canUndo);
      applySavedVersionToActiveDoc(res, targetPath);
      await openDocument(targetPath, state.viewMode, savedScroll, gen, { isReloadAfterMutation: true, preserveMdSub: true });
      if (!isStale()) {
        schedulePersistSessionState(true);
        toast('已撤销上一次修改');
      }
    } catch (err) {
      if (!isStale()) toast(err instanceof Error ? err.message : '撤销失败', 3800);
    }
  }
};

// Right-rail Stash UI + Persistent Multi-Selection Document Highlights (#1, #2, #3...)
let stashPulseTimer = null;

function clearStashMarks() {
  if (!docStage) return;
  const marks = docStage.querySelectorAll('mark.stash-sel-mark');
  if (!marks.length) return;
  const parents = new Set();
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parents.add(parent);
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
  }
  for (const parent of parents) {
    if (parent.isConnected) parent.normalize();
  }
}

function collectTextNodes(container) {
  const nodes = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
      const tag = node.parentElement?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SCRIPT' || tag === 'STYLE') {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let n;
  while ((n = walker.nextNode())) nodes.push(n);
  return nodes;
}

function findBestTextSpan(fullText, needle, preferredOffset = -1) {
  if (!fullText || !needle) return null;
  if (
    preferredOffset >= 0 &&
    preferredOffset + needle.length <= fullText.length &&
    fullText.slice(preferredOffset, preferredOffset + needle.length) === needle
  ) {
    return { start: preferredOffset, end: preferredOffset + needle.length };
  }

  let bestIdx = -1;
  let bestDist = Infinity;
  let from = 0;
  while (true) {
    const idx = fullText.indexOf(needle, from);
    if (idx < 0) break;
    if (preferredOffset < 0) {
      bestIdx = idx;
      break;
    }
    const dist = Math.abs(idx - preferredOffset);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = idx;
    }
    from = idx + 1;
  }
  if (bestIdx >= 0) {
    return { start: bestIdx, end: bestIdx + needle.length };
  }

  // Fallback: whitespace-tolerant match
  const parts = needle.trim().split(/\s+/).filter(Boolean).map(escapeRegex);
  if (parts.length > 0 && needle.length <= 400) {
    try {
      const re = new RegExp(parts.join('\\s+'));
      const m = re.exec(fullText);
      if (m) return { start: m.index, end: m.index + m[0].length };
    } catch {}
  }
  return null;
}

function wrapTextRangeAsStashMark(container, startAbs, endAbs, stashId, stashNum) {
  const textNodes = collectTextNodes(container);
  let pos = 0;
  const segments = [];
  for (const tn of textNodes) {
    const len = tn.nodeValue.length;
    const nodeStart = pos;
    const nodeEnd = pos + len;
    pos = nodeEnd;
    if (nodeEnd <= startAbs || nodeStart >= endAbs) continue;
    const localStart = Math.max(0, startAbs - nodeStart);
    const localEnd = Math.min(len, endAbs - nodeStart);
    if (localEnd > localStart) {
      segments.push({ node: tn, localStart, localEnd });
    }
  }

  let isFirst = true;
  for (const seg of segments) {
    let targetNode = seg.node;
    if (seg.localEnd < targetNode.nodeValue.length) targetNode.splitText(seg.localEnd);
    if (seg.localStart > 0) targetNode = targetNode.splitText(seg.localStart);
    if (!targetNode.nodeValue || !targetNode.parentNode) continue;

    const mark = document.createElement('mark');
    mark.className = isFirst ? 'stash-sel-mark stash-sel-head' : 'stash-sel-mark';
    mark.dataset.stashId = stashId;
    mark.dataset.stashNum = String(stashNum);
    mark.title = `待改 #${stashNum}（点击在右侧定位）`;
    targetNode.parentNode.insertBefore(mark, targetNode);
    mark.appendChild(targetNode);
    isFirst = false;
  }
}

function resolveStashContainer(item) {
  if (!docStage || !item) return null;
  const kind = state.activeDoc?.kind;
  if (state.viewMode === 'word' && kind === 'docx') {
    if (item.target?.kind === 'docx-p' && Number.isInteger(item.target.pIndex)) {
      const blockEl = docStage.querySelector(`.word-block[data-p-index="${item.target.pIndex}"]`);
      if (blockEl && !blockEl.classList.contains('editing')) return blockEl;
    }
    return null;
  }
  if (kind === 'srt' && state.mdSub !== 'source') {
    if (item.target?.kind === 'srt-cue' && Number.isInteger(item.target.cueIndex)) {
      const cueEl = docStage.querySelector(`.srt-cue[data-srt-cue-index="${item.target.cueIndex}"]`);
      if (cueEl && !cueEl.classList.contains('editing')) return cueEl.querySelector('.srt-cue-text');
    }
    return docStage.querySelector('.srt-list');
  }
  if (kind === 'text' && state.mdSub !== 'source') {
    if (item.location) {
      const blocks = docStage.querySelectorAll('.txt-doc [data-loc]');
      for (const b of blocks) {
        if (b.dataset.loc === item.location && !b.classList.contains('editing')) return b;
      }
    }
    return docStage.querySelector('.txt-doc');
  }
  if (state.mdSub === 'read') {
    if (item.location) {
      const blocks = docStage.querySelectorAll('.md-article [data-loc]');
      for (const b of blocks) {
        if (b.dataset.loc === item.location) return b;
      }
    }
    return docStage.querySelector('.md-article');
  }
  return null;
}

function renderStashMarksInDoc() {
  clearStashMarks();
  if (!docStage || !state.stash.length || !state.activeDoc) return;
  if (state.activeDoc.kind === 'pdf' || state.activeDoc.kind === 'html') return;
  if (state.mdSub === 'source') return;

  state.stash.forEach((item, idx) => {
    const container = resolveStashContainer(item);
    if (!container) return;
    const textNodes = collectTextNodes(container);
    if (!textNodes.length) return;
    const fullText = textNodes.map((n) => n.nodeValue).join('');
    const span = findBestTextSpan(fullText, item.text, Number.isInteger(item.charOffset) ? item.charOffset : -1);
    if (!span) return;
    wrapTextRangeAsStashMark(container, span.start, span.end, item.id, idx + 1);
  });
}

function focusStashCard(stashId) {
  if (!stashList || !stashId) return;
  const cards = stashList.querySelectorAll('.stash-item');
  for (const c of cards) {
    c.classList.remove('stash-focused');
    if (c.dataset.stashId === stashId) {
      c.classList.add('stash-focused');
      c.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      const input = c.querySelector('.text-input');
      if (input) input.focus({ preventScroll: true });
      setTimeout(() => c.classList.remove('stash-focused'), 1800);
    }
  }
}

function scrollToStashMark(stashId) {
  if (!docStage || !stashId) return;
  const marks = [...docStage.querySelectorAll('mark.stash-sel-mark')].filter((m) => m.dataset.stashId === stashId);
  if (!marks.length) return;
  marks[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
  clearTimeout(stashPulseTimer);
  docStage.querySelectorAll('mark.stash-sel-mark.stash-pulse').forEach((m) => m.classList.remove('stash-pulse'));
  marks.forEach((m) => m.classList.add('stash-pulse'));
  stashPulseTimer = setTimeout(() => {
    marks.forEach((m) => m.classList.remove('stash-pulse'));
  }, 1400);
}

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
    card.dataset.stashId = item.id;

    const head = document.createElement('div');
    head.className = 'stash-item-head';
    const meta = document.createElement('span');
    meta.textContent = `#${idx + 1} · ${item.location || state.activeDoc?.name || ''}`;
    meta.style.cursor = 'pointer';
    meta.title = '点击在正文中定位此划词';
    meta.onclick = () => scrollToStashMark(item.id);
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'link-btn';
    rm.textContent = '移除';
    rm.onclick = () => {
      state.stash.splice(idx, 1);
      renderStash();
      schedulePersistSessionState(true);
    };
    head.append(meta, rm);

    const quote = document.createElement('div');
    quote.className = 'stash-item-quote';
    quote.textContent = item.text;
    quote.title = '点击在正文中定位此划词';
    quote.onclick = () => scrollToStashMark(item.id);

    const noteInput = document.createElement('textarea');
    noteInput.className = 'text-input auto-grow-input';
    noteInput.rows = 1;
    noteInput.placeholder = '填写修改要求（可选）…';
    noteInput.value = item.note || '';
    noteInput.addEventListener('input', () => {
      item.note = noteInput.value;
      autoGrowNoteTextarea(noteInput, 120);
      schedulePersistSessionState(false);
    });

    card.append(head, quote, noteInput);
    if (item.lastError) {
      const errEl = document.createElement('div');
      errEl.className = 'stash-item-error';
      errEl.textContent = item.lastError;
      card.append(errEl);
    }
    stashList.append(card);
    autoGrowNoteTextarea(noteInput, 120);
  });

  if (n > 0) {
    requestAnimationFrame(() => {
      stashList.querySelectorAll('textarea.auto-grow-input').forEach((ta) => autoGrowNoteTextarea(ta, 120));
      autoGrowNoteTextarea(stashGlobalNote, 120);
      stashList.scrollTop = stashList.scrollHeight;
    });
  }
  renderStashMarksInDoc();
}

function buildBatchPrompt() {
  const docPath = state.activeDoc?.path || '当前文档';
  const kind = state.activeDoc?.kind;
  if (kind === 'pdf') {
    const lines = [`请结合 PDF 文档 \`${docPath}\` 中的以下 ${state.stash.length} 处摘录帮我解答或分析：\n`];
    state.stash.forEach((item, idx) => {
      lines.push(`${idx + 1}. 【${item.location || `摘录 #${idx + 1}`}】`);
      lines.push(item.text.split('\n').map((l) => `> ${l}`).join('\n'));
      if (item.note?.trim()) {
        lines.push(`问题/备注：${item.note.trim()}`);
      }
      lines.push('');
    });
    const globalNote = stashGlobalNote.value.trim();
    if (globalNote) {
      lines.push(`整体追问：${globalNote}`);
    }
    return lines.join('\n').trim();
  }
  const modeHint = kind === 'docx' && state.viewMode === 'word'
    ? '（请保留原 Word 排版，仅局部修改指定内容）'
    : kind === 'srt'
      ? '（请严守原 SRT 序号、时间码和换行格式，仅修改台词正文）'
      : kind === 'html'
        ? '（请保留 HTML 样式、脚本与标签结构，仅替换对应可见文本节点）'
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
    toast('已复制到剪贴板', 1700);
    return true;
  } catch {
    toast('无法写入输入框，请手动复制');
    return false;
  }
}

// Floating Selection Popover + Persistent Amber Highlighter Marks
function triggerPendingSelectionAiEdit(note) {
  if (!state.pendingSelection || isAiBusyForDoc(state.activeDoc?.path)) return;
  const sel = state.pendingSelection;
  hidePopover();
  window.getSelection()?.removeAllRanges();
  void runInlineAiEdits([{
    id: `single-${Date.now()}`,
    text: sel.text,
    location: sel.location,
    context: sel.context,
    target: sel.target,
    note: String(note || '').trim(),
    docPath: sel.docPath || state.activeDoc?.path || '',
    docHash: sel.docHash ?? state.activeDoc?.hash ?? null,
    docVersion: sel.docVersion ?? state.activeDoc?.version ?? null,
  }]);
}

function initChips() {
  selChips.replaceChildren();
  for (const label of QUICK_CHIPS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = label;
    chip.title = `点击直接按「${label}」原地修改`;
    chip.onclick = () => triggerPendingSelectionAiEdit(label);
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

let popoverAnchor = null;

function autoGrowNoteTextarea(ta, maxH = 180) {
  if (!ta) return;
  ta.style.height = 'auto';
  const cs = window.getComputedStyle(ta);
  const borderY = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
  const fullH = ta.scrollHeight + borderY;
  const nextH = Math.min(fullH, maxH);
  ta.style.height = `${nextH}px`;
  ta.style.overflowY = fullH > maxH ? 'auto' : 'hidden';
}

function getSelNoteMaxHeight() {
  const DEFAULT_MAX = 200;
  const MIN_MAX = 84;
  if (!popoverAnchor || selPopover.hidden) return DEFAULT_MAX;
  const chromeH = Math.max(88, selPopover.offsetHeight - selNoteInput.offsetHeight);
  if (popoverAnchor.placement === 'above') {
    const availAbove = Math.floor(popoverAnchor.topY - 10 - 54 - chromeH);
    if (availAbove >= MIN_MAX) return Math.min(DEFAULT_MAX, availAbove);
  } else {
    const availBelow = Math.floor(window.innerHeight - 10 - (popoverAnchor.bottomY + 10) - chromeH);
    if (availBelow >= MIN_MAX) return Math.min(DEFAULT_MAX, availBelow);
  }
  return Math.max(MIN_MAX, Math.min(DEFAULT_MAX, Math.floor(window.innerHeight - 54 - 20 - chromeH)));
}

function repositionSelectionPopover() {
  if (!popoverAnchor || selPopover.hidden) return;
  const popW = selPopover.offsetWidth || 380;
  const popH = selPopover.offsetHeight || 132;
  const left = Math.max(10, Math.min(window.innerWidth - popW - 10, popoverAnchor.cx - popW / 2));

  let top;
  if (popoverAnchor.placement === 'above') {
    // Keep bottom edge anchored right above the selected text so the popover expands upwards
    top = Math.max(54, popoverAnchor.topY - popH - 10);
  } else {
    top = Math.max(54, Math.min(window.innerHeight - popH - 10, popoverAnchor.bottomY + 10));
  }
  selPopover.style.left = `${left}px`;
  selPopover.style.top = `${top}px`;
}

function hidePopover() {
  clearSelectionMarks();
  selPopover.hidden = true;
  popoverAnchor = null;
  state.pendingSelection = null;
  selNoteInput.value = '';
  autoGrowNoteTextarea(selNoteInput, 200);
}

function showSelectionPopover(cx, topY, bottomY, selectionInfo, domRange = null) {
  if (domRange) applySelectionMarks(domRange);
  else clearSelectionMarks();
  state.pendingSelection = {
    ...selectionInfo,
    docPath: selectionInfo?.docPath || state.activeDoc?.path || '',
    docHash: selectionInfo?.docHash ?? state.activeDoc?.hash ?? null,
    docVersion: selectionInfo?.docVersion ?? state.activeDoc?.version ?? null,
  };
  selNoteInput.value = '';
  selPopover.hidden = false;
  autoGrowNoteTextarea(selNoteInput, 200);

  const popH = selPopover.offsetHeight || 136;
  const placement = (topY - popH - 10 >= 54) ? 'above' : 'below';
  popoverAnchor = { cx, topY, bottomY, placement };
  repositionSelectionPopover();
}

selNoteInput.addEventListener('input', () => {
  autoGrowNoteTextarea(selNoteInput, getSelNoteMaxHeight());
  repositionSelectionPopover();
});

selNoteInput.addEventListener('keydown', (e) => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    selForm.requestSubmit();
  }
});

window.addEventListener('resize', () => {
  if (!selPopover.hidden && popoverAnchor) {
    autoGrowNoteTextarea(selNoteInput, getSelNoteMaxHeight());
    repositionSelectionPopover();
  }
});

selCancelBtn.onclick = hidePopover;

selForm.onsubmit = (e) => {
  e.preventDefault();
  triggerPendingSelectionAiEdit(selNoteInput.value);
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
    charOffset: Number.isInteger(sel.charOffset) ? sel.charOffset : -1,
    docPath: sel.docPath || state.activeDoc?.path || '',
    docHash: sel.docHash ?? state.activeDoc?.hash ?? null,
    docVersion: sel.docVersion ?? state.activeDoc?.version ?? null,
    stale: false,
  });
  renderStash();
  schedulePersistSessionState(true);
  toast(`已标记 #${state.stash.length} 到右侧待改清单（共 ${state.stash.length} 处）`);
};

function computeRangeCharOffset(containerEl, range, rawSelectedStr) {
  if (!containerEl || !range) return -1;
  try {
    const pre = document.createRange();
    pre.selectNodeContents(containerEl);
    pre.setEnd(range.startContainer, range.startOffset);
    const leadingWs = rawSelectedStr ? rawSelectedStr.length - rawSelectedStr.trimStart().length : 0;
    return pre.toString().length + leadingWs;
  } catch {
    return -1;
  }
}

docStage.addEventListener('click', (e) => {
  const stashMark = e.target?.closest?.('mark.stash-sel-mark');
  if (!stashMark) return;
  const selText = window.getSelection()?.toString()?.trim();
  if (selText) return;
  const stashId = stashMark.dataset.stashId;
  if (stashId) focusStashCard(stashId);
});

function hidePdfPopover() {
  if (!pdfSelPopover) return;
  pdfSelPopover.hidden = true;
  state.pdfPendingSelection = null;
}

function showPdfSelectionPopover(cx, topY, bottomY, selectionInfo) {
  if (!pdfSelPopover) return;
  hidePopover();
  state.pdfPendingSelection = selectionInfo;
  pdfSelPopover.hidden = false;
  const popW = pdfSelPopover.offsetWidth || 340;
  const popH = pdfSelPopover.offsetHeight || 44;
  const left = Math.max(10, Math.min(window.innerWidth - popW - 10, cx - popW / 2));
  const top = (topY - popH - 10 >= 54)
    ? Math.max(54, topY - popH - 10)
    : Math.max(54, Math.min(window.innerHeight - popH - 10, bottomY + 10));
  pdfSelPopover.style.left = `${left}px`;
  pdfSelPopover.style.top = `${top}px`;
}

if (pdfSelCancel) {
  pdfSelCancel.onclick = () => {
    hidePdfPopover();
    window.getSelection()?.removeAllRanges();
  };
}
if (pdfSelCopy) {
  pdfSelCopy.onclick = async () => {
    const sel = state.pdfPendingSelection;
    if (!sel?.text) return;
    hidePdfPopover();
    window.getSelection()?.removeAllRanges();
    try {
      await navigator.clipboard.writeText(sel.text);
      toast('已复制 PDF 选中原文', 1700);
    } catch {
      toast('复制失败，请按 Cmd/Ctrl + C 手动复制');
    }
  };
}
if (pdfSelAsk) {
  pdfSelAsk.onclick = async () => {
    const sel = state.pdfPendingSelection;
    if (!sel?.text) return;
    hidePdfPopover();
    window.getSelection()?.removeAllRanges();
    const docPath = state.activeDoc?.path || state.activeDoc?.name || 'PDF 文档';
    const quoted = sel.text.split('\n').map((l) => `> ${l}`).join('\n');
    const draft = `请结合 \`${docPath}\`（${sel.location || 'PDF 摘录'}）的以下原文帮我解读或解答：\n${quoted}\n`;
    await insertIntoDraft(draft);
  };
}
if (pdfSelStash) {
  pdfSelStash.onclick = () => {
    const sel = state.pdfPendingSelection;
    if (!sel?.text) return;
    hidePdfPopover();
    window.getSelection()?.removeAllRanges();
    state.stash.push({
      id: `stash-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text: sel.text,
      location: sel.location || 'PDF 摘录',
      context: sel.text.slice(0, 400),
      target: { kind: 'pdf-excerpt', pageNum: sel.pageNum || 1 },
      note: '',
      charOffset: -1,
    });
    renderStash();
    schedulePersistSessionState(true);
    toast(`已收进摘录清单 #${state.stash.length}（共 ${state.stash.length} 条）`);
  };
}

if (txtStatsPill) {
  txtStatsPill.onclick = () => cycleSpokenWpm();
}
if (btnCopySrtText) {
  btnCopySrtText.onclick = async () => {
    if (!state.activeDoc || state.activeDoc.kind !== 'srt') return;
    const plain = extractSrtPlainText(state.mdDraft);
    if (!plain) {
      toast('当前字幕文件暂无可复制的台词正文');
      return;
    }
    try {
      await navigator.clipboard.writeText(plain);
      toast(`已复制全部纯台词（共 ${plain.split('\n').length} 条）`);
    } catch {
      toast('无法写入剪贴板，请切到「源码直编」手动复制');
    }
  };
}
if (btnPdfExtractMd) {
  btnPdfExtractMd.onclick = async () => {
    if (!state.activeDoc || state.activeDoc.kind !== 'pdf' || !activeViewerHandle?.extractFullMarkdown) return;
    const gen = loadGeneration;
    const targetDir = state.workingDir;
    const srcPath = state.activeDoc.path;
    const busyReqId = beginBusyRequest('pdfExtract', { docPath: srcPath });
    toast('正在逐页提取 PDF 全文…', 10000);
    try {
      const mdContent = await activeViewerHandle.extractFullMarkdown();
      if (gen !== loadGeneration || !isSameDir(state.workingDir, targetDir)) return;
      const base = srcPath.replace(/\.pdf$/i, '');
      const desiredPath = `${base}.md`;
      // Atomic exclusive create with automatic collision numbering (P1-7)
      const saveRes = await callStudio('studio_write', 'saveText', {
        workingDir: targetDir,
        path: desiredPath,
        content: mdContent,
        exclusive: true,
      });
      if (gen !== loadGeneration || !isSameDir(state.workingDir, targetDir)) return;
      const realPath = saveRes?.path || desiredPath;
      state.sessionPaths.add(realPath);
      markManualEdited(realPath);
      toast(`已提取存为 Markdown 草稿并切入编辑：${realPath.split('/').pop()}`);
      await loadDocuments(realPath);
    } catch (err) {
      if (gen === loadGeneration) {
        toast(`提取 PDF 失败：${err instanceof Error ? err.message : String(err)}`, 3600);
      }
    } finally {
      endBusyRequest('pdfExtract', busyReqId);
    }
  };
}

document.addEventListener('mouseup', (e) => {
  if (selPopover.contains(e.target) || docPopover.contains(e.target) || pdfSelPopover?.contains(e.target)) return;
  if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.target.isContentEditable || e.target.closest?.('.word-block.editing, .md-editable-block.editing, .txt-block.editing, .srt-cue.editing')) return;
  if (e.target.closest?.('.pdf-viewer-root, .html-preview-shell')) return;
  if (e.detail >= 2 && e.target.closest?.('.word-block, .md-editable-block, .txt-block, .srt-cue-text')) return;
  if (isActiveDocReadOnly()) {
    hidePopover();
    return;
  }
  const sel = window.getSelection();
  const rawTxt = sel?.toString() || '';
  const txt = rawTxt.trim();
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

  const pEl = el?.closest?.('[data-p-index]');
  const srtCueEl = el?.closest?.('[data-srt-cue-index]');
  const offsetContainer = (pEl && state.viewMode === 'word') ? pEl : locEl;
  const charOffset = computeRangeCharOffset(offsetContainer, range, rawTxt);

  // Count exact occurrence of txt before charOffset inside offsetContainer
  let intraOccurrence = 0;
  if (offsetContainer && charOffset >= 0) {
    const containerText = offsetContainer.textContent || '';
    const before = containerText.slice(0, charOffset);
    let from = 0;
    while (true) {
      const idx = before.indexOf(txt, from);
      if (idx < 0) break;
      intraOccurrence++;
      from = idx + 1;
    }
  }

  let target = { kind: 'md-read', charOffset, occurrence: intraOccurrence };
  if (pEl && state.viewMode === 'word') {
    target = {
      kind: 'docx-p',
      pIndex: Number(pEl.dataset.pIndex),
      ...(charOffset >= 0 ? { startOffset: charOffset, endOffset: charOffset + txt.length } : {}),
      occurrence: intraOccurrence,
    };
  } else if (srtCueEl && state.activeDoc?.kind === 'srt' && state.mdSub !== 'source') {
    target = {
      kind: 'srt-cue',
      cueIndex: Number(srtCueEl.dataset.srtCueIndex),
      ...(charOffset >= 0 ? { startOffset: charOffset, endOffset: charOffset + txt.length } : {}),
      occurrence: intraOccurrence,
    };
  } else if (state.activeDoc?.kind === 'text' && state.mdSub !== 'source') {
    const blockSrcStart = Number(locEl?.dataset?.srcStart);
    const eolLen = Number(locEl?.dataset?.eolLen) || 1;
    let exactStart = -1;
    let exactEnd = -1;
    if (Number.isInteger(blockSrcStart) && blockSrcStart >= 0 && charOffset >= 0) {
      const blockText = locEl.textContent || '';
      const lfBefore = (blockText.slice(0, charOffset).match(/\n/g) || []).length;
      const lfInside = (txt.match(/\n/g) || []).length;
      exactStart = blockSrcStart + charOffset + lfBefore * (eolLen - 1);
      exactEnd = exactStart + txt.length + lfInside * (eolLen - 1);
    }
    target = {
      kind: 'txt-read',
      charOffset,
      occurrence: intraOccurrence,
      ...(exactStart >= 0 ? { startOffset: exactStart, endOffset: exactEnd } : {}),
    };
  } else if (locEl && state.mdSub === 'read') {
    // Compute blockOccurrence & docOccurrence across rendered article blocks so repeated words never hit the first match
    const article = docStage.querySelector('.md-article');
    if (article) {
      const blocks = [...article.querySelectorAll('[data-loc]')];
      let blockOcc = 0;
      let docOcc = 0;
      for (const b of blocks) {
        if (b === locEl) break;
        const bt = (b.textContent || '').trim();
        if (bt === context) blockOcc++;
        docOcc += findAllSubstrPositions(b.textContent || '', txt).length;
      }
      target = {
        kind: 'md-read',
        charOffset,
        occurrence: intraOccurrence,
        blockOccurrence: blockOcc,
        docOccurrence: docOcc + intraOccurrence,
      };
    }
  }

  showSelectionPopover(rect.left + rect.width / 2, rect.top, rect.bottom, {
    text: txt,
    location: loc,
    context,
    target,
    charOffset,
  }, range);
  sel.removeAllRanges();
});

document.addEventListener('mousedown', (e) => {
  if (!selPopover.contains(e.target)) hidePopover();
  if (pdfSelPopover && !pdfSelPopover.contains(e.target)) hidePdfPopover();
  if (!docPopover.hidden && !docPopover.contains(e.target) && !docPickerBtn.contains(e.target)) {
    closeDocPopover();
  }
});

// Mode & Engine switchers
optWord.onclick = () => {
  const kind = state.activeDoc?.kind;
  if (kind === 'text' || kind === 'srt' || kind === 'html') {
    state.mdSub = 'read';
    renderActiveDocument();
    schedulePersistSessionState(true);
    return;
  }
  if (kind !== 'docx') {
    toast('当前是 Markdown 文档；切到 .docx 文件即可使用 Word 排版');
    return;
  }
  state.viewMode = 'word';
  renderActiveDocument();
  schedulePersistSessionState(true);
};
optMd.onclick = () => {
  const kind = state.activeDoc?.kind;
  if (kind === 'text' || kind === 'srt' || kind === 'html') {
    state.mdSub = 'source';
    renderActiveDocument();
    schedulePersistSessionState(true);
    return;
  }
  state.viewMode = 'md';
  renderActiveDocument();
  schedulePersistSessionState(true);
};
subMdRead.onclick = () => {
  state.mdSub = 'read';
  renderActiveDocument();
  schedulePersistSessionState(true);
};
subMdSource.onclick = () => {
  state.mdSub = 'source';
  renderActiveDocument();
  schedulePersistSessionState(true);
};
function setIncludeSessionContext(enabled, silent = false) {
  const next = enabled ? 'session' : 'fast';
  state.aiEngine = next;
  saveEngine(next);
  syncEngineRail();
  if (!silent) {
    const isEn = String(state.locale || '').toLowerCase().startsWith('en');
    toast(enabled
      ? (isEn ? 'Recent chat context enabled for AI rewrite' : '已开启：AI 修改时附带近期对话上下文')
      : (isEn ? 'Local snippet only (chat history excluded)' : '已切换：仅发送选中片段与上下文（不含近期对话）'));
  }
}
engSession.onclick = () => setIncludeSessionContext(true);
engFast.onclick = () => setIncludeSessionContext(false);
if (selCtxCheckbox) {
  selCtxCheckbox.onchange = () => setIncludeSessionContext(Boolean(selCtxCheckbox.checked), true);
}
if (stashCtxCheckbox) {
  stashCtxCheckbox.onchange = () => setIncludeSessionContext(Boolean(stashCtxCheckbox.checked), true);
}

// Stash interactions
stashGlobalNote.addEventListener('input', () => {
  autoGrowNoteTextarea(stashGlobalNote, 120);
  schedulePersistSessionState(false);
});
docScroll.addEventListener('scroll', () => {
  if (state.activeDoc && !state.isRestoring) {
    schedulePersistSessionState(false);
  }
}, { passive: true });
btnStashClear.onclick = () => {
  state.stash = [];
  stashGlobalNote.value = '';
  autoGrowNoteTextarea(stashGlobalNote, 120);
  renderStash();
  schedulePersistSessionState(true);
};
btnStashDraft.onclick = async () => {
  if (!state.stash.length) return;
  const gen = loadGeneration;
  const ok = await insertIntoDraft(buildBatchPrompt());
  if (ok && gen === loadGeneration) {
    state.stash = [];
    stashGlobalNote.value = '';
    autoGrowNoteTextarea(stashGlobalNote, 120);
    renderStash();
    schedulePersistSessionState(true);
  }
};
btnStashSendAll.onclick = async () => {
  if (!state.stash.length || isAiBusyForDoc(state.activeDoc?.path) || isActiveDocReadOnly()) return;
  const gen = loadGeneration;
  const targetPath = state.activeDoc?.path;
  const entries = state.stash.map((s) => ({ ...s }));
  const globalNote = stashGlobalNote.value.trim();
  const res = await runInlineAiEdits(entries, globalNote);
  if (gen !== loadGeneration || state.activeDoc?.path !== targetPath) return;

  // P1-9: ONLY deduct entries confirmed written to disk (appliedIds);
  // keep unmatched, failed, and any newly stashed items added while AI was running!
  deductConfirmedStashIds(res?.appliedIds, res?.reasonMap);
};

// Save & real-time local auto-sync handlers
let autoSaveTimer = null;
let pendingAutoSaveOpts = null;

function canAutoSaveActiveDoc() {
  if (!state.activeDoc || !state.workingDir || isActiveDocReadOnly()) return false;
  if (state.activeDoc.kind === 'docx' && state.viewMode === 'word') {
    return state.docxParagraphEdits.size > 0 || state.docxTableEdits.size > 0;
  }
  if (EDITABLE_TEXT_KINDS.has(state.activeDoc.kind)) {
    return Boolean(state.mdDirty);
  }
  return false;
}

function clearAutoSaveTimer() {
  clearTimeout(autoSaveTimer);
  autoSaveTimer = null;
}

function scheduleAutoSave(delayMs = 800, opts = {}) {
  clearAutoSaveTimer();
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null;
    if (canAutoSaveActiveDoc()) {
      void saveCurrent({ auto: true, ...opts });
    }
  }, delayMs);
}

function flushAutoSave(opts = {}) {
  clearAutoSaveTimer();
  if (canAutoSaveActiveDoc()) {
    void saveCurrent({ auto: true, ...opts });
  }
}

function syncListedDocMeta(docPath, mtimeMs, size) {
  const entry = state.docs.find((d) => d.path === docPath);
  if (!entry) return;
  let changed = false;
  if (mtimeMs && entry.mtimeMs !== mtimeMs) {
    entry.mtimeMs = mtimeMs;
    changed = true;
  }
  if (typeof size === 'number' && Number.isFinite(size)) {
    entry.size = size;
  }
  if (changed) {
    state.docs.sort((a, b) => (b.mtimeMs !== a.mtimeMs ? b.mtimeMs - a.mtimeMs : a.name.localeCompare(b.name)));
  }
}

async function saveCurrent(opts = {}) {
  const auto = Boolean(opts.auto);
  const skipReload = Boolean(opts.skipReload);
  if (!state.activeDoc) return false;
  if (isActiveDocReadOnly()) {
    if (!auto) toast('当前文档处于只读保护状态，禁止写入覆盖原件', 3400);
    return false;
  }
  syncOpenInlineEditorIntoState();
  if (!isDirty()) return true;
  if (isSavingDoc(state.activeDoc.path)) {
    pendingAutoSaveOpts = { auto, skipReload };
    return false;
  }

  clearAutoSaveTimer();
  const gen = loadGeneration;
  const targetDir = state.workingDir;
  const targetPath = state.activeDoc.path;
  const writeGuard = {
    ...getWriteGuardPayload(),
    ...(opts.expectedVersion ? { expectedVersion: opts.expectedVersion } : {}),
    ...(opts.expectedHash ? { expectedHash: opts.expectedHash } : {}),
    ...(opts.readToken !== undefined && opts.readToken !== null ? { readToken: opts.readToken } : {}),
  };
  const isStale = () =>
    gen !== loadGeneration ||
    state.workingDir !== targetDir ||
    state.activeDoc?.path !== targetPath;

  const busyReqId = beginBusyRequest('save', { docPath: targetPath });
  try {
    // Conflict guard for automatic saves: check disk hash/version first
    if (auto && (state.activeDoc.hash || state.activeDoc.mtimeMs)) {
      try {
        const diskStat = await callStudio('studio_read', 'stat', {
          workingDir: targetDir,
          path: targetPath,
        });
        if (isStale()) return false;
        const diskChanged = Boolean(
          (diskStat?.hash && state.activeDoc.hash && diskStat.hash !== state.activeDoc.hash) ||
          (!diskStat?.hash && diskStat?.mtimeMs && state.activeDoc.mtimeMs && Math.abs(diskStat.mtimeMs - state.activeDoc.mtimeMs) > 500) ||
          (typeof diskStat?.size === 'number' && typeof state.activeDoc.size === 'number' && diskStat.size !== state.activeDoc.size)
        );
        if (diskChanged) {
          toast('检测到本地文件已被外部修改，已暂停自动覆盖；请点「保存」对比版本或采用外部新稿', 4800);
          return false;
        }
      } catch {
        // Proceed to backend lock-checked version guard if stat transiently fails
      }
    }

    if (state.activeDoc.kind === 'docx' && state.viewMode === 'word') {
      const pEdits = [...state.docxParagraphEdits.values()];
      const tEdits = [...state.docxTableEdits.values()];
      const res = await callStudio('studio_write', 'saveDocx', {
        workingDir: targetDir,
        path: targetPath,
        paragraphEdits: pEdits,
        tableEdits: tEdits,
        ...writeGuard,
      });
      if (isStale()) return false;

      if (res?.conflict) {
        state.pendingConflict = {
          docPath: targetPath,
          kind: 'docx',
          source: 'save',
          diskVersion: res.diskVersion || null,
          diskHash: res.diskHash || null,
          diskContent: typeof res.diskContent === 'string' ? res.diskContent : '',
          localContent: buildDocxSuggestedPreview(state.activeDoc.doc, pEdits, tEdits),
          message: res.message || 'Word 文档已被外部修改，已阻止静默覆盖。',
        };
        renderActiveDocument();
        toast('Word 文档存在外部修改冲突，已阻止覆盖并保留双方版本对比', 4600);
        return false;
      }

      // Keep in-memory table/paragraph baselines aligned when skipping full DOM reload (e.g. live editing)
      if (state.activeDoc.doc?.blocks) {
        for (const pe of pEdits) {
          const blk = state.activeDoc.doc.blocks.find((b) => b.kind === 'paragraph' && b.pIndex === pe.pIndex);
          if (blk) blk.text = pe.text;
        }
        for (const te of tEdits) {
          const tbl = state.activeDoc.doc.blocks.find((b) => b.kind === 'table' && b.tIndex === te.tIndex);
          if (tbl?.rows?.[te.rowIndex]?.[te.colIndex]) {
            tbl.rows[te.rowIndex][te.colIndex].text = te.text;
          }
        }
      }

      // Only remove edits that were actually flushed (preserve any keystrokes typed while saving)
      for (const pe of pEdits) {
        const cur = state.docxParagraphEdits.get(pe.pIndex);
        if (cur && cur.text === pe.text) {
          state.docxParagraphEdits.delete(pe.pIndex);
          const blkEl = docStage?.querySelector?.(`.word-block[data-p-index="${pe.pIndex}"]`);
          if (blkEl) blkEl.classList.remove('dirty');
        }
      }
      for (const te of tEdits) {
        const key = `${te.tIndex}:${te.rowIndex}:${te.colIndex}`;
        const cur = state.docxTableEdits.get(key);
        if (cur && cur.text === te.text) {
          state.docxTableEdits.delete(key);
          const tdEl = docStage?.querySelector?.(
            `td[data-t-index="${te.tIndex}"][data-row-index="${te.rowIndex}"][data-col-index="${te.colIndex}"]`
          );
          if (tdEl) tdEl.classList.remove('dirty');
        }
      }

      state.pendingConflict = null;
      applySavedVersionToActiveDoc(res, targetPath);
      syncListedDocMeta(targetPath, res?.mtimeMs, res?.bytes);
      state.canUndoDisk = Boolean(res.canUndo);
      markManualEdited(targetPath);
      updateTopActions();
      toast(auto ? '已自动同步到本地 Word' : 'Word 文档已保存（原排版已保留）', 1700);

      const editingNow =
        hasActiveInlineParagraphEditor() ||
        (skipReload && document.activeElement?.classList?.contains('cell-input'));
      if (!editingNow && pEdits.length > 0) {
        await openDocument(targetPath, 'word', docScroll.scrollTop, gen, { isReloadAfterMutation: true });
      }
      if (!isStale()) {
        saveSessionViewCache();
        schedulePersistSessionState(true);
      }
      return true;
    }

    if (EDITABLE_TEXT_KINDS.has(state.activeDoc.kind)) {
      const contentToSave = state.mdDraft;
      const res = await callStudio('studio_write', 'saveText', {
        workingDir: targetDir,
        path: targetPath,
        content: contentToSave,
        ...writeGuard,
      });
      if (isStale()) return false;

      if (res?.conflict) {
        state.pendingConflict = {
          docPath: targetPath,
          kind: state.activeDoc.kind,
          source: 'save',
          diskVersion: res.diskVersion || null,
          diskHash: res.diskHash || null,
          diskReadToken: res.diskReadToken ?? null,
          diskContent: typeof res.diskContent === 'string' ? res.diskContent : null,
          localContent: contentToSave,
          message: res.message || '检测到外部新稿冲突，已阻止覆盖。请对比双方内容后选择处理方式。',
        };
        renderActiveDocument();
        toast('检测到外部修改冲突，已保留双方版本供对比选择', 4800);
        return false;
      }

      state.pendingConflict = null;
      if (state.mdDraft === contentToSave) {
        state.mdDirty = false;
      }
      state.activeDoc.content = contentToSave;
      applySavedVersionToActiveDoc(res, targetPath);
      bindTopMdUndoVersion(res?.version, res?.hash);
      syncListedDocMeta(targetPath, res?.mtimeMs, res?.bytes);
      state.canUndoDisk = Boolean(res?.canUndo);
      markManualEdited(targetPath);
      updateTopActions();
      saveSessionViewCache();
      schedulePersistSessionState(true);
      const kindNames = { markdown: 'MD', text: 'TXT', srt: 'SRT 字幕', html: 'HTML' };
      const kn = kindNames[state.activeDoc.kind] || '文档';
      toast(auto ? `已自动同步到本地 ${kn}` : `${kn}已保存`, 1700);
      return true;
    }
    return false;
  } catch (err) {
    if (!isStale()) toast(err instanceof Error ? err.message : String(err), 4200);
    return false;
  } finally {
    endBusyRequest('save', busyReqId);
    if (pendingAutoSaveOpts && !isStale() && canAutoSaveActiveDoc()) {
      const nextOpts = pendingAutoSaveOpts;
      pendingAutoSaveOpts = null;
      void saveCurrent(nextOpts);
    } else {
      pendingAutoSaveOpts = null;
    }
  }
}

btnSave.onclick = () => { void saveCurrent({ auto: false }); };
btnSaveMd.onclick = async () => {
  if (!state.activeDoc || !state.workingDir) return;
  const gen = loadGeneration;
  const targetDir = state.workingDir;
  const srcPath = state.activeDoc.path;
  const base = srcPath.replace(/\.docx$/i, '');
  const desiredPath = `${base}.md`;
  const busyReqId = beginBusyRequest('exportMd', { docPath: srcPath });
  try {
    // Atomic exclusive export with automatic collision numbering (P1-7)
    const saveRes = await callStudio('studio_write', 'saveText', {
      workingDir: targetDir,
      path: desiredPath,
      content: state.mdDraft,
      exclusive: true,
    });
    if (gen !== loadGeneration || !isSameDir(state.workingDir, targetDir)) return;
    const realPath = saveRes?.path || desiredPath;
    state.mdDirty = false;
    state.sessionPaths.add(realPath);
    markManualEdited(realPath);
    captureActiveDocState();
    updateTopActions();
    toast(saveRes?.renamed ? `同名文件已存在，已自动另存为：${realPath}` : `已保存 Markdown：${realPath}`);
    await loadDocuments(realPath);
  } catch (err) {
    if (gen === loadGeneration) toast(err instanceof Error ? err.message : String(err));
  } finally {
    endBusyRequest('exportMd', busyReqId);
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
    syncOpenInlineEditorIntoState();
    if (isDirty()) {
      e.preventDefault();
      void saveCurrent();
    }
  }
});

async function triggerLocalOpen(mode = 'open') {
  if (!state.activeDoc || !state.workingDir) return;
  const gen = loadGeneration;
  const docPath = state.activeDoc.path;
  const docName = state.activeDoc.name;
  const resolvedMode = mode === 'reveal' ? 'reveal' : 'open';
  const busyReqId = beginBusyRequest('localOpen', { mode: resolvedMode, docPath });
  try {
    // Ensure any pending inline edits are flushed to disk before opening or revealing locally
    if (canAutoSaveActiveDoc()) {
      await saveCurrent({ auto: true });
      if (gen !== loadGeneration || !state.activeDoc) return;
    }
    await callStudio('studio_read', 'openLocal', {
      workingDir: state.workingDir,
      path: docPath,
      mode: resolvedMode,
    });
    if (gen !== loadGeneration) return;
    if (resolvedMode === 'reveal') {
      toast(`已在文件夹中打开并定位：${docName}`);
    } else if (isDirty()) {
      toast(`已用本地应用打开：${docName}（注意：侧栏还有未保存改动）`, 3600);
    } else {
      toast(`已用本地应用打开：${docName}（后续本地保存会自动同步）`, 3000);
    }
  } catch (err) {
    if (gen === loadGeneration) toast(err instanceof Error ? err.message : String(err), 3400);
  } finally {
    endBusyRequest('localOpen', busyReqId);
  }
}

btnOpenLocal.onclick = (e) => {
  void triggerLocalOpen(e.altKey ? 'reveal' : 'open');
};

if (btnRevealLocal) {
  btnRevealLocal.onclick = () => {
    void triggerLocalOpen('reveal');
  };
}

let loadGeneration = 0;

function clearActiveDocumentState() {
  clearAutoSaveTimer();
  pendingAutoSaveOpts = null;
  disposeActiveViewerHandle();
  hidePopover();
  hidePdfPopover();
  closeDocPopover();
  window.getSelection()?.removeAllRanges();
  docStage?.classList?.remove('wide-stage');
  state.activeDoc = null;
  state.pendingConflict = null;
  state.viewMode = 'word';
  state.mdSub = 'read';
  state.docxParagraphEdits.clear();
  state.docxTableEdits.clear();
  state.mdDraft = '';
  state.mdDirty = false;
  state.mdUndoStack = [];
  state.canUndoDisk = false;
  state.stash = [];
  state.flashPIndices.clear();
  if (stashGlobalNote) {
    stashGlobalNote.value = '';
    autoGrowNoteTextarea(stashGlobalNote, 120);
  }
  if (docScroll) docScroll.scrollTop = 0;
  renderStash();
  syncTriggerHeader();
  syncModeRail();
  updateTopActions();
  syncBusyUi();
}

function resetSessionState() {
  clearTimeout(persistTimer);
  persistTimer = null;
  clearPluginEngineColdPause();
  loadGeneration++;
  docListRefreshGen++;
  lastAutoSyncAt = 0;
  state.isRestoring = false;
  clearToast();
  state.docs = [];
  updateDocTabCountBadge(0);
  state.simEdges = [];
  state.externalRoots = [];
  state.activeFolder = null;
  state.manualEdits.clear();
  state.promotedLatest.clear();
  state.splitGroups.clear();
  state.expandedFamilies.clear();
  state.showArchivedDocs = false;
  state.activeLatestPeer = null;
  if (btnGotoLatest) btnGotoLatest.hidden = true;
  if (btnSetLatest) btnSetLatest.hidden = true;
  state.sessionPaths.clear();
  state.docStates.clear();
  state.docFilter = 'all';
  state.docQuery = '';
  if (docSearch) docSearch.value = '';
  state.showRepoDocs = false;
  state.requestedPath = null;
  state.lastConsumedInputPath = null;
  clearActiveDocumentState();
  docListEl.replaceChildren();
  docRepoFooter.hidden = true;
  docStage.replaceChildren();
}

function renderNoSessionDocEmpty() {
  renderEmpty(
    '当前对话暂无文档',
    '对话中生成或复制到目标文件夹的文档会自动出现在这里；也可以直接把文档拖进来，或点下方关联文件夹开始修改。',
    {
      label: '+ 关联文件夹',
      onClick: () => {
        if (btnAddFolder) btnAddFolder.click();
      },
    }
  );
}

let lastAutoSyncAt = 0;
async function syncActiveDocIfChanged(opts = {}) {
  const force = Boolean(opts.force);
  const now = Date.now();
  if (isColdPausedForCurrentSession()) {
    if (!force || now - lastColdProbeAt < 8000) return;
    lastColdProbeAt = now;
  }
  // Coalesce back-to-back focus + visibilitychange events (450ms) and regular polling (1500ms)
  if (now - lastAutoSyncAt < (force ? 450 : 1500)) return;
  if (busyRequests.sync.size > 0 || !state.workingDir || isAiBusyForDoc(state.activeDoc?.path) || state.isRestoring || isSavingDoc(state.activeDoc?.path)) return;
  if (hasActiveInlineParagraphEditor()) return;
  const syncReqId = beginBusyRequest('sync');
  try {
    // Even while viewing Workflow tab, keep polling pending fileOpener handoffs so clicking a doc switches to Docs seamlessly.
    if (state.studioTab === 'flow') {
      lastAutoSyncAt = now;
      const gen = loadGeneration;
      try {
        const pollRes = await callStudio('studio_read', 'pollOpenFile', {
          workingDir: state.workingDir,
          ...(state.sessionId ? { sessionId: state.sessionId } : {}),
        }).catch(() => null);
        if (gen !== loadGeneration) return;
        if (pollRes?.foregroundSession) handleForegroundSessionSignal(pollRes.foregroundSession);
        if (pollRes?.pendingOpenFile?.path && gen === loadGeneration) {
          const nextPath = pollRes.pendingOpenFile.path;
          state.sessionPaths.add(nextPath);
          setStudioTab('doc', { skipAutoLoad: true });
          await refreshDocListOnly();
          await openDocument(nextPath, null, null, gen);
        }
      } catch {}
      return;
    }
    if (!state.activeDoc) {
      lastAutoSyncAt = now;
      const gen = loadGeneration;
      const reqDir = state.workingDir;
      const reqSession = state.sessionId;
      try {
        const pollRes = await callStudio('studio_read', 'pollOpenFile', {
          workingDir: reqDir,
          ...(reqSession ? { sessionId: reqSession } : {}),
        }).catch(() => null);
        if (gen !== loadGeneration) return;
        if (pollRes?.foregroundSession && handleForegroundSessionSignal(pollRes.foregroundSession)) return;
        if (pollRes?.pendingOpenFile?.path && gen === loadGeneration) {
          state.sessionPaths.add(pollRes.pendingOpenFile.path);
          setStudioTab('doc', { skipAutoLoad: true });
          await refreshDocListOnly();
          await openDocument(pollRes.pendingOpenFile.path, null, null, gen);
          return;
        }
        const [res, savedSnap] = await Promise.all([
          callStudio('studio_read', 'listDocs', {
            workingDir: reqDir,
            ...(reqSession ? { sessionId: reqSession } : {}),
            sessionPaths: [...state.sessionPaths],
          }),
          fetchSavedSessionSnapshot(getSessionKey(reqSession, reqDir), reqDir),
        ]);
        if (gen !== loadGeneration || !isSameDir(reqDir, state.workingDir) || (reqSession && !isSameSession(reqSession, state.sessionId))) return;
        if (savedSnap) mergeSavedSessionSnapshot(savedSnap);
        state.docs = Array.isArray(res.docs) ? res.docs : [];
        state.simEdges = Array.isArray(res.simEdges) ? res.simEdges : [];
        state.externalRoots = Array.isArray(res.externalRoots) ? res.externalRoots : [];
        const targetDoc =
          (savedSnap?.activeDocPath && state.docs.find((d) => d.path === savedSnap.activeDocPath)) ||
          pickDefaultDoc(state.docs);
        if (targetDoc) {
          await openDocument(targetDoc.path, null, null, gen);
        } else {
          syncTriggerHeader();
          if (!docStage.querySelector('.empty-card')) {
            renderNoSessionDocEmpty();
          }
        }
      } catch {
        // Ignore transient list errors
      }
      return;
    }
    lastAutoSyncAt = now;
    const gen = loadGeneration;
    const activePath = state.activeDoc.path;
    try {
      const st = await callStudio('studio_read', 'stat', {
        workingDir: state.workingDir,
        path: activePath,
      });
      if (gen !== loadGeneration) return;
      if (st?.foregroundSession && handleForegroundSessionSignal(st.foregroundSession)) return;
      if (gen !== loadGeneration || state.activeDoc?.path !== activePath) return;
      if (st?.pendingOpenFile?.path) {
        const nextOpenPath = st.pendingOpenFile.path;
        state.sessionPaths.add(nextOpenPath);
        setStudioTab('doc', { skipAutoLoad: true });
        await refreshDocListOnly();
        if (gen !== loadGeneration) return;
        if (nextOpenPath !== activePath) {
          await openDocument(nextOpenPath);
        }
        return;
      }
      if (isDirty() || isSavingDoc(activePath) || hasActiveInlineParagraphEditor()) return;
      const hashChanged = Boolean(st?.hash && state.activeDoc.hash && st.hash !== state.activeDoc.hash);
      const mtimeChanged = Boolean(
        st?.mtimeMs && state.activeDoc.mtimeMs && Math.abs(st.mtimeMs - state.activeDoc.mtimeMs) > 50
      );
      const sizeChanged = Boolean(
        typeof st?.size === 'number' && typeof state.activeDoc.size === 'number' && st.size !== state.activeDoc.size
      );
      if (hashChanged || mtimeChanged || sizeChanged) {
        syncListedDocMeta(activePath, st.mtimeMs, st.size);
        await openDocument(activePath, state.viewMode, docScroll.scrollTop, gen, {
          isExternalSync: true,
          preserveMdSub: true,
        });
        if (gen === loadGeneration && state.activeDoc?.path === activePath) {
          toast('已同步本地最新修改', 2200);
        }
      }
    } catch {
      // Ignore transient stat errors
    }
  } finally {
    endBusyRequest('sync', syncReqId);
  }
}

let lastBackgroundListSyncAt = 0;
const liveSyncTimer = setInterval(() => {
  if (document.visibilityState === 'visible') {
    if (isColdPausedForCurrentSession()) return;
    void syncActiveDocIfChanged();
    const now = Date.now();
    // Avoid periodic background listDocs spikes while document picker is closed (picker refreshes immediately on open)
    const listInterval = docPopover.hidden ? 20_000 : 6000;
    if (state.workingDir && !state.isRestoring && now - lastBackgroundListSyncAt >= listInterval) {
      lastBackgroundListSyncAt = now;
      void refreshDocListOnly();
    }
  }
}, 2000);

window.addEventListener('focus', () => { void syncActiveDocIfChanged({ force: true }); });
window.addEventListener('blur', () => {
  flushAutoSave({ skipReload: true });
  saveSessionViewCache();
  flushPersistSessionState();
});
window.addEventListener('pagehide', () => {
  flushAutoSave({ skipReload: true });
  saveSessionViewCache();
  flushPersistSessionState();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    flushAutoSave({ skipReload: true });
    saveSessionViewCache();
    flushPersistSessionState();
  } else if (document.visibilityState === 'visible') {
    void syncActiveDocIfChanged({ force: true });
  }
});

function mergeSavedSessionSnapshot(savedSnap) {
  if (!savedSnap || typeof savedSnap !== 'object') return;
  if (Array.isArray(savedSnap.sessionPaths)) {
    for (const p of savedSnap.sessionPaths) {
      if (typeof p === 'string' && p.trim()) state.sessionPaths.add(p.trim());
    }
  }
  if (savedSnap.activeDocPath) {
    state.sessionPaths.add(savedSnap.activeDocPath);
  }
  if (typeof savedSnap.docFilter === 'string' && savedSnap.docFilter.trim() && savedSnap.docFilter !== 'session') {
    state.docFilter = savedSnap.docFilter.trim();
  }
  if (typeof savedSnap.showRepoDocs === 'boolean') {
    state.showRepoDocs = savedSnap.showRepoDocs;
  }
  if (savedSnap.manualEdits && typeof savedSnap.manualEdits === 'object') {
    for (const [docPath, ts] of Object.entries(savedSnap.manualEdits)) {
      const n = Number(ts);
      if (docPath && Number.isFinite(n) && n > (state.manualEdits.get(docPath) || 0)) {
        state.manualEdits.set(docPath, n);
      }
    }
  }
  if (savedSnap.promotedLatest && typeof savedSnap.promotedLatest === 'object') {
    for (const [docPath, ts] of Object.entries(savedSnap.promotedLatest)) {
      const n = Number(ts);
      if (docPath && Number.isFinite(n) && n > (state.promotedLatest.get(docPath) || 0)) {
        state.promotedLatest.set(docPath, n);
      }
    }
  }
  if (savedSnap.consumedInputPath && !state.lastConsumedInputPath) {
    state.lastConsumedInputPath = savedSnap.consumedInputPath;
  }
  if (savedSnap.docs && typeof savedSnap.docs === 'object') {
    for (const [docPath, docSnap] of Object.entries(savedSnap.docs)) {
      if (!docPath || !docSnap || typeof docSnap !== 'object') continue;
      const existing = state.docStates.get(docPath);
      if (!existing || (docSnap.updatedAt || 0) >= (existing.updatedAt || 0)) {
        state.docStates.set(docPath, docSnap);
      }
    }
  }
}

// Document loading
async function openDocument(relPath, preserveMode = null, restoreScrollTop = null, expectedGen = null, opts = {}) {
  if (!state.workingDir || !relPath) return;
  const gen = expectedGen ?? ++loadGeneration;
  const reqDir = state.workingDir;
  const switchingDoc = state.activeDoc?.path !== relPath;
  const isReloadAfterMutation = Boolean(opts.isReloadAfterMutation);
  const isExternalSync = Boolean(opts.isExternalSync);
  const preserveMdSub = Boolean(opts.preserveMdSub);
  const prevMdSub = state.mdSub;

  if (switchingDoc && state.activeDoc) {
    captureActiveDocState();
  }

  let loadingTimer = null;
  if (switchingDoc) {
    hidePopover();
    // Avoid flashing a 1-frame "正在打开文档…" card for fast local disk loads (< 260ms)
    if (!opts.silentSwap) {
      loadingTimer = setTimeout(() => {
        if (gen !== loadGeneration) return;
        docStage.replaceChildren();
        const loading = document.createElement('div');
        loading.className = 'paper empty-card';
        loading.textContent = '正在打开文档…';
        docStage.append(loading);
      }, 260);
    }
  }

  try {
    const file = await callStudio('studio_read', 'open', {
      workingDir: reqDir,
      path: relPath,
    });
    clearTimeout(loadingTimer);
    loadingTimer = null;
    if (gen !== loadGeneration || !isSameDir(reqDir, state.workingDir)) return;

    state.activeDoc = file;
    if (switchingDoc || isExternalSync) {
      state.pendingConflict = null;
    }
    if (isExternalSync) {
      // P1-8 & P1-2: Invalidate stale client-side undo chain & mark stale stash selections when external changes arrive
      state.mdUndoStack = [];
      markStaleStashEntriesForActiveDoc(file);
    }
    state.sessionPaths.add(file.path);
    const listedEntry = state.docs.find((d) => d.path === file.path);
    if (listedEntry && file.mtimeMs && listedEntry.mtimeMs !== file.mtimeMs) {
      listedEntry.mtimeMs = file.mtimeMs;
      state.docs.sort((a, b) => (b.mtimeMs !== a.mtimeMs ? b.mtimeMs - a.mtimeMs : a.name.localeCompare(b.name)));
    }
    state.docxParagraphEdits.clear();
    state.docxTableEdits.clear();
    state.mdDirty = false;
    state.canUndoDisk = Boolean(file.canUndo);

    if (file.kind === 'docx') {
      state.mdDraft = file.doc?.markdown || '';
      state.viewMode = preserveMode || 'word';
    } else if (file.kind === 'pdf') {
      state.mdDraft = '';
      state.viewMode = 'pdf';
    } else if (file.kind === 'text' || file.kind === 'srt' || file.kind === 'html') {
      state.mdDraft = file.content || '';
      state.viewMode = file.kind === 'text' ? 'txt' : file.kind;
    } else {
      state.mdDraft = file.content || '';
      state.viewMode = 'md';
      if (!mdEngineMod) await ensureMdEngine();
    }
    state.mdSub = (!switchingDoc && preserveMdSub) ? prevMdSub : 'read';

    let finalScroll = typeof restoreScrollTop === 'number' && Number.isFinite(restoreScrollTop)
      ? Math.max(0, restoreScrollTop)
      : 0;
    let restoredUnsavedOverChangedDisk = false;

    if (!isReloadAfterMutation && !isExternalSync) {
      const cached = state.docStates.get(file.path) || null;
      if (switchingDoc) {
        state.mdUndoStack = [];
        state.stash = [];
        if (stashGlobalNote) {
          stashGlobalNote.value = '';
          autoGrowNoteTextarea(stashGlobalNote, 120);
        }
      }

      if (cached) {
        if (Array.isArray(cached.stash)) {
          state.stash = cached.stash.map((s) => ({ ...s }));
        }
        if (stashGlobalNote && typeof cached.stashGlobalNote === 'string') {
          stashGlobalNote.value = cached.stashGlobalNote;
          autoGrowNoteTextarea(stashGlobalNote, 120);
        }
        if (file.kind === 'docx' && !preserveMode && (cached.viewMode === 'word' || cached.viewMode === 'md')) {
          state.viewMode = cached.viewMode;
        }
        if (cached.mdSub === 'read' || cached.mdSub === 'source') {
          state.mdSub = cached.mdSub;
        }
        if (restoreScrollTop === null || restoreScrollTop === undefined) {
          finalScroll = Number.isFinite(Number(cached.scrollTop)) ? Math.max(0, Number(cached.scrollTop)) : 0;
        }

        const diskChanged = Boolean(
          cached.baseMtimeMs &&
          file.mtimeMs &&
          Math.abs(file.mtimeMs - cached.baseMtimeMs) > 50
        );

        let restoredAnyUnsaved = false;
        if (file.kind === 'docx' && Array.isArray(file.doc?.blocks)) {
          const validP = new Set(
            file.doc.blocks.filter((b) => b.kind === 'paragraph').map((b) => b.pIndex)
          );
          const validTables = new Map(
            file.doc.blocks.filter((b) => b.kind === 'table').map((b) => [b.tIndex, b])
          );
          if (Array.isArray(cached.docxParagraphEdits)) {
            for (const ed of cached.docxParagraphEdits) {
              if (ed && validP.has(ed.pIndex) && typeof ed.text === 'string') {
                state.docxParagraphEdits.set(ed.pIndex, { pIndex: ed.pIndex, text: ed.text });
                restoredAnyUnsaved = true;
              }
            }
          }
          if (Array.isArray(cached.docxTableEdits)) {
            for (const ed of cached.docxTableEdits) {
              const tbl = ed ? validTables.get(ed.tIndex) : null;
              if (
                tbl &&
                ed.key &&
                tbl.rows?.[ed.rowIndex]?.[ed.colIndex] !== undefined &&
                typeof ed.text === 'string'
              ) {
                state.docxTableEdits.set(ed.key, {
                  tIndex: ed.tIndex,
                  rowIndex: ed.rowIndex,
                  colIndex: ed.colIndex,
                  text: ed.text,
                });
                restoredAnyUnsaved = true;
              }
            }
          }
        }

        if (cached.mdDirty && typeof cached.mdDraft === 'string') {
          state.mdDraft = cached.mdDraft;
          state.mdDirty = true;
          restoredAnyUnsaved = true;
        }

        if (Array.isArray(cached.mdUndoStack) && cached.mdUndoStack.length > 0 && !diskChanged) {
          state.mdUndoStack = cached.mdUndoStack.slice(-20).map(normalizeUndoEntry).filter(Boolean);
        } else if (diskChanged) {
          state.mdUndoStack = [];
        }

        if (diskChanged && restoredAnyUnsaved) {
          restoredUnsavedOverChangedDisk = true;
        }
      }
      markStaleStashEntriesForActiveDoc(file);
      renderStash();
    }

    renderActiveDocument();
    if (finalScroll > 0) {
      docScroll.scrollTop = finalScroll;
      requestAnimationFrame(() => {
        if (gen === loadGeneration && state.activeDoc?.path === file.path && docScroll) {
          docScroll.scrollTop = finalScroll;
        }
      });
    }
    updateTopActions();
    saveSessionViewCache();
    if (!opts.skipPersist) {
      schedulePersistSessionState(true);
    }
    if (restoredUnsavedOverChangedDisk) {
      toast('检测到文件在外部被更新，已保留你的未保存草稿', 3800);
    }
  } catch (err) {
    clearTimeout(loadingTimer);
    if (gen !== loadGeneration) return;
    clearActiveDocumentState();
    if (isPluginEngineColdError(err)) {
      renderEmpty(PLUGIN_ENGINE_COLD_TITLE, err.message, {
        label: '重新连接',
        onClick: () => {
          clearPluginEngineColdPause();
          void openDocument(relPath, preserveMode, restoreScrollTop);
        },
      });
    } else {
      renderEmpty('打开失败', err instanceof Error ? err.message : String(err));
    }
  }
}

function pickDefaultDoc(docs) {
  const userDocs = docs.filter((d) => !d.isRepoDoc || state.sessionPaths.has(d.path));
  const pool = userDocs.length > 0 ? userDocs : docs;
  if (pool.length === 0) return null;
  const org = organizeDocuments(pool, state.simEdges, {
    dirtyPaths: getDirtyDocPaths(),
    manualEditMap: state.manualEdits,
    promotedLatestMap: state.promotedLatest,
    splitGroups: state.splitGroups,
  });
  return org.current[0]?.primary || org.archived[0]?.primary || pool[0] || null;
}

// Drag & Drop latest documents directly into 协同编辑台
function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

let dragDepth = 0;
function isFileDragEvent(e) {
  const types = e.dataTransfer?.types;
  if (!types) return false;
  return [...types].includes('Files') || [...types].includes('text/uri-list');
}

window.addEventListener('dragenter', (e) => {
  if (!isFileDragEvent(e)) return;
  e.preventDefault();
  dragDepth++;
  if (dropOverlay) dropOverlay.hidden = false;
});
window.addEventListener('dragover', (e) => {
  if (!isFileDragEvent(e)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('dragleave', (e) => {
  if (!isFileDragEvent(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0 && dropOverlay) dropOverlay.hidden = true;
});
window.addEventListener('drop', async (e) => {
  if (!isFileDragEvent(e)) return;
  e.preventDefault();
  dragDepth = 0;
  if (dropOverlay) dropOverlay.hidden = true;
  if (!state.workingDir) {
    toast('未检测到工作目录，暂时无法拉入文档');
    return;
  }

  const droppedFiles = [...(e.dataTransfer?.files || [])];
  const uriList = (e.dataTransfer?.getData?.('text/uri-list') || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('#') && /^file:\/\//i.test(s));

  // 1. Prefer direct local path registration when desktop webview exposes real paths
  const directPaths = [];
  for (const f of droppedFiles) {
    if (typeof f.path === 'string' && f.path.trim()) directPaths.push(f.path.trim());
  }
  for (const u of uriList) directPaths.push(u);

  if (directPaths.length > 0) {
    try {
      const reg = await callStudio('studio_write', 'registerExternal', {
        workingDir: state.workingDir,
        paths: directPaths,
      });
      const registeredFiles = Array.isArray(reg?.files) ? reg.files : [];
      const registeredDirs = Array.isArray(reg?.dirs) ? reg.dirs : [];
      if (registeredFiles.length > 0 || registeredDirs.length > 0) {
        if (registeredDirs.length > 0) {
          state.activeFolder = registeredDirs[0];
        } else if (registeredFiles.length > 0) {
          const p = registeredFiles[0];
          const slashIdx = p.lastIndexOf('/');
          if (slashIdx > 0) state.activeFolder = p.slice(0, slashIdx);
        }
        for (const p of registeredFiles) {
          state.sessionPaths.add(p);
          markManualEdited(p);
        }
        await refreshDocListOnly();
        const toOpen = registeredFiles[0] || pickDefaultDoc(state.docs)?.path;
        if (toOpen) await openDocument(toOpen);
        toast(
          registeredFiles.length > 0
            ? `已关联 ${registeredFiles.length} 份本地文档（后续修改与新文档将在该文件夹同步）`
            : `已关联 ${registeredDirs.length} 个文件夹`
        );
        return;
      }
    } catch (err) {
      if (isPluginEngineColdError(err)) {
        toast(err.message, 4600);
        return;
      }
      // Fallback to binary import below
    }
  }

  // 2. Sandbox iframe fallback: import dropped document bytes into active folder (or workspace)
  const supported = droppedFiles.filter((f) => /\.(docx|md|markdown|txt|srt|html|htm|pdf)$/i.test(f.name || ''));
  if (supported.length === 0) {
    toast('请拖入 Word、Markdown、TXT、SRT、HTML 或 PDF 文档');
    return;
  }

  // Prefer dropping into the session's active folder (supports both authorized external folder and workspace subdir)
  let targetDir = state.activeFolder || '';
  if (!targetDir && state.activeDoc?.path) {
    const p = state.activeDoc.path;
    const idx = p.lastIndexOf('/');
    if (idx > 0) targetDir = p.slice(0, idx);
  }

  const importedPaths = [];
  const boundDirs = [];
  let boundOriginalCount = 0;
  for (const f of supported) {
    try {
      const ab = await f.arrayBuffer();
      const b64 = arrayBufferToBase64(ab);
      const res = await callStudio('studio_write', 'importFile', {
        workingDir: state.workingDir,
        fileName: f.name,
        lastModified: Number(f.lastModified) || 0,
        base64: b64,
        targetDir,
      });
      if (res?.ok && res.path) {
        importedPaths.push(res.path);
        state.sessionPaths.add(res.path);
        markManualEdited(res.path);
        if (res.boundOriginal) {
          boundOriginalCount++;
          if (res.dir) {
            state.activeFolder = res.dir;
            boundDirs.push(res.dir);
          }
        }
      }
    } catch (err) {
      if (isPluginEngineColdError(err)) {
        toast(err.message, 4600);
        break;
      }
      toast(`拉入 ${f.name} 失败：${err instanceof Error ? err.message : String(err)}`, 3600);
    }
  }

  if (importedPaths.length > 0) {
    await refreshDocListOnly();
    await openDocument(importedPaths[0]);
    schedulePersistSessionState(true);
    if (boundOriginalCount > 0) {
      const folderHint = boundDirs[0]
        ? boundDirs[0].split(/[\\/]/).filter(Boolean).slice(-2).join('/')
        : '';
      toast(
        folderHint
          ? `已直接绑定原位置（${folderHint}），后续修改与打开文件夹将直接指向这里`
          : `已直接绑定 ${boundOriginalCount} 份本地原文件，后续修改将直接写回原位置`,
        4000
      );
    } else {
      toast(`未在磁盘定位到原文件，已复制 ${importedPaths.length} 份到当前目录（可点「+ 文件夹」绑定原目录）`, 4200);
    }
  }
});

async function loadDocuments(preferredPath = null, preserveMode = null) {
  const gen = ++loadGeneration;
  if (!state.workingDir) {
    clearActiveDocumentState();
    renderEmpty('未找到工作目录', '请在已绑定本地目录的 Cindy 任务中打开协同编辑台。');
    return;
  }
  state.isRestoring = true;
  const reqDir = state.workingDir;
  const reqSession = state.sessionId;
  const sessionKey = getSessionKey(reqSession, reqDir);
  let paintedFast = hydrateSessionViewFromCache(sessionKey, reqDir, preferredPath || state.requestedPath || null);
  try {
    const listDocsPromise = callStudio('studio_read', 'listDocs', {
      workingDir: reqDir,
      ...(reqSession ? { sessionId: reqSession } : {}),
      sessionPaths: [...state.sessionPaths],
    });
    const savedSnap = await fetchSavedSessionSnapshot(sessionKey, reqDir);
    if (
      gen !== loadGeneration ||
      !isSameDir(reqDir, state.workingDir) ||
      (reqSession && !isSameSession(reqSession, state.sessionId))
    ) return;

    if (savedSnap) {
      mergeSavedSessionSnapshot(savedSnap);
    }

    // Speculative fast paint: open the known last/requested document IMMEDIATELY in parallel with listDocs
    if (!paintedFast) {
      const fastTarget = preferredPath || state.requestedPath || savedSnap?.activeDocPath || null;
      if (fastTarget) {
        try {
          await openDocument(fastTarget, preserveMode, null, gen, { skipPersist: true, silentSwap: true });
          if (gen === loadGeneration && state.activeDoc?.path === fastTarget) {
            paintedFast = true;
          }
        } catch {
          // Will fall back cleanly to matched doc from listDocs below
        }
      }
    }

    const res = await listDocsPromise;
    if (
      gen !== loadGeneration ||
      !isSameDir(reqDir, state.workingDir) ||
      (reqSession && !isSameSession(reqSession, state.sessionId))
    ) return;

    // Ignore stale hostContext input.path if it was already consumed for this session
    let explicitPath = preferredPath || state.requestedPath || null;
    if (
      !preferredPath &&
      explicitPath &&
      savedSnap?.consumedInputPath &&
      explicitPath === savedSnap.consumedInputPath &&
      savedSnap.activeDocPath &&
      savedSnap.activeDocPath !== explicitPath
    ) {
      explicitPath = null;
    }
    if (explicitPath) {
      state.sessionPaths.add(explicitPath);
    }
    state.docs = Array.isArray(res.docs) ? res.docs : [];
    state.simEdges = Array.isArray(res.simEdges) ? res.simEdges : [];
    state.externalRoots = Array.isArray(res.externalRoots) ? res.externalRoots : [];
    state.requestedPath = null;
    updateDocTabCountBadge();

    const matched =
      (explicitPath && state.docs.find((d) => d.path === explicitPath)) ||
      (state.activeDoc?.path && state.docs.find((d) => d.path === state.activeDoc.path)) ||
      (savedSnap?.activeDocPath && state.docs.find((d) => d.path === savedSnap.activeDocPath)) ||
      pickDefaultDoc(state.docs);

    if (!matched) {
      clearActiveDocumentState();
      renderNoSessionDocEmpty();
      return;
    }

    // If the fast-painted/cached document is already visible and identical on disk, skip re-opening to avoid any flash
    const diskMatchesPainted = Boolean(
      paintedFast &&
      state.activeDoc &&
      matched.path === state.activeDoc.path &&
      (!preserveMode || preserveMode === state.viewMode) &&
      matched.mtimeMs &&
      state.activeDoc.mtimeMs &&
      Math.abs(matched.mtimeMs - state.activeDoc.mtimeMs) <= 50 &&
      typeof matched.size === 'number' &&
      typeof state.activeDoc.size === 'number' &&
      matched.size === state.activeDoc.size
    );

    if (diskMatchesPainted) {
      syncTriggerHeader();
      updateTopActions();
      saveSessionViewCache(sessionKey);
      if (gen === loadGeneration) {
        state.isRestoring = false;
      }
      return;
    }

    const keepScroll = paintedFast && state.activeDoc?.path === matched.path && docScroll
      ? docScroll.scrollTop
      : null;
    await openDocument(matched.path, preserveMode, keepScroll, gen, {
      skipPersist: true,
      silentSwap: paintedFast,
      preserveMdSub: paintedFast && state.activeDoc?.path === matched.path,
    });
    if (gen === loadGeneration) {
      state.isRestoring = false;
      schedulePersistSessionState(true);
    }
  } catch (err) {
    if (gen !== loadGeneration) return;
    if (!paintedFast) {
      clearActiveDocumentState();
      if (isPluginEngineColdError(err)) {
        renderEmpty(PLUGIN_ENGINE_COLD_TITLE, err.message, {
          label: '重新连接',
          onClick: () => {
            clearPluginEngineColdPause();
            void loadDocuments(preferredPath, preserveMode);
          },
        });
      } else {
        renderEmpty('加载文档列表失败', err instanceof Error ? err.message : String(err));
      }
    }
  } finally {
    if (gen === loadGeneration) {
      state.isRestoring = false;
    }
  }
}

let resolvingGen = -1;
async function ensureWorkspace() {
  if (state.workingDir) return;
  const gen = ++loadGeneration;
  resolvingGen = gen;
  const reqSession = state.sessionId || '';
  try {
    const r = await callStudio('studio_read', 'resolveSession', { sessionId: reqSession });
    if (gen !== loadGeneration) return;
    if (r?.foregroundSession && handleForegroundSessionSignal(r.foregroundSession)) return;
    if (r?.sessionId && !state.sessionId) state.sessionId = r.sessionId;
    if (r?.workingDir) {
      state.workingDir = normalizeDir(r.workingDir);
      if (flowController) flowController.setContext(state.sessionId, state.workingDir);
      if (state.studioTab === 'flow' && !state.requestedPath) {
        await refreshDocListOnly();
      } else {
        await loadDocuments();
      }
    } else {
      clearActiveDocumentState();
      renderEmpty('未检测到本地工作目录', '请在绑定了本地项目目录的任务中打开协同编辑台。');
    }
  } catch (err) {
    if (gen !== loadGeneration) return;
    clearActiveDocumentState();
    if (isPluginEngineColdError(err)) {
      renderEmpty(PLUGIN_ENGINE_COLD_TITLE, err.message, {
        label: '重新连接',
        onClick: () => {
          clearPluginEngineColdPause();
          void ensureWorkspace();
        },
      });
    } else {
      renderEmpty('无法读取任务目录', err instanceof Error ? err.message : String(err));
    }
  }
}

let lastSeenForegroundSeq = 0;

function handleForegroundSessionSignal(fg) {
  if (!fg || typeof fg !== 'object') return false;
  const seq = Number(fg.seq || 0);
  const nextSid = typeof fg.sessionId === 'string' ? fg.sessionId.trim() : '';
  if (!nextSid || seq <= lastSeenForegroundSeq) return false;
  clearTimeout(sessionClearedTimer);
  sessionClearedTimer = null;
  lastSeenForegroundSeq = seq;
  const nextDir = normalizeDir(fg.workingDir) || null;
  const sessionChanged = !state.sessionId || !isSameSession(nextSid, state.sessionId);
  const dirChanged = Boolean(nextDir && (!state.workingDir || !isSameDir(nextDir, state.workingDir)));
  if (!sessionChanged && !dirChanged) {
    if (flowController) flowController.followForegroundSession(nextSid, nextDir || state.workingDir || '');
    return false;
  }

  saveSessionViewCache();
  flushPersistSessionState();
  resetSessionState();
  state.sessionId = nextSid;
  state.workingDir = nextDir;
  state.requestedPath = null;
  state.lastConsumedInputPath = null;

  if (flowController) {
    flowController.followForegroundSession(nextSid, nextDir || '');
  }

  if (state.workingDir) {
    if (state.studioTab === 'flow') void refreshDocListOnly();
    else void loadDocuments();
  } else if (state.studioTab !== 'flow') {
    void ensureWorkspace();
  }
  return true;
}

let sessionClearedTimer = null;

function syncHostContext() {
  const hc = app.getHostContext() ?? {};
  if (typeof hc.locale === 'string' && hc.locale.trim()) {
    state.locale = hc.locale.trim();
    applyStudioTabLocale();
  }
  const nextTheme = hc.theme === 'dark' || hc.theme === 'light' ? hc.theme : '';
  const prevTheme = document.documentElement.style.colorScheme;
  if (nextTheme && nextTheme !== prevTheme) {
    document.documentElement.style.colorScheme = nextTheme;
    refreshWordRunColors();
  }
  for (const [k, v] of Object.entries(hc.styles?.variables ?? {})) {
    const valStr = String(v);
    if (document.documentElement.style.getPropertyValue(k) !== valStr) {
      document.documentElement.style.setProperty(k, valStr);
    }
  }
  const cindyCtx = hc.cindy ?? {};
  state.capabilities = Array.isArray(cindyCtx.capabilities) ? cindyCtx.capabilities : [];
  const nextSessionId =
    cindyCtx.source?.sessionId ||
    cindyCtx.source?.companionSessionId ||
    cindyCtx.context?.sessionId ||
    cindyCtx.context?.companionSessionId ||
    cindyCtx.context?.taskId ||
    cindyCtx.context?.task?.id ||
    cindyCtx.context?.task?.sessionId ||
    null;
  const nextDirRaw =
    cindyCtx.context?.workingDir ||
    cindyCtx.context?.workdir ||
    cindyCtx.context?.task?.workingDir ||
    cindyCtx.context?.task?.working_dir ||
    cindyCtx.context?.task?.workdir ||
    null;
  const nextDir = normalizeDir(nextDirRaw) || null;
  const inputPath = typeof cindyCtx.input?.path === 'string' && cindyCtx.input.path.trim()
    ? cindyCtx.input.path.trim()
    : null;

  if (nextSessionId || nextDir) {
    clearTimeout(sessionClearedTimer);
    sessionClearedTimer = null;
  }

  const hasExplicitNullSession = Boolean(
    cindyCtx.source &&
    Object.prototype.hasOwnProperty.call(cindyCtx.source, 'sessionId') &&
    cindyCtx.source.sessionId === null
  );
  const sessionCleared = hasExplicitNullSession && !nextSessionId && state.sessionId !== null;
  const sessionChanged = Boolean(nextSessionId && state.sessionId && !isSameSession(nextSessionId, state.sessionId));
  const sessionHydratedWithDir = Boolean(nextSessionId && !state.sessionId && state.workingDir);
  const dirChanged = Boolean(nextDir && state.workingDir && !isSameDir(nextDir, state.workingDir));

  if (sessionCleared) {
    // Debounce transient null sessionId emitted briefly while switching conversations
    if (!sessionClearedTimer) {
      const gen = loadGeneration;
      const timer = sessionClearedTimer = setTimeout(async () => {
        const signal = await callFlowTool('studio_read', {
          op: 'pollOpenFile', payload: { foregroundOnly: true },
        }).catch(() => null);
        if (sessionClearedTimer !== timer) return;
        sessionClearedTimer = null;
        if (!signal || gen !== loadGeneration || handleForegroundSessionSignal(signal.foregroundSession)) return;
        if (signal.hasLocalConsumer && signal.foregroundSession?.sessionId === state.sessionId) return;
        saveSessionViewCache();
        flushPersistSessionState();
        resetSessionState();
        state.sessionId = null;
        state.workingDir = null;
        renderEmpty('当前对话暂无文档', '请在已绑定本地目录的 Cindy 对话中打开协同编辑台。');
      }, 1100);
    }
    return;
  }

  if (sessionChanged) {
    saveSessionViewCache();
    flushPersistSessionState();
    resetSessionState();
    state.sessionId = nextSessionId;
    state.workingDir = nextDir || null;
    if (inputPath) {
      state.requestedPath = inputPath;
      state.lastConsumedInputPath = inputPath;
      state.sessionPaths.add(inputPath);
      setStudioTab('doc');
    }
    if (flowController) flowController.setContext(state.sessionId, state.workingDir);
    if (state.workingDir) {
      if (state.studioTab === 'flow' && !inputPath) void refreshDocListOnly();
      else void loadDocuments();
    } else if (state.studioTab !== 'flow' || inputPath) {
      void ensureWorkspace();
    }
    return;
  }

  if (sessionHydratedWithDir) {
    if (dirChanged) {
      saveSessionViewCache();
      flushPersistSessionState();
      resetSessionState();
      state.sessionId = nextSessionId;
      state.workingDir = nextDir;
      flowController?.setContext(nextSessionId, nextDir);
      if (inputPath) {
        state.requestedPath = inputPath;
        state.lastConsumedInputPath = inputPath;
        state.sessionPaths.add(inputPath);
      }
      void loadDocuments();
      return;
    }
    // Same workspace, sessionId arrived late: keep any active editing state intact
    state.sessionId = nextSessionId;
    flowController?.setContext(nextSessionId, state.workingDir);
    if (state.activeDoc) {
      saveSessionViewCache();
      schedulePersistSessionState(true);
      void refreshDocListOnly();
    } else {
      void loadDocuments();
    }
    return;
  }

  if (nextSessionId && !state.sessionId) {
    state.sessionId = nextSessionId;
  }

  const isNewInputPath = Boolean(inputPath && inputPath !== state.lastConsumedInputPath);
  if (isNewInputPath && !state.activeDoc) {
    state.requestedPath = inputPath;
    state.lastConsumedInputPath = inputPath;
    state.sessionPaths.add(inputPath);
    setStudioTab('doc');
  }

  if (flowController) flowController.setContext(state.sessionId, state.workingDir || nextDir || '');

  if (dirChanged) {
    saveSessionViewCache();
    flushPersistSessionState();
    resetSessionState();
    state.workingDir = nextDir;
    if (inputPath) {
      state.requestedPath = inputPath;
      state.lastConsumedInputPath = inputPath;
      state.sessionPaths.add(inputPath);
      setStudioTab('doc', { skipAutoLoad: true });
    }
    if (state.studioTab === 'flow' && !inputPath) void refreshDocListOnly();
    else void loadDocuments();
  } else if (nextDir && !state.workingDir) {
    state.workingDir = nextDir;
    if (state.studioTab === 'flow' && !inputPath) void refreshDocListOnly();
    else void loadDocuments();
  } else if (!state.workingDir) {
    if (state.studioTab !== 'flow' || inputPath || !state.sessionId) void ensureWorkspace();
  } else if (isNewInputPath && state.activeDoc && inputPath !== state.activeDoc.path) {
    state.lastConsumedInputPath = inputPath;
    state.sessionPaths.add(inputPath);
    setStudioTab('doc');
    void openDocument(inputPath);
  }
}

app.onhostcontextchanged = syncHostContext;
app.ontoolresult = (result) => {
  const init = result?._meta?.studioInit;
  if (!init) return;
  const initDir = normalizeDir(init.workingDir) || null;
  const initPath = typeof init.initialPath === 'string' && init.initialPath.trim() ? init.initialPath.trim() : null;

  if (init.sessionId && state.sessionId && !isSameSession(init.sessionId, state.sessionId)) {
    flushPersistSessionState();
    resetSessionState();
    state.sessionId = init.sessionId;
    state.workingDir = initDir || null;
  } else if (init.sessionId && !state.sessionId) {
    state.sessionId = init.sessionId;
  }
  if (flowController) flowController.setContext(state.sessionId, initDir || state.workingDir || '');
  if (initPath || init.initialTab === 'doc') {
    setStudioTab('doc');
  } else if (init.initialTab === 'flow') {
    setStudioTab('flow');
  }
  if (initPath) {
    state.requestedPath = initPath;
    state.lastConsumedInputPath = initPath;
    state.sessionPaths.add(initPath);
  }
  if (initDir && (!state.workingDir || !isSameDir(initDir, state.workingDir))) {
    flushPersistSessionState();
    resetSessionState();
    state.workingDir = initDir;
    if (init.sessionId) state.sessionId = init.sessionId;
    if (initPath) {
      state.requestedPath = initPath;
      state.lastConsumedInputPath = initPath;
      state.sessionPaths.add(initPath);
    }
    void loadDocuments(initPath);
  } else if (initPath && state.workingDir) {
    void openDocument(initPath);
  } else if (initDir && !state.activeDoc) {
    void loadDocuments(initPath);
  }
};
app.onteardown = async () => {
  clearInterval(liveSyncTimer);
  clearTimeout(sessionClearedTimer);
  clearAutoSaveTimer();
  disposeActiveViewerHandle();
  if (flowController) flowController.dispose();
  saveSessionViewCache();
  flushPersistSessionState();
  lifetime.abort();
  return {};
};

async function boot() {
  initChips();
  renderStash();
  syncEngineRail();
  syncArchiveToggleUi();
  syncTriggerHeader();
  updateTopActions();
  applyStudioTabLocale();

  flowController = createFlowViewController({
    stageEl: flowStageContainer,
    taskBtnEl: flowTaskBtn,
    taskLabelEl: flowTaskLabel,
    taskDotEl: flowTaskDot,
    taskPopEl: flowTaskPopover,
    lockBtnEl: flowLockBtn,
    refreshBtnEl: flowRefreshBtn,
    tabAlertDotEl: flowTabAlertDot,
    callTool: callFlowTool,
    openLink: async (url) => {
      const match = /^cindy:\/\/session\/([a-zA-Z0-9_-]{1,128})(?:\?((?:device|message)=[a-zA-Z0-9_-]{1,128}(?:&(?:device|message)=[a-zA-Z0-9_-]{1,128})?))?$/.exec(url);
      if (!match || typeof app.openLink !== 'function') return { isError: true };
      const params = new URLSearchParams(match[2]);
      const device = params.get('device');
      if (device === 'local' || params.getAll('device').length > 1 || params.getAll('message').length > 1) return { isError: true };
      // Drop optional message anchors on retry. Never redirect a remote session to another computer.
      const simple = 'cindy://session/' + match[1] + (device ? '?device=' + device : '');
      for (const target of [url, simple]) {
        let timer;
        try {
          const res = await Promise.race([
            app.openLink({ url: target }),
            new Promise(resolve => { timer = setTimeout(() => resolve({ isError: true }), 4000); }),
          ]);
          if (!res?.isError) return res;
        } catch { /* Retry once, then surface the failure in the current drawer. */ }
        finally { clearTimeout(timer); }
        if (lifetime.signal.aborted) break;
      }
      return { isError: true };
    },
    onOpenDoc: (docPath) => {
      void openFlowRelatedDocument(docPath);
    },
    getForegroundSeq: () => lastSeenForegroundSeq,
    onForegroundSession: (fg) => {
      handleForegroundSessionSignal(fg);
    },
    onToast: toast,
    getLocale: () => state.locale,
  });

  if (studioTabFlowBtn) studioTabFlowBtn.addEventListener('click', () => setStudioTab('flow'));
  if (studioTabDocBtn) studioTabDocBtn.addEventListener('click', () => setStudioTab('doc'));
  if (flowRefreshBtn) {
    flowRefreshBtn.addEventListener('click', () => {
      if (flowController) void flowController.manualRefresh();
    });
  }

  // Expose lightweight local inspection hook for headless build verification
  window.__SIDECAR_STUDIO_TEST__ = {
    setTab: (tab) => setStudioTab(tab),
    setDocCount: (n) => updateDocTabCountBadge(n),
    setTheme: (theme) => {
      document.documentElement.style.colorScheme = theme === 'dark' ? 'dark' : 'light';
    },
    injectFlowSnapshot: (snap, opts) => {
      setStudioTab('flow');
      if (flowController) flowController.injectSnapshotForTest(snap, opts);
    },
    injectDemoDoc: (title, content, kind = 'markdown') => {
      const ext = kind === 'html' ? '.html' : '.md';
      const fileName = title.endsWith(ext) ? title : `${title}${ext}`;
      state.activeDoc = {
        path: fileName,
        name: fileName,
        kind,
        content,
        mtimeMs: Date.now(),
        size: content.length,
      };
      state.docs = [{ ...state.activeDoc, folder: '' }];
      updateDocTabCountBadge();
      state.viewMode = kind === 'html' ? 'word' : 'md';
      state.mdSub = 'read';
      state.mdDraft = content;
      setStudioTab('doc');
      syncTriggerHeader();
      renderActiveDocument();
      updateTopActions();
    },
  };

  // Default to Workflow tab on manual open; fileOpener / open_studio(path) auto-switches to Docs
  setStudioTab('flow');

  try {
    await app.connect();
    syncHostContext();
    if (flowController) flowController.setContext(state.sessionId, state.workingDir || '');
    if (!state.workingDir && resolvingGen !== loadGeneration && (!state.sessionId || state.studioTab !== 'flow')) await ensureWorkspace();
    else if (state.studioTab === 'flow' && state.workingDir) void refreshDocListOnly();
  } catch (err) {
    if (state.studioTab === 'doc') {
      clearActiveDocumentState();
      renderEmpty('连接未完成', err instanceof Error ? err.message : '请重新打开协同编辑台');
    }
  }
}

void boot();
