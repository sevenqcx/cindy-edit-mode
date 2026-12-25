import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import {
  atomicWriteFile,
  classifyFile,
  discoverExternalCandidates,
  getMimeType,
  listDocumentsMulti,
  resolveAllowedPath,
  resolveSafePath,
  scanTree,
} from './pathGuard.js';
import { enrichDocumentsWithFingerprints } from './docFingerprint.js';
import { readDocx, readDocxMediaChunk, saveDocx, undoDocx, canUndoDocx, patchDocxSubstrings } from './docxHandler.js';
import { patchHtmlVisibleText } from './htmlPatcher.js';
import { patchSrtCues } from './srtUtils.js';
import { readSpreadsheet, saveSpreadsheet } from './xlsxHandler.js';
import { readPptx, savePptx } from './pptxHandler.js';

const MAX_STDOUT_BYTES = 920_000; // Strictly under Cindy's 1MB JSON-RPC stdout line limit
const DEFAULT_CHUNK_BYTES = 360_000; // ~480KB base64, safely under 920KB JSON envelope
const MAX_INLINE_TEXT_BYTES = 520_000;
const SAFE_LOCAL_OPEN_EXTS = new Set(['.docx', '.md', '.markdown', '.txt', '.srt', '.html', '.htm', '.pdf', '.xlsx', '.pptx', '.csv']);
const FILE_OPENER_EXTS = new Set(['.docx', '.md', '.txt', '.srt']);
const IMPORTABLE_EXTS = new Set(['.docx', '.md', '.markdown', '.txt', '.srt', '.html', '.htm', '.pdf']);

function escapeMdfindValue(str) {
  return String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\*/g, '\\*');
}

function isCindyInternalPath(absPath) {
  const norm = String(absPath || '').replace(/\\/g, '/');
  return (
    norm.includes('/Library/Application Support/Cindy/') ||
    norm.includes('/Library/Application Support/CindyGlobal/') ||
    norm.includes('/.Trash/') ||
    norm.includes('/Library/Caches/') ||
    norm.includes('/node_modules/')
  );
}

function querySpotlightByExactName(fileName) {
  if (process.platform !== 'darwin' || !fileName) return Promise.resolve([]);
  const query = `kMDItemFSName == "${escapeMdfindValue(fileName)}"`;
  return new Promise((resolve) => {
    execFile(
      '/usr/bin/mdfind',
      [query],
      { timeout: 2500, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve([]);
          return;
        }
        const lines = String(stdout)
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        resolve(lines);
      }
    );
  });
}

function collectFallbackCandidatesByName(fileName, authOpts = {}) {
  const out = [];
  const home = os.homedir();
  const baseDirs = new Set();
  for (const r of Array.isArray(authOpts.extraRoots) ? authOpts.extraRoots : []) {
    if (!r || typeof r !== 'string') continue;
    const abs = path.resolve(r);
    baseDirs.add(abs);
    // Also check sibling folders of known project roots (e.g., 02_xxx next to 01_xxx)
    const parent = path.dirname(abs);
    if (parent && parent !== abs && parent !== home && parent !== path.parse(parent).root) {
      baseDirs.add(parent);
      try {
        for (const ent of fs.readdirSync(parent, { withFileTypes: true })) {
          if (ent.isDirectory() && !ent.name.startsWith('.')) {
            baseDirs.add(path.join(parent, ent.name));
          }
        }
      } catch {}
    }
  }
  baseDirs.add(path.join(home, 'Desktop'));
  baseDirs.add(path.join(home, 'Downloads'));
  baseDirs.add(path.join(home, 'Documents'));

  for (const absDir of baseDirs) {
    const direct = path.join(absDir, fileName);
    try {
      if (fs.existsSync(direct) && fs.statSync(direct).isFile()) out.push(direct);
    } catch {}
  }
  return out;
}

