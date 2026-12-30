import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  'dist',
  'build',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.DS_Store',
]);

const EXT_KIND = {
  '.docx': 'docx',
  '.xlsx': 'xlsx',
  '.xls': 'xlsx',
  '.xlsm': 'xlsx',
  '.csv': 'csv',
  '.tsv': 'csv',
  '.pptx': 'pptx',
  '.pdf': 'pdf',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.mdx': 'markdown',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.gif': 'image',
  '.bmp': 'image',
  '.svg': 'image',
  '.ico': 'image',
  '.js': 'code',
  '.mjs': 'code',
  '.cjs': 'code',
  '.ts': 'code',
  '.tsx': 'code',
  '.jsx': 'code',
  '.json': 'code',
  '.jsonc': 'code',
  '.html': 'html',
  '.htm': 'html',
  '.srt': 'srt',
  '.css': 'code',
  '.scss': 'code',
  '.less': 'code',
  '.py': 'code',
  '.rb': 'code',
  '.go': 'code',
  '.rs': 'code',
  '.java': 'code',
  '.kt': 'code',
  '.swift': 'code',
  '.c': 'code',
  '.cpp': 'code',
  '.h': 'code',
  '.hpp': 'code',
  '.cs': 'code',
  '.php': 'code',
  '.sh': 'code',
  '.zsh': 'code',
  '.bash': 'code',
  '.yaml': 'code',
  '.yml': 'code',
  '.toml': 'code',
  '.xml': 'code',
  '.sql': 'code',
  '.graphql': 'code',
  '.vue': 'code',
  '.svelte': 'code',
  '.txt': 'text',
  '.log': 'text',
  '.ini': 'text',
  '.conf': 'text',
  '.env': 'text',
  '.gitignore': 'text',
  '.dockerfile': 'code',
};

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.srt': 'application/x-subrip; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export function classifyFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const base = path.basename(filePath).toLowerCase();
  if (base === 'dockerfile' || base === 'makefile') return 'code';
  if (base === 'readme' || base === 'license') return 'text';
  return EXT_KIND[ext] || 'binary';
}

export function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

