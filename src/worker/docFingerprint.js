import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { extractHtmlVisibleText } from './htmlPatcher.js';
import { extractSrtPlainText } from './srtUtils.js';

const MAX_DOCX_BYTES = 15 * 1024 * 1024;
const MAX_MD_READ_BYTES = 24 * 1024;
const MAX_FINGERPRINT_DOCS = 120;
const SAME_BATCH_WINDOW_MS = 3 * 60 * 1000;

const fingerprintCache = new Map(); // absPath -> { mtimeMs, size, fp }
const pairSimCache = new Map();     // pairVersionKey -> edge | null
const batchResultCache = new Map(); // batchKey -> { docs, simEdges }
const MAX_PAIR_SIM_CACHE = 16_000;
const MAX_BATCH_RESULT_CACHE = 16;

const fpCacheStats = {
  fpHits: 0,
  fpMisses: 0,
  pairHits: 0,
  pairMisses: 0,
  batchHits: 0,
  batchMisses: 0,
};

export function getFingerprintCacheStats() {
  return {
    ...fpCacheStats,
    cachedFingerprints: fingerprintCache.size,
    cachedPairs: pairSimCache.size,
    cachedBatches: batchResultCache.size,
  };
}

export function resetFingerprintCache() {
  fingerprintCache.clear();
  pairSimCache.clear();
  batchResultCache.clear();
  fpCacheStats.fpHits = 0;
  fpCacheStats.fpMisses = 0;
  fpCacheStats.pairHits = 0;
  fpCacheStats.pairMisses = 0;
  fpCacheStats.batchHits = 0;
  fpCacheStats.batchMisses = 0;
}

const ARCHIVE_DIR_SEGMENT_RE =
  /^(?:_?archive[sd]?|old(?:[_-]?docs?)?|history|histories|backup[s]?|bak|legacy|deprecated|drafts?[_-]?old|归档|老文档|旧文档|历史(?:版本|文档)?|旧版|老版|备份)$/i;

const BRACKET_TAG_RE =
  /[\s._-]*(?:[（(\[【]\s*(?:v\d+(?:\.\d+)*|ver\d+|rev\d+|r\d+|\d{1,3}|20\d{6}|\d{4}[-.]\d{1,2}[-.]\d{1,2}|draft\d*|final\d*|copy\d*|backup\d*|old\d*|new\d*|edited\d*|revised\d*|updated\d*|第?[一二三四五六七八九十\d]+[版稿轮次]|初稿|二稿|三稿|四稿|终稿|定稿|成稿|草稿|修改[版稿]?\d*|修订[版稿]?\d*|润色[版稿]?\d*|精简[版稿]?\d*|扩写[版稿]?\d*|完善[版稿]?\d*|优化[版稿]?\d*|完整[版稿]?\d*|最新[版稿]?|副本\d*|备份\d*|旧版\d*|老版\d*|送审[版稿]?|审定[版稿]?|已改|已校对|校对[版稿]?\d*)\s*[）)\]】])$/i;

const SEPARATED_SUFFIX_RE =
  /[\s._-]+(?:v\d+(?:\.\d+)*|ver\d+|rev\d+|r\d+|draft\d*|final\d*|new\d*|old\d*|copy\d*|backup\d*|bak\d*|edited\d*|updated\d*|revised\d*|20\d{6}|\d{4}[-.]\d{1,2}[-.]\d{1,2}|(?:0?[1-9]|1[0-2])[.-](?:0?[1-9]|[12]\d|3[01])|第?[一二三四五六七八九十\d]+[版稿轮次]|初稿|二稿|三稿|四稿|终稿|定稿|成稿|草稿|修改[版稿]?\d*|修订[版稿]?\d*|润色[版稿]?\d*|精简[版稿]?\d*|扩写[版稿]?\d*|完善[版稿]?\d*|优化[版稿]?\d*|完整[版稿]?\d*|最新[版稿]?|副本\d*|备份\d*|旧版\d*|老版\d*|送审[版稿]?|审定[版稿]?|已改|已校对|校对[版稿]?\d*)$/i;

const ATTACHED_CN_SUFFIX_RE =
  /(?:v\d+(?:\.\d+)*|第[一二三四五六七八九十\d]+[版稿轮次]|修改[版稿]\d*|修订[版稿]\d*|润色[版稿]\d*|精简[版稿]\d*|完整[版稿]\d*|最新[版稿]|送审[版稿]|审定[版稿]|校对[版稿]\d*|初稿|二稿|三稿|四稿|终稿|定稿|成稿|草稿|副本\d*|备份\d*|旧版\d*|老版\d*)$/i;

