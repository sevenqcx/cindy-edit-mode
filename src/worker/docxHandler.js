import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { atomicWriteFile } from './pathGuard.js';

const INLINE_IMAGE_MAX_BYTES = 140_000;
const INLINE_IMAGE_TOTAL_BUDGET = 320_000;
const MEDIA_CACHE_TTL_MS = 60_000;
const MEDIA_CACHE_MAX_ENTRIES = 24;
const docxMediaCache = new Map(); // cacheKey -> { buf, mime, cachedAt }

function mimeForMediaPath(zipPath = '') {
  const lower = String(zipPath || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) return 'image/tiff';
  return null;
}

function resolveDocxRelZipPath(target = '') {
  const raw = String(target || '').trim().replace(/\\/g, '/');
  if (!raw || /^https?:\/\//i.test(raw)) return null;
  const resolved = raw.startsWith('/')
    ? path.posix.normalize(raw.replace(/^\/+/, ''))
    : path.posix.normalize(`word/${raw}`);
  if (!resolved || resolved.startsWith('..') || resolved.includes('/../')) return null;
  return resolved;
}

const orderedParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: false,
  parseTagValue: false,
});

const plainParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: false,
  parseTagValue: false,
});

function tagNameOf(node) {
  for (const k of Object.keys(node)) {
    if (k !== ':@' && k !== '#text') return k;
  }
  return null;
}

function childrenOf(node, tag) {
  const val = node[tag];
  return Array.isArray(val) ? val : [];
}

function findChild(children, targetTag) {
  for (const child of children) {
    if (tagNameOf(child) === targetTag) return child;
  }
  return null;
}

function findAllChildren(children, targetTag) {
  return children.filter((c) => tagNameOf(c) === targetTag);
}

function isValidXml10CodePoint(cp) {
  return (
    cp === 0x09 ||
    cp === 0x0A ||
    cp === 0x0D ||
    (cp >= 0x20 && cp <= 0xD7FF) ||
    (cp >= 0xE000 && cp <= 0xFFFD) ||
    (cp >= 0x10000 && cp <= 0x10FFFF)
  );
}

export function findInvalidXml10Char(str = '') {
  const s = String(str ?? '');
  for (let i = 0; i < s.length; i++) {
    const cu = s.charCodeAt(i);
    if (cu >= 0xD800 && cu <= 0xDBFF) {
      if (i + 1 >= s.length) {
        return { index: i, codePoint: cu, hex: `0x${cu.toString(16).toUpperCase()}`, reason: 'lone-high-surrogate' };
      }
      const low = s.charCodeAt(i + 1);
      if (low < 0xDC00 || low > 0xDFFF) {
        return { index: i, codePoint: cu, hex: `0x${cu.toString(16).toUpperCase()}`, reason: 'lone-high-surrogate' };
      }
      const cp = ((cu - 0xD800) << 10) + (low - 0xDC00) + 0x10000;
      if (!isValidXml10CodePoint(cp)) {
        return { index: i, codePoint: cp, hex: `0x${cp.toString(16).toUpperCase()}`, reason: 'disallowed-codepoint' };
      }
      i++;
      continue;
    }
    if (cu >= 0xDC00 && cu <= 0xDFFF) {
      return { index: i, codePoint: cu, hex: `0x${cu.toString(16).toUpperCase()}`, reason: 'lone-low-surrogate' };
    }
    if (!isValidXml10CodePoint(cu)) {
      return { index: i, codePoint: cu, hex: `0x${cu.toString(16).toUpperCase()}`, reason: 'disallowed-control-char' };
    }
  }
  return null;
}

export function assertValidXml10String(str, { checkNumericEntities = false } = {}) {
  const bad = findInvalidXml10Char(str);
  if (bad) {
    throw Object.assign(
      new Error(`包含非法 XML 1.0 控制字符（${bad.hex}，位置 ${bad.index}），已拒绝写入以防止损坏 Word 文档`),
      { code: 'INVALID_XML_CHAR' }
    );
  }
  if (checkNumericEntities) {
    const entityRe = /&#(?:x([0-9a-fA-F]+)|(\d+));/g;
    let m;
    while ((m = entityRe.exec(String(str ?? ''))) !== null) {
      const cp = m[1] ? parseInt(m[1], 16) : parseInt(m[2], 10);
      if (!Number.isFinite(cp) || !isValidXml10CodePoint(cp)) {
        throw Object.assign(
          new Error(`包含非法 XML 1.0 数值字符引用（${m[0]}），已拒绝写入以防止损坏 Word 文档`),
          { code: 'INVALID_XML_CHAR' }
        );
      }
    }
  }
}

