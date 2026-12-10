import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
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

function escapeXml(str) {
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

function replaceParagraphTextPreservingStyle(pXml, newText) {
  // Keep <w:p ...> open tag, <w:pPr>...</w:pPr>, and first <w:rPr>...</w:rPr>
  const openTagMatch = pXml.match(/^<w:p\b[^>]*>/);
  const openTag = openTagMatch ? openTagMatch[0] : '<w:p>';
  const pPrMatch = pXml.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/);
  const pPr = pPrMatch ? pPrMatch[0] : '';
  const rPrMatch = pXml.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/);
  const rPr = rPrMatch ? rPrMatch[0] : '';

  // Preserve drawings/images inside the paragraph if any
  const drawings = [];
  const drawRegex = /<w:r\b[^>]*>(?:(?!<\/w:r>)[\s\S])*?<w:drawing\b[\s\S]*?<\/w:drawing>(?:(?!<\/w:r>)[\s\S])*?<\/w:r>/g;
  let dm;
  while ((dm = drawRegex.exec(pXml)) !== null) {
    drawings.push(dm[0]);
  }

  const lines = String(newText).split('\n');
  let runsXml = '';
  if (newText.length > 0) {
    const inner = lines
      .map((line, idx) => {
        const prefix = idx > 0 ? '<w:br/>' : '';
        return `${prefix}<w:t xml:space="preserve">${escapeXml(line)}</w:t>`;
      })
      .join('');
    runsXml = `<w:r>${rPr}${inner}</w:r>`;
  }

  return `${openTag}${pPr}${drawings.join('')}${runsXml}</w:p>`;
}

function replaceTableCellText(tblXml, rowIndex, colIndex, newText) {
  let rIdx = -1;
  return tblXml.replace(/<w:tr\b[\s\S]*?<\/w:tr>/g, (trXml) => {
    rIdx++;
    if (rIdx !== rowIndex) return trXml;
    let cIdx = -1;
    return trXml.replace(/<w:tc\b[\s\S]*?<\/w:tc>/g, (tcXml) => {
      cIdx++;
      if (cIdx !== colIndex) return tcXml;
      const openMatch = tcXml.match(/^<w:tc\b[^>]*>/);
      const tcPrMatch = tcXml.match(/<w:tcPr\b[\s\S]*?<\/w:tcPr>/);
      const firstPMatch = tcXml.match(/<w:p\b[\s\S]*?<\/w:p>/);
      const baseP = firstPMatch ? firstPMatch[0] : '<w:p></w:p>';
      const updatedP = replaceParagraphTextPreservingStyle(baseP, newText);
      return `${openMatch ? openMatch[0] : '<w:tc>'}${tcPrMatch ? tcPrMatch[0] : ''}${updatedP}</w:tc>`;
    });
  });
}

const docxUndoHistory = new Map(); // absPath -> Buffer[]
const MAX_UNDO_SNAPSHOTS = 15;

function pushDocxSnapshot(absPath, buf) {
  let stack = docxUndoHistory.get(absPath);
  if (!stack) {
    stack = [];
    docxUndoHistory.set(absPath, stack);
  }
  stack.push(Buffer.from(buf));
  if (stack.length > MAX_UNDO_SNAPSHOTS) stack.shift();
}

export function canUndoDocx(absPath) {
  const stack = docxUndoHistory.get(absPath);
  return Boolean(stack && stack.length > 0);
}

export function undoDocx(absPath) {
  const stack = docxUndoHistory.get(absPath);
  if (!stack || stack.length === 0) {
    throw new Error('没有可撤销的历史记录');
  }
  const prev = stack.pop();
  atomicWriteFile(absPath, prev);
  return { ok: true, bytes: prev.length, remainingUndo: stack.length };
}

function decodeXmlEntities(str) {
  return String(str)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function patchXmlTextRuns(containerXml, oldText, newText) {
  if (!oldText) return { xml: containerXml, matched: false };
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
  const hitIdx = fullDecoded.indexOf(oldText);
  if (hitIdx < 0) return { xml: containerXml, matched: false };
  const hitEnd = hitIdx + oldText.length;

  // Replace across the exact overlapped <w:t> spans, preserving every run's formatting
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
    const openTag = p.openTag.includes('xml:space')
      ? p.openTag
      : p.openTag.replace(/^<w:t/, '<w:t xml:space="preserve"');
    result += `${openTag}${escapeXml(nextDecoded)}${p.closeTag}`;
    cursor = p.xmlEnd;
  }
  result += containerXml.slice(cursor);
  return { xml: result, matched: true };
}

export async function patchDocxSubstrings(absPath, patches = []) {
  const buf = fs.readFileSync(absPath);
  const zip = await JSZip.loadAsync(buf);
  const docFile = zip.file('word/document.xml');
  if (!docFile) throw new Error('Invalid .docx file: missing word/document.xml');

  let xml = await docFile.async('string');
  let appliedCount = 0;

  for (const patch of patches) {
    const oldText = String(patch.oldText ?? '');
    const newText = String(patch.newText ?? '');
    if (!oldText) continue;

    if (typeof patch.pIndex === 'number' && patch.pIndex >= 0) {
      const pSpans = findBodyElementSpans(xml, 'w:p');
      const span = pSpans[patch.pIndex];
      if (span) {
        const origP = xml.slice(span.start, span.end);
        const patched = patchXmlTextRuns(origP, oldText, newText);
        if (patched.matched) {
          xml = xml.slice(0, span.start) + patched.xml + xml.slice(span.end);
          appliedCount++;
          continue;
        }
      }
    }

    if (typeof patch.tIndex === 'number' && patch.tIndex >= 0) {
      const tSpans = findBodyElementSpans(xml, 'w:tbl');
      const span = tSpans[patch.tIndex];
      if (span) {
        const origT = xml.slice(span.start, span.end);
        const patched = patchXmlTextRuns(origT, oldText, newText);
        if (patched.matched) {
          xml = xml.slice(0, span.start) + patched.xml + xml.slice(span.end);
          appliedCount++;
          continue;
        }
      }
    }

    // Fallback: search all paragraphs/tables in document.xml
    const fallback = patchXmlTextRuns(xml, oldText, newText);
    if (fallback.matched) {
      xml = fallback.xml;
      appliedCount++;
    }
  }

  if (appliedCount === 0) {
    return { ok: false, appliedCount: 0, message: '未在文档中找到需要替换的原句' };
  }

  pushDocxSnapshot(absPath, buf);
  zip.file('word/document.xml', xml);
  const outBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  atomicWriteFile(absPath, outBuf);
  return {
    ok: true,
    appliedCount,
    bytes: outBuf.length,
    canUndo: canUndoDocx(absPath),
  };
}

export async function saveDocx(absPath, { paragraphEdits = [], tableEdits = [], appendParagraphs = [] }) {
  const buf = fs.readFileSync(absPath);
  pushDocxSnapshot(absPath, buf);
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
      .map((text) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`)
      .join('');
    const sectIdx = xml.lastIndexOf('<w:sectPr');
    const bodyEndIdx = xml.lastIndexOf('</w:body>');
    const insertAt = sectIdx > 0 && sectIdx < bodyEndIdx ? sectIdx : bodyEndIdx;
    if (insertAt > 0) {
      xml = xml.slice(0, insertAt) + extraXml + xml.slice(insertAt);
    }
  }

  zip.file('word/document.xml', xml);
  const outBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  atomicWriteFile(absPath, outBuf);
  const st = fs.statSync(absPath);
  return { ok: true, bytes: st.size, mtimeMs: st.mtimeMs };
}