const DATE_PREFIX_RE =
  /^(?:20\d{2}[-_.]?(?:0[1-9]|1[0-2])[-_.]?(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))[\s._-]+/;

export function isArchiveFolderPath(relFolder = '') {
  if (!relFolder) return false;
  const parts = String(relFolder).split('/').filter(Boolean);
  return parts.some((seg) => ARCHIVE_DIR_SEGMENT_RE.test(seg.trim()));
}

export function isTempCopyPath(absPath = '', relFolder = '') {
  const p = String(absPath || '').replace(/\\/g, '/');
  const f = String(relFolder || '').replace(/\\/g, '/');
  return (
    p.includes('/Library/Containers/') ||
    p.includes('/Library/Group Containers/') ||
    p.includes('/Library/Caches/') ||
    p.includes('/.workspace-mcp/attachments/') ||
    p.startsWith('/tmp/') ||
    p.startsWith('/private/tmp/') ||
    p.startsWith('/var/folders/') ||
    p.startsWith('/private/var/folders/') ||
    /(?:^|\/)temp\/drag(?:\/|$)/i.test(p) ||
    /(?:^|\/)temp\/drag(?:\/|$)/i.test(f) ||
    /(?:^|\/)\.workspace-mcp\/attachments(?:\/|$)/i.test(f)
  );
}

const SLOT_TWO_PART_RE = /^0*(\d{1,3})[_\-\s.、]+([^\s_\-.、]{2,20})(?:[_\-\s.、]+.+)?$/;
const SLOT_NUM_ONLY_RE = /^0*(\d{1,3})[_\-\s.、]+(.+)$/;
const VERSION_TAIL_RE =
  /[\s._-]+(?:v\d+(?:\.\d+)*|ver\d+|rev\d+|第[一二三四五六七八九十\d]+[版稿])(?:[\s._-].+)$/i;

export function extractDocSlot(fileName = '') {
  const rawBase = path.basename(String(fileName || ''), path.extname(String(fileName || ''))).trim();
  if (!rawBase) return { slotNumber: '', slotPrefix: '' };
  let s = rawBase.normalize('NFKC').trim();
  const strippedDatePrefix = s.replace(DATE_PREFIX_RE, '').trim();
  if (strippedDatePrefix.length >= 2) s = strippedDatePrefix;

  // Reject bare 4+ digit numbers (e.g. years like 2026_xxx)
  if (/^\d{4,}/.test(s)) return { slotNumber: '', slotPrefix: '' };

  const mTwo = s.match(SLOT_TWO_PART_RE);
  if (mTwo) {
    const num = String(Number(mTwo[1]));
    const category = mTwo[2].toLowerCase().trim();
    // Ignore pure version tokens as category (e.g. 01_v2)
    if (!/^v\d+$/i.test(category)) {
      return { slotNumber: num, slotPrefix: `${num}_${category}` };
    }
  }
  const mNum = s.match(SLOT_NUM_ONLY_RE);
  if (mNum) {
    return { slotNumber: String(Number(mNum[1])), slotPrefix: '' };
  }
  return { slotNumber: '', slotPrefix: '' };
}

export function extractFolderSlot(relFolder = '', absPath = '') {
  const clean = String(relFolder || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = clean.split('/').filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const seg = parts[i].trim();
    if (!seg || ARCHIVE_DIR_SEGMENT_RE.test(seg)) continue;
    const slot = extractDocSlot(seg);
    if (slot.slotNumber) {
      let parentDir = parts.slice(0, i).join('/');
      if (!parentDir && absPath && path.isAbsolute(absPath)) {
        const absParent = path.dirname(path.dirname(absPath)).replace(/\\/g, '/');
        if (absParent && absParent !== '/') parentDir = absParent;
      }
      return {
        folderSlotNumber: slot.slotNumber,
        folderSlotParent: parentDir,
      };
    }
  }
  return { folderSlotNumber: '', folderSlotParent: '' };
}