function escapeXml(str) {
  assertValidXml10String(str);
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function parseStylesMap(stylesXml) {
  const map = {};
  if (!stylesXml) return map;
  try {
    const parsed = plainParser.parse(stylesXml);
    const styles = parsed?.['w:styles']?.['w:style'];
    const arr = Array.isArray(styles) ? styles : styles ? [styles] : [];
    for (const st of arr) {
      const id = st?.['@_w:styleId'];
      const name = st?.['w:name']?.['@_w:val'] || '';
      const outlineLvl = st?.['w:pPr']?.['w:outlineLvl']?.['@_w:val'];
      const color = st?.['w:rPr']?.['w:color']?.['@_w:val'];
      const sz = st?.['w:rPr']?.['w:sz']?.['@_w:val'];
      const bold = st?.['w:rPr'] && 'w:b' in st['w:rPr'];
      if (id) {
        map[id] = {
          name,
          outlineLvl: outlineLvl !== undefined ? Number(outlineLvl) : null,
          color: color && color !== 'auto' ? `#${color}` : null,
          fontSize: sz ? Math.round(Number(sz) / 2) : null,
          bold,
        };
      }
    }
  } catch {}
  return map;
}

function parseRelsMap(relsXml) {
  const map = {};
  if (!relsXml) return map;
  try {
    const parsed = plainParser.parse(relsXml);
    const rels = parsed?.Relationships?.Relationship;
    const arr = Array.isArray(rels) ? rels : rels ? [rels] : [];
    for (const r of arr) {
      if (r?.['@_Id'] && r?.['@_Target']) {
        map[r['@_Id']] = r['@_Target'];
      }
    }
  } catch {}
  return map;
}

function extractTextFromRun(runNode) {
  const children = childrenOf(runNode, 'w:r');
  let text = '';
  const imageRelIds = [];

  for (const ch of children) {
    const t = tagNameOf(ch);
    if (t === 'w:t' || t === 'w:delText') {
      const inner = childrenOf(ch, t);
      for (const item of inner) {
        if (typeof item['#text'] === 'string') text += item['#text'];
      }
    } else if (t === 'w:tab') {
      text += '\t';
    } else if (t === 'w:br' || t === 'w:cr') {
      text += '\n';
    } else if (t === 'w:drawing' || t === 'w:pict') {
      // Recursively look for a:blip @_r:embed or v:imagedata @_r:id
      const stack = [ch];
      while (stack.length) {
        const cur = stack.pop();
        if (!cur || typeof cur !== 'object') continue;
        const attrs = cur[':@'];
        if (attrs?.['@_r:embed']) {
          imageRelIds.push(attrs['@_r:embed']);
          continue;
        }
        if (attrs?.['@_r:id']) {
          imageRelIds.push(attrs['@_r:id']);
          continue;
        }
        const k = tagNameOf(cur);
        if (k && Array.isArray(cur[k])) {
          for (let i = cur[k].length - 1; i >= 0; i--) stack.push(cur[k][i]);
        }
      }
    }
  }

  const rPr = findChild(children, 'w:rPr');
  const style = {};
  if (rPr) {
    const props = childrenOf(rPr, 'w:rPr');
    for (const prop of props) {
      const pt = tagNameOf(prop);
      const attrs = prop[':@'] || {};
      if (pt === 'w:b' && attrs['@_w:val'] !== '0' && attrs['@_w:val'] !== 'false') style.bold = true;
      if (pt === 'w:i' && attrs['@_w:val'] !== '0' && attrs['@_w:val'] !== 'false') style.italic = true;
      if (pt === 'w:u' && attrs['@_w:val'] !== 'none') style.underline = true;
      if (pt === 'w:strike' && attrs['@_w:val'] !== '0') style.strike = true;
      if (pt === 'w:color' && attrs['@_w:val'] && attrs['@_w:val'] !== 'auto') {
        style.color = `#${attrs['@_w:val']}`;
      }
      if (pt === 'w:sz' && attrs['@_w:val']) {
        style.fontSize = Math.round(Number(attrs['@_w:val']) / 2);
      }
      if (pt === 'w:highlight' && attrs['@_w:val']) {
        style.highlight = attrs['@_w:val'];
      }
    }
  }

  return { text, style, imageRelIds };
}

function parseParagraphNode(pNode, stylesMap) {
  const children = childrenOf(pNode, 'w:p');
  const pPr = findChild(children, 'w:pPr');
  let styleId = null;
  let align = null;
  let listLevel = null;
  let heading = 0;

  if (pPr) {
    const props = childrenOf(pPr, 'w:pPr');
    for (const prop of props) {
      const pt = tagNameOf(prop);
      const attrs = prop[':@'] || {};
      if (pt === 'w:pStyle' && attrs['@_w:val']) {
        styleId = attrs['@_w:val'];
      } else if (pt === 'w:jc' && attrs['@_w:val']) {
        align = attrs['@_w:val'];
      } else if (pt === 'w:numPr') {
        const ilvl = findChild(childrenOf(prop, 'w:numPr'), 'w:ilvl');
        listLevel = ilvl?.[':@']?.['@_w:val'] ? Number(ilvl[':@']['@_w:val']) : 0;
      } else if (pt === 'w:outlineLvl' && attrs['@_w:val'] !== undefined) {
        const lvl = Number(attrs['@_w:val']);
        if (lvl >= 0 && lvl <= 5) heading = lvl + 1;
      }
    }
  }

  const styleMeta = styleId ? stylesMap[styleId] : null;
  if (!heading && styleId) {
    const m = String(styleId).match(/^(?:Heading|标题|Title)\s*(\d)?$/i);
    if (m) {
      heading = m[1] ? Math.min(6, Math.max(1, Number(m[1]))) : 1;
    } else if (styleMeta?.name) {
      const mn = styleMeta.name.match(/heading\s*(\d)/i);
      if (mn) heading = Math.min(6, Math.max(1, Number(mn[1])));
      else if (/^title$/i.test(styleMeta.name)) heading = 1;
    }
  }
  if (!heading && styleMeta?.outlineLvl !== null && styleMeta?.outlineLvl !== undefined) {
    if (styleMeta.outlineLvl >= 0 && styleMeta.outlineLvl <= 5) heading = styleMeta.outlineLvl + 1;
  }

  const runs = [];
  const imageRelIds = [];
  const collectRuns = (list) => {
    for (const ch of list) {
      const ct = tagNameOf(ch);
      if (ct === 'w:r') {
        const r = extractTextFromRun(ch);
        if (r.imageRelIds.length) imageRelIds.push(...r.imageRelIds);
        if (r.text) runs.push({ text: r.text, style: r.style });
      } else if (ct === 'w:hyperlink' || ct === 'w:sdt' || ct === 'w:ins') {
        const inner = childrenOf(ch, ct);
        if (ct === 'w:sdt') {
          const content = findChild(inner, 'w:sdtContent');
          if (content) collectRuns(childrenOf(content, 'w:sdtContent'));
        } else {
          collectRuns(inner);
        }
      }
    }
  };
  collectRuns(children);

  const fullText = runs.map((r) => r.text).join('');
  return {
    type: 'paragraph',
    heading,
    styleId,
    styleColor: styleMeta?.color || null,
    styleFontSize: styleMeta?.fontSize || null,
    styleBold: Boolean(styleMeta?.bold),
    align,
    listLevel,
    text: fullText,
    runs,
    imageRelIds,
  };
}

function parseTableNode(tblNode, stylesMap) {
  const children = childrenOf(tblNode, 'w:tbl');
  const rows = [];
  for (const tr of findAllChildren(children, 'w:tr')) {
    const trChildren = childrenOf(tr, 'w:tr');
    const cells = [];
    for (const tc of findAllChildren(trChildren, 'w:tc')) {
      const tcChildren = childrenOf(tc, 'w:tc');
      let colSpan = 1;
      const tcPr = findChild(tcChildren, 'w:tcPr');
      if (tcPr) {
        const gs = findChild(childrenOf(tcPr, 'w:tcPr'), 'w:gridSpan');
        if (gs?.[':@']?.['@_w:val']) colSpan = Number(gs[':@']['@_w:val']) || 1;
      }
      const paras = findAllChildren(tcChildren, 'w:p').map((p) => parseParagraphNode(p, stylesMap));
      const text = paras.map((p) => p.text).join('\n');
      const imageRelIds = paras.flatMap((p) => p.imageRelIds || []);
      cells.push({ text, colSpan, imageRelIds });
    }
    rows.push(cells);
  }
  return { type: 'table', rows };
}

export async function readDocxMediaChunk(absPath, zipPath, { offset = 0, length = 360_000 } = {}) {
  const normalized = path.posix.normalize(String(zipPath || '').replace(/\\/g, '/').replace(/^\/+/, ''));
  if (!normalized.startsWith('word/media/') || normalized.includes('..')) {
    throw new Error('Invalid docx media path');
  }
  const mime = mimeForMediaPath(normalized);
  if (!mime) throw new Error('Unsupported docx image format');

  const st = fs.statSync(absPath);
  const cacheKey = `${absPath}\0${st.mtimeMs}\0${normalized}`;
  const now = Date.now();
  let cached = docxMediaCache.get(cacheKey);
  if (cached && now - cached.cachedAt > MEDIA_CACHE_TTL_MS) {
    docxMediaCache.delete(cacheKey);
    cached = null;
  }

  if (!cached) {
    const buf = fs.readFileSync(absPath);
    const zip = await JSZip.loadAsync(buf);
    const entry = zip.file(normalized);
    if (!entry) throw new Error(`Image not found in document: ${normalized}`);
    const mediaBuf = await entry.async('nodebuffer');
    cached = { buf: mediaBuf, mime, cachedAt: now };
    docxMediaCache.set(cacheKey, cached);
    if (docxMediaCache.size > MEDIA_CACHE_MAX_ENTRIES) {
      const oldestKey = docxMediaCache.keys().next().value;
      if (oldestKey) docxMediaCache.delete(oldestKey);
    }
  } else {
    cached.cachedAt = now;
  }

  const totalSize = cached.buf.length;
  const start = Math.max(0, Number(offset) || 0);
  const maxLen = Math.min(360_000, Math.max(1, Number(length) || 360_000));
  if (start >= totalSize) {
    return { base64: '', mime: cached.mime, offset: start, bytesRead: 0, totalSize, done: true };
  }
  const end = Math.min(totalSize, start + maxLen);
  const slice = cached.buf.subarray(start, end);
  return {
    base64: slice.toString('base64'),
    mime: cached.mime,
    offset: start,
    bytesRead: slice.length,
    totalSize,
    done: end >= totalSize,
  };
}

export async function readDocx(absPath) {
  const buf = fs.readFileSync(absPath);
  const zip = await JSZip.loadAsync(buf);
  const docFile = zip.file('word/document.xml');
  if (!docFile) throw new Error('Invalid .docx file: missing word/document.xml');

  const docXml = await docFile.async('string');
  const stylesXml = zip.file('word/styles.xml') ? await zip.file('word/styles.xml').async('string') : null;
  const relsXml = zip.file('word/_rels/document.xml.rels')
    ? await zip.file('word/_rels/document.xml.rels').async('string')
    : null;

  const stylesMap = parseStylesMap(stylesXml);
  const relsMap = parseRelsMap(relsXml);

  // Inline small images immediately; emit lazy chunked refs for large images so high-res scans/photos always render
  let mediaBudget = INLINE_IMAGE_TOTAL_BUDGET;
  const mediaEntries = {};
  for (const [rId, target] of Object.entries(relsMap)) {
    const zipPath = resolveDocxRelZipPath(target);
    if (!zipPath) continue;
    const entry = zip.file(zipPath);
    if (!entry) continue;
    const mime = mimeForMediaPath(zipPath);
    if (!mime) continue;
    const raw = await entry.async('nodebuffer');
    if (raw.length <= INLINE_IMAGE_MAX_BYTES && mediaBudget - raw.length >= 0) {
      mediaBudget -= raw.length;
      mediaEntries[rId] = `data:${mime};base64,${raw.toString('base64')}`;
    } else if (zipPath.startsWith('word/media/')) {
      mediaEntries[rId] = {
        kind: 'docx-media',
        rId,
        zipPath,
        mime,
        size: raw.length,
      };
    }
  }

  const ordered = orderedParser.parse(docXml);
  const docNode = ordered.find((n) => tagNameOf(n) === 'w:document');
  const bodyNode = docNode ? findChild(childrenOf(docNode, 'w:document'), 'w:body') : null;
  if (!bodyNode) throw new Error('Invalid .docx file: missing w:body');

  const bodyChildren = childrenOf(bodyNode, 'w:body');
  const blocks = [];
  let pCounter = 0;
  let tCounter = 0;

  for (let i = 0; i < bodyChildren.length; i++) {
    const node = bodyChildren[i];
    const tag = tagNameOf(node);
    if (tag === 'w:p') {
      const parsed = parseParagraphNode(node, stylesMap);
      const images = parsed.imageRelIds
        .map((id) => mediaEntries[id])
        .filter(Boolean);
      blocks.push({
        id: `p:${pCounter}`,
        kind: 'paragraph',
        pIndex: pCounter,
        heading: parsed.heading,
        align: parsed.align,
        listLevel: parsed.listLevel,
        styleColor: parsed.styleColor,
        styleFontSize: parsed.styleFontSize,
        styleBold: parsed.styleBold,
        text: parsed.text,
        runs: parsed.runs,
        images,
      });
      pCounter++;
    } else if (tag === 'w:tbl') {
      const parsed = parseTableNode(node, stylesMap);
      const rows = parsed.rows.map((row) =>
        row.map((cell) => {
          const images = (cell.imageRelIds || []).map((id) => mediaEntries[id]).filter(Boolean);
          return images.length > 0
            ? { text: cell.text, colSpan: cell.colSpan, images }
            : { text: cell.text, colSpan: cell.colSpan };
        })
      );
      blocks.push({
        id: `tbl:${tCounter}`,
        kind: 'table',
        tIndex: tCounter,
        rows,
      });
      tCounter++;
    }
  }

  const markdown = blocksToMarkdown(blocks);

  return {
    format: 'docx',
    bytes: buf.length,
    paragraphCount: pCounter,
    tableCount: tCounter,
    blocks,
    markdown,
  };
}

function blocksToMarkdown(blocks) {
  const lines = [];
  for (const b of blocks) {
    if (b.kind === 'paragraph') {
      const txt = (b.text || '').trim();
      if (!txt) continue;
      if (b.heading >= 1 && b.heading <= 6) {
        lines.push(`${'#'.repeat(b.heading)} ${txt}`);
      } else if (b.listLevel !== null && b.listLevel !== undefined) {
        const indent = '  '.repeat(Math.max(0, b.listLevel));
        lines.push(`${indent}- ${txt}`);
      } else {
        // Preserve inline bold/italic runs cleanly
        if (b.runs && b.runs.length > 0) {
          const mdRuns = b.runs
            .map((r) => {
              let s = r.text || '';
              if (!s.trim()) return s;
              if (r.style?.bold && r.style?.italic) return `***${s}***`;
              if (r.style?.bold) return `**${s}**`;
              if (r.style?.italic) return `*${s}*`;
              return s;
            })
            .join('');
          lines.push(mdRuns);
        } else {
          lines.push(txt);
        }
      }
      lines.push('');
    } else if (b.kind === 'table' && b.rows?.length) {
      const maxCols = Math.max(...b.rows.map((r) => r.length));
      b.rows.forEach((row, rIdx) => {
        const cells = Array.from({ length: maxCols }, (_, i) =>
          String(row[i]?.text || '').replace(/\|/g, '\\|').replace(/\n/g, ' ').trim()
        );
        lines.push(`| ${cells.join(' | ')} |`);
        if (rIdx === 0) {
          lines.push(`| ${cells.map(() => '---').join(' | ')} |`);
        }
      });
      lines.push('');
    }
  }
  return lines.join('\n').trim() + '\n';
}

// Helper: find top-level element ranges inside <w:body>...</w:body>
function findBodyElementSpans(xml, targetTag) {
  const bodyOpen = xml.indexOf('<w:body');
  if (bodyOpen < 0) return [];
  const bodyStart = xml.indexOf('>', bodyOpen) + 1;
  const bodyEnd = xml.lastIndexOf('</w:body>');
  if (bodyEnd < 0) return [];

  const spans = [];
  let pos = bodyStart;
  let depth = 0;
  let captureStart = -1;

  const tagRegex = /<\/?([A-Za-z0-9_:-]+)(?:\s[^>]*)?\/?>/g;
  tagRegex.lastIndex = bodyStart;

  let match;
  while ((match = tagRegex.exec(xml)) !== null) {
    if (match.index >= bodyEnd) break;
    const raw = match[0];
    const name = match[1];
    const isClose = raw.startsWith('</');
    const isSelfClose = raw.endsWith('/>');

    if (depth === 0 && !isClose && name === targetTag) {
      if (isSelfClose) {
        spans.push({ start: match.index, end: match.index + raw.length });
      } else {
        captureStart = match.index;
        depth = 1;
      }
      continue;
    }

    if (depth > 0) {
      if (isClose) {
        depth--;
        if (depth === 0 && captureStart >= 0) {
          spans.push({ start: captureStart, end: match.index + raw.length });
          captureStart = -1;
        }
      } else if (!isSelfClose) {
        depth++;
      }
    } else {
      // Track depth of other top-level elements (e.g., w:tbl when looking for w:p) so we don't match nested w:p inside tables!
      if (!isClose && !isSelfClose) {
        // Skip entire sibling element
        let siblingDepth = 1;
        while ((match = tagRegex.exec(xml)) !== null && match.index < bodyEnd) {
          const r2 = match[0];
          if (r2.startsWith('</')) {
            siblingDepth--;
            if (siblingDepth === 0) break;
          } else if (!r2.endsWith('/>')) {
            siblingDepth++;
          }
        }
      }
    }
  }
  return spans;
}

function computeBufHash(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function canonicalDocxKey(absPath) {
  try {
    return fs.realpathSync(absPath);
  } catch {
    return path.resolve(absPath);
  }
}

function buildVersionFromDisk(absPath, buf = null) {
  const st = fs.statSync(absPath);
  const data = buf || fs.readFileSync(absPath);
  const hash = computeBufHash(data);
  return {
    hash,
    size: st.size,
    mtimeMs: st.mtimeMs,
    version: `${hash}:${st.size}:${Math.round(st.mtimeMs)}`,
  };
}

function extractExpectedHash(opts = {}) {
  if (typeof opts?.expectedHash === 'string' && opts.expectedHash.trim()) {
    return opts.expectedHash.trim();
  }
  if (typeof opts?.expectedVersion === 'string' && opts.expectedVersion.trim()) {
    return opts.expectedVersion.trim().split(':')[0];
  }
  return '';
}

function assertDocxZipMagic(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4B) {
    throw new Error('目标文件不是有效的 Word (.docx) 压缩包，已拒绝写入');
  }
}

async function extractReadableDocxTextFromBuf(buf) {
  try {
    const zip = await JSZip.loadAsync(buf);
    const docFile = zip.file('word/document.xml');
    if (!docFile) return '';
    const docXml = await docFile.async('string');
    const stylesXml = zip.file('word/styles.xml') ? await zip.file('word/styles.xml').async('string') : null;
    const stylesMap = parseStylesMap(stylesXml);
    const ordered = orderedParser.parse(docXml);
    const docNode = ordered.find((n) => tagNameOf(n) === 'w:document');
    const bodyNode = docNode ? findChild(childrenOf(docNode, 'w:document'), 'w:body') : null;
    if (!bodyNode) return '';
    const bodyChildren = childrenOf(bodyNode, 'w:body');
    const blocks = [];
    let pCounter = 0;
    let tCounter = 0;
    for (const node of bodyChildren) {
      const tag = tagNameOf(node);
      if (tag === 'w:p') {
        const parsed = parseParagraphNode(node, stylesMap);
        blocks.push({ kind: 'paragraph', pIndex: pCounter++, ...parsed });
      } else if (tag === 'w:tbl') {
        const parsed = parseTableNode(node, stylesMap);
        blocks.push({ kind: 'table', tIndex: tCounter++, rows: parsed.rows });
      }
    }
    return blocksToMarkdown(blocks);
  } catch {
    return '';
  }
}

async function buildDocxConflictResponse(absPath, { code = 'VERSION_CONFLICT', message = 'Word 文档已被外部修改，已阻止静默覆盖', extra = {} } = {}) {
  const curBuf = fs.readFileSync(absPath);
  const curVer = buildVersionFromDisk(absPath, curBuf);
  const diskContent = await extractReadableDocxTextFromBuf(curBuf);
  return {
    ok: false,
    conflict: true,
    code,
    diskVersion: curVer.version,
    diskHash: curVer.hash,
    diskMtimeMs: curVer.mtimeMs,
    diskSize: curVer.size,
    diskContent,
    message,
    ...extra,
  };
}

function commitDocxBufferWithPreRenameCheck(absPath, outBuf, expectedBaseHash, { forceOverwrite = false } = {}) {
  atomicWriteFile(absPath, outBuf, {
    beforeRenameCheck: () => {
      if (forceOverwrite) return;
      const liveVer = buildVersionFromDisk(absPath);
      if (liveVer.hash !== expectedBaseHash) {
        throw Object.assign(new Error('Word 文档在打包落盘期间已被外部修改，已取消覆盖以保护外部新稿'), {
          code: 'PRE_COMMIT_CONFLICT',
        });
      }
    },
  });
}

async function validateAndBuildDocxBuffer(zip, nextDocumentXml) {
  // Enforce strict XML 1.0 character validity (fast-xml-parser alone misses illegal C0 control chars like \u0001)
  assertValidXml10String(nextDocumentXml, { checkNumericEntities: true });

  const valid = XMLValidator.validate(nextDocumentXml, { allowBooleanAttributes: false });
  if (valid !== true) {
    const detail = valid?.err
      ? `${valid.err.msg || 'XML 语法错误'}（行 ${valid.err.line ?? '?'}，列 ${valid.err.col ?? '?'}）`
      : 'XML 校验失败';
    throw new Error(`生成的 Word XML 结构非法，已保留原件并阻止写入：${detail}`);
  }

  // Verify structural readability with orderedParser
  let parsed;
  try {
    parsed = orderedParser.parse(nextDocumentXml);
  } catch (err) {
    throw new Error(`Word XML 解析校验失败，已保留原件：${err instanceof Error ? err.message : String(err)}`);
  }
  const docNode = Array.isArray(parsed) ? parsed.find((n) => tagNameOf(n) === 'w:document') : null;
  const bodyNode = docNode ? findChild(childrenOf(docNode, 'w:document'), 'w:body') : null;
  if (!bodyNode) {
    throw new Error('Word XML 缺少 w:document/w:body 根节点，已保留原件并阻止写入');
  }

  zip.file('word/document.xml', nextDocumentXml);
  const outBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });

  // Re-open generated zip to guarantee archive integrity before touching disk
  const verifyZip = await JSZip.loadAsync(outBuf);
  const verifyDoc = verifyZip.file('word/document.xml');
  if (!verifyDoc) {
    throw new Error('生成的 .docx 包缺少 word/document.xml，已保留原件');
  }
  const verifyXml = await verifyDoc.async('string');
  assertValidXml10String(verifyXml, { checkNumericEntities: true });
  if (verifyXml !== nextDocumentXml || XMLValidator.validate(verifyXml, { allowBooleanAttributes: false }) !== true) {
    throw new Error('生成的 .docx 包二次回读校验未通过，已保留原件');
  }
  return outBuf;
}

