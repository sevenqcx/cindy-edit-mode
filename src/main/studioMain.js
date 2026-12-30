// Sidecar Studio - sandboxed main.js bridge between MCP Apps UI, Node worker, and Cindy host tools.
import { serveChancery } from './chanceryBridge.js';
import { createFlowEngine } from '../flow/flowEngine.js';

const visibleRevisionBySession = new Map();
let visibleChangeSeq = 0;
let evictedVisibleSeq = 0;
function touchVisibleRevision(sid) {
  if (!sid) return;
  visibleRevisionBySession.delete(sid);
  visibleRevisionBySession.set(sid, ++visibleChangeSeq);
  if (visibleRevisionBySession.size > 512) {
    const oldestKey = visibleRevisionBySession.keys().next().value;
    const oldestSeq = visibleRevisionBySession.get(oldestKey) || 0;
    visibleRevisionBySession.delete(oldestKey);
    if (oldestSeq > evictedVisibleSeq) evictedVisibleSeq = oldestSeq;
  }
}

const flowEngine = createFlowEngine({
  foregroundSeqBase: Date.now(),
  isVisible: id => activeConsumerSessions.has(id),
  visibleRevision: () => titlebarConsumerRevision,
  visibleSeq: () => visibleChangeSeq,
  visibleRevisionFor: id => visibleRevisionBySession.get(id) || 0,
  visibleEvictedSeq: () => evictedVisibleSeq,
});

const notifyChancery = typeof BroadcastChannel === 'function'
  ? serveChancery(flowEngine, new BroadcastChannel('sidecar.chancery.v1')) : null;

function replyOk(callId, structuredContent, textSummary = 'OK', extra = {}) {
  return cindy.send({
    type: 'tool-result',
    callId,
    ok: true,
    result: {
      content: [{ type: 'text', text: textSummary }],
      structuredContent,
      ...extra,
    },
  });
}

function replyErr(callId, message) {
  return cindy.send({
    type: 'tool-result',
    callId,
    ok: true,
    result: {
      isError: true,
      content: [{ type: 'text', text: String(message || 'Operation failed.') }],
    },
  });
}

async function callWorker(method, params, timeoutMs = 45000) {
  const res = await cindy.node.request({ method, params, timeoutMs });
  if (!res || !res.ok) {
    throw new Error(res?.message || `Worker request failed: ${method}`);
  }
  return res.result;
}

function parseMcpJson(result) {
  if (!result || result.isError) {
    const errText = result?.content?.find((b) => b.type === 'text')?.text || 'Host tool failed';
    throw new Error(errText);
  }
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = result.content?.find((b) => b.type === 'text')?.text;
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { rawText: text };
  }
}

// Per-session editor state persistence (full fidelity in memory + compact backup in /kv)
const MAX_STORED_SESSIONS = 16;
const MAX_DOCS_PER_SESSION = 12;
const MAX_KV_STATE_BYTES = 44000;
const sessionStateStore = new Map();
const pickedDirsByScope = new Map();    // scopeKey -> Set<absDir>
const autoDirsByScope = new Map();      // scopeKey -> Set<absDir>
const autoFilesByScope = new Map();     // scopeKey -> Set<absFile>
const dismissedDirsByScope = new Map(); // scopeKey -> Set<absDir>
const uiHeartbeatByScope = new Map();   // scopeKey -> timestamp ms
const activeConsumerSessions = new Set(); // sessionId strings from ui-consumers
let lastActiveUiScopeKey = '';
let pendingOpenFileRequest = null; // { id, path, createdAt, resolve }
let kvHydratePromise = null;
let kvPersistTimer = null;

const UI_HEARTBEAT_TTL_MS = 6500;

function touchUiHeartbeat(scopeKey) {
  if (!scopeKey) return;
  const now = Date.now();
  uiHeartbeatByScope.set(scopeKey, now);
  if (uiHeartbeatByScope.size > 128) uiHeartbeatByScope.delete(uiHeartbeatByScope.keys().next().value);
  lastActiveUiScopeKey = scopeKey;
}

function hasActiveUiClient() {
  const now = Date.now();
  for (const [k, ts] of uiHeartbeatByScope.entries()) {
    if (now - ts <= UI_HEARTBEAT_TTL_MS) return true;
    uiHeartbeatByScope.delete(k);
  }
  return false;
}

function consumePendingOpenFile(scopeKey, openedPath = null) {
  const req = pendingOpenFileRequest;
  if (!req) return null;
  if (Date.now() - req.createdAt > 15_000) {
    pendingOpenFileRequest = null;
    try { req.resolve(false); } catch {}
    return null;
  }
  if (openedPath && openedPath !== req.path) {
    return null;
  }
  // Ensure the receiving scope is authorized to read this file immediately
  if (scopeKey) {
    getOrCreateSet(autoFilesByScope, scopeKey).add(req.path);
  }
  pendingOpenFileRequest = null;
  try { req.resolve(true); } catch {}
  return { id: req.id, path: req.path };
}

function normalizeSessionId(id) {
  if (typeof id !== 'string') return '';
  const trimmed = id.trim();
  if (!trimmed) return '';
  const parts = trimmed.split('::');
  return parts[parts.length - 1].trim() || trimmed;
}

function resolveScopeKey(sessionId, workingDir) {
  const sid = normalizeSessionId(sessionId);
  if (sid) return `s:${sid}`;
  const dir = normalizeDirPath(workingDir);
  if (dir) return `d:${dir}`;
  return '__global__';
}

function getOrCreateSet(map, scopeKey) {
  const k = scopeKey || '__global__';
  let s = map.get(k);
  if (!s) {
    s = new Set();
    map.set(k, s);
    if (map !== pickedDirsByScope && map.size > 128) map.delete(map.keys().next().value);
  }
  return s;
}

function isCindyInternalHostPath(p) {
  const norm = String(p || '').replace(/\\/g, '/');
  return (
    norm.includes('/Library/Application Support/Cindy/') ||
    norm.includes('/Library/Application Support/CindyGlobal/') ||
    norm.includes('/.agents/') ||
    norm.includes('/.claude/') ||
    norm.includes('/.codex/') ||
    norm.includes('/.gemini/') ||
    norm.includes('/.config/magpie/')
  );
}

const sessionCorpusCache = new Map(); // sessionId -> { corpus, fetchedAt }
const dirtyCorpus = new Set();

function getAuthPayload(sessionId, workingDir) {
  const k = resolveScopeKey(sessionId, workingDir);
  const picked = pickedDirsByScope.get(k);
  const autoD = autoDirsByScope.get(k);
  const autoF = autoFilesByScope.get(k);
  const dismissed = dismissedDirsByScope.get(k);
  const manualRoots = new Set();
  if (picked) {
    for (const d of picked) manualRoots.add(d);
  }
  const autoRoots = new Set();
  if (autoD) {
    for (const d of autoD) {
      if (isCindyInternalHostPath(d)) continue;
      if (!dismissed?.has(d) && !manualRoots.has(d)) autoRoots.add(d);
    }
  }
  const files = new Set();
  if (autoF) {
    for (const f of autoF) {
      if (isCindyInternalHostPath(f)) continue;
      files.add(f);
    }
  }
  return {
    extraRoots: [...manualRoots],
    autoRoots: [...autoRoots],
    extraFiles: [...files],
  };
}

function hasBoundedMatch(haystack, needle) {
  if (!haystack || !needle) return false;
  const startsAscii = /^[A-Za-z0-9_]/.test(needle);
  let from = 0;
  while (true) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) return false;
    const before = idx > 0 ? haystack[idx - 1] : '';
    const after = idx + needle.length < haystack.length ? haystack[idx + needle.length] : '';
    const beforeOk = !before || !(startsAscii && /[A-Za-z0-9_-]/.test(before));
    const afterOk = !after || !/[A-Za-z0-9_.-]/.test(after);
    if (beforeOk && afterOk) return true;
    from = idx + 1;
  }
}

function collectTextLeaves(value, out, depth = 0) {
  if (value === null || value === undefined || depth > 8 || out.length >= 2000) return;
  if (typeof value === 'string') {
    if (value) out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectTextLeaves(item, out, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    for (const val of Object.values(value)) {
      collectTextLeaves(val, out, depth + 1);
    }
  }
}

function extractMessageCorpusText(messages) {
  const parts = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m) continue;
    const content = m.content !== undefined ? m.content : m;
    collectTextLeaves(content, parts, 0);
  }
  return parts.join('\n');
}

const DOC_EXT_TAIL_RE = /\.(?:docx|md|markdown|txt|srt|html|htm|pdf|xlsx|pptx|csv)$/i;

