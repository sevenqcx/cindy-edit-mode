import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import JSZip from 'jszip';
import {
  extractDocSlot,
  extractFolderSlot,
  normalizeDocStem,
  evaluateFingerprintPair,
  isArchiveFolderPath,
} from '../src/worker/docFingerprint.js';
import { readDocx, readDocxMediaChunk } from '../src/worker/docxHandler.js';
import { discoverExternalCandidates } from '../src/worker/pathGuard.js';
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
  const projDir = path.join(tmpRoot, '20261207 项目单', '20261208 询价回复（传习集2.8万）');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(projDir, { recursive: true });
  const docSpaceParen = path.join(projDir, '2026-12-08-传习集-项目报价单（行庆宣传片-28000元）.docx');
  const docAsciiParen = path.join(projDir, '2026-12-08-报价表 (v2).docx');
  fs.writeFileSync(docSpaceParen, 'stub');
  fs.writeFileSync(docAsciiParen, 'stub');

  // Note: macOS os.tmpdir() is under /var/folders, so test both extractor syntax with /Users/ paths
  // and real-disk discoverExternalCandidates with trailing ） directory and trailing backslash cleanup.
  const messages = [
    {
      role: 'assistant',
      content: [
        `- [报价单](</Users/demo/文件/20261207 中原银行MV项目单/20261208 询价回复（传习集2.8万）/2026-12-08-传习集-项目报价单（行庆宣传片-28000元）.docx>)`,
        `- [普通括号](/Users/demo/文件/报价表(28000元).docx)`,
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
    extracted.includes('/Users/demo/文件/20261207 中原银行MV项目单/20261208 询价回复（传习集2.8万）/2026-12-08-传习集-项目报价单（行庆宣传片-28000元）.docx'),
    'Must extract angle-bracket Markdown path with spaces and CJK parens'
  );
  assert.ok(
    extracted.includes('/Users/demo/文件/报价表(28000元).docx'),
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
    name: '中原过来人_脚本台词改词对照_v2_20261207.docx',
    folder: '20261207 中原银行-MV 中原过来人/1.工程文件',
    path: '/Volumes/数字主库/创作项目/20261207 中原银行-MV 中原过来人/1.工程文件/中原过来人_脚本台词改词对照_v2_20261207.docx',
    mtimeMs: NOW - DAY,
  });
  const dragMirror = {
    ...makeDoc({
      name: '中原过来人_脚本台词改词对照_v2_20261207.docx',
      folder: 'temp/drag',
      path: '/Users/demo/Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/u1/temp/drag/中原过来人_脚本台词改词对照_v2_20261207.docx',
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
    name: '中原过来人_纯净歌词与制作脚本_v3_20261208.md',
    folder: '20261207 中原银行-MV 中原过来人/1.工程文件',
    kind: 'markdown',
    mtimeMs: NOW,
  });
  const v2 = makeDoc({
    name: '中原过来人_脚本台词改词对照_v2_20261207.docx',
    folder: '20261207 中原银行-MV 中原过来人/1.工程文件',
    kind: 'docx',
    mtimeMs: NOW - DAY,
  });
  const checklist = makeDoc({
    name: '中原过来人_甲方提供图片素材清单_v1_20261208.docx',
    folder: '20261207 中原银行-MV 中原过来人/1.工程文件',
    kind: 'docx',
    mtimeMs: NOW - 2 * HOUR,
  });
  const shared = Array.from({ length: 120 }, (_, i) => `歌词段落${i}`);
  const fpV3 = {
    docTitle: '《中原过来人》纯净歌词（v3 定稿）与制作脚本',
    titleNorm: '中原过来人纯净歌词v3定稿与制作脚本',
    charCount: 1800,
    ngrams: new Set([...shared, ...Array.from({ length: 240 }, (_, i) => `新增镜头${i}`)]),
    titleNgrams: new Set(['中原', '原过', '过来', '来人']),
  };
  const fpV2 = {
    docTitle: '中原银行 MV《中原过来人》改词双栏对照与说明',
    titleNorm: '中原银行mv中原过来人改词双栏对照与说明',
    charCount: 1900,
    ngrams: new Set([...shared, ...Array.from({ length: 260 }, (_, i) => `对照说明${i}`)]),
    titleNgrams: new Set(['中原', '原过', '过来', '来人']),
  };
  const fpChecklist = {
    docTitle: '《中原过来人》甲方素材清单',
    titleNorm: '中原过来人甲方素材清单',
    charCount: 600,
    ngrams: new Set(Array.from({ length: 200 }, (_, i) => `照片要求${i}`)),
    titleNgrams: new Set(['中原', '原过', '过来', '来人']),
  };
  const edgeV3V2 = evaluateFingerprintPair(v3, fpV3, v2, fpV2);
  const edgeV3Checklist = evaluateFingerprintPair(v3, fpV3, checklist, fpChecklist);
  assert.ok(edgeV3V2, 'Same-folder script iterations sharing topic and >=26% body overlap should link');
  assert.equal(edgeV3Checklist, null, 'Unrelated checklist with same prefix but low body overlap must NOT link');
}

console.log('ALL ARCHIVE, DISCOVERY & MEDIA GUARD TESTS PASSED (9/9)');