// Find direct child spans of a given tag inside an XML container (e.g., <w:tr> inside <w:tbl>, <w:tc> inside <w:tr>, <w:p> inside <w:tc>)
function findDirectChildSpans(containerXml, targetTag) {
  const firstClose = containerXml.indexOf('>');
  if (firstClose < 0) return [];
  // Self-closing container has no children
  if (containerXml[firstClose - 1] === '/') return [];
  const lastOpenClose = containerXml.lastIndexOf('</');
  const innerEnd = lastOpenClose > firstClose ? lastOpenClose : containerXml.length;

  const spans = [];
  const tagRegex = /<\/?([A-Za-z0-9_:-]+)(?:\s[^>]*)?\/?>/g;
  tagRegex.lastIndex = firstClose + 1;

  let depth = 0;
  let captureStart = -1;
  let match;
  while ((match = tagRegex.exec(containerXml)) !== null) {
    if (match.index >= innerEnd) break;
    const raw = match[0];
    const name = match[1];
    const isClose = raw.startsWith('</');
    const isSelfClose = !isClose && raw.endsWith('/>');

    if (depth === 0) {
      if (!isClose && name === targetTag) {
        if (isSelfClose) {
          spans.push({ start: match.index, end: match.index + raw.length });
        } else {
          captureStart = match.index;
          depth = 1;
        }
      } else if (!isClose && !isSelfClose) {
        // Skip entire sibling element
        let siblingDepth = 1;
        while ((match = tagRegex.exec(containerXml)) !== null && match.index < innerEnd) {
          const r2 = match[0];
          if (r2.startsWith('</')) {
            siblingDepth--;
            if (siblingDepth === 0) break;
          } else if (!r2.endsWith('/>')) {
            siblingDepth++;
          }
        }
      }
      continue;
    }

    if (isClose) {
      depth--;
      if (depth === 0 && captureStart >= 0) {
        spans.push({ start: captureStart, end: match.index + raw.length });
        captureStart = -1;
      }
    } else if (!isSelfClose) {
      depth++;
    }
  }
  return spans;
}

