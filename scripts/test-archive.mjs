import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import JSZip from 'jszip';
import {
  extractDocSlot,
  extractFolderSlot,
  normalizeDocStem,
  evaluateFingerprintPair,
  enrichDocumentsWithFingerprints,
  isArchiveFolderPath,
} from '../src/worker/docFingerprint.js';
import { readDocx, readDocxMediaChunk } from '../src/worker/docxHandler.js';
import { discoverExternalCandidates, listDocumentsMulti } from '../src/worker/pathGuard.js';
import {
  extractSrtPlainText,
  parseSrt,
  patchSrtCues,
  updateSrtCueText,
} from '../src/worker/srtUtils.js';
import { organizeDocuments } from '../src/ui/docArchive.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 8, 7, 30, 0);

function makeDoc({ name, folder = '', path, kind = 'docx', mtimeMs = NOW, docTitle = '' }) {
  const slot = extractDocSlot(name);
  const folderSlot = extractFolderSlot(folder, path || `${folder}/${name}`);
  return {
    name,
    folder,
    path: path || (folder ? `${folder}/${name}` : name),
    kind,
    mtimeMs,
    size: 20480,
    isRepoDoc: false,
    normalizedStem: normalizeDocStem(name),
    slotNumber: slot.slotNumber,
    slotPrefix: slot.slotPrefix,
    folderSlotNumber: folderSlot.folderSlotNumber,
    folderSlotParent: folderSlot.folderSlotParent,
    seriesSlotNumber: slot.slotNumber || folderSlot.folderSlotNumber,
    isArchiveFolder: isArchiveFolderPath(folder),
    docTitle,
  };
}

// 1. Subfolder-numbered sibling series (01_/02_/03_ in folder name, not filename)
{
  const d1 = makeDoc({
    name: '地市广电AIGC微短剧流程重构与人机边界_戚晨曦.docx',
    folder: '副高论文/01_声屏世界',
    mtimeMs: NOW,
  });
  const d2 = makeDoc({
    name: '传统文化AI微短剧的叙事转译与青年传播_戚晨曦.docx',
    folder: '副高论文/02_新媒体研究',
    mtimeMs: NOW - 3 * DAY,
  });
  const d3 = makeDoc({
    name: '地市级广电AIGC数智生产转型机制探析_戚晨曦.docx',
    folder: '副高论文/03_新闻前哨',
    mtimeMs: NOW - 14 * DAY, // Still within 30d sibling protection
  });

  assert.equal(d1.seriesSlotNumber, '1');
  assert.equal(d2.seriesSlotNumber, '2');
  assert.equal(d3.seriesSlotNumber, '3');

  const org = organizeDocuments([d1, d2, d3], [], {});
  assert.equal(
    org.current.length,
    3,
    `Expected all 3 numbered subfolder siblings in current, got ${org.current.length} (archived=${org.archived.length})`
  );
  assert.equal(org.archived.length, 0);
}

// 2. Two distinct documents inside the SAME numbered subfolder must NOT merge into one history family
{
  const a = makeDoc({
    name: '项目大纲.docx',
    folder: '项目A/01_筹备',
    mtimeMs: NOW,
  });
  const b = makeDoc({
    name: '预算清单.docx',
    folder: '项目A/01_筹备',
    mtimeMs: NOW - 2 * HOUR,
  });
  const org = organizeDocuments([a, b], [], {});
  assert.equal(org.current.length, 2, 'Two distinct docs in same numbered subfolder must stay separate');
  assert.equal(org.current[0].history.length, 0);
  assert.equal(org.current[1].history.length, 0);
}

// 3. Version marker + trailing freeform notes (e.g. _v9_cnki74, _v10_thirdparty_0pct) normalize to same stem
{
  const latest = makeDoc({
    name: '地市广电AIGC微短剧流程重构与人机边界_戚晨曦.docx',
    folder: '副高论文/01_声屏世界',
    mtimeMs: NOW,
  });
  const bakV9 = makeDoc({
    name: '地市广电AIGC微短剧流程重构与人机边界_戚晨曦_v9_cnki74.docx',
    folder: 'papers/backups',
    mtimeMs: NOW - 4 * DAY,
  });
  const bakV10 = makeDoc({
    name: '地市广电AIGC微短剧流程重构与人机边界_戚晨曦_v10_thirdparty_0pct.docx',
    folder: 'papers/backups',
    mtimeMs: NOW - 3 * DAY,
  });
  assert.equal(latest.normalizedStem, bakV9.normalizedStem);
  assert.equal(latest.normalizedStem, bakV10.normalizedStem);
  // Short prefix before version token must NOT be stripped away
  assert.equal(normalizeDocStem('AI_v2_规划.docx'), 'aiv2规划');
  assert.equal(normalizeDocStem('v2_产品需求文档.docx'), 'v2产品需求文档');

  const org = organizeDocuments([latest, bakV9, bakV10], [], {});
  assert.equal(org.current.length, 1);
  assert.equal(org.current[0].history.length, 2);
  assert.equal(org.archived.length, 0);
}