export function normalizeDocStem(fileName = '') {
  const rawBase = path.basename(String(fileName || ''), path.extname(String(fileName || ''))).trim();
  if (!rawBase) return '';

  let s = rawBase.normalize('NFKC').trim();
  const strippedDatePrefix = s.replace(DATE_PREFIX_RE, '').trim();
  if (strippedDatePrefix.length >= 2) {
    s = strippedDatePrefix;
  }

  // Strip version marker plus trailing freeform notes (e.g. _v9_cnki74, _v10_thirdparty_0pct, _v4_最终版)
  const versionTailMatch = s.match(VERSION_TAIL_RE);
  if (versionTailMatch && typeof versionTailMatch.index === 'number') {
    const head = s.slice(0, versionTailMatch.index).trim();
    const headCompactLen = head.replace(/[\s_\-.·—–]+/g, '').length;
    if (headCompactLen >= 4) {
      s = head;
    }
  }

  for (let i = 0; i < 6; i++) {
    let next = s.replace(BRACKET_TAG_RE, '').trim();
    if (next === s) next = s.replace(SEPARATED_SUFFIX_RE, '').trim();
    if (next === s) next = s.replace(ATTACHED_CN_SUFFIX_RE, '').trim();
    if (next === s || next.length < 2) break;
    s = next;
  }

  const compact = s
    .toLowerCase()
    .replace(/[\s_\-.·—–]+/g, '')
    .trim();

  if (compact.length >= 2) return compact;
  return rawBase.normalize('NFKC').toLowerCase().replace(/[\s_\-.·—–]+/g, '').trim();
}

function decodeXmlEntities(str) {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)); } catch { return ''; }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try { return String.fromCodePoint(parseInt(dec, 10)); } catch { return ''; }
    })
    .replace(/&amp;/g, '&');
}

