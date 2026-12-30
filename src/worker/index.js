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
  exclusiveWriteTextFile,
  getMimeType,
  getPathGuardCacheStats,
  listDocumentsMulti,
  resolveAllowedPath,
  resolveSafePath,
  scanTree,
} from './pathGuard.js';
import { enrichDocumentsWithFingerprints, getFingerprintCacheStats } from './docFingerprint.js';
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
const EDITABLE_TEXT_EXTS = new Set(['.md', '.txt', '.srt', '.html', '.htm']);
const EDITABLE_DOC_EXTS = new Set(['.docx', '.md', '.txt', '.srt', '.html', '.htm']);

// Per-canonical-path serial write queue (P1-5)
const pathWriteQueues = new Map(); // canonicalPath -> Promise

function canonicalPath(absPath) {
  try {
    return fs.realpathSync(absPath);
  } catch {
    const resolved = path.resolve(absPath);
    let cur = path.dirname(resolved);
    const tail = [path.basename(resolved)];
    while (cur && !fs.existsSync(cur)) {
      const parent = path.dirname(cur);
      if (parent === cur) break;
      tail.unshift(path.basename(cur));
      cur = parent;
    }
    try {
      return path.join(fs.realpathSync(cur), ...tail);
    } catch {
      return resolved;
    }
  }
}

async function withPathLock(absPath, fn) {
  const key = canonicalPath(absPath);
  const prev = pathWriteQueues.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const chained = prev.catch(() => {}).then(() => gate);
  pathWriteQueues.set(key, chained);
  await prev.catch(() => {});
  try {
    return await fn(key);
  } finally {
    release();
    if (pathWriteQueues.get(key) === chained) {
      pathWriteQueues.delete(key);
    }
  }
}

// Compute exact content hash & file version (P1-4)
function computeBufferHash(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function computeFileVersion(absPath) {
  const st = fs.statSync(absPath);
  const hashObj = crypto.createHash('sha256');
  const fd = fs.openSync(absPath, 'r');
  try {
    const chunk = Buffer.alloc(65536);
    let pos = 0;
    while (pos < st.size) {
      const n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, st.size - pos), pos);
      if (n <= 0) break;
      hashObj.update(chunk.subarray(0, n));
      pos += n;
    }
  } finally {
    fs.closeSync(fd);
  }
  const hash = hashObj.digest('hex');
  return {
    hash,
    size: st.size,
    mtimeMs: st.mtimeMs,
    version: `${hash}:${st.size}:${Math.round(st.mtimeMs)}`,
  };
}

function extractExpectedHash(params = {}) {
  if (typeof params?.expectedHash === 'string' && params.expectedHash.trim()) {
    return params.expectedHash.trim();
  }
  if (typeof params?.expectedVersion === 'string' && params.expectedVersion.trim()) {
    return params.expectedVersion.trim().split(':')[0];
  }
  return '';
}

// Full-read tokens to prevent truncated (>520KB) previews from overwriting full files (P0-1)
const fullReadTokens = new Map(); // token -> { key, hash, size, issuedAt }
const MAX_FULL_READ_TOKENS = 512;

function revokeFullReadTokensForPath(absPath) {
  const key = canonicalPath(absPath);
  for (const [tok, entry] of fullReadTokens.entries()) {
    if (entry.key === key) {
      fullReadTokens.delete(tok);
    }
  }
}

function issueFullReadToken(absPath, hash, size = 0) {
  if (size > MAX_INLINE_TEXT_BYTES) return null;
  revokeFullReadTokensForPath(absPath);
  const token = crypto.randomBytes(18).toString('hex');
  const key = canonicalPath(absPath);
  fullReadTokens.set(token, { key, hash, size, issuedAt: Date.now() });
  if (fullReadTokens.size > MAX_FULL_READ_TOKENS) {
    const oldest = fullReadTokens.keys().next().value;
    if (oldest) fullReadTokens.delete(oldest);
  }
  return token;
}

function verifyFullReadToken(absPath, token, currentDiskHash = null, currentDiskSize = null) {
  if (typeof token !== 'string' || !token.trim()) return false;
  const entry = fullReadTokens.get(token.trim());
  if (!entry) return false;
  const key = canonicalPath(absPath);
  if (entry.key !== key) return false;
  if (typeof currentDiskSize === 'number' && currentDiskSize > MAX_INLINE_TEXT_BYTES) {
    // Any token issued before a file grew >520KB is immediately invalidated
    revokeFullReadTokensForPath(absPath);
    return false;
  }
  if (currentDiskHash && entry.hash !== currentDiskHash) {
    return false;
  }
  return true;
}

// Editable extension whitelist & PDF/binary magic byte guard (P1-6)
function assertEditableExt(absPath, expectedCategory = 'any') {
  const ext = path.extname(absPath).toLowerCase();
  if (ext === '.pdf') {
    throw Object.assign(new Error('PDF 为只读文档，禁止直接写入修改'), { code: -32020 });
  }
  if (expectedCategory === 'docx') {
    if (ext !== '.docx') {
      throw Object.assign(new Error(`仅允许向 .docx 文档执行 Word 写入（当前为 ${ext || '无扩展名'}）`), { code: -32020 });
    }
    return;
  }
  if (expectedCategory === 'html') {
    if (ext !== '.html' && ext !== '.htm') {
      throw Object.assign(new Error(`仅允许向 .html/.htm 文档执行 HTML 局改（当前为 ${ext || '无扩展名'}）`), { code: -32020 });
    }
    return;
  }
  if (expectedCategory === 'srt') {
    if (ext !== '.srt') {
      throw Object.assign(new Error(`仅允许向 .srt 文档执行字幕局改（当前为 ${ext || '无扩展名'}）`), { code: -32020 });
    }
    return;
  }
  if (expectedCategory === 'text') {
    if (!EDITABLE_TEXT_EXTS.has(ext)) {
      throw Object.assign(
        new Error(`不支持以文本方式写入 ${ext || '无扩展名'} 文件；仅允许编辑 .docx/.md/.txt/.srt/.html/.htm`),
        { code: -32020 }
      );
    }
    return;
  }
  if (!EDITABLE_DOC_EXTS.has(ext)) {
    throw Object.assign(
      new Error(`不支持写入 ${ext || '无扩展名'} 文件；仅允许编辑 .docx/.md/.txt/.srt/.html/.htm`),
      { code: -32020 }
    );
  }
}