export function detectUnsupportedParagraphFeatures(pXml = '') {
  const s = String(pXml || '');
  if (/<w:(?:fldChar|instrText|fldSimple)\b/.test(s)) {
    return '该段落包含 Word 复杂域（如目录、页码或交叉引用），为避免破坏域结构已拦截改写，请用本地 Word 编辑';
  }
  if (/<w:(?:ins|del|moveFrom|moveTo)\b/.test(s)) {
    return '该段落包含 Word 修订痕迹，为防止丢失修订记录已拦截改写，请用本地 Word 编辑';
  }
  if (/<w:(?:commentRangeStart|commentRangeEnd|commentReference)\b/.test(s)) {
    return '该段落包含 Word 批注标记，为防止破坏批注已拦截改写，请用本地 Word 编辑';
  }
  if (/<w:(?:footnoteReference|endnoteReference)\b|<m:oMath(?:Para)?\b/.test(s)) {
    return '该段落包含脚注、尾注或公式对象，为避免格式受损已拦截改写，请用本地 Word 编辑';
  }
  return null;
}

function detectUnsupportedCellFeatures(tcXml = '') {
  const s = String(tcXml || '');
  if (/<w:tbl\b/.test(s)) {
    return '该单元格包含嵌套表格，为避免破坏排版已拦截改写，请用本地 Word 编辑';
  }
  return detectUnsupportedParagraphFeatures(s);
}

function expandSelfClosingParagraph(pXml) {
  const trimmed = String(pXml || '').trim();
  const selfCloseMatch = trimmed.match(/^<w:p(\b[^>]*?)\s*\/>$/);
  if (selfCloseMatch) {
    const attrs = selfCloseMatch[1] || '';
    return `<w:p${attrs}></w:p>`;
  }
  return pXml;
}

function formatTextSegmentsForWt(str) {
  const lines = String(str ?? '').split('\n');
  if (lines.length === 1) return escapeXml(lines[0]);
  return lines
    .map((line, idx) => (idx === 0 ? escapeXml(line) : `</w:t><w:br/><w:t xml:space="preserve">${escapeXml(line)}`))
    .join('');
}

function extractParagraphTextTokens(pXml) {
  // Match text nodes (<w:t>...</w:t>, <w:t/>) and inline breaks/tabs (<w:br/>, <w:cr/>, <w:tab/>) in document order
  const tokenRe = /(<w:t\b[^>]*>)([\s\S]*?)(<\/w:t>)|<w:t\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>|<w:tab\b[^>]*\/>/g;
  const tokens = [];
  let fullText = '';
  let m;
  while ((m = tokenRe.exec(pXml)) !== null) {
    const raw = m[0];
    const xmlStart = m.index;
    const xmlEnd = m.index + raw.length;
    if (m[1] !== undefined) {
      const decoded = decodeXmlEntities(m[2]);
      const charStart = fullText.length;
      fullText += decoded;
      tokens.push({
        kind: 't',
        xmlStart,
        xmlEnd,
        openTag: m[1],
        closeTag: m[3],
        decoded,
        charStart,
        charEnd: fullText.length,
      });
    } else if (/^<w:t\b/.test(raw)) {
      const openAttrs = raw.slice(4, -2);
      const openTag = openAttrs ? `<w:t${openAttrs}>` : '<w:t>';
      const charStart = fullText.length;
      tokens.push({
        kind: 't',
        xmlStart,
        xmlEnd,
        openTag,
        closeTag: '</w:t>',
        decoded: '',
        charStart,
        charEnd: charStart,
      });
    } else if (/^<w:tab\b/.test(raw)) {
      const charStart = fullText.length;
      fullText += '\t';
      tokens.push({
        kind: 'tab',
        xmlStart,
        xmlEnd,
        decoded: '\t',
        charStart,
        charEnd: fullText.length,
      });
    } else {
      const charStart = fullText.length;
      fullText += '\n';
      tokens.push({
        kind: 'br',
        xmlStart,
        xmlEnd,
        decoded: '\n',
        charStart,
        charEnd: fullText.length,
      });
    }
  }
  return { tokens, fullText };
}

function ensurePreserveSpaceOpenTag(openTag) {
  return openTag.includes('xml:space')
    ? openTag
    : openTag.replace(/^<w:t/, '<w:t xml:space="preserve"');
}

function replaceParagraphTextPreservingStyle(pXml, newText) {
  const unsupportedReason = detectUnsupportedParagraphFeatures(pXml);
  if (unsupportedReason) {
    throw Object.assign(new Error(unsupportedReason), { code: 'DOCX_UNSUPPORTED_STRUCTURE' });
  }

  const nextStr = String(newText ?? '');
  const normalizedP = expandSelfClosingParagraph(pXml);
  const { tokens, fullText: oldText } = extractParagraphTextTokens(normalizedP);

  if (oldText === nextStr) {
    return normalizedP;
  }

  const wtTokens = tokens.filter((t) => t.kind === 't');

  // Empty paragraph (e.g. expanded <w:p/> or paragraph with only <w:pPr>/<w:drawing> and no <w:t>)
  if (wtTokens.length === 0) {
    const openTagMatch = normalizedP.match(/^<w:p\b[^>]*>/);
    const rawOpen = openTagMatch ? openTagMatch[0] : '<w:p>';
    const openTag = rawOpen.endsWith('/>') ? `${rawOpen.slice(0, -2).trimEnd()}>` : rawOpen;
    const pPrMatch = normalizedP.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/);
    const pPr = pPrMatch ? pPrMatch[0] : '';
    const rPrMatch = normalizedP.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/);
    const rPr = rPrMatch ? rPrMatch[0] : '';

    const drawings = [];
    const drawRegex = /<w:r\b[^>]*>(?:(?!<\/w:r>)[\s\S])*?<w:drawing\b[\s\S]*?<\/w:drawing>(?:(?!<\/w:r>)[\s\S])*?<\/w:r>/g;
    let dm;
    while ((dm = drawRegex.exec(normalizedP)) !== null) {
      drawings.push(dm[0]);
    }

    let runsXml = '';
    if (nextStr.length > 0) {
      const inner = nextStr
        .split('\n')
        .map((line, idx) => {
          const prefix = idx > 0 ? '<w:br/>' : '';
          return `${prefix}<w:t xml:space="preserve">${escapeXml(line)}</w:t>`;
        })
        .join('');
      runsXml = `<w:r>${rPr}${inner}</w:r>`;
    }
    return `${openTag}${pPr}${drawings.join('')}${runsXml}</w:p>`;
  }

  // Compute minimal prefix/suffix diff to preserve all untouched runs (<w:rPr>), <w:hyperlink>, and drawings
  let prefixLen = 0;
  const minLen = Math.min(oldText.length, nextStr.length);
  while (prefixLen < minLen && oldText[prefixLen] === nextStr[prefixLen]) {
    prefixLen++;
  }
  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    oldText[oldText.length - 1 - suffixLen] === nextStr[nextStr.length - 1 - suffixLen]
  ) {
    suffixLen++;
  }

  const changeStart = prefixLen;
  const oldChangeEnd = oldText.length - suffixLen;
  const insertedText = nextStr.slice(prefixLen, nextStr.length - suffixLen);

  let updatedP = '';

  if (oldChangeEnd === changeStart) {
    // Pure insertion: find the <w:t> covering changeStart.
    // When changeStart sits right on a boundary between two runs (e.g. end of <w:hyperlink> and start of next run),
    // prefer the run matching the right side (or outside <w:hyperlink>) so hyperlinks aren't accidentally extended.
    const candidates = wtTokens.filter((t) => changeStart >= t.charStart && changeStart <= t.charEnd);
    let targetToken = null;
    if (candidates.length > 1) {
      const isInsideHyperlink = (tok) => {
        const before = normalizedP.slice(0, tok.xmlStart);
        const lastOpen = before.lastIndexOf('<w:hyperlink');
        const lastClose = before.lastIndexOf('</w:hyperlink>');
        return lastOpen > lastClose;
      };
      targetToken =
        candidates.find((t) => !isInsideHyperlink(t) && t.charStart === changeStart) ||
        candidates.find((t) => !isInsideHyperlink(t)) ||
        candidates[candidates.length - 1];
    } else {
      targetToken =
        candidates[0] ||
        wtTokens.find((t) => t.charStart >= changeStart) ||
        wtTokens[wtTokens.length - 1];
    }
    const localOffset = Math.max(0, Math.min(targetToken.decoded.length, changeStart - targetToken.charStart));
    const nextDecoded =
      targetToken.decoded.slice(0, localOffset) +
      insertedText +
      targetToken.decoded.slice(localOffset);
    const openTag = ensurePreserveSpaceOpenTag(targetToken.openTag);
    updatedP =
      normalizedP.slice(0, targetToken.xmlStart) +
      `${openTag}${formatTextSegmentsForWt(nextDecoded)}${targetToken.closeTag}` +
      normalizedP.slice(targetToken.xmlEnd);
  } else {
    // Replacement / deletion across [changeStart, oldChangeEnd)
    const overlapped = tokens.filter((t) => t.charEnd > changeStart && t.charStart < oldChangeEnd);
    const hasWtInOverlapped = overlapped.some((t) => t.kind === 't');

    if (hasWtInOverlapped) {
      let cursor = 0;
      let inserted = false;
      for (const t of overlapped) {
        updatedP += normalizedP.slice(cursor, t.xmlStart);
        if (t.kind === 't') {
          const localStart = Math.max(0, changeStart - t.charStart);
          const localEnd = Math.min(t.decoded.length, oldChangeEnd - t.charStart);
          const before = t.decoded.slice(0, localStart);
          const after = t.decoded.slice(localEnd);
          const middle = inserted ? '' : insertedText;
          inserted = true;
          const nextDecoded = before + middle + after;
          const openTag = ensurePreserveSpaceOpenTag(t.openTag);
          updatedP += `${openTag}${formatTextSegmentsForWt(nextDecoded)}${t.closeTag}`;
        } else {
          // Overlapped <w:br/> or <w:tab/> removed when covered by replacement range
        }
        cursor = t.xmlEnd;
      }
      updatedP += normalizedP.slice(cursor);
    } else {
      // Only <w:br/> / <w:tab/> tokens were in [changeStart, oldChangeEnd)
      let cursor = 0;
      let inserted = false;
      for (const t of overlapped) {
        updatedP += normalizedP.slice(cursor, t.xmlStart);
        if (!inserted && insertedText.length > 0) {
          updatedP += `<w:t xml:space="preserve">${formatTextSegmentsForWt(insertedText)}</w:t>`;
          inserted = true;
        }
        cursor = t.xmlEnd;
      }
      updatedP += normalizedP.slice(cursor);
    }
  }

  // Verify round-trip fidelity of the updated paragraph
  const verify = extractParagraphTextTokens(updatedP);
  if (verify.fullText !== nextStr) {
    throw Object.assign(
      new Error('该段落内部结构较复杂，无法保真更新，已阻止改写以防丢失格式，请用本地 Word 编辑'),
      { code: 'DOCX_UNSUPPORTED_STRUCTURE' }
    );
  }
  return updatedP;
}