function extractCandidatePathsFromCorpus(corpus) {
  if (!corpus || typeof corpus !== 'string') return [];
  const docCandidates = new Set();
  const otherCandidates = new Set();
  const MAX_TOTAL = 400;

  const pushCandidate = (rawVal) => {
    if (docCandidates.size + otherCandidates.size >= MAX_TOTAL) return;
    let val = String(rawVal || '').trim();
    // Strip trailing backslashes left over from escaped JSON quotes (e.g. \"...docx\")
    val = val.replace(/\\+$/, '').trim();
    if (!val || val.length < 4) return;
    if (DOC_EXT_TAIL_RE.test(val)) {
      docCandidates.add(val);
    } else {
      otherCandidates.add(val);
    }
  };

  // Ordered from most explicit delimiters (supporting spaces & CJK/ASCII parens) to bare fallbacks
  const patterns = [
    // 1. Angle-bracketed paths (standard Markdown links for paths with spaces: [name](</Users/...>))
    /<((?:file:\/\/|\/Users\/|\/Volumes\/|\/home\/|~\/)[^<>\r\n]{3,420})>/gi,
    // 2. Markdown link targets without angle brackets (supports one level of balanced ASCII parens & CJK parens)
    /\]\(((?:file:\/\/|\/Users\/|\/Volumes\/|\/home\/|~\/)(?:[^()\r\n]|\([^()\r\n]*\)){3,420})\)/gi,
    // 3. Backtick-quoted paths
    /`((?:file:\/\/|\/Users\/|\/Volumes\/|\/home\/|~\/)[^`\r\n]{3,420})`/gi,
    // 4. Single/double-quoted paths (supports spaces & parens inside shell/Python commands)
    /["']((?:file:\/\/|\/Users\/|\/Volumes\/|\/home\/|~\/)[^"'\r\n]{3,420})["']/gi,
    // 5. Bare file:// URLs
    /file:\/\/[^\s"'<>|`\r\n,;，；。！？]+/gi,
    // 6. Bare paths with spaces ending in a known document extension
    /(?:\/Users\/|\/Volumes\/|\/home\/|~\/)[^"'<>|`\r\n,;，；。！？]{2,360}\.(?:docx|md|markdown|txt|srt|html|htm|pdf|xlsx|pptx|csv)(?=$|[\s"'<>|`\r\n,;，；。！？)\]}）】》])/gi,
    // 7. Generic bare path fallback (allows CJK parens inside folder/file names)
    /(?:\/Users\/|\/Volumes\/|\/home\/|~\/)[^\s"'<>|`\r\n,;，；。！？()\[\]【】]{3,320}/g,
  ];

  for (const re of patterns) {
    let m;
    while ((m = re.exec(corpus)) !== null) {
      pushCandidate(m[1] || m[0] || '');
      if (docCandidates.size + otherCandidates.size >= MAX_TOTAL) break;
    }
  }
  return [...docCandidates, ...otherCandidates];
}

function normalizeDirPath(dir) {
  if (typeof dir !== 'string') return '';
  const trimmed = dir.trim();
  if (!trimmed) return '';
  return trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, '') : trimmed;
}

function utf8ByteLength(str) {
  try {
    return new TextEncoder().encode(str).length;
  } catch {
    return str.length * 2;
  }
}

const ALLOWED_VIEW_MODES = new Set(['word', 'md', 'txt', 'srt', 'html', 'pdf']);
const ALLOWED_SUB_MODES = new Set(['read', 'source', 'preview']);
const EDITABLE_DOC_EXTS = new Set(['.docx', '.md', '.txt', '.srt', '.html', '.htm']);
const EDITABLE_TEXT_EXTS = new Set(['.md', '.txt', '.srt', '.html', '.htm']);

function getLowerFileExt(filePath = '') {
  const raw = String(filePath || '').trim().replace(/\\/g, '/');
  const base = raw.slice(raw.lastIndexOf('/') + 1);
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0) return '';
  return base.slice(dotIdx).toLowerCase();
}

function validateEditablePath(filePath, category = 'any') {
  const ext = getLowerFileExt(filePath);
  if (ext === '.pdf') {
    return 'PDF 为只读文档，禁止直接写入修改';
  }
  if (category === 'docx') {
    if (ext !== '.docx') return `仅允许向 .docx 文档执行 Word 写入（当前为 ${ext || '无扩展名'}）`;
    return null;
  }
  if (category === 'html') {
    if (ext !== '.html' && ext !== '.htm') return `仅允许向 .html/.htm 文档执行 HTML 局改（当前为 ${ext || '无扩展名'}）`;
    return null;
  }
  if (category === 'srt') {
    if (ext !== '.srt') return `仅允许向 .srt 文档执行字幕局改（当前为 ${ext || '无扩展名'}）`;
    return null;
  }
  if (category === 'text') {
    if (!EDITABLE_TEXT_EXTS.has(ext)) {
      return `不支持以文本方式写入 ${ext || '无扩展名'} 文件；仅允许编辑 .docx/.md/.txt/.srt/.html/.htm`;
    }
    return null;
  }
  if (!EDITABLE_DOC_EXTS.has(ext)) {
    return `不支持写入 ${ext || '无扩展名'} 文件；仅允许编辑 .docx/.md/.txt/.srt/.html/.htm`;
  }
  return null;
}

function sanitizeDocState(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const viewMode = ALLOWED_VIEW_MODES.has(raw.viewMode) ? raw.viewMode : 'word';
  const mdSub = ALLOWED_SUB_MODES.has(raw.mdSub) ? raw.mdSub : 'read';
  const scrollTop = Number.isFinite(Number(raw.scrollTop)) ? Math.max(0, Math.round(Number(raw.scrollTop))) : 0;
  const baseMtimeMs = Number.isFinite(Number(raw.baseMtimeMs)) ? Number(raw.baseMtimeMs) : null;
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now();

  const docxParagraphEdits = Array.isArray(raw.docxParagraphEdits)
    ? raw.docxParagraphEdits
      .filter((e) => e && Number.isInteger(Number(e.pIndex)) && typeof e.text === 'string')
      .slice(0, 300)
      .map((e) => ({ pIndex: Number(e.pIndex), text: e.text }))
    : [];

  const docxTableEdits = Array.isArray(raw.docxTableEdits)
    ? raw.docxTableEdits
      .filter((e) => e && typeof e.key === 'string' && typeof e.text === 'string')
      .slice(0, 300)
      .map((e) => ({
        key: e.key,
        tIndex: Number(e.tIndex) || 0,
        rowIndex: Number(e.rowIndex) || 0,
        colIndex: Number(e.colIndex) || 0,
        text: e.text,
      }))
    : [];

  const mdDirty = Boolean(raw.mdDirty);
  const mdUndoStack = Array.isArray(raw.mdUndoStack)
    ? raw.mdUndoStack
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object' && typeof item.content === 'string') {
          return {
            content: item.content,
            afterVersion: typeof item.afterVersion === 'string' ? item.afterVersion : null,
            afterHash: typeof item.afterHash === 'string' ? item.afterHash : null,
          };
        }
        return null;
      })
      .filter(Boolean)
      .slice(-20)
    : [];
  const mdDraft = (mdDirty || mdUndoStack.length > 0) && typeof raw.mdDraft === 'string'
    ? raw.mdDraft
    : null;

  const stash = Array.isArray(raw.stash)
    ? raw.stash
      .filter((s) => s && typeof s.text === 'string' && s.text.length > 0)
      .slice(0, 60)
      .map((s) => ({
        id: typeof s.id === 'string' ? s.id : `stash-${Date.now()}`,
        text: s.text,
        location: typeof s.location === 'string' ? s.location : '',
        context: typeof s.context === 'string' ? s.context.slice(0, 800) : '',
        target: s.target && typeof s.target === 'object' ? s.target : { kind: 'md-read' },
        note: typeof s.note === 'string' ? s.note : '',
        charOffset: Number.isInteger(Number(s.charOffset)) ? Number(s.charOffset) : -1,
        docPath: typeof s.docPath === 'string' ? s.docPath : '',
        docHash: typeof s.docHash === 'string' ? s.docHash : null,
        docVersion: typeof s.docVersion === 'string' ? s.docVersion : null,
        stale: Boolean(s.stale),
        ...(typeof s.lastError === 'string' && s.lastError ? { lastError: s.lastError.slice(0, 240) } : {}),
      }))
    : [];

  const stashGlobalNote = typeof raw.stashGlobalNote === 'string' ? raw.stashGlobalNote.slice(0, 2000) : '';

  return {
    updatedAt,
    viewMode,
    mdSub,
    scrollTop,
    baseMtimeMs,
    docxParagraphEdits,
    docxTableEdits,
    mdDraft,
    mdDirty,
    mdUndoStack,
    stash,
    stashGlobalNote,
  };
}