function inspectTextFileSafety(absPath) {
  if (!fs.existsSync(absPath)) return { ok: true };
  const st = fs.statSync(absPath);
  if (st.size === 0) return { ok: true };

  const fd = fs.openSync(absPath, 'r');
  try {
    const chunkBuf = Buffer.alloc(65536);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let pos = 0;
    let firstChunk = true;

    while (pos < st.size) {
      const readLen = fs.readSync(fd, chunkBuf, 0, Math.min(chunkBuf.length, st.size - pos), pos);
      if (readLen <= 0) break;
      const slice = chunkBuf.subarray(0, readLen);

      if (firstChunk) {
        firstChunk = false;
        // 1. Explicitly reject UTF-32 and UTF-16 BOM files so UTF-8 read/write never corrupts them
        const isUtf32Le = readLen >= 4 && slice[0] === 0xFF && slice[1] === 0xFE && slice[2] === 0x00 && slice[3] === 0x00;
        const isUtf32Be = readLen >= 4 && slice[0] === 0x00 && slice[1] === 0x00 && slice[2] === 0xFE && slice[3] === 0xFF;
        if (isUtf32Le || isUtf32Be) {
          return {
            ok: false,
            code: 'UNSUPPORTED_ENCODING',
            message: '检测到 UTF-32 编码文件，为防止破坏编码禁止以 UTF-8 写入修改（请用本地编辑器打开）',
          };
        }
        const isUtf16Le = readLen >= 2 && slice[0] === 0xFF && slice[1] === 0xFE;
        const isUtf16Be = readLen >= 2 && slice[0] === 0xFE && slice[1] === 0xFF;
        if (isUtf16Le || isUtf16Be) {
          return {
            ok: false,
            code: 'UNSUPPORTED_ENCODING',
            message: '检测到 UTF-16 编码文件，为防止破坏编码禁止以 UTF-8 写入修改（请用本地编辑器打开）',
          };
        }

        // 2. Strip optional UTF-8 BOM (EF BB BF) before checking binary / PDF magic bytes
        const hasUtf8Bom = readLen >= 3 && slice[0] === 0xEF && slice[1] === 0xBB && slice[2] === 0xBF;
        const head = hasUtf8Bom ? slice.subarray(3) : slice;
        const hLen = head.length;

        if (hLen >= 5 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46 && head[4] === 0x2D) {
          return { ok: false, code: 'PDF_READONLY', message: '检测到 PDF 文件魔数（%PDF-），禁止以文本方式写入修改' };
        }
        if (hLen >= 4 && head[0] === 0x50 && head[1] === 0x4B && (head[2] === 0x03 || head[2] === 0x05)) {
          return { ok: false, code: 'BINARY_READONLY', message: '检测到二进制压缩包魔数（PK），禁止以文本方式写入修改' };
        }
        const isPng = hLen >= 4 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4E && head[3] === 0x47;
        const isJpeg = hLen >= 3 && head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF;
        const isGif = hLen >= 4 && head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x38;
        const isElf = hLen >= 4 && head[0] === 0x7F && head[1] === 0x45 && head[2] === 0x4C && head[3] === 0x46;
        const isGzip = hLen >= 2 && head[0] === 0x1F && head[1] === 0x8B;
        const isRar = hLen >= 4 && head[0] === 0x52 && head[1] === 0x61 && head[2] === 0x72 && head[3] === 0x21;
        const is7z = hLen >= 4 && head[0] === 0x37 && head[1] === 0x7A && head[2] === 0xBC && head[3] === 0xAF;
        const isMachO =
          hLen >= 4 &&
          (
            (head[0] === 0xCF && head[1] === 0xFA && head[2] === 0xED && head[3] === 0xFE) ||
            (head[0] === 0xFE && head[1] === 0xED && head[2] === 0xFA && head[3] === 0xCF) ||
            (head[0] === 0xCE && head[1] === 0xFA && head[2] === 0xED && head[3] === 0xFE) ||
            (head[0] === 0xFE && head[1] === 0xED && head[2] === 0xFA && head[3] === 0xCE)
          );
        if (isPng || isJpeg || isGif || isElf || isGzip || isRar || is7z || isMachO) {
          return { ok: false, code: 'BINARY_READONLY', message: '检测到二进制文件头，禁止以文本方式写入修改' };
        }
      }

      // 3. Full-file NUL byte scan (catches binary payloads beyond 4096B)
      if (slice.includes(0x00)) {
        return { ok: false, code: 'BINARY_READONLY', message: '检测到二进制 NUL 字节，禁止以文本方式写入修改' };
      }

      // 4. Full-file strict UTF-8 validation (catches invalid UTF-8 / binary blobs anywhere in the file)
      try {
        decoder.decode(slice, { stream: true });
      } catch {
        return { ok: false, code: 'BINARY_READONLY', message: '检测到非法 UTF-8 字节序列或二进制内容，禁止以文本方式写入修改' };
      }

      pos += readLen;
    }

    try {
      decoder.decode();
    } catch {
      return { ok: false, code: 'BINARY_READONLY', message: '检测到截断的非法 UTF-8 字节序列，禁止以文本方式写入修改' };
    }
    return { ok: true };
  } finally {
    fs.closeSync(fd);
  }
}