function replaceTableCellText(tblXml, rowIndex, colIndex, newText) {
  const trSpans = findDirectChildSpans(tblXml, 'w:tr');
  const trSpan = trSpans[rowIndex];
  if (!trSpan) return tblXml;

  const trXml = tblXml.slice(trSpan.start, trSpan.end);
  const tcSpans = findDirectChildSpans(trXml, 'w:tc');
  const tcSpan = tcSpans[colIndex];
  if (!tcSpan) return tblXml;

  const tcXml = trXml.slice(tcSpan.start, tcSpan.end);
  const unsupportedReason = detectUnsupportedCellFeatures(tcXml);
  if (unsupportedReason) {
    throw Object.assign(new Error(unsupportedReason), { code: 'DOCX_UNSUPPORTED_STRUCTURE' });
  }

  const pSpans = findDirectChildSpans(tcXml, 'w:p');
  const nextStr = String(newText ?? '');
  let updatedTcXml;

  if (pSpans.length === 0) {
    const closeIdx = tcXml.lastIndexOf('</w:tc>');
    const newP = replaceParagraphTextPreservingStyle('<w:p></w:p>', nextStr);
    updatedTcXml = closeIdx >= 0
      ? tcXml.slice(0, closeIdx) + newP + tcXml.slice(closeIdx)
      : `${tcXml}${newP}</w:tc>`;
  } else if (pSpans.length === 1) {
    const pSpan = pSpans[0];
    const origP = tcXml.slice(pSpan.start, pSpan.end);
    const updatedP = replaceParagraphTextPreservingStyle(origP, nextStr);
    updatedTcXml = tcXml.slice(0, pSpan.start) + updatedP + tcXml.slice(pSpan.end);
  } else {
    // Multi-paragraph cell guard: block edits when paragraphs carry distinct/complex styling or line count diverges
    const origPs = pSpans.map((sp) => tcXml.slice(sp.start, sp.end));
    const lines = nextStr.split('\n');
    const pPrSet = new Set(origPs.map((p) => (p.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/) || [''])[0]));
    const hasHyperlinkOrMultiRun = origPs.some(
      (p) => /<w:hyperlink\b/.test(p) || (p.match(/<w:rPr\b/g) || []).length > 1
    );
    if (lines.length !== origPs.length || pPrSet.size > 1 || hasHyperlinkOrMultiRun) {
      throw Object.assign(
        new Error('该表格单元格包含多段复杂排版，为防止丢失原有段落样式已拦截改写，请使用本地 Word 编辑'),
        { code: 'DOCX_UNSUPPORTED_STRUCTURE' }
      );
    }
    // Simple uniform multi-paragraph cell with matching paragraph count: preserve each <w:p> in place
    let nextTc = tcXml;
    for (let i = pSpans.length - 1; i >= 0; i--) {
      const sp = pSpans[i];
      const updatedP = replaceParagraphTextPreservingStyle(origPs[i], lines[i]);
      nextTc = nextTc.slice(0, sp.start) + updatedP + nextTc.slice(sp.end);
    }
    updatedTcXml = nextTc;
  }

  const updatedTrXml = trXml.slice(0, tcSpan.start) + updatedTcXml + trXml.slice(tcSpan.end);
  return tblXml.slice(0, trSpan.start) + updatedTrXml + tblXml.slice(trSpan.end);
}

const docxUndoHistory = new Map(); // canonicalPath -> Array<{ buf, prevHash, afterHash, savedAt }>
const MAX_UNDO_SNAPSHOTS = 15;

function pushDocxSnapshot(absPath, { buf, prevHash, afterHash }) {
  const key = canonicalDocxKey(absPath);
  let stack = docxUndoHistory.get(key);
  if (!stack) {
    stack = [];
    docxUndoHistory.set(key, stack);
  }
  stack.push({
    buf: Buffer.from(buf),
    prevHash,
    afterHash,
    savedAt: Date.now(),
  });
  if (stack.length > MAX_UNDO_SNAPSHOTS) stack.shift();
}

export function invalidateDocxUndo(absPath) {
  docxUndoHistory.delete(canonicalDocxKey(absPath));
}

export function canUndoDocx(absPath, currentDiskHash = null) {
  const key = canonicalDocxKey(absPath);
  const stack = docxUndoHistory.get(key);
  if (!stack || stack.length === 0) return false;
  if (currentDiskHash) {
    const top = stack[stack.length - 1];
    if (top.afterHash && top.afterHash !== currentDiskHash) {
      docxUndoHistory.delete(key);
      return false;
    }
  }
  return true;
}

export async function undoDocx(absPath, opts = {}) {
  const key = canonicalDocxKey(absPath);
  const stack = docxUndoHistory.get(key);
  if (!stack || stack.length === 0) {
    throw new Error('没有可撤销的历史记录');
  }

  // Peek first; only pop AFTER verifying disk version & confirming write succeeded
  const top = stack[stack.length - 1];
  const curVer = buildVersionFromDisk(absPath);
  const expectedHash = extractExpectedHash(opts);

  if (
    (top.afterHash && top.afterHash !== curVer.hash) ||
    (expectedHash && expectedHash !== curVer.hash)
  ) {
    docxUndoHistory.delete(key);
    return {
      ok: false,
      conflict: true,
      code: 'UNDO_STALE',
      canUndo: false,
      diskVersion: curVer.version,
      diskHash: curVer.hash,
      diskMtimeMs: curVer.mtimeMs,
      diskSize: curVer.size,
      message: 'Word 文档已被外部更新，旧撤销链已失效，已阻止覆盖外部新稿',
    };
  }

  // Verify snapshot integrity before writing back
  assertDocxZipMagic(top.buf);
  const verifyZip = await JSZip.loadAsync(top.buf);
  if (!verifyZip.file('word/document.xml')) {
    throw new Error('撤销快照损坏，已保留当前文件');
  }

  try {
    commitDocxBufferWithPreRenameCheck(absPath, top.buf, curVer.hash, { forceOverwrite: false });
  } catch (err) {
    if (err?.code === 'PRE_COMMIT_CONFLICT') {
      docxUndoHistory.delete(key);
      return await buildDocxConflictResponse(absPath, {
        code: 'UNDO_STALE',
        message: 'Word 文档在撤销落盘瞬间已被外部更新，旧撤销链已失效，已阻止覆盖外部新稿',
        extra: { canUndo: false },
      });
    }
    throw err;
  }
  stack.pop();
  const nextVer = buildVersionFromDisk(absPath, top.buf);
  return {
    ok: true,
    bytes: nextVer.size,
    size: nextVer.size,
    mtimeMs: nextVer.mtimeMs,
    hash: nextVer.hash,
    version: nextVer.version,
    remainingUndo: stack.length,
    canUndo: stack.length > 0,
  };
}

