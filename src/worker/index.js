import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  atomicWriteFile,
  classifyFile,
  getMimeType,
  listDocuments,
  resolveSafePath,
  scanTree,
} from './pathGuard.js';
import { canUndoDocx, patchDocxSubstrings, readDocx, saveDocx, undoDocx } from './docxHandler.js';
import { readSpreadsheet, saveSpreadsheet } from './xlsxHandler.js';
import { readPptx, savePptx } from './pptxHandler.js';

const MAX_STDOUT_BYTES = 920_000; // Strictly under Cindy's 1MB JSON-RPC stdout line limit
const DEFAULT_CHUNK_BYTES = 360_000; // ~480KB base64, safely under 920KB JSON envelope
const MAX_INLINE_TEXT_BYTES = 520_000;
const SAFE_LOCAL_OPEN_EXTS = new Set(['.docx', '.md', '.markdown', '.txt', '.pdf', '.xlsx', '.pptx', '.csv']);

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

  switch (method) {
    case 'fs/listDocs': {
      return listDocuments(workingDir, {
        maxDepth: params.maxDepth ?? 4,
        limit: params.limit ?? 80,
      });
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
      const { absPath, relPath } = resolveSafePath(workingDir, params.path);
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
      };

      if (kind === 'markdown' || kind === 'code' || kind === 'text') {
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

    case 'fs/readChunk': {
      const { absPath } = resolveSafePath(workingDir, params.path);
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

    case 'fs/stat': {
      const { absPath, relPath } = resolveSafePath(workingDir, params.path);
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
      const { absPath, relPath } = resolveSafePath(workingDir, params.path, { allowMissing: true });
      if (fs.existsSync(absPath)) {
        try { pushTextSnapshot(absPath, fs.readFileSync(absPath, 'utf8')); } catch {}
      }
      const content = String(params.content ?? '');
      atomicWriteFile(absPath, content);
      const st = fs.statSync(absPath);
      return { ok: true, path: relPath, bytes: st.size, mtimeMs: st.mtimeMs, canUndo: canUndoText(absPath) };
    }

    case 'fs/patchText': {
      const { absPath, relPath } = resolveSafePath(workingDir, params.path);
      const res = patchTextSubstrings(absPath, params.patches || []);
      return { ...res, path: relPath };
    }

    case 'fs/undoText': {
      const { absPath, relPath } = resolveSafePath(workingDir, params.path);
      const stack = textUndoHistory.get(absPath);
      if (!stack || stack.length === 0) throw new Error('没有可撤销的历史记录');
      const prev = stack.pop();
      atomicWriteFile(absPath, prev);
      const st = fs.statSync(absPath);
      return { ok: true, path: relPath, bytes: st.size, mtimeMs: st.mtimeMs, canUndo: canUndoText(absPath) };
    }

    case 'fs/saveDocx': {
      const { absPath, relPath } = resolveSafePath(workingDir, params.path);
      const res = await saveDocx(absPath, {
        paragraphEdits: params.paragraphEdits || [],
        tableEdits: params.tableEdits || [],
        appendParagraphs: params.appendParagraphs || [],
      });
      return { ...res, path: relPath, canUndo: canUndoDocx(absPath) };
    }

    case 'fs/patchDocx': {
      const { absPath, relPath } = resolveSafePath(workingDir, params.path);
      const res = await patchDocxSubstrings(absPath, params.patches || []);
      return { ...res, path: relPath };
    }

    case 'fs/undoDocx': {
      const { absPath, relPath } = resolveSafePath(workingDir, params.path);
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

    case 'fs/openLocal': {
      const { absPath, relPath } = resolveSafePath(workingDir, params.path);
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