function assertNotBinaryOrPdfFile(absPath) {
  const check = inspectTextFileSafety(absPath);
  if (!check.ok) {
    throw Object.assign(new Error(check.message), { code: -32020, safetyCode: check.code });
  }
}

function assertNotTruncatedWrite(absPath, params = {}, { isWholeFileOverwrite = false, diskVer = null } = {}) {
  if (params?.truncated === true || params?.readOnly === true) {
    throw Object.assign(
      new Error('当前文档处于超长截断只读保护状态，禁止写入覆盖原件'),
      { code: -32021 }
    );
  }
  if (!fs.existsSync(absPath)) return;
  const ver = diskVer || computeFileVersion(absPath);
  if (ver.size > MAX_INLINE_TEXT_BYTES) {
    // Always revoke any stale token from when this path used to be small, and require matching current hash + full-read token
    revokeFullReadTokensForPath(absPath);
    if (!verifyFullReadToken(absPath, params?.readToken, ver.hash, ver.size)) {
      throw Object.assign(
        new Error('文件超过 520 KB 处于截断只读保护状态，缺少匹配当前磁盘版本的完整读取凭据，已拒绝写入覆盖原件'),
        { code: -32021 }
      );
    }
    return;
  }
  if (isWholeFileOverwrite && params?.readToken !== undefined && params?.readToken !== null && params?.readToken !== '') {
    // Verify supplied token belongs to this file (hash drift is handled by version conflict check)
    const entry = fullReadTokens.get(String(params.readToken).trim());
    if (!entry || entry.key !== canonicalPath(absPath)) {
      throw Object.assign(
        new Error('读取凭据与目标文件不匹配，已拒绝写入覆盖'),
        { code: -32021 }
      );
    }
  }
}

function buildConflictDiskSnapshot(absPath, diskVer) {
  let diskContent;
  let diskReadToken = null;
  try {
    if (diskVer.size <= MAX_INLINE_TEXT_BYTES && inspectTextFileSafety(absPath).ok) {
      diskContent = fs.readFileSync(absPath, 'utf8');
      diskReadToken = issueFullReadToken(absPath, diskVer.hash, diskVer.size);
    }
  } catch {}
  return {
    ...(diskContent !== undefined ? { diskContent } : {}),
    ...(diskReadToken ? { diskReadToken } : {}),
  };
}

function buildHtmlConflictProposal(baseContent, patches = []) {
  const list = Array.isArray(patches) ? patches : [];
  const summary = list
    .map((p, idx) => `#${idx + 1} 原文：${p?.oldText ?? ''}\n   AI 建议：${p?.newText ?? ''}`)
    .join('\n\n');
  if (typeof baseContent === 'string' && baseContent.length > 0 && list.length > 0) {
    try {
      const preview = patchHtmlVisibleText(baseContent, list);
      const proposedAppliedIds = Array.isArray(preview?.appliedIds) ? preview.appliedIds.map(String) : [];
      const proposedUnmatchedIds = Array.isArray(preview?.unmatchedIds) ? preview.unmatchedIds.map(String) : [];
      const proposedFailedIds = Array.isArray(preview?.failedIds) ? preview.failedIds.map(String) : [];
      const writable = Boolean(
        preview?.ok &&
        proposedAppliedIds.length > 0 &&
        typeof preview.content === 'string' &&
        preview.content.length > 0
      );
      return {
        proposedContent: writable ? preview.content : null,
        proposedWritable: writable,
        proposedSummary: summary || preview?.message || '',
        proposedAppliedIds,
        proposedUnmatchedIds,
        proposedFailedIds,
      };
    } catch {}
  }
  return {
    proposedContent: null,
    proposedWritable: false,
    proposedSummary: summary,
    proposedAppliedIds: [],
    proposedUnmatchedIds: list.map((p, idx) => (p?.id !== undefined && p?.id !== null ? String(p.id) : String(idx))),
    proposedFailedIds: [],
  };
}

function checkTextVersionConflict(absPath, params = {}, diskVer = null, { requireVersion = true } = {}) {
  if (!diskVer) return null;
  const expectedHash = extractExpectedHash(params);
  if (!expectedHash) {
    if (!requireVersion) return null;
    return {
      ok: false,
      conflict: true,
      code: 'VERSION_REQUIRED',
      message: '覆盖既有文件必须携带文件版本或哈希（expectedVersion / expectedHash），已阻止静默覆盖。Provide expectedHash (file SHA-256 hex) or expectedVersion (returned by open_studio({ path })).',
      diskVersion: diskVer.version,
      diskHash: diskVer.hash,
      diskMtimeMs: diskVer.mtimeMs,
      diskSize: diskVer.size,
      ...buildConflictDiskSnapshot(absPath, diskVer),
    };
  }
  if (expectedHash === diskVer.hash) return null;
  return {
    ok: false,
    conflict: true,
    code: 'VERSION_CONFLICT',
    message: '检测到文件已被外部修改，已阻止静默覆盖',
    diskVersion: diskVer.version,
    diskHash: diskVer.hash,
    diskMtimeMs: diskVer.mtimeMs,
    diskSize: diskVer.size,
    ...buildConflictDiskSnapshot(absPath, diskVer),
  };
}

function commitTextWithPreRenameCheck(absPath, content, expectedBaseHash, { existed = true } = {}) {
  atomicWriteFile(absPath, content, {
    beforeRenameCheck: () => {
      if (!existed || !expectedBaseHash) return;
      if (!fs.existsSync(absPath)) {
        throw Object.assign(new Error('目标文件在落盘瞬间已被删除或移动'), { code: 'PRE_COMMIT_CONFLICT' });
      }
      const liveVer = computeFileVersion(absPath);
      if (liveVer.hash !== expectedBaseHash) {
        throw Object.assign(new Error('文件在落盘瞬间已被外部修改，已取消覆盖以保护外部新稿'), {
          code: 'PRE_COMMIT_CONFLICT',
        });
      }
    },
  });
}