function decodeXmlEntities(str) {
  return String(str)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function collectXmlTextRunMatches(containerXml, oldText) {
  if (!oldText) return { parts: [], fullDecoded: '', hits: [] };
  const tRegex = /(<w:t\b[^>]*>)([\s\S]*?)(<\/w:t>)/g;
  const parts = [];
  let match;
  let fullDecoded = '';
  while ((match = tRegex.exec(containerXml)) !== null) {
    const decoded = decodeXmlEntities(match[2]);
    const startChar = fullDecoded.length;
    fullDecoded += decoded;
    parts.push({
      xmlStart: match.index,
      xmlEnd: match.index + match[0].length,
      openTag: match[1],
      closeTag: match[3],
      decoded,
      startChar,
      endChar: fullDecoded.length,
    });
  }
  const hits = [];
  let from = 0;
  while (true) {
    const idx = fullDecoded.indexOf(oldText, from);
    if (idx < 0) break;
    hits.push(idx);
    from = idx + 1;
  }
  return { parts, fullDecoded, hits };
}

function patchXmlTextRuns(containerXml, oldText, newText, opts = {}) {
  if (!oldText) return { xml: containerXml, matched: false, reason: 'empty' };
  assertValidXml10String(newText);
  const { parts, fullDecoded, hits } = collectXmlTextRunMatches(containerXml, oldText);

  let hitIdx = -1;
  const hasOffsets = Number.isInteger(opts?.startOffset) && Number.isInteger(opts?.endOffset);
  const hasOcc = opts?.occurrence !== undefined && opts?.occurrence !== null;
  const occVal = hasOcc ? Number(opts.occurrence) : null;

  if (hasOffsets) {
    const s = opts.startOffset;
    const e = opts.endOffset;
    if (s >= 0 && e >= s && e <= fullDecoded.length && fullDecoded.slice(s, e) === oldText) {
      hitIdx = s;
    } else {
      return { xml: containerXml, matched: false, reason: 'offset-mismatch' };
    }
  } else {
    if (hits.length === 0) {
      return { xml: containerXml, matched: false, reason: 'not-found' };
    }
    if (hasOcc) {
      // Strictly validate explicit occurrence even when hits.length === 1 (never silently fall back to hits[0])
      if (Number.isInteger(occVal) && occVal >= 0 && occVal < hits.length) {
        hitIdx = hits[occVal];
      } else {
        return { xml: containerXml, matched: false, reason: 'occurrence-out-of-range', matchCount: hits.length };
      }
    } else if (hits.length === 1) {
      hitIdx = hits[0];
    } else if (opts?.context) {
      const ctx = String(opts.context);
      const ctxHits = hits.filter((pos) => {
        const win = fullDecoded.slice(Math.max(0, pos - 120), Math.min(fullDecoded.length, pos + oldText.length + 120));
        return win.includes(ctx) || ctx.includes(win.trim());
      });
      if (ctxHits.length === 1) {
        hitIdx = ctxHits[0];
      } else {
        return { xml: containerXml, matched: false, reason: 'ambiguous', matchCount: hits.length };
      }
    } else {
      return { xml: containerXml, matched: false, reason: 'ambiguous', matchCount: hits.length };
    }
  }

  const hitEnd = hitIdx + oldText.length;

  // Replace across the exact overlapped <w:t> spans, preserving every run's formatting & hyperlinks
  let result = '';
  let cursor = 0;
  let inserted = false;
  for (const p of parts) {
    if (p.endChar <= hitIdx || p.startChar >= hitEnd) continue;
    result += containerXml.slice(cursor, p.xmlStart);
    const localStart = Math.max(0, hitIdx - p.startChar);
    const localEnd = Math.min(p.decoded.length, hitEnd - p.startChar);
    const before = p.decoded.slice(0, localStart);
    const after = p.decoded.slice(localEnd);
    const middle = inserted ? '' : newText;
    inserted = true;
    const nextDecoded = before + middle + after;
    const openTag = ensurePreserveSpaceOpenTag(p.openTag);
    result += `${openTag}${formatTextSegmentsForWt(nextDecoded)}${p.closeTag}`;
    cursor = p.xmlEnd;
  }
  result += containerXml.slice(cursor);
  return { xml: result, matched: true };
}

function isMultiParagraphCellComplex(tcXml, pSpans) {
  if (pSpans.length <= 1) return false;
  const origPs = pSpans.map((sp) => tcXml.slice(sp.start, sp.end));
  const pPrSet = new Set(origPs.map((p) => (p.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/) || [''])[0]));
  const hasHyperlinkOrMultiRun = origPs.some(
    (p) => /<w:hyperlink\b/.test(p) || (p.match(/<w:rPr\b/g) || []).length > 1
  );
  return pPrSet.size > 1 || hasHyperlinkOrMultiRun;
}

// Safely patch a single table cell <w:tc> without EVER joining text across distinct <w:p> paragraphs
function patchTableCellSafe(tcXml, oldText, newText, matchOpts = {}) {
  const unsupported = detectUnsupportedCellFeatures(tcXml);
  if (unsupported) {
    return { status: 'failed', reason: 'unsupported-structure', message: unsupported };
  }
  const pSpans = findDirectChildSpans(tcXml, 'w:p');
  if (pSpans.length === 0) {
    return { status: 'unmatched', reason: 'not-found-in-cell', message: '目标单元格为空' };
  }

  if (pSpans.length === 1) {
    const sp = pSpans[0];
    const origP = tcXml.slice(sp.start, sp.end);
    const pUnsup = detectUnsupportedParagraphFeatures(origP);
    if (pUnsup) return { status: 'failed', reason: 'unsupported-structure', message: pUnsup };
    const patched = patchXmlTextRuns(origP, oldText, newText, matchOpts);
    if (!patched.matched) {
      return { status: 'unmatched', reason: patched.reason || 'not-found-in-cell' };
    }
    return {
      status: 'applied',
      xml: tcXml.slice(0, sp.start) + patched.xml + tcXml.slice(sp.end),
    };
  }

  // Multi-paragraph cell: block complex multi-paragraph cells or any cross-paragraph match
  if (isMultiParagraphCellComplex(tcXml, pSpans)) {
    return {
      status: 'failed',
      reason: 'unsupported-structure',
      message: '该表格单元格包含多段复杂排版，为防止丢失原有段落样式已拦截改写，请使用本地 Word 编辑',
    };
  }

  // Check if oldText only exists by concatenating across multiple <w:p> boundaries (must block!)
  const paraMatches = [];
  for (let pi = 0; pi < pSpans.length; pi++) {
    const sp = pSpans[pi];
    const origP = tcXml.slice(sp.start, sp.end);
    const { hits } = collectXmlTextRunMatches(origP, oldText);
    for (let hi = 0; hi < hits.length; hi++) {
      paraMatches.push({ pi, sp, origP, localHitIndex: hi });
    }
  }

  if (paraMatches.length === 0) {
    const joinedCheck = collectXmlTextRunMatches(tcXml, oldText);
    if (joinedCheck.hits.length > 0) {
      return {
        status: 'failed',
        reason: 'cross-paragraph-cell',
        message: '目标文案横跨单元格内的多个段落，为防止破坏多段结构已拦截改写，请使用本地 Word 编辑',
      };
    }
    return { status: 'unmatched', reason: 'not-found-in-cell' };
  }

  const hasOcc = matchOpts?.occurrence !== undefined && matchOpts?.occurrence !== null;
  const occVal = hasOcc ? Number(matchOpts.occurrence) : null;
  let chosen = null;
  if (hasOcc) {
    if (Number.isInteger(occVal) && occVal >= 0 && occVal < paraMatches.length) {
      chosen = paraMatches[occVal];
    } else {
      return { status: 'unmatched', reason: 'occurrence-out-of-range' };
    }
  } else if (paraMatches.length === 1) {
    chosen = paraMatches[0];
  } else {
    return { status: 'unmatched', reason: 'ambiguous-in-cell' };
  }

  const pUnsup = detectUnsupportedParagraphFeatures(chosen.origP);
  if (pUnsup) return { status: 'failed', reason: 'unsupported-structure', message: pUnsup };
  const patched = patchXmlTextRuns(chosen.origP, oldText, newText, {
    ...matchOpts,
    occurrence: chosen.localHitIndex,
  });
  if (!patched.matched) {
    return { status: 'unmatched', reason: patched.reason || 'not-found-in-cell' };
  }
  return {
    status: 'applied',
    xml: tcXml.slice(0, chosen.sp.start) + patched.xml + tcXml.slice(chosen.sp.end),
  };
}

// Collect atomic editable units (<w:p> at body level and each <w:tc> inside <w:tbl>) with exact offsets in document xml
function collectAtomicPatchUnitsInBody(xml, { tableOnlySpan = null } = {}) {
  const units = [];
  const addTableUnits = (tSpan) => {
    const tblXml = xml.slice(tSpan.start, tSpan.end);
    const trSpans = findDirectChildSpans(tblXml, 'w:tr');
    for (const trSpan of trSpans) {
      const trXml = tblXml.slice(trSpan.start, trSpan.end);
      const tcSpans = findDirectChildSpans(trXml, 'w:tc');
      for (const tcSpan of tcSpans) {
        const absStart = tSpan.start + trSpan.start + tcSpan.start;
        const absEnd = tSpan.start + trSpan.start + tcSpan.end;
        const tcXml = xml.slice(absStart, absEnd);
        const cellUnsup = detectUnsupportedCellFeatures(tcXml);
        const pSpans = findDirectChildSpans(tcXml, 'w:p');
        const multiComplex = isMultiParagraphCellComplex(tcXml, pSpans);
        if (cellUnsup || multiComplex) {
          units.push({ kind: 'cell-blocked', start: absStart, end: absEnd, xml: tcXml, unsupported: cellUnsup || '该表格单元格包含多段复杂排版，为防止丢失原有段落样式已拦截改写，请使用本地 Word 编辑' });
        } else {
          for (const pSpan of pSpans) {
            const pAbsStart = absStart + pSpan.start;
            const pAbsEnd = absStart + pSpan.end;
            const pXml = xml.slice(pAbsStart, pAbsEnd);
            units.push({ kind: 'cell-p', start: pAbsStart, end: pAbsEnd, xml: pXml, unsupported: detectUnsupportedParagraphFeatures(pXml) });
          }
          if (pSpans.length > 1) {
            // Also keep cell span marker to detect cross-paragraph matches inside multi-p cells
            units.push({ kind: 'cell-cross-guard', start: absStart, end: absEnd, xml: tcXml });
          }
        }
      }
    }
  };

  if (tableOnlySpan) {
    addTableUnits(tableOnlySpan);
    return units;
  }

  for (const pSpan of findBodyElementSpans(xml, 'w:p')) {
    const pXml = xml.slice(pSpan.start, pSpan.end);
    units.push({ kind: 'body-p', start: pSpan.start, end: pSpan.end, xml: pXml, unsupported: detectUnsupportedParagraphFeatures(pXml) });
  }
  for (const tSpan of findBodyElementSpans(xml, 'w:tbl')) {
    addTableUnits(tSpan);
  }
  units.sort((a, b) => a.start - b.start);
  return units;
}

