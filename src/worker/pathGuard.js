import fs from 'node:fs';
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
  '.html': 'code',
  '.htm': 'code',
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

export function atomicWriteFile(absPath, data) {
  const dir = path.dirname(absPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.sidecar-tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  try {
    fs.writeFileSync(tmpPath, data);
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

const DOC_EXTS = new Set(['.docx', '.md', '.markdown']);

export function listDocuments(workingDir, { maxDepth = 3, limit = 60 } = {}) {
  const realRoot = resolveWorkspaceRoot(workingDir);
  const docs = [];
  const queue = [{ dirAbs: realRoot, depth: 0 }];
  let scannedDirs = 0;

  while (queue.length > 0 && scannedDirs < 200) {
    const { dirAbs, depth } = queue.shift();
    scannedDirs++;
    let entries;
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.') || DEFAULT_IGNORED_DIRS.has(ent.name)) continue;
      if (ent.isSymbolicLink()) continue;
      const abs = path.join(dirAbs, ent.name);
      if (ent.isDirectory()) {
        if (depth < maxDepth) queue.push({ dirAbs: abs, depth: depth + 1 });
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (!DOC_EXTS.has(ext)) continue;
        try {
          const st = fs.statSync(abs);
          docs.push({
            name: ent.name,
            path: path.relative(realRoot, abs).replace(/\\/g, '/'),
            kind: ext === '.docx' ? 'docx' : 'markdown',
            ext,
            size: st.size,
            mtimeMs: st.mtimeMs,
          });
        } catch {}
      }
    }
  }

  const isBoilerplateMd = (name) =>
    /^(readme(\.[a-z-]+)?|changelog|license|third_party_notices|contributing|security|code_of_conduct)\.md$/i.test(name);

  const rankDoc = (d) => {
    if (d.kind === 'docx') return 0;
    if (!isBoilerplateMd(d.name)) return 1;
    return 2;
  };

  docs.sort((a, b) => {
    const ra = rankDoc(a);
    const rb = rankDoc(b);
    if (ra !== rb) return ra - rb;
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
    return a.name.localeCompare(b.name);
  });

  return {
    rootName: path.basename(realRoot),
    workingDir: realRoot,
    docs: docs.slice(0, limit),
  };
}