// Coalesced in-flight fs/listDocs requests (优化-2)
const inFlightListDocs = new Map(); // requestSig -> Promise
let coalescedListDocsCount = 0;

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
const textUndoHistory = new Map(); // canonicalPath -> Array<{ content, prevHash, afterHash, savedAt }>
const MAX_TEXT_UNDO = 15;

function pushTextSnapshot(absPath, { content, prevHash, afterHash }) {
  const key = canonicalPath(absPath);
  let stack = textUndoHistory.get(key);
  if (!stack) {
    stack = [];
    textUndoHistory.set(key, stack);
  }
  stack.push({ content, prevHash, afterHash, savedAt: Date.now() });
  if (stack.length > MAX_TEXT_UNDO) stack.shift();
}

function canUndoText(absPath, currentDiskHash = null) {
  const key = canonicalPath(absPath);
  const stack = textUndoHistory.get(key);
  if (!stack || stack.length === 0) return false;
  if (currentDiskHash) {
    const top = stack[stack.length - 1];
    if (top.afterHash && top.afterHash !== currentDiskHash) {
      textUndoHistory.delete(key);
      return false;
    }
  }
  return true;
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findAllOccurrences(haystack, needle) {
  const hits = [];
  if (!needle) return hits;
  let from = 0;
  while (true) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    hits.push(idx);
    from = idx + 1;
  }
  return hits;
}