function sanitizeSessionSnapshot(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const workingDir = normalizeDirPath(raw.workingDir);
  const activeDocPath = typeof raw.activeDocPath === 'string' && raw.activeDocPath.trim() ? raw.activeDocPath.trim() : null;
  const consumedInputPath = typeof raw.consumedInputPath === 'string' && raw.consumedInputPath.trim() ? raw.consumedInputPath.trim() : null;
  const sessionPaths = Array.isArray(raw.sessionPaths)
    ? [...new Set(raw.sessionPaths.filter((p) => typeof p === 'string' && p.trim()).map((p) => p.trim()))].slice(0, 40)
    : [];
  const rawFilter = typeof raw.docFilter === 'string' ? raw.docFilter.trim() : 'all';
  const docFilter = rawFilter && rawFilter !== 'session' ? rawFilter : 'all';
  const showRepoDocs = Boolean(raw.showRepoDocs);
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now();
  const manualEdits = {};
  if (raw.manualEdits && typeof raw.manualEdits === 'object') {
    const mEntries = Object.entries(raw.manualEdits)
      .filter(([k, v]) => typeof k === 'string' && k.trim() && Number.isFinite(Number(v)))
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .slice(0, 60);
    for (const [k, v] of mEntries) {
      manualEdits[k.trim()] = Number(v);
    }
  }

  const docs = {};
  if (raw.docs && typeof raw.docs === 'object') {
    const entries = Object.entries(raw.docs)
      .filter(([k, v]) => typeof k === 'string' && k.trim() && v && typeof v === 'object')
      .map(([k, v]) => [k.trim(), sanitizeDocState(v)])
      .filter(([, v]) => Boolean(v))
      .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
      .slice(0, MAX_DOCS_PER_SESSION);
    for (const [k, v] of entries) {
      docs[k] = v;
    }
  }

  return {
    updatedAt,
    workingDir,
    activeDocPath,
    consumedInputPath,
    sessionPaths,
    docFilter,
    showRepoDocs,
    manualEdits,
    docs,
  };
}

function pruneSessionStore() {
  if (sessionStateStore.size <= MAX_STORED_SESSIONS) return;
  const ordered = [...sessionStateStore.entries()].sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
  sessionStateStore.clear();
  for (const [k, v] of ordered.slice(0, MAX_STORED_SESSIONS)) {
    sessionStateStore.set(k, v);
  }
}

async function hydrateSessionStoreFromKv() {
  if (kvHydratePromise) return kvHydratePromise;
  kvHydratePromise = (async () => {
    try {
      if (typeof fetch !== 'function') return;
      const res = await fetch('/kv');
      if (!res || !res.ok) return;
      const kv = await res.json();
      const saved = kv && typeof kv === 'object' ? kv.studioSessionStates : null;
      if (saved && typeof saved === 'object') {
        for (const [key, raw] of Object.entries(saved)) {
          if (!key || typeof key !== 'string') continue;
          const clean = sanitizeSessionSnapshot(raw);
          if (!clean) continue;
          const existing = sessionStateStore.get(key);
          if (!existing || (clean.updatedAt || 0) > (existing.updatedAt || 0)) {
            sessionStateStore.set(key, clean);
          }
        }
        pruneSessionStore();
      }
      const savedDirs = kv && typeof kv === 'object' ? kv.studioSessionPickedDirs : null;
      if (savedDirs && typeof savedDirs === 'object') {
        for (const [scopeKey, list] of Object.entries(savedDirs)) {
          if (!scopeKey || !Array.isArray(list)) continue;
          const set = getOrCreateSet(pickedDirsByScope, scopeKey);
          for (const d of list) {
            if (typeof d === 'string' && d.trim()) set.add(normalizeDirPath(d));
          }
        }
      }
    } catch {
      // Non-fatal: in-memory store still works
    }
  })();
  return kvHydratePromise;
}

function buildCompactKvPayload() {
  const ordered = [...sessionStateStore.entries()]
    .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
    .slice(0, 10);

  const cloneWithLimits = (sessions, opts) => {
    const out = {};
    for (const [key, snap] of sessions) {
      const docsOut = {};
      const docEntries = Object.entries(snap.docs || {})
        .sort((a, b) => {
          if (a[0] === snap.activeDocPath) return -1;
          if (b[0] === snap.activeDocPath) return 1;
          return (b[1].updatedAt || 0) - (a[1].updatedAt || 0);
        })
        .slice(0, opts.maxDocs);

      for (const [docPath, d] of docEntries) {
        const keepDraft = opts.maxDraftLen > 0 && typeof d.mdDraft === 'string' && d.mdDraft.length <= opts.maxDraftLen;
        const keepUndo = opts.maxUndo > 0 && Array.isArray(d.mdUndoStack)
          ? d.mdUndoStack.slice(-opts.maxUndo).filter((item) => {
              const str = typeof item === 'string' ? item : item?.content;
              return typeof str === 'string' && str.length <= opts.maxDraftLen;
            })
          : [];
        docsOut[docPath] = {
          updatedAt: d.updatedAt,
          viewMode: d.viewMode,
          mdSub: d.mdSub,
          scrollTop: d.scrollTop,
          baseMtimeMs: d.baseMtimeMs,
          docxParagraphEdits: opts.keepEdits ? d.docxParagraphEdits : [],
          docxTableEdits: opts.keepEdits ? d.docxTableEdits : [],
          mdDraft: keepDraft ? d.mdDraft : null,
          mdDirty: keepDraft ? d.mdDirty : false,
          mdUndoStack: keepUndo,
          stash: d.stash,
          stashGlobalNote: d.stashGlobalNote,
        };
      }
      out[key] = {
        updatedAt: snap.updatedAt,
        workingDir: snap.workingDir,
        activeDocPath: snap.activeDocPath,
        consumedInputPath: snap.consumedInputPath || null,
        sessionPaths: snap.sessionPaths.slice(0, 20),
        docFilter: snap.docFilter,
        showRepoDocs: snap.showRepoDocs,
        manualEdits: snap.manualEdits || {},
        docs: docsOut,
      };
    }
    return out;
  };

  const tiers = [
    { limit: 10, maxDocs: 6, maxDraftLen: 16000, maxUndo: 3, keepEdits: true },
    { limit: 8, maxDocs: 4, maxDraftLen: 10000, maxUndo: 0, keepEdits: true },
    { limit: 5, maxDocs: 3, maxDraftLen: 4000, maxUndo: 0, keepEdits: true },
    { limit: 3, maxDocs: 2, maxDraftLen: 0, maxUndo: 0, keepEdits: true },
    { limit: 1, maxDocs: 1, maxDraftLen: 0, maxUndo: 0, keepEdits: false },
  ];

  for (const tier of tiers) {
    const candidate = cloneWithLimits(ordered.slice(0, tier.limit), tier);
    if (utf8ByteLength(JSON.stringify(candidate)) <= MAX_KV_STATE_BYTES) {
      return candidate;
    }
  }
  // Minimal fallback: active doc pointer only for the most recent session
  const minimal = {};
  for (const [key, snap] of ordered.slice(0, 4)) {
    minimal[key] = {
      updatedAt: snap.updatedAt,
      workingDir: snap.workingDir,
      activeDocPath: snap.activeDocPath,
      consumedInputPath: snap.consumedInputPath || null,
      sessionPaths: snap.sessionPaths.slice(0, 10),
      docFilter: snap.docFilter,
      showRepoDocs: snap.showRepoDocs,
      docs: {},
    };
  }
  return minimal;
}

function scheduleKvPersist() {
  if (typeof fetch !== 'function') return;
  clearTimeout(kvPersistTimer);
  kvPersistTimer = setTimeout(async () => {
    kvPersistTimer = null;
    try {
      await hydrateSessionStoreFromKv();
      // Serialize read-modify-write with team presets so either save preserves the other.
      const pickedObj = {};
      for (const [scopeKey, set] of pickedDirsByScope.entries()) {
        if (set.size > 0) pickedObj[scopeKey] = [...set].slice(0, 12);
      }
      await flowEngine.patchKv({
        studioSessionStates: buildCompactKvPayload(),
        studioSessionPickedDirs: pickedObj,
      });
    } catch {
      // Non-fatal: in-memory persistence remains intact
    }
  }, 300);
}