async function locateDraggedSourceFile({ fileName, buf, lastModified = 0, workingDir = '', authOpts = {} }) {
  const targetSize = buf.length;
  const targetSha = crypto.createHash('sha256').update(buf).digest('hex');

  let realWorkspace = null;
  if (workingDir) {
    try {
      realWorkspace = fs.realpathSync(path.resolve(workingDir));
    } catch {
      realWorkspace = null;
    }
  }

  const [spotlightHits, fallbackHits] = await Promise.all([
    querySpotlightByExactName(fileName),
    Promise.resolve(collectFallbackCandidatesByName(fileName, authOpts)),
  ]);

  const seenReal = new Set();
  const candidates = [...spotlightHits, ...fallbackHits];
  const verified = [];

  for (const rawPath of candidates) {
    let realPath;
    let st;
    try {
      realPath = fs.realpathSync(rawPath);
      if (seenReal.has(realPath)) continue;
      seenReal.add(realPath);
      st = fs.statSync(realPath);
      if (!st.isFile() || st.size !== targetSize) continue;
    } catch {
      continue;
    }

    const norm = realPath.replace(/\\/g, '/');
    if (norm.includes('/.Trash/') || norm.includes('/Library/Caches/')) continue;

    let fileSha;
    try {
      const diskBuf = fs.readFileSync(realPath);
      if (diskBuf.length !== targetSize) continue;
      fileSha = crypto.createHash('sha256').update(diskBuf).digest('hex');
    } catch {
      continue;
    }
    if (fileSha !== targetSha) continue;

    const insideWorkspace = Boolean(
      realWorkspace && (realPath === realWorkspace || realPath.startsWith(realWorkspace + path.sep))
    );
    const insideCindyInternal = insideWorkspace || isCindyInternalPath(realPath);

    let score = 0;
    // Strongly prefer the user's real external file over Cindy's internal workspace copies
    if (!insideCindyInternal) score += 10_000;
    if (lastModified > 0) {
      const diffMs = Math.abs(st.mtimeMs - lastModified);
      if (diffMs <= 2000) score += 600;
      else if (diffMs <= 10_000) score += 300;
      else if (diffMs <= 60_000) score += 100;
    }
    if (/(?:^|\/)(?:backup|backups|archive|archives|old|bak|备份|归档|导出包|旧版)/i.test(norm)) {
      score -= 120;
    }
    const inExtraRoot = (authOpts.extraRoots || []).some((r) => {
      try {
        const rr = fs.realpathSync(path.resolve(r));
        return realPath === rr || realPath.startsWith(rr + path.sep);
      } catch {
        return false;
      }
    });
    if (inExtraRoot) score += 80;

    verified.push({
      absPath: realPath,
      insideWorkspace,
      insideCindyInternal,
      st,
      score,
      mtimeDiff: lastModified > 0 ? Math.abs(st.mtimeMs - lastModified) : Number.MAX_SAFE_INTEGER,
    });
  }

  if (verified.length === 0) return null;

  verified.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.mtimeDiff !== b.mtimeDiff) return a.mtimeDiff - b.mtimeDiff;
    return (b.st.mtimeMs || 0) - (a.st.mtimeMs || 0);
  });

  const best = verified[0];
  const relPath =
    best.insideWorkspace && realWorkspace
      ? path.relative(realWorkspace, best.absPath).split(path.sep).join('/')
      : best.absPath;

  return {
    absPath: best.absPath,
    relPath,
    dir: path.dirname(best.absPath),
    isExternal: !best.insideWorkspace,
    st: best.st,
    matchCount: verified.length,
  };
}

function openFileLocally(absPath, mode = 'open') {
  const reveal = mode === 'reveal';
  let cmd;
  let args;
  if (process.platform === 'darwin') {
    cmd = '/usr/bin/open';
    args = reveal ? ['-R', absPath] : [absPath];
  } else if (process.platform === 'win32') {
    if (reveal) {
      cmd = 'explorer.exe';
      args = [`/select,${absPath}`];
    } else {
      cmd = 'rundll32.exe';
      args = ['url.dll,FileProtocolHandler', absPath];
    }
  } else {
    cmd = 'xdg-open';
    args = [reveal ? path.dirname(absPath) : absPath];
  }

  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', shell: false });
    let settled = false;
    child.once('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      child.unref();
      resolve();
    });
  });
}

const uploadSessions = new Map();
const textUndoHistory = new Map(); // absPath -> string[]
const MAX_TEXT_UNDO = 15;

function pushTextSnapshot(absPath, content) {
  let stack = textUndoHistory.get(absPath);
  if (!stack) {
    stack = [];
    textUndoHistory.set(absPath, stack);
  }
  stack.push(content);
  if (stack.length > MAX_TEXT_UNDO) stack.shift();
}