function patchTextSubstrings(absPath, patches = [], opts = {}) {
  const diskVer = computeFileVersion(absPath);
  const conflict = checkTextVersionConflict(absPath, opts, diskVer);
  if (conflict) {
    return { ...conflict, appliedCount: 0, appliedIds: [], unmatchedIds: [], failedIds: [] };
  }

  const orig = fs.readFileSync(absPath, 'utf8');
  let next = orig;
  let appliedCount = 0;
  const appliedIds = [];
  const unmatchedIds = [];
  const failedIds = [];
  const results = [];

  // Process patches that supply explicit startOffset/endOffset in descending offset order first
  // so replacing a later span never shifts earlier spans' coordinates.
  const indexed = patches.map((patch, idx) => ({
    patch,
    idx,
    id: patch?.id !== undefined && patch?.id !== null ? String(patch.id) : String(idx),
    hasOffsets: Number.isInteger(patch?.startOffset) && Number.isInteger(patch?.endOffset),
  }));

  const offsetItems = indexed
    .filter((it) => it.hasOffsets)
    .sort((a, b) => b.patch.startOffset - a.patch.startOffset);
  const otherItems = indexed.filter((it) => !it.hasOffsets);

  const ordered = [...offsetItems, ...otherItems];

  for (const item of ordered) {
    const { patch, id: patchId, hasOffsets } = item;
    const oldText = String(patch?.oldText ?? '');
    const newText = String(patch?.newText ?? '');
    if (!oldText) {
      unmatchedIds.push(patchId);
      results.push({ id: patchId, status: 'unmatched', reason: 'empty', message: '原文本为空' });
      continue;
    }

    // 1. Strict offset mode: NEVER fall back to document-wide search on mismatch
    if (hasOffsets) {
      const s = patch.startOffset;
      const e = patch.endOffset;
      if (s >= 0 && e >= s && e <= next.length && next.slice(s, e) === oldText) {
        next = next.slice(0, s) + newText + next.slice(e);
        appliedCount++;
        appliedIds.push(patchId);
        results.push({ id: patchId, status: 'applied' });
      } else {
        unmatchedIds.push(patchId);
        results.push({
          id: patchId,
          status: 'unmatched',
          reason: 'offset-mismatch',
          message: '选区偏移与原文不匹配，已保留待改项（禁止误改其他位置）',
        });
      }
      continue;
    }

    // 2. Context-scoped mode (e.g. reading view block context + occurrence/charOffset)
    const contextStr = typeof patch?.context === 'string' && patch.context.trim() ? patch.context : '';
    const rawOcc = patch?.occurrence !== undefined && patch?.occurrence !== null
      ? patch.occurrence
      : (patch?.occurrenceIndex !== undefined && patch?.occurrenceIndex !== null ? patch.occurrenceIndex : null);
    const hasOcc = rawOcc !== null;
    const occ = hasOcc ? Number(rawOcc) : null;
    const charOff = Number.isInteger(patch?.charOffset) && patch.charOffset >= 0 ? patch.charOffset : null;

    if (contextStr && contextStr.includes(oldText)) {
      const ctxHits = findAllOccurrences(next, contextStr);
      let ctxPos = -1;
      if (ctxHits.length === 1) {
        ctxPos = ctxHits[0];
      } else if (ctxHits.length > 1 && Number.isInteger(patch?.blockOccurrence) && patch.blockOccurrence >= 0 && patch.blockOccurrence < ctxHits.length) {
        ctxPos = ctxHits[patch.blockOccurrence];
      }
      if (ctxPos >= 0) {
        const innerHits = findAllOccurrences(contextStr, oldText);
        let innerIdx = -1;
        if (charOff !== null && contextStr.slice(charOff, charOff + oldText.length) === oldText) {
          innerIdx = charOff;
        } else if (hasOcc) {
          if (Number.isInteger(occ) && occ >= 0 && occ < innerHits.length) {
            innerIdx = innerHits[occ];
          } else {
            unmatchedIds.push(patchId);
            results.push({ id: patchId, status: 'unmatched', reason: 'occurrence-out-of-range', message: '目标段落内指定出现次序超出范围，已保留待改项' });
            continue;
          }
        } else if (innerHits.length === 1) {
          innerIdx = innerHits[0];
        }
        if (innerIdx >= 0) {
          const absStart = ctxPos + innerIdx;
          next = next.slice(0, absStart) + newText + next.slice(absStart + oldText.length);
          appliedCount++;
          appliedIds.push(patchId);
          results.push({ id: patchId, status: 'applied' });
          continue;
        }
        unmatchedIds.push(patchId);
        results.push({
          id: patchId,
          status: 'unmatched',
          reason: 'ambiguous-in-context',
          message: '目标段落内存在多处相同词句且偏移/次序未匹配，已保留待改项',
        });
        continue;
      }
    }

    // 3. Occurrence-targeted or unique full-text match (strictly validate explicit occurrence even when allHits.length === 1)
    const allHits = findAllOccurrences(next, oldText);
    if (allHits.length > 0) {
      if (hasOcc) {
        if (Number.isInteger(occ) && occ >= 0 && occ < allHits.length) {
          const idx = allHits[occ];
          next = next.slice(0, idx) + newText + next.slice(idx + oldText.length);
          appliedCount++;
          appliedIds.push(patchId);
          results.push({ id: patchId, status: 'applied' });
        } else {
          unmatchedIds.push(patchId);
          results.push({
            id: patchId,
            status: 'unmatched',
            reason: 'occurrence-out-of-range',
            message: `指定出现次序超出范围（共 ${allHits.length} 处匹配），已保留待改项`,
          });
        }
      } else if (allHits.length === 1) {
        const idx = allHits[0];
        next = next.slice(0, idx) + newText + next.slice(idx + oldText.length);
        appliedCount++;
        appliedIds.push(patchId);
        results.push({ id: patchId, status: 'applied' });
      } else {
        unmatchedIds.push(patchId);
        results.push({
          id: patchId,
          status: 'unmatched',
          reason: 'ambiguous',
          matchCount: allHits.length,
          message: `文档中有 ${allHits.length} 处相同文案且无法唯一定位，已保留待改项（禁止误改首处）`,
        });
      }
      continue;
    }

    // 4. Inline Markdown formatting-tolerant regex match (only when globally unique or valid occurrence)
    const chars = [...oldText.trim()];
    if (chars.length > 0 && chars.length <= 240) {
      const pattern = chars.map((ch) => (/\s/.test(ch) ? '\\s+' : escapeRegex(ch))).join('(?:[*_`~]{1,3})?');
      try {
        const re = new RegExp(pattern, 'g');
        const reHits = [];
        let m;
        while ((m = re.exec(next)) !== null) {
          if (!m[0].length) break;
          reHits.push({ index: m.index, length: m[0].length });
          if (reHits.length > 40) break;
        }
        let chosen = null;
        if (hasOcc) {
          if (Number.isInteger(occ) && occ >= 0 && occ < reHits.length) {
            chosen = reHits[occ];
          } else if (reHits.length > 0) {
            unmatchedIds.push(patchId);
            results.push({ id: patchId, status: 'unmatched', reason: 'occurrence-out-of-range', message: '指定出现次序超出范围，已保留待改项' });
            continue;
          }
        } else if (reHits.length === 1) {
          chosen = reHits[0];
        }
        if (chosen) {
          next = next.slice(0, chosen.index) + newText + next.slice(chosen.index + chosen.length);
          appliedCount++;
          appliedIds.push(patchId);
          results.push({ id: patchId, status: 'applied' });
          continue;
        }
        if (reHits.length > 1) {
          unmatchedIds.push(patchId);
          results.push({ id: patchId, status: 'unmatched', reason: 'ambiguous', message: '存在多处匹配且无法唯一定位，已保留待改项' });
          continue;
        }
      } catch {}
    }

    unmatchedIds.push(patchId);
    results.push({ id: patchId, status: 'unmatched', reason: 'not-found', message: '未在文档中找到需要替换的原文本' });
  }

  if (appliedCount === 0) {
    return {
      ok: false,
      appliedCount: 0,
      appliedIds,
      unmatchedIds,
      failedIds,
      results,
      message: results[0]?.message || '未在文档中找到需要替换的原文本',
    };
  }

  try {
    commitTextWithPreRenameCheck(absPath, next, diskVer.hash, {
      existed: true,
    });
  } catch (err) {
    if (err?.code === 'PRE_COMMIT_CONFLICT') {
      const liveVer = computeFileVersion(absPath);
      const conflictRes = checkTextVersionConflict(absPath, { expectedHash: diskVer.hash }, liveVer);
      return {
        ...(conflictRes || { ok: false, conflict: true, code: 'VERSION_CONFLICT', message: err.message }),
        appliedCount: 0,
        appliedIds: [],
        unmatchedIds: [],
        failedIds: [],
      };
    }
    throw err;
  }
  const nextVer = computeFileVersion(absPath);
  pushTextSnapshot(absPath, { content: orig, prevHash: diskVer.hash, afterHash: nextVer.hash });
  const readToken = nextVer.size <= MAX_INLINE_TEXT_BYTES ? issueFullReadToken(absPath, nextVer.hash, nextVer.size) : null;
  return {
    ok: true,
    appliedCount,
    appliedIds,
    unmatchedIds,
    failedIds,
    results,
    content: next,
    bytes: nextVer.size,
    size: nextVer.size,
    mtimeMs: nextVer.mtimeMs,
    hash: nextVer.hash,
    version: nextVer.version,
    readToken,
    canUndo: canUndoText(absPath, nextVer.hash),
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

    case 'fs/getCacheStats': {
      return {
        pathGuard: getPathGuardCacheStats(),
        fingerprint: getFingerprintCacheStats(),
        coalescedListDocs: coalescedListDocsCount,
      };
    }

    case 'fs/listDocs': {
      const listOpts = {
        maxDepth: params.maxDepth ?? 4,
        limit: params.limit ?? 200,
        extraRoots: Array.isArray(params.extraRoots) ? [...params.extraRoots].sort() : [],
        autoRoots: Array.isArray(params.autoRoots) ? [...params.autoRoots].sort() : [],
        extraFiles: [...authOpts.extraFiles].sort(),
      };
      const reqSig = JSON.stringify({ workingDir: workingDir || '', ...listOpts });
      let pending = inFlightListDocs.get(reqSig);
      if (pending) {
        coalescedListDocsCount++;
        return await pending;
      }
      pending = (async () => {
        const listed = listDocumentsMulti(workingDir, listOpts);
        const { docs, simEdges } = await enrichDocumentsWithFingerprints(listed.workingDir, listed.docs);
        return {
          ...listed,
          docs,
          simEdges,
        };
      })();
      inFlightListDocs.set(reqSig, pending);
      try {
        return await pending;
      } finally {
        if (inFlightListDocs.get(reqSig) === pending) {
          inFlightListDocs.delete(reqSig);
        }
      }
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
      const ver = computeFileVersion(absPath);
      const baseInfo = {
        path: relPath,
        name: path.basename(absPath),
        kind,
        ext: path.extname(absPath).toLowerCase(),
        mimeType,
        size: ver.size,
        mtimeMs: ver.mtimeMs,
        hash: ver.hash,
        version: ver.version,
        isExternal: Boolean(isExternal),
      };

      if (kind === 'markdown' || kind === 'code' || kind === 'text' || kind === 'srt' || kind === 'html') {
        const truncated = ver.size > MAX_INLINE_TEXT_BYTES;
        const safety = inspectTextFileSafety(absPath);
        if (truncated || !safety.ok) {
          revokeFullReadTokensForPath(absPath);
        }
        const readOnly = truncated || !safety.ok;
        const readOnlyReason = truncated ? 'truncated' : (!safety.ok ? safety.code : null);
        const fd = fs.openSync(absPath, 'r');
        try {
          const readLen = Math.min(ver.size, MAX_INLINE_TEXT_BYTES);
          const buf = Buffer.alloc(readLen);
          fs.readSync(fd, buf, 0, readLen, 0);
          const readToken = readOnly ? null : issueFullReadToken(absPath, ver.hash, ver.size);
          return {
            ...baseInfo,
            content: buf.toString('utf8'),
            truncated,
            readOnly,
            readOnlyReason,
            ...(safety.ok ? {} : { readOnlyMessage: safety.message }),
            readToken,
            canUndo: readOnly ? false : canUndoText(absPath, ver.hash),
          };
        } finally {
          fs.closeSync(fd);
        }
      }

      if (kind === 'docx') {
        const doc = await readDocx(absPath);
        return { ...baseInfo, doc, canUndo: canUndoDocx(absPath, ver.hash) };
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
      const ver = computeFileVersion(absPath);
      const kind = classifyFile(absPath);
      const truncated =
        (kind === 'markdown' || kind === 'code' || kind === 'text' || kind === 'srt' || kind === 'html') &&
        ver.size > MAX_INLINE_TEXT_BYTES;
      return {
        path: relPath,
        kind,
        size: ver.size,
        mtimeMs: ver.mtimeMs,
        hash: ver.hash,
        version: ver.version,
        truncated,
        readOnly: truncated || kind === 'pdf',
        canUndo: truncated
          ? false
          : kind === 'docx'
            ? canUndoDocx(absPath, ver.hash)
            : canUndoText(absPath, ver.hash),
      };
    }

    case 'fs/saveText': {
      const { absPath, relPath, realRoot, isExternal } = resolveAllowedPath(workingDir, params.path, {
        ...authOpts,
        allowMissing: true,
      });
      assertEditableExt(absPath, 'text');
      const content = String(params.content ?? '');

      if (params.exclusive) {
        return await withPathLock(absPath, async () => {
          const written = exclusiveWriteTextFile(absPath, content);
          const finalRel = isExternal
            ? written.absPath
            : path.relative(realRoot, written.absPath).replace(/\\/g, '/');
          const ver = computeFileVersion(written.absPath);
          const readToken = ver.size <= MAX_INLINE_TEXT_BYTES ? issueFullReadToken(written.absPath, ver.hash, ver.size) : null;
          return {
            ok: true,
            path: finalRel,
            renamed: written.renamed,
            bytes: ver.size,
            size: ver.size,
            mtimeMs: ver.mtimeMs,
            hash: ver.hash,
            version: ver.version,
            readToken,
            canUndo: false,
          };
        });
      }

      return await withPathLock(absPath, async () => {
        const existed = fs.existsSync(absPath);
        let prevVer = null;
        let prevContent = null;
        if (existed) {
          assertNotBinaryOrPdfFile(absPath);
          prevVer = computeFileVersion(absPath);
          assertNotTruncatedWrite(absPath, params, { isWholeFileOverwrite: true, diskVer: prevVer });
          const conflict = checkTextVersionConflict(absPath, params, prevVer, { requireVersion: true });
          if (conflict) return { ...conflict, path: relPath };
          try { prevContent = fs.readFileSync(absPath, 'utf8'); } catch {}
        } else if (params.truncated === true || params.readOnly === true) {
          throw Object.assign(new Error('截断只读保护状态下禁止写入覆盖'), { code: -32021 });
        }

        try {
          commitTextWithPreRenameCheck(absPath, content, prevVer?.hash || null, {
            existed,
          });
        } catch (err) {
          if (err?.code === 'PRE_COMMIT_CONFLICT') {
            const liveVer = computeFileVersion(absPath);
            const conflict = checkTextVersionConflict(absPath, { expectedHash: prevVer?.hash }, liveVer);
            return { ...(conflict || { ok: false, conflict: true, code: 'VERSION_CONFLICT', message: err.message }), path: relPath };
          }
          throw err;
        }
        const nextVer = computeFileVersion(absPath);
        if (existed && prevContent !== null && prevVer && prevVer.hash !== nextVer.hash) {
          pushTextSnapshot(absPath, { content: prevContent, prevHash: prevVer.hash, afterHash: nextVer.hash });
        }
        const readToken = nextVer.size <= MAX_INLINE_TEXT_BYTES ? issueFullReadToken(absPath, nextVer.hash, nextVer.size) : null;
        return {
          ok: true,
          path: relPath,
          bytes: nextVer.size,
          size: nextVer.size,
          mtimeMs: nextVer.mtimeMs,
          hash: nextVer.hash,
          version: nextVer.version,
          readToken,
          canUndo: canUndoText(absPath, nextVer.hash),
        };
      });
    }

    case 'fs/patchText': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      assertEditableExt(absPath, 'text');
      return await withPathLock(absPath, async () => {
        assertNotBinaryOrPdfFile(absPath);
        const diskVer = computeFileVersion(absPath);
        assertNotTruncatedWrite(absPath, params, { diskVer });
        const res = patchTextSubstrings(absPath, params.patches || [], {
          expectedVersion: params.expectedVersion,
          expectedHash: params.expectedHash,
        });
        return { ...res, path: relPath };
      });
    }

    case 'fs/patchHtml': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      assertEditableExt(absPath, 'html');
      return await withPathLock(absPath, async () => {
        assertNotBinaryOrPdfFile(absPath);
        const diskVer = computeFileVersion(absPath);
        assertNotTruncatedWrite(absPath, params, { diskVer });
        const conflict = checkTextVersionConflict(absPath, params, diskVer, { requireVersion: true });
        if (conflict) {
          const proposal = buildHtmlConflictProposal(params.baseContent, params.patches || []);
          return {
            ...conflict,
            ...proposal,
            path: relPath,
            appliedCount: 0,
            appliedIds: [],
            unmatchedIds: [],
            failedIds: [],
          };
        }
        const orig = fs.readFileSync(absPath, 'utf8');
        const res = patchHtmlVisibleText(orig, params.patches || []);
        if (!res.ok) {
          return { ...res, path: relPath };
        }
        try {
          commitTextWithPreRenameCheck(absPath, res.content, diskVer.hash, {
            existed: true,
          });
        } catch (err) {
          if (err?.code === 'PRE_COMMIT_CONFLICT') {
            const liveVer = computeFileVersion(absPath);
            const c = checkTextVersionConflict(absPath, { expectedHash: diskVer.hash }, liveVer);
            const proposedAppliedIds = Array.isArray(res.appliedIds) ? res.appliedIds.map(String) : [];
            const proposedUnmatchedIds = Array.isArray(res.unmatchedIds) ? res.unmatchedIds.map(String) : [];
            const proposedFailedIds = Array.isArray(res.failedIds) ? res.failedIds.map(String) : [];
            const writable = Boolean(proposedAppliedIds.length > 0 && typeof res.content === 'string' && res.content.length > 0);
            return {
              ...(c || { ok: false, conflict: true, code: 'VERSION_CONFLICT', message: err.message }),
              proposedContent: writable ? res.content : null,
              proposedWritable: writable,
              proposedSummary: '',
              proposedAppliedIds,
              proposedUnmatchedIds,
              proposedFailedIds,
              path: relPath,
              appliedCount: 0,
              appliedIds: [],
              unmatchedIds: [],
              failedIds: [],
            };
          }
          throw err;
        }
        const nextVer = computeFileVersion(absPath);
        pushTextSnapshot(absPath, { content: orig, prevHash: diskVer.hash, afterHash: nextVer.hash });
        const readToken = nextVer.size <= MAX_INLINE_TEXT_BYTES ? issueFullReadToken(absPath, nextVer.hash, nextVer.size) : null;
        return {
          ok: true,
          path: relPath,
          appliedCount: res.appliedCount,
          appliedIds: res.appliedIds,
          unmatchedIds: res.unmatchedIds,
          failedIds: res.failedIds,
          results: res.results,
          content: res.content,
          bytes: nextVer.size,
          size: nextVer.size,
          mtimeMs: nextVer.mtimeMs,
          hash: nextVer.hash,
          version: nextVer.version,
          readToken,
          canUndo: canUndoText(absPath, nextVer.hash),
        };
      });
    }

    case 'fs/patchSrt': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      assertEditableExt(absPath, 'srt');
      return await withPathLock(absPath, async () => {
        assertNotBinaryOrPdfFile(absPath);
        const diskVer = computeFileVersion(absPath);
        assertNotTruncatedWrite(absPath, params, { diskVer });
        const conflict = checkTextVersionConflict(absPath, params, diskVer, { requireVersion: true });
        if (conflict) {
          return { ...conflict, path: relPath, appliedCount: 0, appliedIds: [], unmatchedIds: [], failedIds: [] };
        }
        const orig = fs.readFileSync(absPath, 'utf8');
        const res = patchSrtCues(orig, params.patches || []);
        if (!res.ok) {
          return { ...res, path: relPath };
        }
        try {
          commitTextWithPreRenameCheck(absPath, res.content, diskVer.hash, {
            existed: true,
          });
        } catch (err) {
          if (err?.code === 'PRE_COMMIT_CONFLICT') {
            const liveVer = computeFileVersion(absPath);
            const c = checkTextVersionConflict(absPath, { expectedHash: diskVer.hash }, liveVer);
            return { ...(c || { ok: false, conflict: true, code: 'VERSION_CONFLICT', message: err.message }), path: relPath, appliedCount: 0, appliedIds: [], unmatchedIds: [], failedIds: [] };
          }
          throw err;
        }
        const nextVer = computeFileVersion(absPath);
        pushTextSnapshot(absPath, { content: orig, prevHash: diskVer.hash, afterHash: nextVer.hash });
        const readToken = nextVer.size <= MAX_INLINE_TEXT_BYTES ? issueFullReadToken(absPath, nextVer.hash, nextVer.size) : null;
        return {
          ok: true,
          path: relPath,
          appliedCount: res.appliedCount,
          appliedIds: res.appliedIds,
          unmatchedIds: res.unmatchedIds,
          failedIds: res.failedIds,
          results: res.results,
          content: res.content,
          bytes: nextVer.size,
          size: nextVer.size,
          mtimeMs: nextVer.mtimeMs,
          hash: nextVer.hash,
          version: nextVer.version,
          readToken,
          canUndo: canUndoText(absPath, nextVer.hash),
        };
      });
    }

    case 'fs/undoText': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      assertEditableExt(absPath, 'text');
      return await withPathLock(absPath, async () => {
        assertNotBinaryOrPdfFile(absPath);
        const curVer = computeFileVersion(absPath);
        assertNotTruncatedWrite(absPath, params, { isWholeFileOverwrite: true, diskVer: curVer });
        const key = canonicalPath(absPath);
        const stack = textUndoHistory.get(key);
        if (!stack || stack.length === 0) throw new Error('没有可撤销的历史记录');
        // Peek first; only pop after version check & confirmed write
        const top = stack[stack.length - 1];
        const expectedHash = extractExpectedHash(params);
        if (
          (top.afterHash && top.afterHash !== curVer.hash) ||
          (expectedHash && expectedHash !== curVer.hash)
        ) {
          textUndoHistory.delete(key);
          return {
            ok: false,
            conflict: true,
            code: 'UNDO_STALE',
            path: relPath,
            canUndo: false,
            diskVersion: curVer.version,
            diskHash: curVer.hash,
            diskMtimeMs: curVer.mtimeMs,
            diskSize: curVer.size,
            message: '文件已被外部修改，旧撤销链已失效，已阻止覆盖外部新稿',
          };
        }
        try {
          commitTextWithPreRenameCheck(absPath, top.content, curVer.hash, { existed: true });
        } catch (err) {
          if (err?.code === 'PRE_COMMIT_CONFLICT') {
            textUndoHistory.delete(key);
            const liveVer = computeFileVersion(absPath);
            return {
              ok: false,
              conflict: true,
              code: 'UNDO_STALE',
              path: relPath,
              canUndo: false,
              diskVersion: liveVer.version,
              diskHash: liveVer.hash,
              diskMtimeMs: liveVer.mtimeMs,
              diskSize: liveVer.size,
              message: '文件在撤销落盘瞬间已被外部修改，旧撤销链已失效，已阻止覆盖外部新稿',
            };
          }
          throw err;
        }
        stack.pop();
        const nextVer = computeFileVersion(absPath);
        const readToken = nextVer.size <= MAX_INLINE_TEXT_BYTES ? issueFullReadToken(absPath, nextVer.hash, nextVer.size) : null;
        return {
          ok: true,
          path: relPath,
          content: top.content,
          bytes: nextVer.size,
          size: nextVer.size,
          mtimeMs: nextVer.mtimeMs,
          hash: nextVer.hash,
          version: nextVer.version,
          readToken,
          canUndo: canUndoText(absPath, nextVer.hash),
        };
      });
    }

    case 'fs/saveDocx': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      assertEditableExt(absPath, 'docx');
      return await withPathLock(absPath, async () => {
        const res = await saveDocx(absPath, {
          paragraphEdits: params.paragraphEdits || [],
          tableEdits: params.tableEdits || [],
          appendParagraphs: params.appendParagraphs || [],
          expectedVersion: params.expectedVersion,
          expectedHash: params.expectedHash,
        });
        return { ...res, path: relPath };
      });
    }

    case 'fs/patchDocx': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      assertEditableExt(absPath, 'docx');
      return await withPathLock(absPath, async () => {
        const res = await patchDocxSubstrings(absPath, params.patches || [], {
          expectedVersion: params.expectedVersion,
          expectedHash: params.expectedHash,
        });
        return { ...res, path: relPath };
      });
    }

    case 'fs/undoDocx': {
      const { absPath, relPath } = resolveAllowedPath(workingDir, params.path, authOpts);
      assertEditableExt(absPath, 'docx');
      return await withPathLock(absPath, async () => {
        const res = await undoDocx(absPath, {
          expectedVersion: params.expectedVersion,
          expectedHash: params.expectedHash,
        });
        return { ...res, path: relPath };
      });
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
      return await withPathLock(absPath, async () => {
        const existed = fs.existsSync(absPath);
        let prevContent = null;
        let prevVer = null;
        if (existed && ['.md', '.txt', '.srt', '.html', '.htm'].includes(ext)) {
          try {
            prevVer = computeFileVersion(absPath);
            if (prevVer.size <= MAX_INLINE_TEXT_BYTES) {
              prevContent = fs.readFileSync(absPath, 'utf8');
            }
          } catch {}
        }
        atomicWriteFile(absPath, buf);
        const nextVer = computeFileVersion(absPath);
        if (prevContent !== null && prevVer && prevVer.hash !== nextVer.hash) {
          pushTextSnapshot(absPath, { content: prevContent, prevHash: prevVer.hash, afterHash: nextVer.hash });
        }
        return {
          ok: true,
          boundOriginal: false,
          path: relPath,
          dir: path.dirname(absPath),
          name: path.basename(absPath),
          kind: classifyFile(absPath),
          bytes: nextVer.size,
          size: nextVer.size,
          mtimeMs: nextVer.mtimeMs,
          hash: nextVer.hash,
          version: nextVer.version,
          isExternal: Boolean(isExternal),
        };
      });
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