cindy.onHostMessage(async (msg) => {
  if (msg.type !== 'tool-call') return;
  const { callId, tool, args = {} } = msg;

  try {
    if (tool === 'open_studio') {
      await hydrateSessionStoreFromKv();
      const ctx = args.session_context || null;
      const workingDir = ctx?.workdir_is_local ? ctx.workdir : null;
      const sessionId = ctx?.session_id || null;
      if (sessionId) flowEngine.updateForegroundSession(sessionId, workingDir || '');
      const scopeKey = resolveScopeKey(sessionId, workingDir);
      const initialPath = typeof args.path === 'string' ? args.path.trim() : null;
      if (workingDir && initialPath && (initialPath.startsWith('/') || initialPath.startsWith('~/'))) {
        try {
          const disc = await callWorker('fs/discoverExternal', {
            workingDir,
            candidates: [initialPath],
          });
          const dSet = getOrCreateSet(autoDirsByScope, scopeKey);
          const fSet = getOrCreateSet(autoFilesByScope, scopeKey);
          for (const d of disc?.dirs || []) dSet.add(d);
          for (const f of disc?.files || []) fSet.add(f);
        } catch {}
      }
      const payload = {
        workingDir,
        sessionId,
        readOnly: Boolean(ctx?.workdir_is_read_only),
        initialPath: initialPath || null,
        initialTab: initialPath ? 'doc' : (args.tab === 'doc' || args.tab === 'files' ? 'doc' : 'flow'),
      };
      let fileMeta = null;
      if (workingDir && initialPath) {
        try {
          const st = await callWorker('fs/stat', {
            workingDir,
            path: initialPath,
            ...getAuthPayload(sessionId || '', workingDir),
          }, 10000);
          if (st && typeof st.hash === 'string' && typeof st.version === 'string') {
            fileMeta = {
              path: st.path || initialPath,
              version: st.version,
              hash: st.hash,
              size: st.size,
              mtimeMs: st.mtimeMs,
              readOnly: Boolean(st.readOnly),
            };
          }
        } catch {}
      }
      const label = payload.initialPath
        ? (fileMeta
          ? `已打开协同编辑台：${payload.initialPath}（version=${fileMeta.version}，hash=${fileMeta.hash}）`
          : `已打开协同编辑台：${payload.initialPath}`)
        : '已打开协同编辑台。';
      await replyOk(
        callId,
        {
          opened: true,
          initialPath: payload.initialPath,
          initialTab: payload.initialTab,
          ...(fileMeta ? fileMeta : {}),
        },
        label,
        { _meta: { studioInit: payload } }
      );
      return;
    }

    if (tool === 'patch_document') {
      const ctx = args.session_context || null;
      if (!ctx?.workdir_is_local || !ctx.workdir) {
        await replyErr(callId, '当前任务没有可访问的本地工作目录，无法执行局部修改。');
        return;
      }
      if (ctx.workdir_is_read_only) {
        await replyErr(callId, '当前任务目录为只读模式，无法写入修改。');
        return;
      }
      const relPath = typeof args.path === 'string' ? args.path.trim() : '';
      const patches = Array.isArray(args.patches) ? args.patches : [];
      if (!relPath || patches.length === 0) {
        await replyErr(callId, '缺少文档路径或 patches 替换列表。');
        return;
      }
      const extErr = validateEditablePath(relPath, 'any');
      if (extErr) {
        await replyErr(callId, extErr);
        return;
      }
      const expectedVersion = typeof args.expectedVersion === 'string' ? args.expectedVersion.trim() : '';
      const expectedHash = typeof args.expectedHash === 'string' ? args.expectedHash.trim() : '';
      if (!expectedVersion && !expectedHash) {
        await replyErr(
          callId,
          'VERSION_REQUIRED: 缺少目标文件版本校验参数。Provide expectedHash (file SHA-256 hex) or expectedVersion (returned by open_studio({ path })).'
        );
        return;
      }
      const ext = getLowerFileExt(relPath);
      const workerMethod = ext === '.docx'
        ? 'fs/patchDocx'
        : (ext === '.html' || ext === '.htm')
          ? 'fs/patchHtml'
          : ext === '.srt'
            ? 'fs/patchSrt'
            : 'fs/patchText';
      const data = await callWorker(workerMethod, {
        workingDir: ctx.workdir,
        path: relPath,
        patches,
        ...(expectedVersion ? { expectedVersion } : {}),
        ...(expectedHash ? { expectedHash } : {}),
        ...getAuthPayload(ctx.session_id || '', ctx.workdir),
      });
      if (data?.conflict) {
        await replyErr(callId, data.message || '检测到文档已被外部修改，已阻止静默覆盖，请重新读取最新版本后再提交修改。');
        return;
      }
      if (!data?.ok) {
        await replyErr(callId, data?.message || '未能在文档中匹配到需要替换的原文。');
        return;
      }
      await replyOk(
        callId,
        data,
        `已局部替换 ${relPath} 中的 ${data.appliedCount} 处内容（已保留原排版并记录撤销快照）。`
      );
      return;
    }

    if (tool === 'studio_read') {
      const op = args.op;
      const p = args.payload || {};

      if (op === 'resolveSession') {
        const fg = flowEngine.getForegroundSession();
        const targetId = (typeof p.sessionId === 'string' && p.sessionId.trim()) ? p.sessionId.trim() : (fg.sessionId || '');
        if (!cindy.host || typeof cindy.host.call !== 'function') {
          await replyOk(callId, {
            sessionId: targetId || null,
            workingDir: (targetId && targetId === fg.sessionId && fg.workingDir) ? fg.workingDir : null,
            title: null,
            foregroundSession: fg,
            foregroundSeq: fg.seq,
          }, 'Host history unavailable.');
          return;
        }
        if (targetId && targetId === fg.sessionId && fg.workingDir) {
          await replyOk(callId, {
            sessionId: fg.sessionId,
            workingDir: fg.workingDir,
            title: null,
            foregroundSession: fg,
            foregroundSeq: fg.seq,
          }, `Resolved workspace: ${fg.workingDir}`);
          return;
        }
        let cursor;
        let found = null;
        for (let pageIdx = 0; pageIdx < 20 && !found; pageIdx++) {
          const listArgs = { device: 'local', include_deleted: false, time_field: 'activity', order: 'desc', limit: 200 };
          if (cursor) listArgs.cursor = cursor;
          const raw = await cindy.host.call('cindy_helper', 'list_sessions', listArgs);
          const data = parseMcpJson(raw);
          const sessions = Array.isArray(data.sessions) ? data.sessions : [];
          if (targetId) {
            found = sessions.find((s) => s.id === targetId || String(s.id).endsWith(`::${targetId}`)) || null;
          } else {
            found = sessions.find((s) => s.status === 'active' && s.workingDir) || sessions.find((s) => s.workingDir) || null;
          }
          if (!data.hasMore || !data.nextCursor) break;
          cursor = data.nextCursor;
        }
        await replyOk(callId, {
          sessionId: found?.id || targetId || null,
          workingDir: found?.workingDir || null,
          title: found?.title || null,
          foregroundSession: fg,
          foregroundSeq: fg.seq,
        }, found?.workingDir ? `Resolved workspace: ${found.workingDir}` : 'Workspace not found.');
        return;
      }

      if (op === 'listDocs') {
        await hydrateSessionStoreFromKv();
        const sessionId =
          (typeof p.sessionId === 'string' && p.sessionId.trim()) ||
          (typeof args.session_context?.session_id === 'string' && args.session_context.session_id.trim()) ||
          '';
        const scopeKey = resolveScopeKey(sessionId, p.workingDir);
        touchUiHeartbeat(scopeKey);
        const clientSessionPaths = new Set(
          Array.isArray(p.sessionPaths)
            ? p.sessionPaths.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
            : []
        );
        const savedSnap = sessionStateStore.get(scopeKey);
        if (savedSnap) {
          if (savedSnap.activeDocPath) clientSessionPaths.add(savedSnap.activeDocPath);
          if (Array.isArray(savedSnap.sessionPaths)) {
            for (const sp of savedSnap.sessionPaths) {
              if (typeof sp === 'string' && sp.trim()) clientSessionPaths.add(sp.trim());
            }
          }
        }

        let decodedCorpus = '';
        // Auto-discover documents and external target folders created/copied/mentioned in the current conversation
        if (sessionId && cindy.host && typeof cindy.host.call === 'function') {
          const cachedCorpus = sessionCorpusCache.get(sessionId);
          const nowMs = Date.now();
          if (cachedCorpus && !p.forceHistory && !dirtyCorpus.has(sessionId)) {
            decodedCorpus = cachedCorpus.corpus;
          } else {
            try {
              dirtyCorpus.delete(sessionId);
              const [rawConv, rawTools] = await Promise.all([
                cindy.host.call('cindy_helper', 'get_chat_history', {
                  session_ids: [sessionId],
                  roles: ['user', 'assistant'],
                  order: 'desc',
                  limit: 80,
                  include_rewound: false,
                  include_full_history: false,
                }),
                cindy.host.call('cindy_helper', 'get_chat_history', {
                  session_ids: [sessionId],
                  roles: ['tool_use'],
                  order: 'desc',
                  limit: 60,
                  include_rewound: false,
                  include_full_history: false,
                }),
              ]);
              if (rawConv?.isError || rawTools?.isError) throw new Error('History unavailable');
              const convParsed = parseMcpJson(rawConv);
              const toolParsed = parseMcpJson(rawTools);
              const convMsgs = Array.isArray(convParsed?.messages) ? convParsed.messages : [];
              const toolMsgs = Array.isArray(toolParsed?.messages) ? toolParsed.messages : [];
              const rawCorpus = extractMessageCorpusText([...convMsgs, ...toolMsgs]);

              decodedCorpus = rawCorpus;
              if (rawCorpus.includes('%')) {
                decodedCorpus = rawCorpus.replace(/(?:%[0-9A-Fa-f]{2})+/g, (seg) => {
                  try { return decodeURIComponent(seg); } catch { return seg; }
                });
              }
              sessionCorpusCache.set(sessionId, { corpus: decodedCorpus, fetchedAt: nowMs });
              if (sessionCorpusCache.size > 20) {
                const oldestSid = sessionCorpusCache.keys().next().value;
                sessionCorpusCache.delete(oldestSid);
              }

              const candidates = extractCandidatePathsFromCorpus(decodedCorpus);
              if (candidates.length > 0 && p.workingDir) {
                const disc = await callWorker('fs/discoverExternal', {
                  workingDir: p.workingDir,
                  candidates,
                  allowBareDirs: false,
                });
                const dSet = getOrCreateSet(autoDirsByScope, scopeKey);
                const fSet = getOrCreateSet(autoFilesByScope, scopeKey);
                for (const d of disc?.dirs || []) dSet.add(d);
                for (const f of disc?.files || []) fSet.add(f);
              }
            } catch {
              if (cachedCorpus) decodedCorpus = cachedCorpus.corpus;
              else {
                sessionCorpusCache.set(sessionId, { corpus: '', fetchedAt: nowMs });
                if (sessionCorpusCache.size > 20) sessionCorpusCache.delete(sessionCorpusCache.keys().next().value);
              }
            }
          }
        }

        const auth = getAuthPayload(sessionId, p.workingDir);
        const data = await callWorker('fs/listDocs', {
          workingDir: p.workingDir,
          maxDepth: p.maxDepth || 4,
          limit: p.limit || 200,
          ...auth,
        });

        let docs = Array.isArray(data.docs) ? data.docs : [];
        let simEdges = Array.isArray(data.simEdges) ? data.simEdges : [];

        // Strictly scope documents to THIS conversation:
        // 1) docs in external folders tracked/copied in this session or manually added to this session
        // 2) docs explicitly dragged in, opened, or saved in this session
        // 3) workspace docs mentioned/created/edited in this conversation's chat/tool history
        // 4) sibling docs inside the same non-root workspace subfolder as (2) or (3)
        if (sessionId) {
          const directHitPaths = new Set();
          const activeWorkspaceFolders = new Set();

          for (const doc of docs) {
            const isDirect =
              Boolean(doc.isExternal) ||
              clientSessionPaths.has(doc.path) ||
              (decodedCorpus && (
                hasBoundedMatch(decodedCorpus, doc.path) ||
                (!doc.isRepoDoc && doc.name.length >= 4 && hasBoundedMatch(decodedCorpus, doc.name))
              ));
            if (isDirect) {
              directHitPaths.add(doc.path);
              if (!doc.isExternal && doc.folder && !doc.isRepoDoc) {
                activeWorkspaceFolders.add(doc.folder);
              }
            }
          }

          docs = docs.filter((doc) => {
            if (directHitPaths.has(doc.path)) return true;
            if (!doc.isExternal && !doc.isRepoDoc && doc.folder && activeWorkspaceFolders.has(doc.folder)) {
              return true;
            }
            return false;
          });

          const keptPaths = new Set(docs.map((d) => d.path));
          simEdges = simEdges.filter((e) => e && keptPaths.has(e.a) && keptPaths.has(e.b));
        }

        const pickedSet = pickedDirsByScope.get(scopeKey) || new Set();
        const enrichedRoots = (Array.isArray(data.externalRoots) ? data.externalRoots : []).map((r) => ({
          ...r,
          source: pickedSet.has(normalizeDirPath(r.path)) ? 'manual' : 'auto',
        }));

        await replyOk(
          callId,
          { ...data, docs, simEdges, externalRoots: enrichedRoots },
          `Found ${docs.length} session documents.`
        );
        return;
      }

      if (op === 'tree') {
        const data = await callWorker('fs/tree', {
          workingDir: p.workingDir,
          query: p.query || '',
          showHidden: Boolean(p.showHidden),
          maxDepth: p.maxDepth || 5,
        });
        await replyOk(callId, data, `Loaded ${data.totalEntries} workspace entries.`);
        return;
      }

      if (op === 'open') {
        await hydrateSessionStoreFromKv();
        const sid = p.sessionId || args.session_context?.session_id || '';
        const scopeKey = resolveScopeKey(sid, p.workingDir);
        touchUiHeartbeat(scopeKey);
        if (pendingOpenFileRequest && p.path === pendingOpenFileRequest.path) {
          consumePendingOpenFile(scopeKey, p.path);
        }
        const data = await callWorker('fs/open', {
          workingDir: p.workingDir,
          path: p.path,
          sheetName: p.sheetName || null,
          rowOffset: p.rowOffset || 0,
          ...getAuthPayload(sid, p.workingDir),
        }, 60000);
        await replyOk(callId, data, `Opened ${data.path}`);
        return;
      }

      if (op === 'openLocal') {
        await hydrateSessionStoreFromKv();
        const sid = p.sessionId || args.session_context?.session_id || '';
        const data = await callWorker('fs/openLocal', {
          workingDir: p.workingDir,
          path: p.path,
          mode: p.mode === 'reveal' ? 'reveal' : 'open',
          ...getAuthPayload(sid, p.workingDir),
        }, 15000);
        await replyOk(
          callId,
          data,
          data.mode === 'reveal' ? `Revealed ${data.path} in file manager.` : `Opened ${data.path} with local app.`
        );
        return;
      }

      if (op === 'stat') {
        await hydrateSessionStoreFromKv();
        const sid = p.sessionId || args.session_context?.session_id || '';
        const scopeKey = resolveScopeKey(sid, p.workingDir);
        touchUiHeartbeat(scopeKey);
        const pendingOpen = consumePendingOpenFile(scopeKey);
        const fg = flowEngine.getForegroundSession();
        const data = await callWorker('fs/stat', {
          workingDir: p.workingDir,
          path: p.path,
          ...getAuthPayload(sid, p.workingDir),
        }, 10000);
        await replyOk(
          callId,
          {
            ...data,
            ...(pendingOpen ? { pendingOpenFile: pendingOpen } : {}),
            foregroundSession: fg,
            foregroundSeq: fg.seq,
          },
          `Stat ${data.path}`
        );
        return;
      }

      if (op === 'pollOpenFile') {
        // Foreground checks must never consume a pending document or wait for disk/history.
        if (p.foregroundOnly) {
          const fg = flowEngine.getForegroundSession();
          await replyOk(callId, {
            foregroundSession: fg, foregroundSeq: fg.seq,
            hasLocalConsumer: activeConsumerSessions.has(fg.sessionId),
          }, 'Foreground.');
          return;
        }
        await hydrateSessionStoreFromKv();
        const sid = p.sessionId || args.session_context?.session_id || '';
        const scopeKey = resolveScopeKey(sid, p.workingDir);
        touchUiHeartbeat(scopeKey);
        const pendingOpen = consumePendingOpenFile(scopeKey);
        const fg = flowEngine.getForegroundSession();
        await replyOk(
          callId,
          { pendingOpenFile: pendingOpen, foregroundSession: fg, foregroundSeq: fg.seq },
          pendingOpen ? 'File open request ready.' : 'Idle.'
        );
        return;
      }

      if (op === 'getSessionState') {
        await hydrateSessionStoreFromKv();
        const key = typeof p.sessionKey === 'string' ? p.sessionKey.trim() : '';
        const reqDir = normalizeDirPath(p.workingDir);
        const stored = key ? sessionStateStore.get(key) || null : null;
        if (stored && (!reqDir || !stored.workingDir || stored.workingDir === reqDir)) {
          await replyOk(callId, { found: true, state: stored }, 'Loaded saved session state.');
          return;
        }
        await replyOk(callId, { found: false, state: null }, 'No saved session state.');
        return;
      }

      if (op === 'docxMedia') {
        await hydrateSessionStoreFromKv();
        const sid = p.sessionId || args.session_context?.session_id || '';
        const data = await callWorker('fs/readDocxMediaChunk', {
          workingDir: p.workingDir,
          path: p.path,
          zipPath: p.zipPath,
          offset: p.offset || 0,
          length: p.length || 360000,
          ...getAuthPayload(sid, p.workingDir),
        }, 30000);
        await replyOk(callId, data, `Read docx media chunk at offset ${data.offset}`);
        return;
      }

      if (op === 'readChunk' || op === 'chunk') {
        await hydrateSessionStoreFromKv();
        const sid = p.sessionId || args.session_context?.session_id || '';
        const data = await callWorker('fs/readChunk', {
          workingDir: p.workingDir,
          path: p.path,
          offset: p.offset || 0,
          length: p.length || 360000,
          ...getAuthPayload(sid, p.workingDir),
        }, 30000);
        await replyOk(callId, data, `Read chunk at offset ${data.offset}`);
        return;
      }

      if (op === 'trajectory') {
        if (!cindy.host || typeof cindy.host.call !== 'function') {
          throw new Error('Host history capability is unavailable in this Cindy version.');
        }
        const queryArgs = {
          session_ids: [p.sessionId],
          roles: ['user', 'assistant', 'thinking', 'tool_use', 'tool_result', 'error'],
          order: 'asc',
          limit: Math.min(200, Math.max(1, Number(p.limit) || 120)),
        };
        if (p.cursor) queryArgs.cursor = p.cursor;
        const raw = await cindy.host.call('cindy_helper', 'get_chat_history', queryArgs);
        const page = parseMcpJson(raw);
        await replyOk(callId, {
          messages: Array.isArray(page.messages) ? page.messages : [],
          hasMore: Boolean(page.hasMore),
          nextCursor: page.nextCursor || null,
        }, 'Loaded trajectory page.');
        return;
      }

      throw new Error(`Unknown read op: ${op}`);
    }

    if (tool === 'studio_write') {
      const op = args.op;
      if (args.session_context?.workdir_is_read_only && /^(?:saveText|saveDocx|patch|undo|importFile)/.test(op)) {
        await replyErr(callId, '当前任务目录为只读模式，无法写入修改。');
        return;
      }
      const p = args.payload || {};

      const sid = p.sessionId || args.session_context?.session_id || '';
      const scopeKey = resolveScopeKey(sid, p.workingDir);

      if (op === 'saveText') {
        const extErr = validateEditablePath(p.path, 'text');
        if (extErr) { await replyErr(callId, extErr); return; }
        await hydrateSessionStoreFromKv();
        const data = await callWorker('fs/saveText', {
          workingDir: p.workingDir,
          path: p.path,
          content: p.content,
          expectedVersion: p.expectedVersion,
          expectedHash: p.expectedHash,
          readToken: p.readToken,
          truncated: p.truncated,
          readOnly: p.readOnly,
          exclusive: Boolean(p.exclusive),
          ...getAuthPayload(sid, p.workingDir),
        });
        await replyOk(callId, data, data?.conflict ? (data.message || 'Conflict detected.') : `Saved ${data.path} (${data.bytes} bytes).`);
        return;
      }

      if (op === 'saveDocx') {
        const extErr = validateEditablePath(p.path, 'docx');
        if (extErr) { await replyErr(callId, extErr); return; }
        await hydrateSessionStoreFromKv();
        const data = await callWorker('fs/saveDocx', {
          workingDir: p.workingDir,
          path: p.path,
          paragraphEdits: p.paragraphEdits || [],
          tableEdits: p.tableEdits || [],
          appendParagraphs: p.appendParagraphs || [],
          expectedVersion: p.expectedVersion,
          expectedHash: p.expectedHash,
          ...getAuthPayload(sid, p.workingDir),
        });
        await replyOk(callId, data, data?.conflict ? (data.message || 'Conflict detected.') : `Saved ${data.path} (${data.bytes} bytes).`);
        return;
      }

      if (op === 'patchDocx') {
        const extErr = validateEditablePath(p.path, 'docx');
        if (extErr) { await replyErr(callId, extErr); return; }
        await hydrateSessionStoreFromKv();
        const data = await callWorker('fs/patchDocx', {
          workingDir: p.workingDir,
          path: p.path,
          patches: p.patches || [],
          expectedVersion: p.expectedVersion,
          expectedHash: p.expectedHash,
          ...getAuthPayload(sid, p.workingDir),
        });
        await replyOk(callId, data, data?.conflict ? (data.message || 'Conflict detected.') : `Patched ${data.appliedCount || 0} span(s) in ${data.path}.`);
        return;
      }

      if (op === 'undoDocx') {
        const extErr = validateEditablePath(p.path, 'docx');
        if (extErr) { await replyErr(callId, extErr); return; }
        await hydrateSessionStoreFromKv();
        const data = await callWorker('fs/undoDocx', {
          workingDir: p.workingDir,
          path: p.path,
          expectedVersion: p.expectedVersion,
          expectedHash: p.expectedHash,
          ...getAuthPayload(sid, p.workingDir),
        });
        await replyOk(callId, data, data?.conflict ? (data.message || 'Undo conflict.') : `Restored previous version of ${data.path}.`);
        return;
      }

      if (op === 'patchText') {
        const extErr = validateEditablePath(p.path, 'text');
        if (extErr) { await replyErr(callId, extErr); return; }
        await hydrateSessionStoreFromKv();
        const data = await callWorker('fs/patchText', {
          workingDir: p.workingDir,
          path: p.path,
          patches: p.patches || [],
          expectedVersion: p.expectedVersion,
          expectedHash: p.expectedHash,
          readToken: p.readToken,
          truncated: p.truncated,
          readOnly: p.readOnly,
          ...getAuthPayload(sid, p.workingDir),
        });
        await replyOk(callId, data, data?.conflict ? (data.message || 'Conflict detected.') : `Patched ${data.appliedCount || 0} span(s) in ${data.path}.`);
        return;
      }

      if (op === 'patchHtml') {
        const extErr = validateEditablePath(p.path, 'html');
        if (extErr) { await replyErr(callId, extErr); return; }
        await hydrateSessionStoreFromKv();
        const data = await callWorker('fs/patchHtml', {
          workingDir: p.workingDir,
          path: p.path,
          patches: p.patches || [],
          ...(typeof p.baseContent === 'string' ? { baseContent: p.baseContent } : {}),
          expectedVersion: p.expectedVersion,
          expectedHash: p.expectedHash,
          readToken: p.readToken,
          truncated: p.truncated,
          readOnly: p.readOnly,
          ...getAuthPayload(sid, p.workingDir),
        });
        await replyOk(callId, data, data.ok ? `Patched ${data.appliedCount || 0} HTML text span(s) in ${data.path}.` : (data.message || 'HTML patch skipped.'));
        return;
      }

      if (op === 'patchSrt') {
        const extErr = validateEditablePath(p.path, 'srt');
        if (extErr) { await replyErr(callId, extErr); return; }
        await hydrateSessionStoreFromKv();
        const data = await callWorker('fs/patchSrt', {
          workingDir: p.workingDir,
          path: p.path,
          patches: p.patches || [],
          expectedVersion: p.expectedVersion,
          expectedHash: p.expectedHash,
          readToken: p.readToken,
          truncated: p.truncated,
          readOnly: p.readOnly,
          ...getAuthPayload(sid, p.workingDir),
        });
        await replyOk(callId, data, data.ok ? `Patched ${data.appliedCount || 0} subtitle cue(s) in ${data.path}.` : (data.message || 'SRT patch skipped.'));
        return;
      }

      if (op === 'undoText') {
        const extErr = validateEditablePath(p.path, 'text');
        if (extErr) { await replyErr(callId, extErr); return; }
        await hydrateSessionStoreFromKv();
        const data = await callWorker('fs/undoText', {
          workingDir: p.workingDir,
          path: p.path,
          expectedVersion: p.expectedVersion,
          expectedHash: p.expectedHash,
          readToken: p.readToken,
          truncated: p.truncated,
          readOnly: p.readOnly,
          ...getAuthPayload(sid, p.workingDir),
        });
        await replyOk(callId, data, data?.conflict ? (data.message || 'Undo conflict.') : `Restored previous version of ${data.path}.`);
        return;
      }

      if (op === 'pickFolder') {
        await hydrateSessionStoreFromKv();
        if (!cindy || typeof cindy.pick !== 'function') {
          await replyErr(callId, '当前 Cindy 版本暂不支持系统目录选择器');
          return;
        }
        const picked = await cindy.pick({
          mode: 'directory',
          title: '选择当前对话要关联的文档文件夹',
          callId,
        });
        if (!picked || !picked.ok || !picked.path) {
          await replyOk(callId, { ok: false, cancelled: true }, 'Cancelled folder picker.');
          return;
        }
        const normPath = normalizeDirPath(picked.path);
        const set = getOrCreateSet(pickedDirsByScope, scopeKey);
        set.add(normPath);
        const dismissed = getOrCreateSet(dismissedDirsByScope, scopeKey);
        dismissed.delete(normPath);
        scheduleKvPersist();
        await replyOk(
          callId,
          { ok: true, path: normPath, name: picked.name || normPath },
          `Added folder: ${picked.name || normPath}`
        );
        return;
      }

      if (op === 'removeFolder') {
        await hydrateSessionStoreFromKv();
        const targetDir = normalizeDirPath(p.folderPath || '');
        if (targetDir) {
          pickedDirsByScope.get(scopeKey)?.delete(targetDir);
          autoDirsByScope.get(scopeKey)?.delete(targetDir);
          getOrCreateSet(dismissedDirsByScope, scopeKey).add(targetDir);
          scheduleKvPersist();
        }
        await replyOk(callId, { ok: true, removed: targetDir }, 'Removed folder.');
        return;
      }

      if (op === 'registerExternal') {
        await hydrateSessionStoreFromKv();
        const rawPaths = Array.isArray(p.paths) ? p.paths : (p.path ? [p.path] : []);
        const disc = await callWorker('fs/discoverExternal', {
          workingDir: p.workingDir,
          candidates: rawPaths,
          allowBareDirs: !p.fileOnly,
        });
        const pSet = getOrCreateSet(pickedDirsByScope, scopeKey);
        const fSet = getOrCreateSet(autoFilesByScope, scopeKey);
        const dismissed = getOrCreateSet(dismissedDirsByScope, scopeKey);
        for (const d of p.fileOnly ? [] : disc?.dirs || []) {
          pSet.add(d);
          dismissed.delete(d);
        }
        for (const f of disc?.files || []) fSet.add(f);
        if (!p.fileOnly && disc?.dirs?.length) scheduleKvPersist();
        await replyOk(callId, { ok: true, dirs: p.fileOnly ? [] : disc?.dirs || [], files: disc?.files || [] }, 'Registered external paths.');
        return;
      }

      if (op === 'importFile') {
        await hydrateSessionStoreFromKv();
        const data = await callWorker('fs/importFile', {
          workingDir: p.workingDir,
          fileName: p.fileName,
          base64: p.base64,
          lastModified: Number(p.lastModified) || 0,
          targetDir: p.targetDir || '',
          targetSubdir: p.targetSubdir || '',
          ...getAuthPayload(sid, p.workingDir),
        }, 30000);
        if (data?.boundOriginal && data.isExternal && data.dir) {
          const pSet = getOrCreateSet(pickedDirsByScope, scopeKey);
          const fSet = getOrCreateSet(autoFilesByScope, scopeKey);
          const dismissed = getOrCreateSet(dismissedDirsByScope, scopeKey);
          pSet.add(data.dir);
          dismissed.delete(data.dir);
          if (data.path) fSet.add(data.path);
          scheduleKvPersist();
        }
        await replyOk(
          callId,
          data,
          data?.boundOriginal ? `Bound original ${data.path}` : `Imported ${data.path}`
        );
        return;
      }

      if (op === 'saveXlsx') {
        const data = await callWorker('fs/saveXlsx', {
          workingDir: p.workingDir,
          path: p.path,
          sheetName: p.sheetName,
          edits: p.edits || [],
          appendRows: p.appendRows || 0,
        });
        await replyOk(callId, data, `Saved ${data.path} (${data.bytes} bytes).`);
        return;
      }

      if (op === 'savePptx') {
        const data = await callWorker('fs/savePptx', {
          workingDir: p.workingDir,
          path: p.path,
          slidePath: p.slidePath,
          shapeEdits: p.shapeEdits || [],
          notesPath: p.notesPath ?? null,
          notesText: p.notesText ?? null,
        });
        await replyOk(callId, data, `Saved ${data.path} (${data.bytes} bytes).`);
        return;
      }

      if (op === 'writeBinary') {
        if (p.op === 'begin') {
          const data = await callWorker('fs/writeBinaryBegin', { workingDir: p.workingDir, path: p.path });
          await replyOk(callId, data, 'Upload started');
          return;
        }
        if (p.op === 'chunk') {
          const data = await callWorker('fs/writeBinaryChunk', { uploadId: p.uploadId, base64: p.base64 });
          await replyOk(callId, data, 'Chunk received');
          return;
        }
        if (p.op === 'commit') {
          const data = await callWorker('fs/writeBinaryCommit', { uploadId: p.uploadId });
          await replyOk(callId, data, `Saved ${data.path} (${data.bytes} bytes).`);
          return;
        }
        throw new Error('Unsupported binary write op');
      }

      if (op === 'createFile') {
        const data = await callWorker('fs/createFile', {
          workingDir: p.workingDir,
          path: p.path,
          content: p.content || '',
        });
        await replyOk(callId, data, `Created ${data.path}`);
        return;
      }

      if (op === 'saveSessionState') {
        await hydrateSessionStoreFromKv();
        const key = typeof p.sessionKey === 'string' ? p.sessionKey.trim() : '';
        if (!key) {
          await replyOk(callId, { ok: false }, 'Missing sessionKey.');
          return;
        }
        const clean = sanitizeSessionSnapshot({
          ...(p.state && typeof p.state === 'object' ? p.state : {}),
          workingDir: p.workingDir || p.state?.workingDir || '',
          updatedAt: Number.isFinite(Number(p.state?.updatedAt)) ? Number(p.state.updatedAt) : Date.now(),
        });
        if (!clean) {
          await replyOk(callId, { ok: false }, 'Invalid session state.');
          return;
        }
        const prev = sessionStateStore.get(key);
        if (!prev || clean.updatedAt >= (prev.updatedAt || 0)) {
          sessionStateStore.set(key, clean);
          pruneSessionStore();
          scheduleKvPersist();
        }
        await replyOk(callId, { ok: true, updatedAt: clean.updatedAt }, 'Saved session state.');
        return;
      }

      throw new Error(`Unknown write op: ${op}`);
    }

    if (tool === 'studio_ai_edit') {
      const items = Array.isArray(args.items) ? args.items.filter((it) => it && typeof it.selectedText === 'string' && it.selectedText.length > 0) : [];
      if (items.length === 0) {
        await replyErr(callId, '没有需要修改的选中文字');
        return;
      }
      const globalInstruction = typeof args.globalInstruction === 'string' ? args.globalInstruction.trim() : '';
      const includeSessionContext = Boolean(args.includeSessionContext);
      const sessionId = typeof args.sessionId === 'string' ? args.sessionId.trim() : '';

      let chatContextBlock = '';
      if (includeSessionContext && sessionId && cindy.host && typeof cindy.host.call === 'function') {
        try {
          const rawHist = await cindy.host.call('cindy_helper', 'get_chat_history', {
            session_ids: [sessionId],
            roles: ['user', 'assistant'],
            order: 'desc',
            limit: 12,
            include_rewound: false,
            include_full_history: false,
          });
          const hist = parseMcpJson(rawHist);
          const msgs = Array.isArray(hist?.messages) ? hist.messages.slice().reverse() : [];
          const snippets = [];
          let charBudget = 4500;
          for (const m of msgs) {
            const roleLabel = m.role === 'user' ? '用户' : '助手';
            const text = typeof m.content === 'string'
              ? m.content
              : Array.isArray(m.content)
                ? m.content.map((b) => (typeof b === 'string' ? b : b?.text || '')).join('\n')
                : String(m.text || '');
            const clean = text.replace(/\s+/g, ' ').trim();
            if (!clean) continue;
            const clipped = clean.slice(0, 600);
            if (charBudget - clipped.length < 0) break;
            charBudget -= clipped.length;
            snippets.push(`${roleLabel}：${clipped}`);
          }
          if (snippets.length > 0) {
            chatContextBlock = `\n当前对话近期上下文（仅用于保持术语、语气和背景一致，绝对不要把对话内容直接照搬进替换结果）：\n${snippets.join('\n')}`;
          }
        } catch {
          // Non-fatal: continue without chat history if unavailable
        }
      }

      const payloadForPrompt = items.map((it) => ({
        id: String(it.id),
        selectedText: it.selectedText,
        context: typeof it.context === 'string' ? it.context.slice(0, 600) : '',
        instruction: (typeof it.instruction === 'string' && it.instruction.trim()) ? it.instruction.trim() : '润色修改，使表达更自然准确',
      }));

      const prompt = [
        '你是一个精准的文档局部校对与润色助手。请仅针对每一项的 selectedText 生成局部替换文本，绝对不要重写整段或复述上下文。',
        '严格遵守以下规则：',
        '1. replacement 只能包含替换 selectedText 的内容，不能包含 context 中位于 selectedText 前后的未选中文字。',
        '2. 替换后直接拼回 context 时，语法、标点、语气和空格应自然衔接。',
        '3. 只返回合法 JSON，不要附带任何解释或多余文字，格式严格为：',
        '{"edits":[{"id":"原id","replacement":"替换后的局部文本"}]}',
        chatContextBlock,
        globalInstruction ? `\n整体补充要求：${globalInstruction}` : '',
        `\n待局部修改条目（JSON）：\n${JSON.stringify(payloadForPrompt, null, 2)}`,
      ].filter(Boolean).join('\n');

      const aiRes = await cindy.send({
        type: 'cindy-request',
        kind: 'oneshot_text',
        prompt,
        expectJson: true,
        callId,
      });

      if (!aiRes || !aiRes.ok) {
        const code = aiRes?.errorCode || '';
        if (code === 'NO_CANDIDATE') {
          await replyErr(callId, '当前未配置 Cindy 快速文本通道，请在设置里启用快速模型，或点「填入主对话」手动发送。');
          return;
        }
        if (code === 'CANCELLED') {
          await replyErr(callId, '已取消本次 AI 修改');
          return;
        }
        await replyErr(callId, aiRes?.message || 'AI 局部修改暂时不可用，请稍后重试');
        return;
      }

      let rawText = String(aiRes.text || '').trim();
      rawText = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      let parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        const m = rawText.match(/\{[\s\S]*\}/);
        if (!m) {
          await replyErr(callId, 'AI 返回格式异常，请重试');
          return;
        }
        parsed = JSON.parse(m[0]);
      }

      const rawEdits = Array.isArray(parsed?.edits) ? parsed.edits : [];
      const editMap = new Map();
      for (const e of rawEdits) {
        if (e && e.id !== undefined && typeof e.replacement === 'string') {
          editMap.set(String(e.id), e.replacement);
        }
      }
      const edits = items
        .filter((it) => editMap.has(String(it.id)))
        .map((it) => ({
          id: String(it.id),
          original: it.selectedText,
          replacement: editMap.get(String(it.id)),
        }));
      const missingIds = items
        .filter((it) => !editMap.has(String(it.id)))
        .map((it) => String(it.id));

      if (edits.length === 0) {
        await replyErr(callId, '未解析到有效的局部修改结果，请重试');
        return;
      }

      await replyOk(
        callId,
        { edits, missingIds, model: aiRes.model || null, usedChatContext: Boolean(chatContextBlock) },
        `Generated ${edits.length} inline edit(s).`
      );
      return;
    }

    if (
      tool === 'flow_snapshot'
      || tool === 'flow_overview'
      || tool === 'flow_complete_session'
      || tool === 'flow_worker_detail'
      || tool === 'flow_open_session'
      || tool === 'flow_node_feed'
      || tool === 'flow_interaction_detail'
      || tool === 'flow_interaction_answer'
      || tool === 'flow_sessions'
      || tool === 'flow_team_options'
      || tool === 'flow_save_presets'
      || tool === 'flow_launch_team'
      || tool === 'flow_pick_model'
    ) {
      let res;
      if (tool === 'flow_snapshot') res = await flowEngine.handleFlowSnapshot(args);
      else if (tool === 'flow_overview') res = await flowEngine.handleFlowOverview(args);
      else if (tool === 'flow_complete_session') res = await flowEngine.handleFlowCompleteSession(args);
      else if (tool === 'flow_worker_detail') res = await flowEngine.handleFlowWorkerDetail(args);
      else if (tool === 'flow_open_session') res = await flowEngine.handleFlowOpenSession(args);
      else if (tool === 'flow_node_feed') res = await flowEngine.handleFlowNodeFeed(args);
      else if (tool === 'flow_interaction_detail') res = await flowEngine.handleFlowInteractionDetail(args);
      else if (tool === 'flow_interaction_answer') res = await flowEngine.handleFlowInteractionAnswer(args);
      else if (tool === 'flow_sessions') res = await flowEngine.handleFlowSessions(args);
      else if (tool === 'flow_team_options') res = await flowEngine.handleFlowTeamOptions(args);
      else if (tool === 'flow_save_presets') res = await flowEngine.handleFlowSavePresets(args);
      else if (tool === 'flow_launch_team') res = await flowEngine.handleFlowLaunchTeam(args);
      else res = await flowEngine.handleFlowPickModel(args);

      if (!res?.ok) {
        await replyErr(callId, res?.message || `Workflow tool ${tool} failed.`);
        return;
      }
      await replyOk(callId, res.payload || {}, 'OK');
      return;
    }

    await replyErr(callId, `Unknown tool: ${tool}`);
  } catch (err) {
    await replyErr(callId, err instanceof Error ? err.message : String(err));
  }
});