export function resolveWorkspaceRoot(workingDir) {
  if (!workingDir || typeof workingDir !== 'string') {
    throw new Error('Missing workingDir');
  }
  const resolved = path.resolve(workingDir);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Workspace directory does not exist: ${workingDir}`);
  }
  const realRoot = fs.realpathSync(resolved);
  const st = fs.statSync(realRoot);
  if (!st.isDirectory()) {
    throw new Error('workingDir is not a directory');
  }
  return realRoot;
}

export function resolveSafePath(workingDir, relPath, { allowMissing = false } = {}) {
  const realRoot = resolveWorkspaceRoot(workingDir);
  if (typeof relPath !== 'string' || relPath.length === 0) {
    throw new Error('Missing file path');
  }
  const normalizedRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const candidate = path.resolve(realRoot, normalizedRel);

  const isInside = (target, base) => target === base || target.startsWith(base + path.sep);
  if (!isInside(candidate, realRoot)) {
    throw new Error('Path escapes workspace root');
  }

  if (fs.existsSync(candidate)) {
    const realTarget = fs.realpathSync(candidate);
    if (!isInside(realTarget, realRoot)) {
      throw new Error('Symlink escapes workspace root');
    }
    return {
      realRoot,
      absPath: realTarget,
      relPath: path.relative(realRoot, realTarget).replace(/\\/g, '/'),
    };
  }

  if (!allowMissing) {
    throw new Error(`File not found: ${normalizedRel}`);
  }

  // Validate nearest existing parent does not escape root via symlink
  let parent = path.dirname(candidate);
  while (parent && !fs.existsSync(parent)) {
    const next = path.dirname(parent);
    if (next === parent) break;
    parent = next;
  }
  if (parent && fs.existsSync(parent)) {
    const realParent = fs.realpathSync(parent);
    if (!isInside(realParent, realRoot)) {
      throw new Error('Target directory escapes workspace root');
    }
  }
  return {
    realRoot,
    absPath: candidate,
    relPath: path.relative(realRoot, candidate).replace(/\\/g, '/'),
  };
}

export function resolveAllowedPath(
  workingDir,
  targetPath,
  { allowMissing = false, extraRoots = [], extraFiles = [] } = {}
) {
  if (typeof targetPath !== 'string' || targetPath.trim().length === 0) {
    throw new Error('Missing file path');
  }
  const raw = targetPath.trim();
  const isInside = (target, base) => target === base || target.startsWith(base + path.sep);

  let realWorkspace = null;
  if (workingDir && typeof workingDir === 'string') {
    try {
      realWorkspace = resolveWorkspaceRoot(workingDir);
    } catch {
      realWorkspace = null;
    }
  }

  // Relative paths always resolve strictly inside workingDir
  if (!path.isAbsolute(raw)) {
    if (!realWorkspace) throw new Error('Missing workingDir');
    return resolveSafePath(realWorkspace, raw, { allowMissing });
  }

  // Absolute paths: allow inside workingDir OR inside explicitly authorized extraRoots / extraFiles
  const candidate = path.resolve(raw);
  const realExtraRoots = [];
  for (const r of Array.isArray(extraRoots) ? extraRoots : []) {
    if (typeof r !== 'string' || !r.trim()) continue;
    try {
      const rp = fs.realpathSync(path.resolve(r.trim()));
      if (fs.statSync(rp).isDirectory()) realExtraRoots.push(rp);
    } catch {}
  }

  const realExtraFiles = new Set();
  for (const f of Array.isArray(extraFiles) ? extraFiles : []) {
    if (typeof f !== 'string' || !f.trim()) continue;
    try {
      const rp = fs.realpathSync(path.resolve(f.trim()));
      if (fs.statSync(rp).isFile()) realExtraFiles.add(rp);
    } catch {}
  }

  if (fs.existsSync(candidate)) {
    const realTarget = fs.realpathSync(candidate);
    if (realWorkspace && isInside(realTarget, realWorkspace)) {
      return {
        realRoot: realWorkspace,
        absPath: realTarget,
        relPath: path.relative(realWorkspace, realTarget).replace(/\\/g, '/'),
        isExternal: false,
      };
    }
    const matchedRoot = realExtraRoots.find((r) => isInside(realTarget, r));
    if (matchedRoot || realExtraFiles.has(realTarget)) {
      return {
        realRoot: matchedRoot || path.dirname(realTarget),
        absPath: realTarget,
        relPath: realTarget,
        isExternal: true,
      };
    }
    throw new Error('Path escapes allowed directories');
  }

  if (!allowMissing) {
    throw new Error(`File not found: ${raw}`);
  }

  // Validate nearest existing parent
  let parent = path.dirname(candidate);
  while (parent && !fs.existsSync(parent)) {
    const next = path.dirname(parent);
    if (next === parent) break;
    parent = next;
  }
  if (!parent || !fs.existsSync(parent)) {
    throw new Error('Target directory does not exist');
  }
  const realParent = fs.realpathSync(parent);
  if (realWorkspace && isInside(realParent, realWorkspace)) {
    return {
      realRoot: realWorkspace,
      absPath: candidate,
      relPath: path.relative(realWorkspace, candidate).replace(/\\/g, '/'),
      isExternal: false,
    };
  }
  const matchedRoot = realExtraRoots.find((r) => isInside(realParent, r));
  if (matchedRoot) {
    return {
      realRoot: matchedRoot,
      absPath: candidate,
      relPath: candidate,
      isExternal: true,
    };
  }
  throw new Error('Target directory escapes allowed directories');
}

export function friendlyRootLabel(absDir) {
  const clean = path.resolve(String(absDir || ''));
  const home = os.homedir();
  if (clean === home) return '~';
  if (clean.startsWith(home + path.sep)) {
    const rel = clean.slice(home.length + 1).replace(/\\/g, '/');
    const parts = rel.split('/').filter(Boolean);
    if (parts.length <= 2) return parts.join('/');
    return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
  }
  const parts = clean.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length <= 2) return parts.join('/') || clean;
  return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
}

export function isCindyOrAgentInternalPath(absPath) {
  const norm = path.resolve(String(absPath || '')).replace(/\\/g, '/');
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

export function isSharedTempDropDir(absDir) {
  const norm = path.resolve(String(absDir || '')).replace(/\\/g, '/');
  return (
    norm.includes('/Library/Containers/') ||
    norm.includes('/Library/Group Containers/') ||
    norm.includes('/Library/Caches/') ||
    norm.includes('/.workspace-mcp/attachments') ||
    norm === '/tmp' ||
    norm === '/private/tmp' ||
    norm === '/var/folders' ||
    norm === '/private/var/folders' ||
    /(?:^|\/)temp\/drag(?:\/|$)/i.test(norm) ||
    /(?:^|\/)(?:temp|tmp)$/i.test(norm)
  );
}

export function isBroadSystemDir(absDir) {
  const clean = path.resolve(String(absDir || ''));
  if (isCindyOrAgentInternalPath(clean)) return true;
  if (isSharedTempDropDir(clean)) return true;
  const home = os.homedir();
  const baseLower = path.basename(clean).toLowerCase();
  const blocked = new Set([
    path.parse(clean).root,
    '/Users',
    '/home',
    '/Applications',
    '/System',
    '/Library',
    '/tmp',
    '/private/tmp',
    '/var',
    home,
    path.join(home, 'Desktop'),
    path.join(home, 'Documents'),
    path.join(home, 'Downloads'),
    path.join(home, 'Library'),
  ]);
  if (blocked.has(clean)) return true;
  // Also guard shallow user-level umbrella folders like ~/Projects or ~/Projects/Files
  if (clean.startsWith(home + path.sep)) {
    const depthUnderHome = clean.slice(home.length + 1).split(path.sep).filter(Boolean).length;
    if (depthUnderHome <= 1) return true;
    if (depthUnderHome === 2 && ['文件', '文档', '资料', 'files', 'docs', 'documents', 'ide', 'projects', 'work', 'workspace'].includes(baseLower)) {
      return true;
    }
  }
  return false;
}

const dirScanCache = new Map(); // dirAbs -> { dirMtimeMs, isNestedProjectRoot, subDirs: string[], docFiles: Array<{ name, ext, kind }> }
const MAX_DIR_SCAN_CACHE = 2000;
const pathGuardCacheStats = {
  dirHits: 0,
  dirMisses: 0,
};

export function getPathGuardCacheStats() {
  return { ...pathGuardCacheStats, cachedDirs: dirScanCache.size };
}

export function resetPathGuardCache() {
  dirScanCache.clear();
  pathGuardCacheStats.dirHits = 0;
  pathGuardCacheStats.dirMisses = 0;
}

export function exclusiveWriteTextFile(absPath, data) {
  const dir = path.dirname(absPath);
  const ext = path.extname(absPath);
  const base = path.basename(absPath, ext);
  fs.mkdirSync(dir, { recursive: true });

  for (let attempt = 0; attempt < 1000; attempt++) {
    const fileName = attempt === 0 ? `${base}${ext}` : `${base} (${attempt + 1})${ext}`;
    const candidate = path.join(dir, fileName);
    let fd = null;
    try {
      fd = fs.openSync(candidate, 'wx');
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data ?? ''), 'utf8');
      fs.writeFileSync(fd, buf);
      fs.closeSync(fd);
      fd = null;
      const st = fs.statSync(candidate);
      return {
        absPath: candidate,
        renamed: attempt > 0,
        bytes: st.size,
        mtimeMs: st.mtimeMs,
      };
    } catch (err) {
      if (fd !== null) {
        try { fs.closeSync(fd); } catch {}
      }
      if (err && err.code === 'EEXIST') continue;
      throw err;
    }
  }
  throw new Error(`无法为 ${path.basename(absPath)} 生成不重名的导出文件名`);
}

export function atomicWriteFile(absPath, data, { beforeRenameCheck = null } = {}) {
  const dir = path.dirname(absPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.sidecar-tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  try {
    fs.writeFileSync(tmpPath, data);
    if (typeof beforeRenameCheck === 'function') {
      beforeRenameCheck();
    }
    fs.renameSync(tmpPath, absPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

export function scanTree(workingDir, { maxDepth = 4, maxEntries = 600, showHidden = false, query = '' } = {}) {
  const realRoot = resolveWorkspaceRoot(workingDir);
  const q = (query || '').trim().toLowerCase();
  let count = 0;
  let truncated = false;

  function walk(dirAbs, depth) {
    let entries;
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return [];
    }

    entries.sort((a, b) => {
      const aDir = a.isDirectory() ? 0 : 1;
      const bDir = b.isDirectory() ? 0 : 1;
      if (aDir !== bDir) return aDir - bDir;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });

    const nodes = [];
    for (const ent of entries) {
      if (count >= maxEntries) {
        truncated = true;
        break;
      }
      const name = ent.name;
      if (!showHidden && (name.startsWith('.') || DEFAULT_IGNORED_DIRS.has(name))) {
        continue;
      }
      if (ent.isSymbolicLink()) continue;

      const abs = path.join(dirAbs, name);
      const rel = path.relative(realRoot, abs).replace(/\\/g, '/');

      if (ent.isDirectory()) {
        if (depth < maxDepth) {
          const children = walk(abs, depth + 1);
          if (q) {
            if (children.length > 0 || name.toLowerCase().includes(q)) {
              count++;
              nodes.push({ name, path: rel, type: 'dir', children });
            }
          } else {
            count++;
            nodes.push({ name, path: rel, type: 'dir', children });
          }
        } else if (!q || name.toLowerCase().includes(q)) {
          count++;
          nodes.push({ name, path: rel, type: 'dir', children: [], hasMoreDepth: true });
        }
      } else if (ent.isFile()) {
        if (q && !name.toLowerCase().includes(q) && !rel.toLowerCase().includes(q)) {
          continue;
        }
        let size = 0;
        let mtimeMs = 0;
        try {
          const st = fs.statSync(abs);
          size = st.size;
          mtimeMs = st.mtimeMs;
        } catch {}
        count++;
        nodes.push({
          name,
          path: rel,
          type: 'file',
          kind: classifyFile(name),
          ext: path.extname(name).toLowerCase(),
          size,
          mtimeMs,
        });
      }
    }
    return nodes;
  }

  const children = walk(realRoot, 0);
  return {
    rootName: path.basename(realRoot),
    workingDir: realRoot,
    totalEntries: count,
    truncated,
    children,
  };
}

const DOC_EXTS = new Set(['.docx', '.md', '.markdown', '.txt', '.srt', '.html', '.htm', '.pdf']);
const REPO_DOC_NAME_RE =
  /^(?:(?:readme(?:\.[a-z-]+)?|agents|claude|soul|identity|user|memory|tools|heartbeat|boot|bootstrap|skill|changelog|license|third_party_notices|contributing|security|code_of_conduct|testing|glossary|locale_notes|mobile-parity-checklist)\.md|(?:license|notice|authors|contributors|requirements|constraints|cmakelists|robots)\.txt)$/i;

export function classifyDocKind(ext = '') {
  const lower = String(ext || '').toLowerCase();
  if (lower === '.docx') return 'docx';
  if (lower === '.md' || lower === '.markdown') return 'markdown';
  if (lower === '.txt') return 'text';
  if (lower === '.srt') return 'srt';
  if (lower === '.html' || lower === '.htm') return 'html';
  if (lower === '.pdf') return 'pdf';
  return 'text';
}

export function listDocuments(workingDir, { maxDepth = 4, limit = 120 } = {}) {
  const realRoot = resolveWorkspaceRoot(workingDir);
  const docs = [];
  const queue = [{ dirAbs: realRoot, depth: 0, inNestedRepo: false }];
  let scannedDirs = 0;

  while (queue.length > 0 && scannedDirs < 320) {
    const { dirAbs, depth, inNestedRepo } = queue.shift();
    scannedDirs++;
    let dirStat;
    try {
      dirStat = fs.statSync(dirAbs);
    } catch {
      dirScanCache.delete(dirAbs);
      continue;
    }

    let cachedDir = dirScanCache.get(dirAbs);
    if (cachedDir && cachedDir.dirMtimeMs === dirStat.mtimeMs) {
      pathGuardCacheStats.dirHits++;
    } else {
      pathGuardCacheStats.dirMisses++;
      let entries;
      try {
        entries = fs.readdirSync(dirAbs, { withFileTypes: true });
      } catch {
        continue;
      }
      const isNestedProjectRoot = entries.some(
        (e) => e.name === '.git' || e.name === 'package.json' || e.name === 'ghost.json'
      );
      const subDirs = [];
      const docFiles = [];
      for (const ent of entries) {
        if (ent.name.startsWith('.') || DEFAULT_IGNORED_DIRS.has(ent.name)) continue;
        if (ent.isSymbolicLink()) continue;
        if (ent.isDirectory()) {
          subDirs.push(ent.name);
        } else if (ent.isFile()) {
          const ext = path.extname(ent.name).toLowerCase();
          if (!DOC_EXTS.has(ext)) continue;
          docFiles.push({
            name: ent.name,
            ext,
            kind: classifyDocKind(ext),
            isRepoName: REPO_DOC_NAME_RE.test(ent.name),
          });
        }
      }
      cachedDir = {
        dirMtimeMs: dirStat.mtimeMs,
        isNestedProjectRoot,
        subDirs,
        docFiles,
      };
      dirScanCache.set(dirAbs, cachedDir);
      if (dirScanCache.size > MAX_DIR_SCAN_CACHE) {
        const oldestKey = dirScanCache.keys().next().value;
        if (oldestKey) dirScanCache.delete(oldestKey);
      }
    }

    // Detect nested git repositories or plugin/package subprojects so internal dev docs
    // don't drown out the user's actual documents.
    const nextInNestedRepo = inNestedRepo || (depth > 0 && cachedDir.isNestedProjectRoot);
    const branchMaxDepth = nextInNestedRepo ? Math.min(maxDepth, depth + 1) : maxDepth;

    if (depth < branchMaxDepth) {
      for (const subName of cachedDir.subDirs) {
        queue.push({ dirAbs: path.join(dirAbs, subName), depth: depth + 1, inNestedRepo: nextInNestedRepo });
      }
    }

    for (const f of cachedDir.docFiles) {
      const abs = path.join(dirAbs, f.name);
      try {
        const st = fs.statSync(abs);
        if (!st.isFile()) continue;
        const relPath = path.relative(realRoot, abs).replace(/\\/g, '/');
        const isRepoDoc =
          (f.kind === 'markdown' || f.kind === 'text' || f.kind === 'html') &&
          (nextInNestedRepo || f.isRepoName);
        docs.push({
          name: f.name,
          path: relPath,
          folder: relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : '',
          kind: f.kind,
          ext: f.ext,
          isRepoDoc,
          size: st.size,
          mtimeMs: st.mtimeMs,
        });
      } catch {}
    }
  }

  // Keep newest-modified first within both user docs and repo docs,
  // ensuring nested code-repo docs never crowd out real user documents.
  const byNewest = (a, b) => (b.mtimeMs !== a.mtimeMs ? b.mtimeMs - a.mtimeMs : a.name.localeCompare(b.name));
  const userDocs = docs.filter((d) => !d.isRepoDoc).sort(byNewest);
  const repoDocs = docs.filter((d) => d.isRepoDoc).sort(byNewest);
  const merged = [...userDocs.slice(0, limit), ...repoDocs.slice(0, Math.max(30, limit - userDocs.length))].sort(byNewest);

  return {
    rootName: path.basename(realRoot),
    workingDir: realRoot,
    docs: merged,
  };
}

export function discoverExternalCandidates(workingDir, rawCandidates = [], { allowBareDirs = false } = {}) {
  let realWorkspace = null;
  if (workingDir) {
    try { realWorkspace = resolveWorkspaceRoot(workingDir); } catch {}
  }
  const isInside = (target, base) => base && (target === base || target.startsWith(base + path.sep));
  const home = os.homedir();

  const dirs = new Set();
  const files = new Set();

  for (const rawItem of Array.isArray(rawCandidates) ? rawCandidates : []) {
    if (typeof rawItem !== 'string') continue;
    let p = rawItem.trim();
    if (!p) continue;
    if (p.startsWith('file://')) {
      try {
        p = decodeURIComponent(p.replace(/^file:\/\//i, ''));
      } catch {
        continue;
      }
    }
    if (p.startsWith('~/')) {
      p = path.join(home, p.slice(2));
    }
    if (!path.isAbsolute(p)) continue;

    // Strip stray trailing backslashes / angle brackets first
    p = p.replace(/[\\>]+$/, '').trim();
    if (!p) continue;

    // Check exact path BEFORE trimming punctuation so valid folder/file names ending in ） or ) are preserved
    if (!fs.existsSync(p)) {
      const trimmed = p.replace(/[),.;:!?'"`\]）】》。，；：！？\\>]+$/, '').trim();
      if (!trimmed || !fs.existsSync(trimmed)) continue;
      p = trimmed;
    }

    let realPath;
    let st;
    try {
      realPath = fs.realpathSync(p);
      st = fs.statSync(realPath);
    } catch {
      continue;
    }

    if (realWorkspace && isInside(realPath, realWorkspace)) continue;
    // Never auto-track Cindy's internal bot/config files (e.g. bots/.../SOUL.md) as external user docs
    if (!allowBareDirs && isCindyOrAgentInternalPath(realPath)) continue;

    if (st.isFile()) {
      const ext = path.extname(realPath).toLowerCase();
      if (!DOC_EXTS.has(ext)) continue;
      if (!allowBareDirs && REPO_DOC_NAME_RE.test(path.basename(realPath))) continue;
      files.add(realPath);
      const parentDir = path.dirname(realPath);
      if (!isBroadSystemDir(parentDir) && !(realWorkspace && isInside(parentDir, realWorkspace))) {
        dirs.add(parentDir);
      }
    } else if (allowBareDirs && st.isDirectory()) {
      if (!isBroadSystemDir(realPath)) {
        dirs.add(realPath);
      }
    }
  }

  return {
    dirs: [...dirs].slice(0, 24),
    files: [...files].slice(0, 80),
  };
}