function canUndoText(absPath) {
  const stack = textUndoHistory.get(absPath);
  return Boolean(stack && stack.length > 0);
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function patchTextSubstrings(absPath, patches = []) {
  const orig = fs.readFileSync(absPath, 'utf8');
  let next = orig;
  let appliedCount = 0;

  for (const patch of patches) {
    const oldText = String(patch.oldText ?? '');
    const newText = String(patch.newText ?? '');
    if (!oldText) continue;
    const idx = next.indexOf(oldText);
    if (idx >= 0) {
      next = next.slice(0, idx) + newText + next.slice(idx + oldText.length);
      appliedCount++;
      continue;
    }
    const chars = [...oldText.trim()];
    if (chars.length > 0 && chars.length <= 240) {
      const pattern = chars.map((ch) => (/\s/.test(ch) ? '\\s+' : escapeRegex(ch))).join('(?:[*_`~]{1,3})?');
      try {
        const re = new RegExp(pattern);
        const m = re.exec(next);
        if (m) {
          next = next.slice(0, m.index) + newText + next.slice(m.index + m[0].length);
          appliedCount++;
        }
      } catch {}
    }
  }

  if (appliedCount === 0) {
    return { ok: false, appliedCount: 0, message: '未在文档中找到需要替换的原文本' };
  }
  pushTextSnapshot(absPath, orig);
  atomicWriteFile(absPath, next);
  const st = fs.statSync(absPath);
  return {
    ok: true,
    appliedCount,
    bytes: st.size,
    mtimeMs: st.mtimeMs,
    canUndo: canUndoText(absPath),
  };
}

function reply(obj) {
  let line = JSON.stringify(obj);
  if (Buffer.byteLength(line, 'utf8') > MAX_STDOUT_BYTES) {
    line = JSON.stringify({
      jsonrpc: '2.0',
      id: obj.id ?? null,
      error: {
        code: -32010,
        message: 'Response payload exceeded 920 KB RPC line safety budget; please request a smaller page or chunk.',
      },
    });
  }
  process.stdout.write(line + '\n');
}

async function handleMethod(method, params = {}) {
  const { workingDir } = params;
  const authOpts = {
    extraRoots: [
      ...(Array.isArray(params.extraRoots) ? params.extraRoots : []),
      ...(Array.isArray(params.autoRoots) ? params.autoRoots : []),
    ],
    extraFiles: Array.isArray(params.extraFiles) ? params.extraFiles : [],
  };

  switch (method) {
    case 'fs/discoverExternal': {
      return discoverExternalCandidates(workingDir, params.candidates || [], {
        allowBareDirs: Boolean(params.allowBareDirs),
      });
    }

    case 'fs/listDocs': {
      const listed = listDocumentsMulti(workingDir, {
        maxDepth: params.maxDepth ?? 4,
        limit: params.limit ?? 200,
        extraRoots: Array.isArray(params.extraRoots) ? params.extraRoots : [],
        autoRoots: Array.isArray(params.autoRoots) ? params.autoRoots : [],
        extraFiles: authOpts.extraFiles,
      });
      const { docs, simEdges } = await enrichDocumentsWithFingerprints(listed.workingDir, listed.docs);
      return {
        ...listed,
        docs,
        simEdges,
      };
    }

    case 'fs/tree': {
      return scanTree(workingDir, {
        maxDepth: params.maxDepth ?? 4,
        maxEntries: params.maxEntries ?? 600,
        showHidden: Boolean(params.showHidden),
        query: params.query || '',
      });
    }

    case 'fs/open': {
      const { absPath, relPath, isExternal } = resolveAllowedPath(workingDir, params.path, authOpts);
      const st = fs.statSync(absPath);
      if (!st.isFile()) throw new Error('Target is not a regular file');
      const kind = classifyFile(absPath);
      const mimeType = getMimeType(absPath);
      const baseInfo = {
        path: relPath,
        name: path.basename(absPath),
        kind,
        ext: path.extname(absPath).toLowerCase(),
        mimeType,
        size: st.size,
        mtimeMs: st.mtimeMs,
        isExternal: Boolean(isExternal),
      };

      if (kind === 'markdown' || kind === 'code' || kind === 'text' || kind === 'srt' || kind === 'html') {
        const truncated = st.size > MAX_INLINE_TEXT_BYTES;
        const fd = fs.openSync(absPath, 'r');
        try {
          const readLen = Math.min(st.size, MAX_INLINE_TEXT_BYTES);
          const buf = Buffer.alloc(readLen);
          fs.readSync(fd, buf, 0, readLen, 0);
          return { ...baseInfo, content: buf.toString('utf8'), truncated, canUndo: canUndoText(absPath) };
        } finally {
          fs.closeSync(fd);
        }
      }

      if (kind === 'docx') {
        const doc = await readDocx(absPath);
        return { ...baseInfo, doc, canUndo: canUndoDocx(absPath) };
      }

      if (kind === 'xlsx' || kind === 'csv') {
        const sheet = readSpreadsheet(absPath, {
          sheetName: params.sheetName || null,
          rowOffset: params.rowOffset || 0,
        });
        return { ...baseInfo, sheet };
      }

      if (kind === 'pptx') {
        const deck = await readPptx(absPath);
        return { ...baseInfo, deck };
      }

      if (kind === 'pdf' || kind === 'image') {
        const chunkSize = DEFAULT_CHUNK_BYTES;
        const totalChunks = Math.max(1, Math.ceil(st.size / chunkSize));
        // Send first chunk inline for fast opening of small/medium files
        const firstLen = Math.min(st.size, chunkSize);
        const fd = fs.openSync(absPath, 'r');
        let firstChunkB64 = '';
        try {
          if (firstLen > 0) {
            const buf = Buffer.alloc(firstLen);
            fs.readSync(fd, buf, 0, firstLen, 0);
            firstChunkB64 = buf.toString('base64');
          }
        } finally {
          fs.closeSync(fd);
        }
        return {
          ...baseInfo,
          chunkSize,
          totalChunks,
          firstChunkB64,
        };
      }

      return { ...baseInfo, unsupported: true };
    }

    case 'fs/readDocxMediaChunk': {
      const { absPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      return await readDocxMediaChunk(absPath, params.zipPath, {
        offset: params.offset,
        length: params.length,
      });
    }

    case 'fs/readChunk': {
      const { absPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      const st = fs.statSync(absPath);
      const offset = Math.max(0, Number(params.offset) || 0);
      const length = Math.min(DEFAULT_CHUNK_BYTES, Math.max(1, Number(params.length) || DEFAULT_CHUNK_BYTES));
      if (offset >= st.size) {
        return { base64: '', offset, bytesRead: 0, totalSize: st.size, done: true };
      }
      const readLen = Math.min(length, st.size - offset);
      const fd = fs.openSync(absPath, 'r');
      try {
        const buf = Buffer.alloc(readLen);
        fs.readSync(fd, buf, 0, readLen, offset);
        return {
          base64: buf.toString('base64'),
          offset,
          bytesRead: readLen,
          totalSize: st.size,
          done: offset + readLen >= st.size,
        };
      } finally {
        fs.closeSync(fd);
      }
    }

    case 'fs/checkFileOpenerTarget': {
      const rawPath = typeof params.path === 'string' ? params.path.trim() : '';
      if (!rawPath || !path.isAbsolute(rawPath)) {
        return { ok: false, reason: 'invalid-path' };
      }
      try {
        const realPath = fs.realpathSync(rawPath);
        const st = fs.statSync(realPath);
        if (!st.isFile()) return { ok: false, reason: 'not-file' };
        const ext = path.extname(realPath).toLowerCase();
        if (!FILE_OPENER_EXTS.has(ext)) return { ok: false, reason: 'unsupported-ext' };
        return {
          ok: true,
          path: realPath,
          dir: path.dirname(realPath),
          ext,
          kind: classifyFile(realPath),
          size: st.size,
          mtimeMs: st.mtimeMs,
        };
      } catch {
        return { ok: false, reason: 'not-found' };
      }
    }

    case 'fs/stat': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      const st = fs.statSync(absPath);
      const kind = classifyFile(absPath);
      return {
        path: relPath,
        kind,
        size: st.size,
        mtimeMs: st.mtimeMs,
        canUndo: kind === 'docx' ? canUndoDocx(absPath) : canUndoText(absPath),
      };
    }

    case 'fs/saveText': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, { ...authOpts, allowMissing: true });
      if (fs.existsSync(absPath)) {
        try { pushTextSnapshot(absPath, fs.readFileSync(absPath, 'utf8')); } catch {}
      }
      const content = String(params.content ?? '');
      atomicWriteFile(absPath, content);
      const st = fs.statSync(absPath);
      return { ok: true, path: relPath, bytes: st.size, mtimeMs: st.mtimeMs, canUndo: canUndoText(absPath) };
    }

    case 'fs/patchText': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      const res = patchTextSubstrings(absPath, params.patches || []);
      return { ...res, path: relPath };
    }

    case 'fs/patchHtml': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      const orig = fs.readFileSync(absPath, 'utf8');
      const res = patchHtmlVisibleText(orig, params.patches || []);
      if (!res.ok) {
        return { ...res, path: relPath };
      }
      pushTextSnapshot(absPath, orig);
      atomicWriteFile(absPath, res.content);
      const st = fs.statSync(absPath);
      return {
        ok: true,
        path: relPath,
        appliedCount: res.appliedCount,
        content: res.content,
        bytes: st.size,
        mtimeMs: st.mtimeMs,
        canUndo: canUndoText(absPath),
      };
    }

    case 'fs/patchSrt': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      const orig = fs.readFileSync(absPath, 'utf8');
      const res = patchSrtCues(orig, params.patches || []);
      if (!res.ok) {
        return { ...res, path: relPath };
      }
      pushTextSnapshot(absPath, orig);
      atomicWriteFile(absPath, res.content);
      const st = fs.statSync(absPath);
      return {
        ok: true,
        path: relPath,
        appliedCount: res.appliedCount,
        content: res.content,
        bytes: st.size,
        mtimeMs: st.mtimeMs,
        canUndo: canUndoText(absPath),
      };
    }

    case 'fs/undoText': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      const stack = textUndoHistory.get(absPath);
      if (!stack || stack.length === 0) throw new Error('没有可撤销的历史记录');
      const prev = stack.pop();
      atomicWriteFile(absPath, prev);
      const st = fs.statSync(absPath);
      return { ok: true, path: relPath, bytes: st.size, mtimeMs: st.mtimeMs, canUndo: canUndoText(absPath) };
    }

    case 'fs/saveDocx': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      const res = await saveDocx(absPath, {
        paragraphEdits: params.paragraphEdits || [],
        tableEdits: params.tableEdits || [],
        appendParagraphs: params.appendParagraphs || [],
      });
      return { ...res, path: relPath, canUndo: canUndoDocx(absPath) };
    }

    case 'fs/patchDocx': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      const res = await patchDocxSubstrings(absPath, params.patches || []);
      return { ...res, path: relPath };
    }

    case 'fs/undoDocx': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      const res = undoDocx(absPath);
      return { ...res, path: relPath, canUndo: canUndoDocx(absPath) };
    }

    case 'fs/saveXlsx': {
      const { absPath, relPath } = resolveSafePath(workingDir, params.path);
      const res = saveSpreadsheet(absPath, {
        sheetName: params.sheetName,
        edits: params.edits || [],
        appendRows: params.appendRows || 0,
      });
      return { ...res, path: relPath };
    }

    case 'fs/savePptx': {
      const { absPath, relPath } = resolveSafePath(workingDir, params.path);
      const res = await savePptx(absPath, {
        slidePath: params.slidePath,
        shapeEdits: params.shapeEdits || [],
        notesPath: params.notesPath || null,
        notesText: params.notesText ?? null,
      });
      return { ...res, path: relPath };
    }

    case 'fs/writeBinaryBegin': {
      const { absPath, relPath } = resolveSafePath(workingDir, params.path, { allowMissing: true });
      const uploadId = crypto.randomUUID();
      uploadSessions.set(uploadId, { absPath, relPath, chunks: [], totalBytes: 0, createdAt: Date.now() });
      // Cleanup stale uploads older than 10 minutes
      const now = Date.now();
      for (const [k, v] of uploadSessions.entries()) {
        if (now - v.createdAt > 10 * 60 * 1000) uploadSessions.delete(k);
      }
      return { uploadId, path: relPath };
    }

    case 'fs/writeBinaryChunk': {
      const sess = uploadSessions.get(params.uploadId);
      if (!sess) throw new Error('Upload session not found or expired');
      const buf = Buffer.from(String(params.base64 || ''), 'base64');
      sess.totalBytes += buf.length;
      if (sess.totalBytes > 50 * 1024 * 1024) {
        uploadSessions.delete(params.uploadId);
        throw new Error('Binary file exceeds 50 MB save limit');
      }
      sess.chunks.push(buf);
      return { ok: true, receivedBytes: sess.totalBytes };
    }

    case 'fs/writeBinaryCommit': {
      const sess = uploadSessions.get(params.uploadId);
      if (!sess) throw new Error('Upload session not found or expired');
      uploadSessions.delete(params.uploadId);
      const full = Buffer.concat(sess.chunks);
      atomicWriteFile(sess.absPath, full);
      const st = fs.statSync(sess.absPath);
      return { ok: true, path: sess.relPath, bytes: st.size, mtimeMs: st.mtimeMs };
    }

    case 'fs/createFile': {
      const { absPath, relPath } = resolveSafePath(workingDir, params.path, { allowMissing: true });
      if (fs.existsSync(absPath)) throw new Error(`File already exists: ${relPath}`);
      const content = String(params.content ?? '');
      atomicWriteFile(absPath, content);
      const st = fs.statSync(absPath);
      return { ok: true, path: relPath, bytes: st.size, mtimeMs: st.mtimeMs };
    }

    case 'fs/importFile': {
      const cleanName = path.basename(String(params.fileName || '')).trim();
      const ext = path.extname(cleanName).toLowerCase();
      if (!cleanName || !IMPORTABLE_EXTS.has(ext)) {
        throw new Error('目前支持拉入 Word（.docx）、Markdown（.md）、TXT、SRT、HTML 与 PDF 文档');
      }
      const buf = Buffer.from(String(params.base64 || ''), 'base64');
      if (buf.length > 30 * 1024 * 1024) {
        throw new Error('单个导入文档不能超过 30 MB');
      }

      // First try to bind directly to the real original file on disk (prevents duplicating into Cindy workspace)
      if (!params.forceCopy) {
        const matched = await locateDraggedSourceFile({
          fileName: cleanName,
          buf,
          lastModified: Number(params.lastModified) || 0,
          workingDir,
          authOpts,
        });
        if (matched) {
          return {
            ok: true,
            boundOriginal: true,
            path: matched.relPath,
            dir: matched.dir,
            name: path.basename(matched.absPath),
            kind: classifyFile(matched.absPath),
            bytes: matched.st.size,
            mtimeMs: matched.st.mtimeMs,
            isExternal: Boolean(matched.isExternal),
          };
        }
      }

      const targetDirRaw = typeof params.targetDir === 'string' ? params.targetDir.trim() : '';
      let targetCandidate;
      if (targetDirRaw && path.isAbsolute(targetDirRaw)) {
        targetCandidate = path.join(targetDirRaw, cleanName);
      } else {
        const subDir = (targetDirRaw || (typeof params.targetSubdir === 'string' ? params.targetSubdir : ''))
          .replace(/\\/g, '/')
          .replace(/^\/+|\/+$/g, '');
        targetCandidate = subDir ? `${subDir}/${cleanName}` : cleanName;
      }
      const { absPath, relPath, isExternal } = resolveAllowedPath(workingDir, targetCandidate, {
        ...authOpts,
        allowMissing: true,
      });
      if (fs.existsSync(absPath) && ['.md', '.markdown', '.txt', '.srt', '.html', '.htm'].includes(ext)) {
        try { pushTextSnapshot(absPath, fs.readFileSync(absPath, 'utf8')); } catch {}
      }
      atomicWriteFile(absPath, buf);
      const st = fs.statSync(absPath);
      return {
        ok: true,
        boundOriginal: false,
        path: relPath,
        dir: path.dirname(absPath),
        name: path.basename(absPath),
        kind: classifyFile(absPath),
        bytes: st.size,
        mtimeMs: st.mtimeMs,
        isExternal: Boolean(isExternal),
      };
    }

    case 'fs/openLocal': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      const st = fs.statSync(absPath);
      if (!st.isFile()) throw new Error('Target is not a regular file');
      const mode = params.mode === 'reveal' ? 'reveal' : 'open';
      const ext = path.extname(absPath).toLowerCase();
      if (mode === 'open' && !SAFE_LOCAL_OPEN_EXTS.has(ext)) {
        throw new Error(`Unsupported file type for local open: ${ext || '(none)'}`);
      }
      await openFileLocally(absPath, mode);
      return { ok: true, path: relPath, name: path.basename(absPath), mode };
    }

    default:
      throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
  }
}

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  try {
    const result = await handleMethod(req.method, req.params || {});
    reply({ jsonrpc: '2.0', id: req.id, result });
  } catch (err) {
    reply({
      jsonrpc: '2.0',
      id: req.id,
      error: {
        code: typeof err?.code === 'number' ? err.code : -32000,
        message: err instanceof Error ? err.message : String(err),
      },
    });
  }
});