function normalizeForNgrams(text) {
  return String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function buildNgramSet(normText, n = 4) {
  const set = new Set();
  if (!normText) return set;
  if (normText.length <= n) {
    set.add(normText);
    return set;
  }
  for (let i = 0; i <= normText.length - n; i++) {
    set.add(normText.slice(i, i + n));
  }
  return set;
}

function extractLinesSummary(rawText) {
  const lines = String(rawText || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) =>
      line
        .replace(/^#+\s*/, '')
        .replace(/^[-*+>\s]+/, '')
        .replace(/[*_`~]/g, '')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .trim()
    )
    .filter(Boolean);

  let docTitle = '';
  for (const line of lines.slice(0, 6)) {
    if (line.length >= 2 && line.length <= 90) {
      docTitle = line;
      break;
    }
  }

  const joined = lines.join('\n');
  const normAll = normalizeForNgrams(joined);
  let sample = normAll;
  if (normAll.length > 6000) {
    const midStart = Math.floor(normAll.length * 0.45);
    sample =
      normAll.slice(0, 2500) +
      normAll.slice(midStart, midStart + 2000) +
      normAll.slice(Math.max(0, normAll.length - 1500));
  }

  const titleNorm = normalizeForNgrams(docTitle);
  return {
    docTitle,
    titleNorm,
    charCount: normAll.length,
    ngrams: buildNgramSet(sample, 4),
    titleNgrams: titleNorm.length >= 4 ? buildNgramSet(titleNorm, 2) : new Set(),
  };
}

function readMarkdownSnippet(absPath) {
  const fd = fs.openSync(absPath, 'r');
  try {
    const st = fs.fstatSync(fd);
    const len = Math.min(st.size, MAX_MD_READ_BYTES);
    if (len <= 0) return '';
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, 0);
    return buf.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

async function readDocxSnippet(absPath, size) {
  if (size > MAX_DOCX_BYTES) return '';
  const buf = fs.readFileSync(absPath);
  const zip = await JSZip.loadAsync(buf);
  const docFile = zip.file('word/document.xml');
  if (!docFile) return '';
  const xml = await docFile.async('string');

  const chunks = [];
  let charBudget = 12000;
  const tokenRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<\/w:p>|<w:br(?:\s[^>]*)?\/>/g;
  let m;
  while ((m = tokenRe.exec(xml)) !== null) {
    if (m[1] !== undefined) {
      const text = decodeXmlEntities(m[1]);
      if (text) {
        chunks.push(text);
        charBudget -= text.length;
        if (charBudget <= 0) break;
      }
    } else {
      chunks.push('\n');
    }
  }
  return chunks.join('');
}

async function getDocFingerprint(absPath, doc) {
  const cached = fingerprintCache.get(absPath);
  if (cached && cached.mtimeMs === doc.mtimeMs && cached.size === doc.size) {
    fpCacheStats.fpHits++;
    return cached.fp;
  }
  fpCacheStats.fpMisses++;

  let raw = '';
  try {
    if (doc.kind === 'docx') {
      raw = await readDocxSnippet(absPath, doc.size || 0);
    } else if (doc.kind === 'markdown' || doc.kind === 'text') {
      raw = readMarkdownSnippet(absPath);
    } else if (doc.kind === 'srt') {
      raw = extractSrtPlainText(readMarkdownSnippet(absPath));
    } else if (doc.kind === 'html') {
      raw = extractHtmlVisibleText(readMarkdownSnippet(absPath));
    }
  } catch {
    raw = '';
  }

  const fp = extractLinesSummary(raw);
  fingerprintCache.set(absPath, { mtimeMs: doc.mtimeMs, size: doc.size, fp });
  if (fingerprintCache.size > 400) {
    const oldestKey = fingerprintCache.keys().next().value;
    if (oldestKey) fingerprintCache.delete(oldestKey);
  }
  return fp;
}

function setOverlap(a, b) {
  if (!a || !b || a.size === 0 || b.size === 0) return { jaccard: 0, containment: 0 };
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  let inter = 0;
  for (const item of small) {
    if (big.has(item)) inter++;
  }
  if (inter === 0) return { jaccard: 0, containment: 0 };
  const union = a.size + b.size - inter;
  return {
    jaccard: inter / union,
    containment: inter / small.size,
  };
}

const SERIES_MARKER_RE =
  /(?:第([一二三四五六七八九十百\d]+)[集章节回幕篇部分期卷]|附件([一二三四五六七八九十\d]+)|方案([a-z\d]+)|part\s*(\d+)|chapter\s*(\d+)|ep\s*(\d+))/i;

function extractSeriesMarker(name = '') {
  const m = String(name || '').normalize('NFKC').match(SERIES_MARKER_RE);
  if (!m) return null;
  return m[0].toLowerCase().replace(/\s+/g, '');
}

function extractBookTitleTokens(text = '') {
  const out = new Set();
  const re = /《([^《》]{2,30})》/g;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) {
    const norm = normalizeForNgrams(m[1]);
    if (norm.length >= 3) out.add(norm);
  }
  return out;
}

function hasSharedProjectTopic(docA, fpA, docB, fpB, titleSim) {
  if (titleSim >= 0.28) return true;
  const booksA = extractBookTitleTokens(`${docA.name} ${fpA?.docTitle || ''}`);
  const booksB = extractBookTitleTokens(`${docB.name} ${fpB?.docTitle || ''}`);
  for (const b of booksA) {
    if (booksB.has(b)) return true;
  }
  const stemA = docA.normalizedStem || '';
  const stemB = docB.normalizedStem || '';
  if (stemA.length >= 4 && stemB.length >= 4) {
    let commonPrefix = 0;
    const maxLen = Math.min(stemA.length, stemB.length);
    while (commonPrefix < maxLen && stemA[commonPrefix] === stemB[commonPrefix]) {
      commonPrefix++;
    }
    if (commonPrefix >= 4) return true;
    // Also match when one filename contains the other's book title token (e.g. 中原过来人_v3 vs 1204-MV《中原过来人》)
    for (const b of booksA) {
      if (stemB.includes(b)) return true;
    }
    for (const b of booksB) {
      if (stemA.includes(b)) return true;
    }
  }
  return false;
}

export function evaluateFingerprintPair(docA, fpA, docB, fpB, opts = {}) {
  if (!fpA || !fpB) return null;
  const minChars = Math.min(fpA.charCount, fpB.charCount);
  if (minChars < 24) return null;

  const { jaccard, containment } = setOverlap(fpA.ngrams, fpB.ngrams);
  const exactTitleMatch = Boolean(
    fpA.titleNorm && fpA.titleNorm.length >= 8 && fpA.titleNorm === fpB.titleNorm
  );
  const titleOverlap = setOverlap(fpA.titleNgrams, fpB.titleNgrams);
  const titleSim = titleOverlap.jaccard;

  // Same normalized filename across two distinct regular subfolders:
  // Require explicit body similarity or exact long title evidence to prevent false folding.
  if (opts.sameStemCrossFolder) {
    const hasEvidence =
      exactTitleMatch ||
      jaccard >= 0.22 ||
      (containment >= 0.35 && jaccard >= 0.14);
    if (!hasEvidence) return null;
    const score = Number(Math.min(1, Math.max(exactTitleMatch ? 0.55 : 0, jaccard, containment * 0.88)).toFixed(3));
    return {
      a: docA.path,
      b: docB.path,
      score,
      jaccard: Number(jaccard.toFixed(3)),
      containment: Number(containment.toFixed(3)),
      titleSim: Number(titleSim.toFixed(3)),
      sameStem: true,
    };
  }

  const sameFolderCrossIter = Boolean(
    docA.folder &&
    docB.folder &&
    docA.folder === docB.folder &&
    !docA.isTempCopy &&
    !docB.isTempCopy &&
    Math.abs((docA.mtimeMs || 0) - (docB.mtimeMs || 0)) > SAME_BATCH_WINDOW_MS
  );
  if (!exactTitleMatch && !(sameFolderCrossIter && containment >= 0.24) && jaccard < 0.18 && containment < 0.32) {
    return null;
  }

  const seriesA = extractSeriesMarker(docA.name);
  const seriesB = extractSeriesMarker(docB.name);
  const distinctSeriesSlot = Boolean(seriesA && seriesB && seriesA !== seriesB);
  const slotA = docA.seriesSlotNumber || docA.slotNumber || '';
  const slotB = docB.seriesSlotNumber || docB.slotNumber || '';
  const distinctNumberSlot = Boolean(slotA && slotB && slotA !== slotB);
  const sameNumberSlotCrossIter = Boolean(
    docA.slotNumber &&
    docB.slotNumber &&
    docA.slotNumber === docB.slotNumber &&
    (
      (docA.folder || '') !== (docB.folder || '') ||
      Math.abs((docA.mtimeMs || 0) - (docB.mtimeMs || 0)) > SAME_BATCH_WINDOW_MS
    )
  );

  const sameBatchDistinctName =
    Math.abs((docA.mtimeMs || 0) - (docB.mtimeMs || 0)) <= SAME_BATCH_WINDOW_MS &&
    docA.normalizedStem &&
    docB.normalizedStem &&
    docA.normalizedStem !== docB.normalizedStem;

  const stemA = docA.normalizedStem || '';
  const stemB = docB.normalizedStem || '';
  const sharedStemPrefix = Boolean(
    stemA.length >= 6 &&
    stemB.length >= 6 &&
    (stemA.startsWith(stemB) || stemB.startsWith(stemA))
  );

  let matched = false;
  let scoreFloor = 0;
  if (distinctSeriesSlot || distinctNumberSlot) {
    // Distinct numbered episodes/chapters/slots (e.g. 01_ vs 02_) should never merge unless nearly identical
    matched = jaccard >= 0.85;
  } else if (sameBatchDistinctName) {
    // Guard against merging distinct sibling docs generated in the same batch from a shared template
    matched = jaccard >= 0.72 || (jaccard >= 0.58 && titleSim >= 0.78);
  } else if (
    exactTitleMatch &&
    (docA.isArchiveFolder || docB.isArchiveFolder || containment >= 0.08 || jaccard >= 0.05 || sharedStemPrefix || (slotA && slotA === slotB))
  ) {
    // Same exact long title across iterations/backups survives heavy rewrites (e.g. de-AIGC passes)
    matched = true;
    scoreFloor = 0.55;
  } else if (
    sameFolderCrossIter &&
    minChars >= 120 &&
    hasSharedProjectTopic(docA, fpA, docB, fpB, titleSim) &&
    (containment >= 0.26 || (containment >= 0.20 && jaccard >= 0.13))
  ) {
    // Same project subfolder + shared work topic + significant body continuity across version iterations
    matched = true;
    scoreFloor = 0.48;
  } else if (sameNumberSlotCrossIter && minChars >= 40) {
    // Same numbered slot across different batches/folders (e.g. 02_oldTitle vs 02_newTitle) allows heavier rewrites
    matched = jaccard >= 0.14 || containment >= 0.24 || (titleSim >= 0.45 && containment >= 0.16);
  } else if (minChars >= 60) {
    matched =
      jaccard >= 0.34 ||
      (containment >= 0.54 && jaccard >= 0.22) ||
      (titleSim >= 0.72 && containment >= 0.42 && jaccard >= 0.24);
  } else {
    matched = jaccard >= 0.58;
  }

  if (!matched) return null;
  const score = Number(Math.min(1, Math.max(scoreFloor, jaccard, containment * 0.88)).toFixed(3));
  return {
    a: docA.path,
    b: docB.path,
    score,
    jaccard: Number(jaccard.toFixed(3)),
    containment: Number(containment.toFixed(3)),
    titleSim: Number(titleSim.toFixed(3)),
  };
}

export async function enrichDocumentsWithFingerprints(realRoot, docs) {
  const batchSig =
    `${realRoot}\n` +
    docs
      .map((d) => `${d.path}|${d.mtimeMs || 0}|${d.size || 0}|${d.folder || ''}|${d.isRepoDoc ? 1 : 0}`)
      .join('\n');
  const cachedBatch = batchResultCache.get(batchSig);
  if (cachedBatch) {
    fpCacheStats.batchHits++;
    return {
      docs: cachedBatch.docs.map((d) => ({ ...d })),
      simEdges: cachedBatch.simEdges.map((e) => ({ ...e })),
    };
  }
  fpCacheStats.batchMisses++;

  const enriched = docs.map((d) => {
    const slot = extractDocSlot(d.name);
    const folderSlot = extractFolderSlot(d.folder, d.path);
    return {
      ...d,
      normalizedStem: normalizeDocStem(d.name),
      slotNumber: slot.slotNumber,
      slotPrefix: slot.slotPrefix,
      folderSlotNumber: folderSlot.folderSlotNumber,
      folderSlotParent: folderSlot.folderSlotParent,
      seriesSlotNumber: slot.slotNumber || folderSlot.folderSlotNumber,
      isArchiveFolder: isArchiveFolderPath(d.folder),
      isTempCopy: isTempCopyPath(d.path, d.folder),
      docTitle: '',
    };
  });

  const candidates = enriched.filter((d) => !d.isRepoDoc).slice(0, MAX_FINGERPRINT_DOCS);
  const fpByPath = new Map();

  await Promise.all(
    candidates.map(async (doc) => {
      const absPath = path.isAbsolute(doc.path) ? doc.path : path.join(realRoot, doc.path);
      const fp = await getDocFingerprint(absPath, doc);
      fpByPath.set(doc.path, fp);
      if (fp.docTitle) {
        doc.docTitle = fp.docTitle;
      }
    })
  );

  const simEdges = [];
  for (let i = 0; i < candidates.length; i++) {
    const a = candidates[i];
    const fpA = fpByPath.get(a.path);
    if (!fpA || fpA.charCount < 16) continue;
    for (let j = i + 1; j < candidates.length; j++) {
      const b = candidates[j];
      const sameStem = Boolean(a.normalizedStem && b.normalizedStem && a.normalizedStem === b.normalizedStem);
      const sameFolder = (a.folder || '') === (b.folder || '');
      const hasArchiveOrTemp = Boolean(a.isArchiveFolder || b.isArchiveFolder || a.isTempCopy || b.isTempCopy);
      if (sameStem && (sameFolder || hasArchiveOrTemp)) {
        continue; // Same directory or explicit archive/temp copy already groups by stem
      }
      const fpB = fpByPath.get(b.path);
      if (!fpB || fpB.charCount < 16) continue;

      const pairMode = sameStem ? 'S' : 'D';
      const sigA = `${a.path}|${a.mtimeMs || 0}|${a.size || 0}|${a.folder || ''}`;
      const sigB = `${b.path}|${b.mtimeMs || 0}|${b.size || 0}|${b.folder || ''}`;
      const pairKey = sigA < sigB ? `${pairMode}\0${sigA}\0${sigB}` : `${pairMode}\0${sigB}\0${sigA}`;

      let edge;
      if (pairSimCache.has(pairKey)) {
        fpCacheStats.pairHits++;
        edge = pairSimCache.get(pairKey);
      } else {
        fpCacheStats.pairMisses++;
        edge = evaluateFingerprintPair(a, fpA, b, fpB, { sameStemCrossFolder: sameStem });
        pairSimCache.set(pairKey, edge);
        if (pairSimCache.size > MAX_PAIR_SIM_CACHE) {
          const oldestKey = pairSimCache.keys().next().value;
          if (oldestKey) pairSimCache.delete(oldestKey);
        }
      }
      if (edge) {
        simEdges.push(edge);
      }
    }
  }

  batchResultCache.set(batchSig, {
    docs: enriched.map((d) => ({ ...d })),
    simEdges: simEdges.map((e) => ({ ...e })),
  });
  if (batchResultCache.size > MAX_BATCH_RESULT_CACHE) {
    const oldestKey = batchResultCache.keys().next().value;
    if (oldestKey) batchResultCache.delete(oldestKey);
  }

  return { docs: enriched, simEdges };
}