function patchAcrossAtomicUnits(xml, units, oldText, newText, matchOpts = {}) {
  const candidates = [];
  for (const u of units) {
    if (u.kind === 'cell-cross-guard') continue;
    const { hits, fullDecoded } = collectXmlTextRunMatches(u.xml, oldText);
    for (let hi = 0; hi < hits.length; hi++) {
      candidates.push({ unit: u, pos: hits[hi], localHitIndex: hi, fullDecoded });
    }
  }

  if (candidates.length === 0) {
    // Check whether oldText spans across multiple paragraphs inside a multi-paragraph table cell
    for (const u of units) {
      if (u.kind === 'cell-cross-guard' && collectXmlTextRunMatches(u.xml, oldText).hits.length > 0) {
        return {
          status: 'failed',
          reason: 'cross-paragraph-cell',
          message: '目标文案横跨表格单元格内的多个段落，为防止破坏多段结构已拦截改写，请使用本地 Word 编辑',
        };
      }
    }
    return { status: 'unmatched', reason: 'not-found' };
  }

  const hasOcc = matchOpts?.occurrence !== undefined && matchOpts?.occurrence !== null;
  const occVal = hasOcc ? Number(matchOpts.occurrence) : null;

  let chosen = null;
  if (hasOcc) {
    if (Number.isInteger(occVal) && occVal >= 0 && occVal < candidates.length) {
      chosen = candidates[occVal];
    } else {
      return { status: 'unmatched', reason: 'occurrence-out-of-range', matchCount: candidates.length };
    }
  } else if (candidates.length === 1) {
    chosen = candidates[0];
  } else if (matchOpts?.context) {
    const ctx = String(matchOpts.context);
    const ctxHits = candidates.filter((c) => c.fullDecoded.includes(ctx) || ctx.includes(c.fullDecoded.trim()));
    if (ctxHits.length === 1) {
      chosen = ctxHits[0];
    } else {
      return { status: 'unmatched', reason: 'ambiguous', matchCount: candidates.length };
    }
  } else {
    return { status: 'unmatched', reason: 'ambiguous', matchCount: candidates.length };
  }

  // Enforce complex structure guard BEFORE patching (even on no-coordinate / table-only routes!)
  if (chosen.unit.unsupported) {
    return {
      status: 'failed',
      reason: 'unsupported-structure',
      message: chosen.unit.unsupported,
    };
  }

  const patched = patchXmlTextRuns(chosen.unit.xml, oldText, newText, {
    ...matchOpts,
    occurrence: chosen.localHitIndex,
  });
  if (!patched.matched) {
    return { status: 'unmatched', reason: patched.reason || 'not-found' };
  }
  return {
    status: 'applied',
    xml: xml.slice(0, chosen.unit.start) + patched.xml + xml.slice(chosen.unit.end),
  };
}

export async function patchDocxSubstrings(absPath, patches = [], opts = {}) {
  const buf = fs.readFileSync(absPath);
  assertDocxZipMagic(buf);
  const diskVer = buildVersionFromDisk(absPath, buf);
  const expectedHash = extractExpectedHash(opts);
  const requireVersion = opts.requireVersion !== false;
  if (!opts.forceOverwrite) {
    if (requireVersion && !expectedHash) {
      return await buildDocxConflictResponse(absPath, {
        code: 'VERSION_REQUIRED',
        message: '修改既有 Word 文档必须提供文件版本或哈希（expectedVersion / expectedHash），已阻止静默覆盖',
        extra: { appliedCount: 0, appliedIds: [], unmatchedIds: [], failedIds: [] },
      });
    }
    if (expectedHash && expectedHash !== diskVer.hash) {
      return await buildDocxConflictResponse(absPath, {
        code: 'VERSION_CONFLICT',
        message: 'Word 文档已被外部修改，已阻止静默覆盖',
        extra: { appliedCount: 0, appliedIds: [], unmatchedIds: [], failedIds: [] },
      });
    }
  }

  const zip = await JSZip.loadAsync(buf);
  const docFile = zip.file('word/document.xml');
  if (!docFile) throw new Error('Invalid .docx file: missing word/document.xml');

  let xml = await docFile.async('string');
  let appliedCount = 0;
  const appliedIds = [];
  const unmatchedIds = [];
  const failedIds = [];
  const results = [];

  for (let idx = 0; idx < patches.length; idx++) {
    const patch = patches[idx];
    const patchId = patch?.id !== undefined && patch?.id !== null ? String(patch.id) : String(idx);
    const oldText = String(patch?.oldText ?? '');
    const newText = String(patch?.newText ?? '');
    if (!oldText) {
      unmatchedIds.push(patchId);
      results.push({ id: patchId, status: 'unmatched', reason: 'empty', message: '原文本为空' });
      continue;
    }

    // Reject illegal XML 1.0 characters upfront before mutating document XML
    try {
      assertValidXml10String(newText);
    } catch (err) {
      failedIds.push(patchId);
      results.push({ id: patchId, status: 'failed', reason: 'invalid-xml-char', message: err.message });
      continue;
    }

    const rawOcc = patch?.occurrence !== undefined && patch?.occurrence !== null
      ? patch.occurrence
      : (patch?.occurrenceIndex !== undefined && patch?.occurrenceIndex !== null ? patch.occurrenceIndex : undefined);
    const matchOpts = {
      startOffset: Number.isInteger(patch?.startOffset) ? patch.startOffset : undefined,
      endOffset: Number.isInteger(patch?.endOffset) ? patch.endOffset : undefined,
      occurrence: rawOcc,
      context: patch?.context,
    };

    const hasPIndex = patch?.pIndex !== undefined && patch?.pIndex !== null;
    const hasTIndex = patch?.tIndex !== undefined && patch?.tIndex !== null;

    // 1. Strict paragraph coordinate: NEVER fall back to document-wide search
    if (hasPIndex) {
      const pIdx = Number(patch.pIndex);
      const pSpans = findBodyElementSpans(xml, 'w:p');
      const span = Number.isInteger(pIdx) && pIdx >= 0 ? pSpans[pIdx] : null;
      if (!span) {
        unmatchedIds.push(patchId);
        results.push({ id: patchId, status: 'unmatched', reason: 'pIndex-not-found', message: `未找到第 ${pIdx + 1} 段` });
        continue;
      }
      const origP = xml.slice(span.start, span.end);
      const unsupported = detectUnsupportedParagraphFeatures(origP);
      if (unsupported) {
        failedIds.push(patchId);
        results.push({ id: patchId, status: 'failed', reason: 'unsupported-structure', message: unsupported });
        continue;
      }
      const patched = patchXmlTextRuns(origP, oldText, newText, matchOpts);
      if (patched.matched) {
        xml = xml.slice(0, span.start) + patched.xml + xml.slice(span.end);
        appliedCount++;
        appliedIds.push(patchId);
        results.push({ id: patchId, status: 'applied' });
      } else {
        unmatchedIds.push(patchId);
        results.push({
          id: patchId,
          status: 'unmatched',
          reason: patched.reason || 'not-found-in-paragraph',
          message: `第 ${pIdx + 1} 段未能精确匹配原文本，已保留待改项（禁止误改其他段落）`,
        });
      }
      continue;
    }

    // 2. Strict table (and optional row/col cell) coordinate: NEVER fall back to whole table or full document
    if (hasTIndex) {
      const tIdx = Number(patch.tIndex);
      const tSpans = findBodyElementSpans(xml, 'w:tbl');
      const tSpan = Number.isInteger(tIdx) && tIdx >= 0 ? tSpans[tIdx] : null;
      if (!tSpan) {
        unmatchedIds.push(patchId);
        results.push({ id: patchId, status: 'unmatched', reason: 'tIndex-not-found', message: `未找到表格 ${tIdx + 1}` });
        continue;
      }
      const origT = xml.slice(tSpan.start, tSpan.end);

      const rawRow = patch?.rowIndex ?? patch?.rIndex;
      const rawCol = patch?.colIndex ?? patch?.cIndex;
      const hasRowOrCol = (rawRow !== undefined && rawRow !== null) || (rawCol !== undefined && rawCol !== null);

      if (hasRowOrCol) {
        const rIdx = Number(rawRow);
        const cIdx = Number(rawCol);
        const trSpans = findDirectChildSpans(origT, 'w:tr');
        const trSpan = Number.isInteger(rIdx) && rIdx >= 0 ? trSpans[rIdx] : null;
        if (!trSpan) {
          unmatchedIds.push(patchId);
          results.push({ id: patchId, status: 'unmatched', reason: 'row-not-found', message: `表格 ${tIdx + 1} 中未找到第 ${rIdx + 1} 行` });
          continue;
        }
        const trXml = origT.slice(trSpan.start, trSpan.end);
        const tcSpans = findDirectChildSpans(trXml, 'w:tc');
        const tcSpan = Number.isInteger(cIdx) && cIdx >= 0 ? tcSpans[cIdx] : null;
        if (!tcSpan) {
          unmatchedIds.push(patchId);
          results.push({ id: patchId, status: 'unmatched', reason: 'col-not-found', message: `表格 ${tIdx + 1} 第 ${rIdx + 1} 行中未找到第 ${cIdx + 1} 列` });
          continue;
        }
        const tcXml = trXml.slice(tcSpan.start, tcSpan.end);
        const cellRes = patchTableCellSafe(tcXml, oldText, newText, matchOpts);
        if (cellRes.status === 'applied') {
          const nextTr = trXml.slice(0, tcSpan.start) + cellRes.xml + trXml.slice(tcSpan.end);
          const nextT = origT.slice(0, trSpan.start) + nextTr + origT.slice(trSpan.end);
          xml = xml.slice(0, tSpan.start) + nextT + xml.slice(tSpan.end);
          appliedCount++;
          appliedIds.push(patchId);
          results.push({ id: patchId, status: 'applied' });
        } else if (cellRes.status === 'failed') {
          failedIds.push(patchId);
          results.push({ id: patchId, status: 'failed', reason: cellRes.reason, message: cellRes.message });
        } else {
          unmatchedIds.push(patchId);
          results.push({
            id: patchId,
            status: 'unmatched',
            reason: cellRes.reason || 'not-found-in-cell',
            message: `表格 ${tIdx + 1}（第 ${rIdx + 1} 行第 ${cIdx + 1} 列）未能精确匹配原文本，已保留待改项（禁止误改其他单元格）`,
          });
        }
        continue;
      }

      // Table-only coordinate (no row/col provided): strictly atomic per-cell/per-paragraph with full structure guards
      const tableUnits = collectAtomicPatchUnitsInBody(xml, { tableOnlySpan: tSpan });
      const tblRes = patchAcrossAtomicUnits(xml, tableUnits, oldText, newText, matchOpts);
      if (tblRes.status === 'applied') {
        xml = tblRes.xml;
        appliedCount++;
        appliedIds.push(patchId);
        results.push({ id: patchId, status: 'applied' });
      } else if (tblRes.status === 'failed') {
        failedIds.push(patchId);
        results.push({ id: patchId, status: 'failed', reason: tblRes.reason, message: tblRes.message });
      } else {
        unmatchedIds.push(patchId);
        results.push({
          id: patchId,
          status: 'unmatched',
          reason: tblRes.reason || 'not-found-in-table',
          message: `表格 ${tIdx + 1} 中未能唯一定位原文本，已保留待改项`,
        });
      }
      continue;
    }

    // 3. No coordinates specified: search atomic units with full complex-structure & multi-paragraph cell guards
    const allUnits = collectAtomicPatchUnitsInBody(xml);
    const fallback = patchAcrossAtomicUnits(xml, allUnits, oldText, newText, matchOpts);
    if (fallback.status === 'applied') {
      xml = fallback.xml;
      appliedCount++;
      appliedIds.push(patchId);
      results.push({ id: patchId, status: 'applied' });
    } else if (fallback.status === 'failed') {
      failedIds.push(patchId);
      results.push({ id: patchId, status: 'failed', reason: fallback.reason, message: fallback.message });
    } else {
      unmatchedIds.push(patchId);
      results.push({
        id: patchId,
        status: 'unmatched',
        reason: fallback.reason || 'not-found',
        message: fallback.reason === 'ambiguous'
          ? `文档中有 ${fallback.matchCount || '多'} 处相同文案且未提供坐标，为避免误改已跳过`
          : '未在文档中找到需要替换的原句',
      });
    }
  }

  if (appliedCount === 0) {
    return {
      ok: false,
      appliedCount: 0,
      appliedIds,
      unmatchedIds,
      failedIds,
      results,
      message: results[0]?.message || '未在文档中找到需要替换的原句',
    };
  }

  const outBuf = await validateAndBuildDocxBuffer(zip, xml);
  try {
    commitDocxBufferWithPreRenameCheck(absPath, outBuf, diskVer.hash, { forceOverwrite: Boolean(opts.forceOverwrite) });
  } catch (err) {
    if (err?.code === 'PRE_COMMIT_CONFLICT') {
      return await buildDocxConflictResponse(absPath, {
        code: 'VERSION_CONFLICT',
        message: 'Word 文档在异步打包期间已被外部修改，已取消落盘以保护外部新稿',
        extra: { appliedCount: 0, appliedIds: [], unmatchedIds: [], failedIds: [] },
      });
    }
    throw err;
  }
  const nextVer = buildVersionFromDisk(absPath, outBuf);
  pushDocxSnapshot(absPath, { buf, prevHash: diskVer.hash, afterHash: nextVer.hash });

  return {
    ok: true,
    appliedCount,
    appliedIds,
    unmatchedIds,
    failedIds,
    results,
    bytes: nextVer.size,
    size: nextVer.size,
    mtimeMs: nextVer.mtimeMs,
    hash: nextVer.hash,
    version: nextVer.version,
    canUndo: canUndoDocx(absPath, nextVer.hash),
  };
}

