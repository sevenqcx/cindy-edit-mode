import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import { atomicWriteFile } from './pathGuard.js';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: false,
  parseTagValue: false,
});

function asArray(v) {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function parseColor(fillNode) {
  const srgb = fillNode?.['a:solidFill']?.['a:srgbClr']?.['@_val'];
  if (srgb) return `#${srgb}`;
  return null;
}

function parseParagraphText(txBody) {
  if (!txBody) return { text: '', paragraphs: [] };
  const ps = asArray(txBody['a:p']);
  const paragraphs = [];
  for (const p of ps) {
    const runs = asArray(p['a:r']);
    const fields = asArray(p['a:fld']);
    const align = p?.['a:pPr']?.['@_algn'] || null;
    let pText = '';
    let fontSize = null;
    let bold = false;
    let color = null;

    for (const r of [...runs, ...fields]) {
      const t = r['a:t'];
      if (t !== undefined && t !== null) {
        pText += typeof t === 'object' ? String(t['#text'] ?? '') : String(t);
      }
      const rPr = r['a:rPr'];
      if (rPr) {
        if (rPr['@_sz'] && !fontSize) fontSize = Math.round(Number(rPr['@_sz']) / 100);
        if (rPr['@_b'] === '1' || rPr['@_b'] === 'true') bold = true;
        const c = parseColor(rPr);
        if (c && !color) color = c;
      }
    }
    paragraphs.push({ text: pText, align, fontSize, bold, color });
  }
  return {
    text: paragraphs.map((p) => p.text).join('\n'),
    paragraphs,
  };
}

function parseXfrm(xfrm, slideW, slideH) {
  if (!xfrm) return null;
  const x = Number(xfrm?.['a:off']?.['@_x'] ?? 0);
  const y = Number(xfrm?.['a:off']?.['@_y'] ?? 0);
  const cx = Number(xfrm?.['a:ext']?.['@_cx'] ?? 0);
  const cy = Number(xfrm?.['a:ext']?.['@_cy'] ?? 0);
  if (cx <= 0 || cy <= 0) return null;
  return {
    xPct: Math.max(0, Math.min(100, (x / slideW) * 100)),
    yPct: Math.max(0, Math.min(100, (y / slideH) * 100)),
    wPct: Math.max(1, Math.min(100, (cx / slideW) * 100)),
    hPct: Math.max(1, Math.min(100, (cy / slideH) * 100)),
  };
}

export async function readPptx(absPath) {
  const buf = fs.readFileSync(absPath);
  const zip = await JSZip.loadAsync(buf);

  const presXml = zip.file('ppt/presentation.xml') ? await zip.file('ppt/presentation.xml').async('string') : null;
  const presRelsXml = zip.file('ppt/_rels/presentation.xml.rels')
    ? await zip.file('ppt/_rels/presentation.xml.rels').async('string')
    : null;

  let slideW = 9144000; // Default 10in
  let slideH = 6858000; // Default 7.5in
  let slidePaths = [];

  if (presXml && presRelsXml) {
    const pres = parser.parse(presXml);
    const sz = pres?.['p:presentation']?.['p:sldSz'];
    if (sz?.['@_cx']) slideW = Number(sz['@_cx']) || slideW;
    if (sz?.['@_cy']) slideH = Number(sz['@_cy']) || slideH;

    const presRels = parser.parse(presRelsXml);
    const relMap = {};
    for (const r of asArray(presRels?.Relationships?.Relationship)) {
      if (r?.['@_Id'] && r?.['@_Target']) relMap[r['@_Id']] = r['@_Target'];
    }
    const sldIds = asArray(pres?.['p:presentation']?.['p:sldIdLst']?.['p:sldId']);
    for (const sid of sldIds) {
      const rId = sid?.['@_r:id'];
      const target = rId ? relMap[rId] : null;
      if (target) {
        const clean = target.replace(/^\/+/, '');
        slidePaths.push(clean.startsWith('ppt/') ? clean : `ppt/${clean}`);
      }
    }
  }

  if (slidePaths.length === 0) {
    slidePaths = Object.keys(zip.files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
        return na - nb;
      });
  }

  let mediaBudget = 320_000;
  const slides = [];

  for (let i = 0; i < slidePaths.length; i++) {
    const slidePath = slidePaths[i];
    const file = zip.file(slidePath);
    if (!file) continue;
    const xml = await file.async('string');
    const parsed = parser.parse(xml);

    const slideName = path.basename(slidePath);
    const relsPath = `ppt/slides/_rels/${slideName}.rels`;
    const relMap = {};
    let notesPath = null;
    if (zip.file(relsPath)) {
      const rParsed = parser.parse(await zip.file(relsPath).async('string'));
      for (const r of asArray(rParsed?.Relationships?.Relationship)) {
        if (r?.['@_Id'] && r?.['@_Target']) {
          relMap[r['@_Id']] = r['@_Target'];
          if (String(r['@_Type'] || '').includes('notesSlide')) {
            notesPath = path.posix.normalize(path.posix.join('ppt/slides', r['@_Target']));
          }
        }
      }
    }

    const cSld = parsed?.['p:sld']?.['p:cSld'];
    const bgColor = parseColor(cSld?.['p:bg']?.['p:bgPr']) || null;
    const spTree = cSld?.['p:spTree'] || {};

    const elements = [];
    const shapes = asArray(spTree['p:sp']);
    shapes.forEach((sp, spIndex) => {
      const tx = parseParagraphText(sp['p:txBody']);
      const rect = parseXfrm(sp?.['p:spPr']?.['a:xfrm'], slideW, slideH);
      const fill = parseColor(sp?.['p:spPr']);
      const phType = sp?.['p:nvSpPr']?.['p:nvPr']?.['p:ph']?.['@_type'] || null;
      if (tx.text.trim() || fill) {
        elements.push({
          kind: 'text',
          spIndex,
          phType,
          rect,
          fill,
          text: tx.text,
          paragraphs: tx.paragraphs,
        });
      }
    });

    const pics = asArray(spTree['p:pic']);
    for (const pic of pics) {
      const rId = pic?.['p:blipFill']?.['a:blip']?.['@_r:embed'];
      const target = rId ? relMap[rId] : null;
      if (!target) continue;
      const mediaPath = path.posix.normalize(path.posix.join('ppt/slides', target));
      const mFile = zip.file(mediaPath);
      if (!mFile) continue;
      const ext = path.extname(mediaPath).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : (ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : (ext === '.webp' ? 'image/webp' : null));
      if (!mime) continue;
      const raw = await mFile.async('nodebuffer');
      if (raw.length <= 120_000 && mediaBudget - raw.length >= 0) {
        mediaBudget -= raw.length;
        elements.push({
          kind: 'image',
          rect: parseXfrm(pic?.['p:spPr']?.['a:xfrm'], slideW, slideH),
          src: `data:${mime};base64,${raw.toString('base64')}`,
        });
      }
    }

    // Speaker notes
    let notes = '';
    if (notesPath && zip.file(notesPath)) {
      try {
        const nParsed = parser.parse(await zip.file(notesPath).async('string'));
        const nShapes = asArray(nParsed?.['p:notes']?.['p:cSld']?.['p:spTree']?.['p:sp']);
        const parts = [];
        for (const nsp of nShapes) {
          const phType = nsp?.['p:nvSpPr']?.['p:nvPr']?.['p:ph']?.['@_type'];
          if (phType === 'body' || !phType) {
            const nt = parseParagraphText(nsp['p:txBody']).text.trim();
            if (nt) parts.push(nt);
          }
        }
        notes = parts.join('\n');
      } catch {}
    }

    slides.push({
      index: i,
      slidePath,
      notesPath,
      bgColor,
      elements,
      notes,
    });
  }

  return {
    format: 'pptx',
    bytes: buf.length,
    aspectRatio: slideW / slideH,
    slideCount: slides.length,
    slides,
  };
}