// 4. Heavily rewritten backup with exact same long docTitle still links to latest doc; short generic titles do NOT
{
  const latest = makeDoc({
    name: '地市广电AIGC微短剧流程重构与人机边界_戚晨曦.docx',
    folder: '副高论文/01_声屏世界',
    mtimeMs: NOW,
  });
  const rewrittenBak = makeDoc({
    name: '完全重命名的旧稿备份.docx',
    folder: 'papers/backups',
    mtimeMs: NOW - 4 * DAY,
  });
  const fpA = {
    docTitle: '地市广电AIGC微短剧流程重构与人机边界',
    titleNorm: '地市广电aigc微短剧流程重构与人机边界',
    charCount: 500,
    ngrams: new Set(['aaaa', 'bbbb', 'cccc', 'dddd']),
    titleNgrams: new Set(['地市', '市广', '广电']),
  };
  const fpB = {
    docTitle: '地市广电AIGC微短剧流程重构与人机边界',
    titleNorm: '地市广电aigc微短剧流程重构与人机边界',
    charCount: 500,
    ngrams: new Set(['xxxx', 'yyyy', 'zzzz', 'wwww']),
    titleNgrams: new Set(['地市', '市广', '广电']),
  };
  const edge = evaluateFingerprintPair(latest, fpA, rewrittenBak, fpB);
  assert.ok(edge && edge.score >= 0.55, 'Exact long title backup should link even after heavy rewrite');

  // Short generic title (<8 chars) across non-archive docs with disjoint text must NOT link
  const m1 = makeDoc({ name: '周一纪要.docx', folder: 'meetings', mtimeMs: NOW });
  const m2 = makeDoc({ name: '周二纪要.docx', folder: 'meetings', mtimeMs: NOW - 2 * DAY });
  const fpShortA = {
    docTitle: '部门会议纪要',
    titleNorm: '部门会议纪要',
    charCount: 200,
    ngrams: new Set(['aaaa', 'bbbb', 'cccc']),
    titleNgrams: new Set(['部门', '门会', '会议']),
  };
  const fpShortB = {
    docTitle: '部门会议纪要',
    titleNorm: '部门会议纪要',
    charCount: 200,
    ngrams: new Set(['xxxx', 'yyyy', 'zzzz']),
    titleNgrams: new Set(['部门', '门会', '会议']),
  };
  assert.equal(evaluateFingerprintPair(m1, fpShortA, m2, fpShortB), null);
}

// 5. Large iteration count (>15 versions) must not drop trailing weak-edge versions out of family
{
  const docs = [
    makeDoc({ name: '论文终稿.docx', folder: '副高论文/01_声屏世界', mtimeMs: NOW }),
  ];
  const edges = [];
  for (let i = 1; i <= 18; i++) {
    const old = makeDoc({
      name: `不同名草稿_${i}.docx`,
      folder: 'papers/backups',
      mtimeMs: NOW - i * HOUR,
    });
    docs.push(old);
    edges.push({ a: docs[0].path, b: old.path, score: 0.38, jaccard: 0.35, containment: 0.43, titleSim: 0.8 });
  }
  const org = organizeDocuments(docs, edges, {});
  assert.equal(org.current.length, 1);
  assert.equal(org.current[0].history.length, 18);
  assert.equal(org.archived.length, 0);
}