export function listDocumentsMulti(
  workingDir,
  { maxDepth = 4, limit = 200, extraRoots = [], autoRoots = [], extraFiles = [] } = {}
) {
  const base = listDocuments(workingDir, { maxDepth, limit });
  const realWorkspace = base.workingDir;
  const isInside = (target, baseDir) => target === baseDir || target.startsWith(baseDir + path.sep);

  const seenAbs = new Set(base.docs.map((d) => path.join(realWorkspace, d.path)));
  const allDocs = base.docs.map((d) => ({ ...d, isExternal: false }));
  const activeExternalRoots = [];

  // Build deduplicated external roots with distinct depth budgets:
  // - Manually picked folders (extraRoots): scan up to depth 2
  // - Auto-tracked folders from conversation file paths (autoRoots): strictly flat (depth 0, never descend into sibling projects!)
  const rootPlans = new Map(); // realAbs -> { maxDepth, source }
  for (const r of Array.isArray(extraRoots) ? extraRoots : []) {
    if (typeof r !== 'string' || !r.trim()) continue;
    try {
      const rp = fs.realpathSync(path.resolve(r.trim()));
      if (!fs.statSync(rp).isDirectory()) continue;
      if (isInside(rp, realWorkspace)) continue;
      rootPlans.set(rp, { maxDepth: 2, source: 'manual' });
    } catch {}
  }
  for (const r of Array.isArray(autoRoots) ? autoRoots : []) {
    if (typeof r !== 'string' || !r.trim()) continue;
    try {
      const rp = fs.realpathSync(path.resolve(r.trim()));
      if (!fs.statSync(rp).isDirectory()) continue;
      if (isInside(rp, realWorkspace)) continue;
      if (isCindyOrAgentInternalPath(rp)) continue;
      if (!rootPlans.has(rp)) {
        rootPlans.set(rp, { maxDepth: 0, source: 'auto' });
      }
    } catch {}
  }

  for (const [rootAbs, plan] of rootPlans.entries()) {
    const label = friendlyRootLabel(rootAbs);
    let rootCount = 0;
    try {
      const extListed = listDocuments(rootAbs, { maxDepth: plan.maxDepth, limit: 60 });
      for (const d of extListed.docs) {
        if (d.isRepoDoc) continue;
        const absFile = path.join(extListed.workingDir, d.path);
        if (seenAbs.has(absFile)) continue;
        seenAbs.add(absFile);
        rootCount++;
        allDocs.push({
          ...d,
          path: absFile,
          folder: d.folder ? `${label}/${d.folder}` : label,
          isExternal: true,
          sourceRoot: rootAbs,
          sourceLabel: label,
        });
      }
    } catch {}
    activeExternalRoots.push({ path: rootAbs, label, count: rootCount, source: plan.source });
  }

  // Include individual authorized external files (e.g. directly on Desktop or dropped)
  for (const f of Array.isArray(extraFiles) ? extraFiles : []) {
    if (typeof f !== 'string' || !f.trim()) continue;
    try {
      const realFile = fs.realpathSync(path.resolve(f.trim()));
      if (seenAbs.has(realFile)) continue;
      if (isInside(realFile, realWorkspace)) continue;
      const st = fs.statSync(realFile);
      if (!st.isFile()) continue;
      const ext = path.extname(realFile).toLowerCase();
      if (!DOC_EXTS.has(ext)) continue;
      if (isCindyOrAgentInternalPath(realFile)) continue;
      const baseFileName = path.basename(realFile);
      const kind = classifyDocKind(ext);
      const isRepoDoc = (kind === 'markdown' || kind === 'text') && REPO_DOC_NAME_RE.test(baseFileName);
      if (isRepoDoc) continue;
      seenAbs.add(realFile);
      const dirAbs = path.dirname(realFile);
      const label = friendlyRootLabel(dirAbs);
      allDocs.push({
        name: baseFileName,
        path: realFile,
        folder: label,
        kind,
        ext,
        isRepoDoc: false,
        size: st.size,
        mtimeMs: st.mtimeMs,
        isExternal: true,
        sourceRoot: dirAbs,
        sourceLabel: label,
      });
    } catch {}
  }

  allDocs.sort((a, b) => (b.mtimeMs !== a.mtimeMs ? b.mtimeMs - a.mtimeMs : a.name.localeCompare(b.name)));

  return {
    rootName: base.rootName,
    workingDir: realWorkspace,
    docs: allDocs,
    externalRoots: activeExternalRoots,
  };
}