export async function saveDocx(absPath, { paragraphEdits = [], tableEdits = [], appendParagraphs = [], expectedVersion = null, expectedHash = null, forceOverwrite = false, requireVersion = true } = {}) {
  const buf = fs.readFileSync(absPath);
  assertDocxZipMagic(buf);
  const diskVer = buildVersionFromDisk(absPath, buf);
  const reqHash = extractExpectedHash({ expectedVersion, expectedHash });
  if (!forceOverwrite) {
    if (requireVersion && !reqHash) {
      return await buildDocxConflictResponse(absPath, {
        code: 'VERSION_REQUIRED',
        message: '保存既有 Word 文档必须提供文件版本或哈希（expectedVersion / expectedHash），已阻止静默覆盖',
      });
    }
    if (reqHash && reqHash !== diskVer.hash) {
      return await buildDocxConflictResponse(absPath, {
        code: 'VERSION_CONFLICT',
        message: 'Word 文档已被外部修改，已阻止静默覆盖',
      });
    }
  }

  // Upfront XML 1.0 character check on all user inputs before touching XML
  for (const edit of paragraphEdits) {
    if (!edit.deleted) assertValidXml10String(edit.text ?? '');
  }
  for (const edit of tableEdits) {
    assertValidXml10String(edit.text ?? '');
  }
  for (const text of appendParagraphs) {
    assertValidXml10String(text ?? '');
  }

  const zip = await JSZip.loadAsync(buf);
  const docFile = zip.file('word/document.xml');
  if (!docFile) throw new Error('Invalid .docx file: missing word/document.xml');

  let xml = await docFile.async('string');

  // Apply paragraph edits from end to start so indices don't shift
  if (paragraphEdits.length > 0) {
    const pSpans = findBodyElementSpans(xml, 'w:p');
    const sorted = [...paragraphEdits].sort((a, b) => b.pIndex - a.pIndex);
    for (const edit of sorted) {
      const span = pSpans[edit.pIndex];
      if (!span) continue;
      if (edit.deleted) {
        xml = xml.slice(0, span.start) + xml.slice(span.end);
      } else {
        const origP = xml.slice(span.start, span.end);
        const nextP = replaceParagraphTextPreservingStyle(origP, edit.text ?? '');
        xml = xml.slice(0, span.start) + nextP + xml.slice(span.end);
      }
    }
  }

  // Apply table cell edits
  if (tableEdits.length > 0) {
    const tSpans = findBodyElementSpans(xml, 'w:tbl');
    const byTable = new Map();
    for (const edit of tableEdits) {
      if (!byTable.has(edit.tIndex)) byTable.set(edit.tIndex, []);
      byTable.get(edit.tIndex).push(edit);
    }
    const indices = [...byTable.keys()].sort((a, b) => b - a);
    for (const tIdx of indices) {
      const span = tSpans[tIdx];
      if (!span) continue;
      let tblXml = xml.slice(span.start, span.end);
      for (const edit of byTable.get(tIdx)) {
        tblXml = replaceTableCellText(tblXml, edit.rowIndex, edit.colIndex, edit.text ?? '');
      }
      xml = xml.slice(0, span.start) + tblXml + xml.slice(span.end);
    }
  }

  // Append new paragraphs before <w:sectPr> or </w:body>
  if (appendParagraphs.length > 0) {
    const extraXml = appendParagraphs
      .map((text) => `<w:p><w:r><w:t xml:space="preserve">${formatTextSegmentsForWt(text)}</w:t></w:r></w:p>`)
      .join('');
    const sectIdx = xml.lastIndexOf('<w:sectPr');
    const bodyEndIdx = xml.lastIndexOf('</w:body>');
    const insertAt = sectIdx > 0 && sectIdx < bodyEndIdx ? sectIdx : bodyEndIdx;
    if (insertAt > 0) {
      xml = xml.slice(0, insertAt) + extraXml + xml.slice(insertAt);
    }
  }

  // Validate XML 1.0 chars, XML syntax, and zip integrity BEFORE writing or pushing undo snapshot
  const outBuf = await validateAndBuildDocxBuffer(zip, xml);
  try {
    commitDocxBufferWithPreRenameCheck(absPath, outBuf, diskVer.hash, { forceOverwrite: Boolean(forceOverwrite) });
  } catch (err) {
    if (err?.code === 'PRE_COMMIT_CONFLICT') {
      return await buildDocxConflictResponse(absPath, {
        code: 'VERSION_CONFLICT',
        message: 'Word 文档在异步打包期间已被外部修改，已取消落盘以保护外部新稿',
      });
    }
    throw err;
  }
  const nextVer = buildVersionFromDisk(absPath, outBuf);
  pushDocxSnapshot(absPath, { buf, prevHash: diskVer.hash, afterHash: nextVer.hash });

  return {
    ok: true,
    bytes: nextVer.size,
    size: nextVer.size,
    mtimeMs: nextVer.mtimeMs,
    hash: nextVer.hash,
    version: nextVer.version,
    canUndo: canUndoDocx(absPath, nextVer.hash),
  };
}