function replaceShapeText(spXml, newText) {
  const txMatch = spXml.match(/<p:txBody\b[\s\S]*?<\/p:txBody>/);
  if (!txMatch) return spXml;
  const txXml = txMatch[0];
  const bodyPrMatch = txXml.match(/<a:bodyPr\b[\s\S]*?(?:\/>|<\/a:bodyPr>)/);
  const lstStyleMatch = txXml.match(/<a:lstStyle\b[\s\S]*?(?:\/>|<\/a:lstStyle>)/);
  const rPrMatch = txXml.match(/<a:rPr\b[\s\S]*?(?:\/>|<\/a:rPr>)/);
  const pPrMatch = txXml.match(/<a:pPr\b[\s\S]*?(?:\/>|<\/a:pPr>)/);

  const lines = String(newText).split('\n');
  const pXml = lines
    .map((line) => {
      const pPr = pPrMatch ? pPrMatch[0] : '';
      const rPr = rPrMatch ? rPrMatch[0] : '<a:rPr lang="zh-CN"/>';
      return `<a:p>${pPr}<a:r>${rPr}<a:t>${escapeXml(line)}</a:t></a:r></a:p>`;
    })
    .join('');

  const nextTx = `<p:txBody>${bodyPrMatch ? bodyPrMatch[0] : '<a:bodyPr/>'}${lstStyleMatch ? lstStyleMatch[0] : '<a:lstStyle/>'}${pXml}</p:txBody>`;
  return spXml.slice(0, txMatch.index) + nextTx + spXml.slice(txMatch.index + txXml.length);
}

export async function savePptx(absPath, { slidePath, shapeEdits = [], notesPath = null, notesText = null }) {
  const buf = fs.readFileSync(absPath);
  const zip = await JSZip.loadAsync(buf);

  if (slidePath && shapeEdits.length > 0) {
    const file = zip.file(slidePath);
    if (!file) throw new Error(`Slide not found: ${slidePath}`);
    let xml = await file.async('string');

    const editMap = new Map(shapeEdits.map((e) => [Number(e.spIndex), String(e.text ?? '')]));
    let spIdx = -1;
    xml = xml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/g, (spXml) => {
      spIdx++;
      if (!editMap.has(spIdx)) return spXml;
      return replaceShapeText(spXml, editMap.get(spIdx));
    });
    zip.file(slidePath, xml);
  }

  if (notesPath && notesText !== null && zip.file(notesPath)) {
    let nXml = await zip.file(notesPath).async('string');
    let replaced = false;
    nXml = nXml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/g, (spXml) => {
      if (!replaced && spXml.includes('type="body"')) {
        replaced = true;
        return replaceShapeText(spXml, notesText);
      }
      return spXml;
    });
    zip.file(notesPath, nXml);
  }

  const outBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  atomicWriteFile(absPath, outBuf);
  return { ok: true, bytes: outBuf.length };
}