let titlebarConsumerRevision = 0;

function syncTitlebarVisibility(consumers) {
  if (!Array.isArray(consumers)) return;
  const previous = new Set(activeConsumerSessions);
  activeConsumerSessions.clear();
  for (const c of consumers) {
    if (c?.id !== 'titlebar-editor') continue;
    const sid = [c.sessionId, c.session_id, c.companionSessionId, c.taskId]
      .find(value => typeof value === 'string' && value.trim())?.trim() || '';
    if (!c.deviceId && sid) activeConsumerSessions.add(sid);
    if (typeof cindy.ui?.updateContribution === 'function') {
      void cindy.ui.updateContribution('titlebar-editor', () => ({ visible: !!sid }), c).catch(() => {});
    }
  }
  const local = [...activeConsumerSessions];
  const added = local.filter(sid => !previous.has(sid));
  for (const sid of added) touchVisibleRevision(sid);
  for (const sid of previous) {
    if (!activeConsumerSessions.has(sid)) touchVisibleRevision(sid);
  }
  // A reordered split view has no new focus information. Keep the last explicit switch.
  const next = local.length === 1 ? local[0] : added.length === 1 ? added[0] : '';
  if (next && next !== flowEngine.getForegroundSession().sessionId) {
    flowEngine.updateForegroundSession(next, '');
  }
}