// 6. Chat corpus path extraction: angle-bracket Markdown links, spaces, CJK/ASCII parens, and nested tool_use objects
{
  const mainSrc = fs.readFileSync(new URL('../plugin/main.js', import.meta.url), 'utf8');
  const start = mainSrc.indexOf('function collectTextLeaves');
  const end = mainSrc.indexOf('function normalizeDirPath');
  assert.ok(start > 0 && end > start, 'Could not locate corpus path extractor in plugin/main.js');
  const sandbox = {};
  vm.runInNewContext(mainSrc.slice(start, end), sandbox);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sidecar-path-guard-'));
  const wsDir = path.join(tmpRoot, 'ws');
  const projDir = path.join(tmpRoot, '20261207 项目单', '20261208 询价回复（示例报价2.8万）');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(projDir, { recursive: true });
  const docSpaceParen = path.join(projDir, '2026-12-08-示例-项目报价单（宣传片-28000元）.docx');
  const docAsciiParen = path.join(projDir, '2026-12-08-报价表 (v2).docx');
  fs.writeFileSync(docSpaceParen, 'stub');
  fs.writeFileSync(docAsciiParen, 'stub');

  // Note: macOS os.tmpdir() is under /var/folders, so test both extractor syntax with /Users/ paths
  // and real-disk discoverExternalCandidates with trailing ） directory and trailing backslash cleanup.
  const messages = [
    {
      role: 'assistant',
      content: [
        `- [报价单](</Users/demo/文件/20261207 示例项目单/20261208 询价回复（示例报价1万）/2026-12-08-示例-项目报价单（宣传片-10000元）.docx>)`,
        `- [普通括号](/Users/demo/文件/报价表(10000元).docx)`,
        `- 反引号 \`/Users/demo/文件/20261207 项目/方案（终稿）.md\``,
      ].join('\n'),
    },
    {
      role: 'tool_use',
      content: {
        toolName: 'run_command',
        input: {
          CommandLine: `python3 gen.py "/Users/demo/文件/20261207 项目/工具生成（含空格）.docx"`,
        },
      },
    },
  ];
  const corpus = sandbox.extractMessageCorpusText(messages);
  const extracted = sandbox.extractCandidatePathsFromCorpus(corpus);
  assert.ok(
    extracted.includes('/Users/demo/文件/20261207 示例项目单/20261208 询价回复（示例报价1万）/2026-12-08-示例-项目报价单（宣传片-10000元）.docx'),
    'Must extract angle-bracket Markdown path with spaces and CJK parens'
  );
  assert.ok(
    extracted.includes('/Users/demo/文件/报价表(10000元).docx'),
    'Must extract Markdown link path with balanced ASCII parens'
  );
  assert.ok(
    extracted.includes('/Users/demo/文件/20261207 项目/方案（终稿）.md'),
    'Must extract backtick-quoted path with spaces and CJK parens'
  );
  assert.ok(
    extracted.includes('/Users/demo/文件/20261207 项目/工具生成（含空格）.docx'),
    'Must extract tool_use path cleanly without trailing backslash from JSON escaping'
  );
  assert.ok(
    !extracted.some((p) => p.endsWith('\\')),
    'No extracted candidate should retain a trailing backslash'
  );

  // Verify discoverExternalCandidates preserves valid trailing ） folder names and strips stray backslash
  const disc = discoverExternalCandidates(
    wsDir,
    [`${docSpaceParen}\\`, `${docAsciiParen}>`, projDir],
    { allowBareDirs: true }
  );
  const realDoc1 = fs.realpathSync(docSpaceParen);
  const realDoc2 = fs.realpathSync(docAsciiParen);
  const realProjDir = fs.realpathSync(projDir);
  assert.ok(disc.files.includes(realDoc1), 'Should recover file path even with trailing backslash');
  assert.ok(disc.files.includes(realDoc2), 'Should recover file path even with trailing angle bracket');
  assert.ok(disc.dirs.includes(realProjDir), 'Should preserve valid directory ending in CJK ）');

  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// 7. Large embedded Word images (>160KB) must return lazy chunked docx-media refs and stream byte-exact chunks under 1MB
{
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sidecar-docx-media-'));
  const docxPath = path.join(tmpRoot, 'large_img.docx');
  const fakePng = crypto.randomBytes(520_000);
  const expectedSha = crypto.createHash('sha256').update(fakePng).digest('hex');

  const zip = new JSZip();
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>执照</w:t></w:r></w:p>
    <w:p><w:r><w:drawing><a:blip r:embed="rId9"/></w:drawing></w:r></w:p>
  </w:body>
</w:document>`
  );
  zip.file('word/media/image1.png', fakePng);
  const outBuf = await zip.generateAsync({ type: 'nodebuffer' });
  fs.writeFileSync(docxPath, outBuf);

  const parsed = await readDocx(docxPath);
  const imgBlock = parsed.blocks.find((b) => b.kind === 'paragraph' && b.images.length > 0);
  assert.ok(imgBlock, 'Large embedded image must not be dropped from parsed docx blocks');
  const ref = imgBlock.images[0];
  assert.equal(ref.kind, 'docx-media');
  assert.equal(ref.zipPath, 'word/media/image1.png');
  assert.equal(ref.size, fakePng.length);

  // Stream chunks and verify exact SHA-256 + every JSON chunk stays well below 920KB limit
  const parts = [];
  let offset = 0;
  while (true) {
    const chunk = await readDocxMediaChunk(docxPath, ref.zipPath, { offset, length: 360_000 });
    assert.ok(Buffer.byteLength(JSON.stringify(chunk), 'utf8') < 700_000, 'Chunk JSON must stay safely below 920KB');
    if (chunk.base64) parts.push(Buffer.from(chunk.base64, 'base64'));
    offset += chunk.bytesRead;
    if (chunk.done) break;
  }
  const rebuilt = Buffer.concat(parts);
  assert.equal(rebuilt.length, fakePng.length);
  assert.equal(crypto.createHash('sha256').update(rebuilt).digest('hex'), expectedSha);

  // Verify direct base64 chunk concatenation matches full Buffer base64 (required for CSP-safe data: URIs)
  const b64Parts = [];
  offset = 0;
  while (true) {
    const chunk = await readDocxMediaChunk(docxPath, ref.zipPath, { offset, length: 360_000 });
    if (chunk.base64) b64Parts.push(chunk.base64);
    offset += chunk.bytesRead;
    if (chunk.done) break;
  }
  assert.equal(b64Parts.join(''), fakePng.toString('base64'), '360KB aligned base64 chunks must concat cleanly into valid data URI');

  // Guard: UI Word image loader must use CSP-safe data: URIs, never blob: URLs via createObjectURL
  const appSrc = fs.readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8');
  assert.ok(!appSrc.includes('URL.createObjectURL'), 'Word image rendering must not use blob: URLs blocked by MCP Apps iframe CSP');

  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// 8. App temp/drag mirrors (e.g. WeChat temp/drag) must never outrank real project docs,
// never pollute autoRoots, and redundant byte-identical temp mirrors must be deduplicated from history.
{
  const realDoc = makeDoc({
    name: '示例项目_脚本台词改词对照_v2_20261207.docx',
    folder: '20261207 示例项目-MV/1.工程文件',
    path: '/Volumes/DemoDisk/创作项目/20261207 示例项目-MV/1.工程文件/示例项目_脚本台词改词对照_v2_20261207.docx',
    mtimeMs: NOW - DAY,
  });
  const dragMirror = {
    ...makeDoc({
      name: '示例项目_脚本台词改词对照_v2_20261207.docx',
      folder: 'temp/drag',
      path: '/Users/demo/Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/u1/temp/drag/示例项目_脚本台词改词对照_v2_20261207.docx',
      mtimeMs: NOW - DAY + 5000, // Even 5s newer than the real file!
    }),
    isTempCopy: true,
  };
  // Put dragMirror BEFORE realDoc to reproduce real-world ordering bug
  const org = organizeDocuments([dragMirror, realDoc], [], {});
  assert.equal(org.current.length, 1);
  assert.equal(org.current[0].primary.path, realDoc.path, 'Real project document must outrank temp/drag mirror');
  assert.equal(org.current[0].history.length, 0, 'Redundant temp/drag mirror should be deduplicated instead of showing as history');

  // Also verify discoverExternalCandidates keeps single temp/drag file but never adds temp/drag to autoRoots
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sidecar-temp-drag-'));
  const wsDir = path.join(tmpRoot, 'ws');
  const fakeDragDir = path.join(tmpRoot, 'temp', 'drag');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(fakeDragDir, { recursive: true });
  const dragFile = path.join(fakeDragDir, 'demo.docx');
  fs.writeFileSync(dragFile, 'stub');
  const disc = discoverExternalCandidates(wsDir, [dragFile], { allowBareDirs: false });
  assert.equal(disc.files.length, 1, 'Explicitly mentioned temp/drag file itself should remain accessible');
  assert.equal(disc.dirs.length, 0, 'Shared temp/drag directory must NOT be added to autoRoots');
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// 9. Same project folder cross-iteration evolution merges script versions without merging unrelated same-prefix docs
{
  const v3 = makeDoc({
    name: '示例短片_纯净歌词与制作脚本_v3_20261208.md',
    folder: '20261207 示例客户-MV 示例短片/1.工程文件',
    kind: 'markdown',
    mtimeMs: NOW,
  });
  const v2 = makeDoc({
    name: '示例短片_脚本台词改词对照_v2_20261207.docx',
    folder: '20261207 示例客户-MV 示例短片/1.工程文件',
    kind: 'docx',
    mtimeMs: NOW - DAY,
  });
  const checklist = makeDoc({
    name: '示例短片_甲方提供图片素材清单_v1_20261208.docx',
    folder: '20261207 示例客户-MV 示例短片/1.工程文件',
    kind: 'docx',
    mtimeMs: NOW - 2 * HOUR,
  });
  const shared = Array.from({ length: 120 }, (_, i) => `歌词段落${i}`);
  const fpV3 = {
    docTitle: '《示例短片》纯净歌词（v3 定稿）与制作脚本',
    titleNorm: '示例短片纯净歌词v3定稿与制作脚本',
    charCount: 1800,
    ngrams: new Set([...shared, ...Array.from({ length: 240 }, (_, i) => `新增镜头${i}`)]),
    titleNgrams: new Set(['示例', '例短', '短片']),
  };
  const fpV2 = {
    docTitle: '示例客户 MV《示例短片》改词双栏对照与说明',
    titleNorm: '示例客户mv示例短片改词双栏对照与说明',
    charCount: 1900,
    ngrams: new Set([...shared, ...Array.from({ length: 260 }, (_, i) => `对照说明${i}`)]),
    titleNgrams: new Set(['示例', '例短', '短片']),
  };
  const fpChecklist = {
    docTitle: '《示例短片》甲方素材清单',
    titleNorm: '示例短片甲方素材清单',
    charCount: 600,
    ngrams: new Set(Array.from({ length: 200 }, (_, i) => `照片要求${i}`)),
    titleNgrams: new Set(['示例', '例短', '短片']),
  };
  const edgeV3V2 = evaluateFingerprintPair(v3, fpV3, v2, fpV2);
  const edgeV3Checklist = evaluateFingerprintPair(v3, fpV3, checklist, fpChecklist);
  assert.ok(edgeV3V2, 'Same-folder script iterations sharing topic and >=26% body overlap should link');
  assert.equal(edgeV3Checklist, null, 'Unrelated checklist with same prefix but low body overlap must NOT link');
}

// 10. SRT subtitle parser/writer: strict timeline & index lock, >20 char alert, CRLF/LF + BOM preservation
{
  const rawCrlfBom =
    '\uFEFF1\r\n00:00:01,000 --> 00:00:03,500\r\n大家好欢迎来到今天的栏目\r\n\r\n' +
    '2\r\n00:00:03,800 --> 00:00:07,200\r\n这是一条明显超过二十个汉字长度的测试字幕用来验证超长提醒功能是否准确\r\n';
  const parsed = parseSrt(rawCrlfBom);
  assert.equal(parsed.hasBom, true);
  assert.equal(parsed.eol, '\r\n');
  assert.equal(parsed.cues.length, 2);
  assert.equal(parsed.cues[0].isOverLimit, false);
  assert.equal(parsed.cues[1].isOverLimit, true);
  assert.equal(parsed.overLimitCount, 1);

  // Update dialogue only -> BOM, CRLF, indices and timecodes stay byte-exact
  const updated = updateSrtCueText(rawCrlfBom, 0, '各位观众大家好，欢迎收看');
  assert.ok(updated.content.startsWith('\uFEFF1\r\n00:00:01,000 --> 00:00:03,500\r\n各位观众大家好，欢迎收看\r\n\r\n2\r\n00:00:03,800 --> 00:00:07,200\r\n'));

  // Attempt to patch a timecode directly must be rejected by timeline lock
  const blockedTc = patchSrtCues(rawCrlfBom, [
    { oldText: '00:00:01,000 --> 00:00:03,500', newText: '00:00:09,000 --> 00:00:10,000' },
  ]);
  assert.equal(blockedTc.ok, false, 'Patch targeting SRT timecode must be blocked');

  // Targeted cue dialogue patch succeeds and preserves LF on LF files
  const rawLf = '1\n00:00:00,500 --> 00:00:02,000\n第一句原台词\n\n2\n00:00:02,200 --> 00:00:04,000\n第二句原台词\n';
  const patched = patchSrtCues(rawLf, [{ cueIndex: 1, oldText: '原台词', newText: '新台词' }]);
  assert.equal(patched.ok, true);
  assert.ok(!patched.content.includes('\r\n'), 'LF file must keep LF line endings');
  assert.ok(patched.content.includes('00:00:02,200 --> 00:00:04,000\n第二句新台词'));
  assert.equal(extractSrtPlainText(patched.content), '第一句原台词\n第二句新台词');
}

// 11. v3.18.0 negative guard: HTML/HTM files are excluded from discovery & external candidate tracking
{
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sidecar-v318-nohtml-'));
  const wsDir = path.join(tmpRoot, 'ws');
  const extDir = path.join(tmpRoot, 'ext');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(extDir, { recursive: true });
  const wsHtml = path.join(wsDir, 'index.html');
  const wsHtm = path.join(wsDir, 'legacy.htm');
  const wsMd = path.join(wsDir, 'notes.md');
  const extHtml = path.join(extDir, 'deck.html');
  const extHtm = path.join(extDir, 'slide.htm');
  fs.writeFileSync(wsHtml, '<!doctype html><body><h1>App</h1></body>', 'utf8');
  fs.writeFileSync(wsHtm, '<html><body><p>Old</p></body></html>', 'utf8');
  fs.writeFileSync(wsMd, '# Valid Note\nBody', 'utf8');
  fs.writeFileSync(extHtml, '<!doctype html><body><p>External</p></body>', 'utf8');
  fs.writeFileSync(extHtm, '<html><body><p>External HTM</p></body></html>', 'utf8');

  const listed = listDocumentsMulti(wsDir, { extraRoots: [extDir], extraFiles: [extHtml, extHtm] });
  assert.deepEqual(listed.docs.map((d) => d.name), ['notes.md'], 'HTML/HTM files must never be discovered in workspace or external roots/files');

  const disc = discoverExternalCandidates(wsDir, [extHtml, extHtm]);
  assert.deepEqual(disc.files, [], 'External .html/.htm paths must be ignored by discoverExternalCandidates');
  assert.deepEqual(disc.dirs, [], 'Parent directories of ignored .html/.htm paths must not be auto-mounted');
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// 12. Real Worker RPC test: PDF chunked streaming (< 920 KB/frame) from external path + checkFileOpenerTarget
{
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sidecar-v28-worker-'));
  const wsDir = path.join(tmpRoot, 'ws');
  const extDir = path.join(tmpRoot, 'external');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(extDir, { recursive: true });

  const bigPdfPath = path.join(extDir, 'report_large.pdf');
  const fakePdfBytes = Buffer.concat([Buffer.from('%PDF-1.7\n'), crypto.randomBytes(1_080_000)]);
  const expectedPdfSha = crypto.createHash('sha256').update(fakePdfBytes).digest('hex');
  fs.writeFileSync(bigPdfPath, fakePdfBytes);

  const sampleSrtPath = path.join(extDir, 'ep01.srt');
  fs.writeFileSync(sampleSrtPath, '1\n00:00:01,000 --> 00:00:03,000\n你好世界\n', 'utf8');
  const sampleHtmlPath = path.join(extDir, 'deck.html');
  fs.writeFileSync(sampleHtmlPath, '<!doctype html><body><p>提案正文</p></body>', 'utf8');

  const workerPath = fileURLToPath(new URL('../plugin/node/worker.cjs', import.meta.url));
  const child = spawn(process.execPath, [workerPath], { stdio: ['pipe', 'pipe', 'pipe'] });
  child.stderr.on('data', (d) => process.stderr.write(d));
  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map();
  let rpcId = 0;

  rl.on('line', (line) => {
    const byteLen = Buffer.byteLength(line, 'utf8');
    assert.ok(byteLen < 920_000, `Worker JSON-RPC frame exceeded 920 KB budget: ${byteLen}`);
    const msg = JSON.parse(line);
    const p = pending.get(msg.id);
    if (p) {
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    }
  });

  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++rpcId;
      pending.set(id, { resolve, reject });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

  try {
    const opened = await rpc('fs/open', {
      workingDir: wsDir,
      path: bigPdfPath,
      extraFiles: [bigPdfPath],
    });
    assert.equal(opened.kind, 'pdf');
    assert.equal(opened.size, fakePdfBytes.length);
    assert.ok(opened.totalChunks >= 3);

    const chunks = [Buffer.from(opened.firstChunkB64, 'base64')];
    let offset = chunks[0].length;
    while (offset < opened.size) {
      const ch = await rpc('fs/readChunk', {
        workingDir: wsDir,
        path: bigPdfPath,
        offset,
        length: opened.chunkSize,
        extraFiles: [bigPdfPath],
      });
      if (ch.base64) chunks.push(Buffer.from(ch.base64, 'base64'));
      offset += ch.bytesRead;
      if (ch.done) break;
    }
    const rebuilt = Buffer.concat(chunks);
    assert.equal(rebuilt.length, fakePdfBytes.length);
    assert.equal(crypto.createHash('sha256').update(rebuilt).digest('hex'), expectedPdfSha);

    // fileOpener target check: allows .srt, rejects .html and .pdf
    const chkSrt = await rpc('fs/checkFileOpenerTarget', { path: sampleSrtPath });
    const chkHtml = await rpc('fs/checkFileOpenerTarget', { path: sampleHtmlPath });
    const chkPdf = await rpc('fs/checkFileOpenerTarget', { path: bigPdfPath });
    assert.equal(chkSrt.ok, true);
    assert.equal(chkSrt.ext, '.srt');
    assert.equal(chkHtml.ok, false, 'fileOpener must never hijack .html');
    assert.equal(chkPdf.ok, false, 'fileOpener must never hijack .pdf');

    // v3.18.0: Worker must explicitly reject .html across open/stat/save/patch/import/patchHtml with zero disk writes
    await assert.rejects(
      rpc('fs/open', { workingDir: wsDir, path: sampleHtmlPath, extraFiles: [sampleHtmlPath] }),
      /不再支持 HTML 文档/
    );
    await assert.rejects(
      rpc('fs/stat', { workingDir: wsDir, path: sampleHtmlPath, extraFiles: [sampleHtmlPath] }),
      /不再支持 HTML 文档/
    );
    await assert.rejects(
      rpc('fs/saveText', { workingDir: wsDir, path: sampleHtmlPath, content: '<p>mutated</p>', extraFiles: [sampleHtmlPath] }),
      /不再支持 HTML 文档/
    );
    await assert.rejects(
      rpc('fs/patchHtml', { workingDir: wsDir, path: sampleHtmlPath, patches: [{ oldText: '提案正文', newText: '改写' }], extraFiles: [sampleHtmlPath] }),
      /Method not found/
    );
    await assert.rejects(
      rpc('fs/importFile', { workingDir: wsDir, fileName: 'deck.html', base64: Buffer.from('<p>x</p>').toString('base64') }),
      /不再支持 HTML 文档/
    );
    assert.equal(fs.readFileSync(sampleHtmlPath, 'utf8'), '<!doctype html><body><p>提案正文</p></body>', 'HTML file on disk must remain untouched');
  } finally {
    child.kill();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

// 13. Multi-format discovery, fingerprinting & dynamic archiving across DOCX/MD/TXT/SRT/PDF (excluding HTML/HTM)
{
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sidecar-v28-multi-'));
  const wsDir = path.join(tmpRoot, 'ws');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.writeFileSync(path.join(wsDir, '口播脚本.txt'), '大家好，这是示例专题片口播脚本正文内容，用于测试纯文本发现与指纹归档。\n\n第二段继续讲述项目亮点与执行计划。', 'utf8');
  fs.writeFileSync(path.join(wsDir, '口播脚本.srt'), '1\n00:00:01,000 --> 00:00:04,000\n大家好，这是示例专题片口播脚本正文内容\n\n2\n00:00:04,500 --> 00:00:08,000\n第二段继续讲述项目亮点与执行计划。\n', 'utf8');
  fs.writeFileSync(path.join(wsDir, '汇报单页.html'), '<!doctype html><html><head><title>专题片视觉汇报</title></head><body><h1>专题片视觉汇报</h1><p>整体美术方向采用东方云瓷黛青风格。</p></body></html>', 'utf8');
  fs.writeFileSync(path.join(wsDir, '旧版页面.htm'), '<html><body><p>Old page</p></body></html>', 'utf8');
  fs.writeFileSync(path.join(wsDir, '申报附件.pdf'), '%PDF-1.4\n%stub\n', 'utf8');
  fs.writeFileSync(path.join(wsDir, 'LICENSE.txt'), 'MIT License', 'utf8');

  const listed = listDocumentsMulti(wsDir);
  const byName = new Map(listed.docs.map((d) => [d.name, d]));
  assert.equal(byName.get('口播脚本.txt')?.kind, 'text');
  assert.equal(byName.get('口播脚本.srt')?.kind, 'srt');
  assert.equal(byName.has('汇报单页.html'), false, '.html must not be discovered in document list');
  assert.equal(byName.has('旧版页面.htm'), false, '.htm must not be discovered in document list');
  assert.equal(byName.get('申报附件.pdf')?.kind, 'pdf');
  assert.equal(byName.get('LICENSE.txt')?.isRepoDoc, true, 'Repo LICENSE.txt must be classified as repo doc');

  const enriched = await enrichDocumentsWithFingerprints(listed.workingDir, listed.docs);
  assert.equal(enriched.docs.some((d) => d.kind === 'html' || /\.html?$/i.test(d.name)), false);
  const org = organizeDocuments(enriched.docs.filter((d) => !d.isRepoDoc), enriched.simEdges, {});
  assert.ok(org.current.length >= 2, 'Distinct formats should organize cleanly into active families');
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// 14. Manifest contract, bundle size guardrail & main.js fileOpener routing (zero path logging)
{
  const manifest = JSON.parse(fs.readFileSync(new URL('../plugin/ghost.json', import.meta.url), 'utf8'));
  assert.equal(manifest.version, '3.18.3');
  assert.equal(manifest.name, '协同编辑台');
  assert.equal(manifest.id, 'sidecar-studio');
  assert.equal(manifest.command, 'edit');
  const zhLocale = JSON.parse(fs.readFileSync(new URL('../plugin/locales/zh-CN.json', import.meta.url), 'utf8'));
  const enLocale = JSON.parse(fs.readFileSync(new URL('../plugin/locales/en.json', import.meta.url), 'utf8'));
  assert.equal(zhLocale.name, '协同编辑台');
  assert.equal(enLocale.name, '协同编辑台');
  assert.deepEqual(manifest.fileOpener?.extensions, ['.docx', '.md', '.txt', '.srt']);
  assert.equal(manifest.mcpApps?.ui?.resources?.[0]?.assetRoot, 'ui');

  const studioHtmlPath = new URL('../plugin/ui/studio.html', import.meta.url);
  const pdfEnginePath = new URL('../plugin/ui/pdf-engine.mjs', import.meta.url);
  const studioHtml = fs.readFileSync(studioHtmlPath, 'utf8');
  const studioBytes = Buffer.byteLength(studioHtml, 'utf8');
  const pdfEngineBytes = fs.statSync(pdfEnginePath).size;
  assert.ok(studioBytes < 380 * 1024, `studio.html must remain lightweight (<380 KB), got ${(studioBytes / 1024).toFixed(1)} KB`);
  assert.ok(!studioHtml.includes('pdfjsWorker'), 'studio.html must not inline pdf.worker; PDF engine must stay lazy-loaded');
  assert.ok(pdfEngineBytes > 100 * 1024 && pdfEngineBytes < 4 * 1024 * 1024, 'pdf-engine.mjs must exist and stay under 4 MiB asset limit');
  // v3.9.3 AI rewrite disclosure & default-off includeSessionContext opt-in checks
  assert.ok(studioHtml.includes('id="sel-ctx-checkbox" type="checkbox">'), 'Inline AI popover must default includeSessionContext checkbox to unchecked');
  assert.ok(studioHtml.includes('id="stash-ctx-checkbox" type="checkbox">'), 'Batch stash footer must default includeSessionContext checkbox to unchecked');
  assert.ok(studioHtml.includes('id="sel-send-notice"') && studioHtml.includes('id="stash-send-notice"'), 'Both AI submit areas must include pre-send disclosure notices');
  assert.ok(studioHtml.includes('Cindy 模型通道') && studioHtml.includes('远程模型'), 'Pre-send disclosure must name Cindy model channel and remote model possibility');

  // Exercise main.js open-file routing inside an isolated VM sandbox
  const mainSrc = fs.readFileSync(new URL('../plugin/main.js', import.meta.url), 'utf8');
  const listeners = [];
  const sent = [];
  const logCalls = [];
  const mockCindy = {
    onHostMessage(fn) { listeners.push(fn); },
    async send(payload) { sent.push(payload); return { ok: true }; },
    node: {
      async request({ method, params }) {
        if (method === 'fs/checkFileOpenerTarget') {
          const ext = path.extname(params.path || '').toLowerCase();
          if (['.docx', '.md', '.txt', '.srt'].includes(ext)) {
            return { ok: true, result: { ok: true, path: params.path, dir: path.dirname(params.path), ext } };
          }
          return { ok: true, result: { ok: false, reason: 'unsupported-ext' } };
        }
        return { ok: true, result: {} };
      },
    },
    ui: { updateContribution: async () => ({ ok: true }) },
    ping: async () => ({ ok: true, nativeUiConsumers: [] }),
  };

  vm.runInNewContext(mainSrc, {
    cindy: mockCindy,
    console: {
      log: (...a) => logCalls.push(a),
      warn: (...a) => logCalls.push(a),
      error: (...a) => logCalls.push(a),
    },
    setTimeout,
    clearTimeout,
    Date,
    TextEncoder,
    Map,
    Set,
    Promise,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Math,
    Error,
  });

  const waitForSent = async (pred, timeoutMs = 1500) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const hit = sent.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 15));
    }
    return undefined;
  };

  // Case A: no active 协同编辑台 UI open -> promptly replies ok:false for OS fallback
  for (const fn of listeners) {
    fn({
      type: 'event',
      name: 'open-file',
      requestId: 'req-no-ui',
      deadline: Date.now() + 14_000,
      data: { path: '/Users/demo/secret_script.srt' },
    });
  }
  const rNoUi = await waitForSent((m) => m.type === 'file-open-result' && m.requestId === 'req-no-ui');
  assert.deepEqual(JSON.parse(JSON.stringify(rNoUi)), { type: 'file-open-result', requestId: 'req-no-ui', ok: false });

  // Case B: active 协同编辑台 UI running -> registers file, UI polls/consumes, replies ok:true before deadline
  for (const fn of listeners) {
    await fn({
      type: 'tool-call',
      callId: 'call-hb',
      tool: 'studio_read',
      args: { op: 'pollOpenFile', payload: { sessionId: 'sess-1', workingDir: '/Users/demo/ws' } },
    });
  }
  for (const fn of listeners) {
    fn({
      type: 'event',
      name: 'open-file',
      requestId: 'req-with-ui',
      deadline: Date.now() + 14_000,
      data: { path: '/Users/demo/live_script.srt' },
    });
  }
  await new Promise((r) => setTimeout(r, 30));
  for (const fn of listeners) {
    await fn({
      type: 'tool-call',
      callId: 'call-consume',
      tool: 'studio_read',
      args: { op: 'pollOpenFile', payload: { sessionId: 'sess-1', workingDir: '/Users/demo/ws' } },
    });
  }
  const rWithUi = await waitForSent((m) => m.type === 'file-open-result' && m.requestId === 'req-with-ui');
  assert.deepEqual(JSON.parse(JSON.stringify(rWithUi)), { type: 'file-open-result', requestId: 'req-with-ui', ok: true });
  const consumeReply = sent.find((m) => m.type === 'tool-result' && m.callId === 'call-consume');
  assert.equal(consumeReply?.result?.structuredContent?.pendingOpenFile?.path, '/Users/demo/live_script.srt');
  assert.equal(logCalls.length, 0, 'fileOpener handler must never log target file paths');
}

console.log('ALL ARCHIVE, MULTI-FORMAT, CHUNKED PDF & FILE-OPENER TESTS PASSED (14/14)');