async function handleFileOpenerEvent(msg) {
  const requestId = typeof msg?.requestId === 'string' ? msg.requestId : '';
  const targetPath = typeof msg?.data?.path === 'string' ? msg.data.path.trim() : '';
  const deadline = Number.isFinite(Number(msg?.deadline)) ? Number(msg.deadline) : (Date.now() + 14_000);
  const sendResult = async (ok) => {
    if (!requestId) return;
    try {
      await cindy.send({ type: 'file-open-result', requestId, ok: Boolean(ok) });
    } catch {}
  };

  if (!requestId || !targetPath) {
    await sendResult(false);
    return;
  }

  // Never log or send targetPath over network; validate locally and hand off to 协同编辑台 only.
  try {
    await hydrateSessionStoreFromKv();
    const checkTimeout = Math.max(1500, Math.min(4000, deadline - Date.now() - 1200));
    if (checkTimeout <= 400) {
      await sendResult(false);
      return;
    }
    const checked = await callWorker('fs/checkFileOpenerTarget', { path: targetPath }, checkTimeout);
    if (!checked?.ok || !checked.path) {
      await sendResult(false);
      return;
    }

    // Authorize target file for active sessions so 协同编辑台 can open it immediately.
    const scopes = new Set();
    if (lastActiveUiScopeKey) scopes.add(lastActiveUiScopeKey);
    for (const sid of activeConsumerSessions) {
      const sk = resolveScopeKey(sid, '');
      if (sk) scopes.add(sk);
    }
    if (scopes.size === 0) scopes.add('__global__');
    for (const sk of scopes) {
      getOrCreateSet(autoFilesByScope, sk).add(checked.path);
    }

    // Only claim ok:true when an active 协同编辑台 sidebar view actually accepts and opens the file
    // before the deadline; otherwise reply ok:false promptly so Cindy falls back to the OS default app.
    if (!hasActiveUiClient()) {
      await sendResult(false);
      return;
    }

    const waitMs = Math.max(400, Math.min(3500, deadline - Date.now() - 800));
    const opened = await new Promise((resolve) => {
      if (pendingOpenFileRequest) {
        try { pendingOpenFileRequest.resolve(false); } catch {}
      }
      const reqId = `open-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const timer = setTimeout(() => {
        if (pendingOpenFileRequest && pendingOpenFileRequest.id === reqId) {
          pendingOpenFileRequest = null;
        }
        resolve(false);
      }, waitMs);
      pendingOpenFileRequest = {
        id: reqId,
        path: checked.path,
        createdAt: Date.now(),
        resolve: (accepted) => {
          clearTimeout(timer);
          resolve(Boolean(accepted));
        },
      };
    });

    await sendResult(opened);
  } catch {
    await sendResult(false);
  }
}

cindy.onHostMessage((msg) => {
  if (msg?.type === 'ui-consumers' && Array.isArray(msg.consumers)) {
    titlebarConsumerRevision++;
    syncTitlebarVisibility(msg.consumers);
    return;
  }
  if (msg?.type === 'host-context-changed') notifyChancery?.('locale');
  if (msg?.type === 'companions-changed') {
    notifyChancery?.();
    flowEngine.handleCompanionsChanged(msg);
    return;
  }
  if (msg?.type === 'event' && msg?.name === 'open-file') {
    void handleFileOpenerEvent(msg);
    return;
  }
  if (
    msg?.type === 'event'
    && (
      msg.name === 'did-session-switched'
      || msg.name === 'did-session-updated'
      || msg.name === 'did-session-archived'
      || msg.name === 'did-tool-execution'
      || msg.name === 'did-task-state-changed'
      || msg.name === 'did-message-created'
    )
  ) {
    if (msg.dropped) sessionCorpusCache.clear();
    if (msg.name === 'did-message-created' || msg.name === 'did-tool-execution') {
      const sid = msg.data?.sessionId || msg.data?.session_id;
      if (sid) dirtyCorpus.add(sid);
      if (dirtyCorpus.size > 128) dirtyCorpus.delete(dirtyCorpus.values().next().value);
    }
    flowEngine.handleHostEvent(msg);
    const progress=msg.name==='did-tool-execution' ||
      (msg.name==='did-message-created' && msg.data?.role==='assistant');
    notifyChancery?.(progress && !msg.dropped ? 'activity' : 'invalidate');
  }
});

if (typeof cindy.ping === 'function') {
  const rev = titlebarConsumerRevision;
  void cindy.ping().then((res) => {
    if (rev === titlebarConsumerRevision && res && Array.isArray(res.nativeUiConsumers)) {
      syncTitlebarVisibility(res.nativeUiConsumers);
    }
  }).catch(() => {});
}
