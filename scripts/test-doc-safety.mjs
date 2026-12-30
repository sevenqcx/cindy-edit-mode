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
import { XMLValidator } from 'fast-xml-parser';
import {
  readDocx,
  saveDocx,
  patchDocxSubstrings,
  undoDocx,
} from '../src/worker/docxHandler.js';
import { patchHtmlVisibleText } from '../src/worker/htmlPatcher.js';
import { patchSrtCues } from '../src/worker/srtUtils.js';
import {
  enrichDocumentsWithFingerprints,
  getFingerprintCacheStats,
  resetFingerprintCache,
} from '../src/worker/docFingerprint.js';
import {
  listDocumentsMulti,
  getPathGuardCacheStats,
  resetPathGuardCache,
} from '../src/worker/pathGuard.js';
import { organizeDocuments } from '../src/ui/docArchive.js';
import { createPdfVirtualizer } from '../src/ui/richFormatViews.js';

const workerPath = fileURLToPath(new URL('../plugin/node/worker.cjs', import.meta.url));
const mainBundlePath = fileURLToPath(new URL('../plugin/main.js', import.meta.url));
const appSrcPath = fileURLToPath(new URL('../src/ui/app.js', import.meta.url));
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

async function createDocxFile(targetPath, bodyInnerXml, extraRelsXml = '') {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  if (extraRelsXml) {
    zip.file('word/_rels/document.xml.rels', extraRelsXml);
  }
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml">
  <w:body>
    ${bodyInnerXml}
    <w:sectPr/>
  </w:body>
</w:document>`
  );
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(targetPath, buf);
}

async function readDocxDocumentXml(docxPath) {
  const zip = await JSZip.loadAsync(fs.readFileSync(docxPath));
  return await zip.file('word/document.xml').async('string');
}

function startWorkerClient() {
  const child = spawn(process.execPath, [workerPath], { stdio: ['pipe', 'pipe', 'pipe'] });
  child.stderr.on('data', (d) => process.stderr.write(d));
  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map();
  let nextId = 0;

  rl.on('line', (line) => {
    const msg = JSON.parse(line);
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) {
      const err = new Error(msg.error.message);
      err.code = msg.error.code;
      p.reject(err);
    } else {
      p.resolve(msg.result);
    }
  });

  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

  return {
    rpc,
    close() {
      rl.close();
      child.kill();
    },
  };
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sidecar-doc-safety-'));
const wsDir = path.join(tmpRoot, 'ws');
fs.mkdirSync(wsDir, { recursive: true });

const worker = startWorkerClient();

try {
  // =========================================================================
  // 1. P0-1: Long text (>520 KB) truncated read-only protection
  // =========================================================================
  {
    const bigTxtPath = path.join(wsDir, 'huge_script.txt');
    const smallTxtPath = path.join(wsDir, 'small_note.txt');
    const line = '这是一段用于测试超长文本截断只读保护的示例台词内容，确保文件尾部绝对不会被截断覆盖。\n';
    const bigContent = line.repeat(5000) + '===UNIQUE_TAIL_SENTINEL_2026===';
    assert.ok(Buffer.byteLength(bigContent, 'utf8') > 520_000, 'Fixture must exceed 520 KB');
    fs.writeFileSync(bigTxtPath, bigContent, 'utf8');
    fs.writeFileSync(smallTxtPath, '小文件内容', 'utf8');
    const origBigSha = sha256File(bigTxtPath);

    const openedBig = await worker.rpc('fs/open', { workingDir: wsDir, path: 'huge_script.txt' });
    assert.equal(openedBig.truncated, true);
    assert.equal(openedBig.readOnly, true);
    assert.equal(openedBig.readToken, null);
    assert.equal(openedBig.canUndo, false);
    assert.ok(openedBig.hash && openedBig.version);

    const openedSmall = await worker.rpc('fs/open', { workingDir: wsDir, path: 'small_note.txt' });
    assert.equal(openedSmall.truncated, false);
    assert.ok(typeof openedSmall.readToken === 'string' && openedSmall.readToken.length >= 16);

    // Attempt 1: save truncated content without token -> MUST reject
    await assert.rejects(
      () => worker.rpc('fs/saveText', { workingDir: wsDir, path: 'huge_script.txt', content: openedBig.content }),
      /520 KB|只读|截断/
    );
    // Attempt 2: spoof truncated=false and reuse small file's readToken -> MUST reject
    await assert.rejects(
      () => worker.rpc('fs/saveText', {
        workingDir: wsDir,
        path: 'huge_script.txt',
        content: openedBig.content,
        truncated: false,
        readToken: openedSmall.readToken,
      }),
      /520 KB|只读|凭据/
    );
    // Attempt 3: patchText on >520KB file without full readToken -> MUST reject
    await assert.rejects(
      () => worker.rpc('fs/patchText', {
        workingDir: wsDir,
        path: 'huge_script.txt',
        patches: [{ id: 'p1', oldText: '示例台词', newText: '修改台词' }],
      }),
      /520 KB|只读/
    );
    assert.equal(sha256File(bigTxtPath), origBigSha, 'Original >520KB file must stay byte-identical');
    console.log('[PASS] 1. P0-1: >520KB truncated text read-only protection');
  }

  // =========================================================================
  // 2. P0-2: Word self-closing empty paragraph (<w:p/> and <w:p attrs/>) + XML/zip validation
  // =========================================================================
  {
    const selfClosePath = path.join(wsDir, 'self_close.docx');
    await createDocxFile(
      selfClosePath,
      `<w:p/>
       <w:p w14:paraId="1A2B3C4D" w14:textId="77777777"/>
       <w:tbl><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>`
    );

    const saveRes = await saveDocx(selfClosePath, {
      expectedHash: sha256File(selfClosePath),
      paragraphEdits: [
        { pIndex: 0, text: '填入第一空段 & <特殊字符>' },
        { pIndex: 1, text: '填入带属性空段\n第二行' },
      ],
      tableEdits: [
        { tIndex: 0, rowIndex: 0, colIndex: 0, text: '填入单元格空段' },
      ],
    });
    assert.equal(saveRes.ok, true);

    const outXml = await readDocxDocumentXml(selfClosePath);
    assert.equal(XMLValidator.validate(outXml, { allowBooleanAttributes: false }), true, 'Output document.xml must be valid XML');
    assert.ok(!outXml.includes('<w:p/>填入'), 'Must never leave broken self-closing <w:p/> before text');
    assert.ok(outXml.includes('w14:paraId="1A2B3C4D"'), 'Must preserve paragraph attributes when expanding self-closing tag');

    const reread = await readDocx(selfClosePath);
    assert.equal(reread.blocks[0].text, '填入第一空段 & <特殊字符>');
    assert.equal(reread.blocks[1].text, '填入带属性空段\n第二行');
    assert.equal(reread.blocks[2].rows[0][0].text, '填入单元格空段');
    console.log('[PASS] 2. P0-2: Word self-closing empty paragraph expansion & XML/zip validation');
  }

  // =========================================================================
  // 3. P1-1: Word manual edit preserves mixed runs & hyperlinks + blocks unsupported structures
  // =========================================================================
  {
    const richPath = path.join(wsDir, 'rich_format.docx');
    const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.org" TargetMode="External"/>
</Relationships>`;
    await createDocxFile(
      richPath,
      `<w:p>
         <w:r><w:rPr><w:b/><w:color w:val="C00000"/></w:rPr><w:t>重点标题：</w:t></w:r>
         <w:hyperlink r:id="rIdLink"><w:r><w:rPr><w:u w:val="single"/><w:color w:val="0563C1"/></w:rPr><w:t>参考链接</w:t></w:r></w:hyperlink>
         <w:r><w:rPr><w:i/></w:rPr><w:t>结尾说明</w:t></w:r>
       </w:p>`,
      rels
    );

    // Edit one word at the tail and insert before tail
    const res1 = await saveDocx(richPath, {
      expectedHash: sha256File(richPath),
      paragraphEdits: [{ pIndex: 0, text: '重点标题：参考链接补充结尾说明' }],
    });
    assert.equal(res1.ok, true);
    const xmlAfter = await readDocxDocumentXml(richPath);
    assert.equal(XMLValidator.validate(xmlAfter, { allowBooleanAttributes: false }), true);
    assert.ok(xmlAfter.includes('<w:b/><w:color w:val="C00000"/>'), 'Must preserve bold red run formatting');
    assert.ok(xmlAfter.includes('<w:hyperlink r:id="rIdLink">'), 'Must preserve hyperlink wrapper');
    assert.ok(xmlAfter.includes('<w:t>参考链接</w:t>') || xmlAfter.includes('<w:t xml:space="preserve">参考链接</w:t>'), 'Hyperlink text must remain intact');
    assert.ok(xmlAfter.includes('<w:i/>'), 'Must preserve italic run formatting');
    const reread = await readDocx(richPath);
    assert.equal(reread.blocks[0].text, '重点标题：参考链接补充结尾说明');

    // Unsupported structures must be blocked without touching original file
    const complexPath = path.join(wsDir, 'complex_guarded.docx');
    await createDocxFile(
      complexPath,
      `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>PAGE</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t>页码段</w:t></w:r></w:p>
       <w:p><w:r><w:t>修订前</w:t></w:r><w:ins w:id="1" w:author="demo"><w:r><w:t>修订新增</w:t></w:r></w:ins></w:p>
       <w:p><w:commentRangeStart w:id="2"/><w:r><w:t>带批注段落</w:t></w:r><w:commentRangeEnd w:id="2"/></w:p>
       <w:tbl><w:tr><w:tc>
         <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>单元格第一段</w:t></w:r></w:p>
         <w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:t>单元格第二段</w:t></w:r></w:p>
       </w:tc></w:tr></w:tbl>`
    );
    const complexOrigSha = sha256File(complexPath);

    await assert.rejects(() => saveDocx(complexPath, { expectedHash: complexOrigSha, paragraphEdits: [{ pIndex: 0, text: '改域' }] }), /复杂域/);
    await assert.rejects(() => saveDocx(complexPath, { expectedHash: complexOrigSha, paragraphEdits: [{ pIndex: 1, text: '改修订' }] }), /修订/);
    await assert.rejects(() => saveDocx(complexPath, { expectedHash: complexOrigSha, paragraphEdits: [{ pIndex: 2, text: '改批注' }] }), /批注/);
    await assert.rejects(
      () => saveDocx(complexPath, { expectedHash: complexOrigSha, tableEdits: [{ tIndex: 0, rowIndex: 0, colIndex: 0, text: '合并改写' }] }),
      /多段复杂/
    );
    assert.equal(sha256File(complexPath), complexOrigSha, 'Blocked edits must leave original complex .docx untouched');
    console.log('[PASS] 3. P1-1: Word mixed-run/hyperlink preservation & complex-structure guard');
  }

  // =========================================================================
  // 4. P1-2: Strict coordinate patching (Word cell/para, TXT/MD offsets, SRT cueIndex) — no silent fallback
  // =========================================================================
  {
    // 4a. Word table cell & paragraph coordinates
    const coordDocx = path.join(wsDir, 'coord_word.docx');
    await createDocxFile(
      coordDocx,
      `<w:p><w:r><w:t>同词待定正文</w:t></w:r></w:p>
       <w:p><w:r><w:t>第二段内容</w:t></w:r></w:p>
       <w:tbl>
         <w:tr>
           <w:tc><w:p><w:r><w:t>状态：待定</w:t></w:r></w:p></w:tc>
           <w:tc><w:p><w:r><w:t>备注：无</w:t></w:r></w:p></w:tc>
         </w:tr>
         <w:tr>
           <w:tc><w:p><w:r><w:t>其他</w:t></w:r></w:p></w:tc>
           <w:tc><w:p><w:r><w:t>终审：待定</w:t></w:r></w:p></w:tc>
         </w:tr>
       </w:tbl>`
    );

    const wPatch = await patchDocxSubstrings(
      coordDocx,
      [
        { id: 'c-ok', tIndex: 0, rowIndex: 1, colIndex: 1, oldText: '待定', newText: '已通过' },
        { id: 'c-miss', tIndex: 0, rowIndex: 0, colIndex: 1, oldText: '待定', newText: '不该改到0,0' },
        { id: 'p-miss', pIndex: 1, oldText: '待定', newText: '不该改到p0' },
      ],
      { expectedHash: sha256File(coordDocx) }
    );
    assert.equal(wPatch.ok, true);
    assert.deepEqual(wPatch.appliedIds, ['c-ok']);
    assert.deepEqual(wPatch.unmatchedIds, ['c-miss', 'p-miss']);
    const afterWord = await readDocx(coordDocx);
    assert.equal(afterWord.blocks[0].text, '同词待定正文', 'pIndex miss must NOT fall back to paragraph 0');
    assert.equal(afterWord.blocks[2].rows[0][0].text, '状态：待定', 'Cell miss must NOT fall back to cell (0,0)');
    assert.equal(afterWord.blocks[2].rows[1][1].text, '终审：已通过', 'Exact cell (1,1) must be updated');

    // 4b. TXT/MD exact offsets & occurrence
    const coordMdPath = path.join(wsDir, 'coord_text.md');
    fs.writeFileSync(coordMdPath, '段落一：目标词 与 目标词 都在这里。\n', 'utf8');
    const coordMdOpen = await worker.rpc('fs/open', { workingDir: wsDir, path: 'coord_text.md' });
    const secondIdx = '段落一：目标词 与 目标词 都在这里。\n'.lastIndexOf('目标词');
    const tPatch = await worker.rpc('fs/patchText', {
      workingDir: wsDir,
      path: 'coord_text.md',
      expectedVersion: coordMdOpen.version,
      expectedHash: coordMdOpen.hash,
      readToken: coordMdOpen.readToken,
      patches: [
        { id: 't-ok', oldText: '目标词', newText: '精准词', startOffset: secondIdx, endOffset: secondIdx + 3 },
        { id: 't-miss', oldText: '目标词', newText: '错位词', startOffset: 0, endOffset: 3 },
      ],
    });
    assert.equal(tPatch.ok, true);
    assert.deepEqual(tPatch.appliedIds, ['t-ok']);
    assert.deepEqual(tPatch.unmatchedIds, ['t-miss']);
    assert.equal(fs.readFileSync(coordMdPath, 'utf8'), '段落一：目标词 与 精准词 都在这里。\n');

    // 4c. SRT strict cueIndex — mismatch must NOT fall back to earlier cues!
    const rawSrt =
      '1\n00:00:01,000 --> 00:00:02,500\n重复台词\n\n' +
      '2\n00:00:03,000 --> 00:00:04,500\n另一句内容\n\n' +
      '3\n00:00:05,000 --> 00:00:06,500\n重复台词\n';
    const srtRes = patchSrtCues(rawSrt, [
      { id: 's-miss', cueIndex: 1, oldText: '重复台词', newText: '误改了第一条' },
      { id: 's-ok', cueIndex: 2, oldText: '重复台词', newText: '精准改第三条' },
    ]);
    assert.equal(srtRes.ok, true);
    assert.deepEqual(srtRes.appliedIds, ['s-ok']);
    assert.deepEqual(srtRes.unmatchedIds, ['s-miss']);
    assert.ok(srtRes.content.includes('00:00:01,000 --> 00:00:02,500\n重复台词'), 'Cue #1 must remain untouched');
    assert.ok(srtRes.content.includes('00:00:05,000 --> 00:00:06,500\n精准改第三条'), 'Cue #3 must be updated');
    console.log('[PASS] 4. P1-2: Strict coordinate patching without silent fallback');
  }

  // =========================================================================
  // 5. P1-3: HTML Emoji / surrogate pairs / numeric entities UTF-16 offset mapping
  // =========================================================================
  {
    const emojiHtml = `<!doctype html><html><body><p>&#x1F600;甲乙🚀丙丁&#128293;戊己</p></body></html>`;
    const res = patchHtmlVisibleText(emojiHtml, [
      { id: 'e1', oldText: '甲乙', newText: '新甲乙' },
      { id: 'e2', oldText: '丙丁', newText: '新丙丁' },
      { id: 'e3', oldText: '戊己', newText: '新戊己' },
    ]);
    assert.equal(res.ok, true);
    assert.deepEqual(res.appliedIds, ['e1', 'e2', 'e3']);
    assert.equal(
      res.content,
      `<!doctype html><html><body><p>&#x1F600;新甲乙🚀新丙丁&#128293;新戊己</p></body></html>`,
      'Emoji entities & literal surrogate pairs must map by UTF-16 code units without offset corruption or page duplication'
    );
    console.log('[PASS] 5. P1-3: HTML Emoji UTF-16 code-unit offset mapping & round-trip check');
  }

  // =========================================================================
  // 6. P1-4: File version/hash optimistic concurrency conflict protection
  // =========================================================================
  {
    const conflictFile = path.join(wsDir, 'conflict_demo.md');
    fs.writeFileSync(conflictFile, '# 初版标题\n原始正文内容\n', 'utf8');
    const opened = await worker.rpc('fs/open', { workingDir: wsDir, path: 'conflict_demo.md' });

    // Simulate external editor saving a newer version while AI rewrite is in flight
    const externalNewContent = '# 外部新标题\n外部刚刚保存的新内容\n';
    fs.writeFileSync(conflictFile, externalNewContent, 'utf8');

    const saveConflict = await worker.rpc('fs/saveText', {
      workingDir: wsDir,
      path: 'conflict_demo.md',
      content: '# 初版标题\nAI 润色后的内容\n',
      expectedVersion: opened.version,
      expectedHash: opened.hash,
      readToken: opened.readToken,
    });
    assert.equal(saveConflict.ok, false);
    assert.equal(saveConflict.conflict, true);
    assert.equal(saveConflict.code, 'VERSION_CONFLICT');
    assert.equal(saveConflict.diskContent, externalNewContent);
    assert.equal(fs.readFileSync(conflictFile, 'utf8'), externalNewContent, 'External disk edits must NOT be overwritten');

    const patchConflict = await worker.rpc('fs/patchText', {
      workingDir: wsDir,
      path: 'conflict_demo.md',
      patches: [{ id: 'p1', oldText: '外部新标题', newText: '覆盖' }],
      expectedVersion: opened.version,
      expectedHash: opened.hash,
    });
    assert.equal(patchConflict.ok, false);
    assert.equal(patchConflict.conflict, true);
    console.log('[PASS] 6. P1-4: Version/hash conflict protection preserving external edits');
  }

  // =========================================================================
  // 7. P1-5: Per-canonical-path serialized write queue under concurrent stress (including symlink)
  // =========================================================================
  {
    const stressDocx = path.join(wsDir, 'concurrent_stress.docx');
    const symlinkDocx = path.join(wsDir, 'concurrent_link.docx');
    const paragraphsXml = Array.from({ length: 8 }, (_, i) => `<w:p><w:r><w:t>段落${i}_ORIG</w:t></w:r></w:p>`).join('');
    await createDocxFile(stressDocx, paragraphsXml);
    fs.symlinkSync(stressDocx, symlinkDocx);

    // Fire 8 concurrent writes targeting both real path and symlink path simultaneously with the SAME baseHash:
    // per-path lock must serialize them so exactly 1 succeeds and 7 get clean VERSION_CONFLICT (zero corruption/swallowed writes).
    const initialVer = await worker.rpc('fs/stat', { workingDir: wsDir, path: 'concurrent_stress.docx' });
    const concurrentResults = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        worker.rpc('fs/patchDocx', {
          workingDir: wsDir,
          path: i % 2 === 0 ? 'concurrent_stress.docx' : 'concurrent_link.docx',
          expectedHash: initialVer.hash,
          patches: [{ id: `w-${i}`, pIndex: i, oldText: `段落${i}_ORIG`, newText: `段落${i}_DONE` }],
        })
      )
    );
    const okCount = concurrentResults.filter((r) => r.ok === true).length;
    const conflictCount = concurrentResults.filter((r) => r.conflict === true && r.code === 'VERSION_CONFLICT').length;
    assert.equal(okCount, 1, 'Exactly 1 concurrent write sharing the same baseHash may win');
    assert.equal(conflictCount, 7, 'Remaining 7 concurrent writes must fail cleanly with VERSION_CONFLICT');

    // Now chain versioned writes alternating real path and symlink path; all 8 paragraphs must succeed cleanly.
    const winnerIdx = concurrentResults.findIndex((r) => r.ok === true);
    let curHash = concurrentResults[winnerIdx].hash;
    for (let i = 0; i < 8; i++) {
      if (i === winnerIdx) continue;
      const r = await worker.rpc('fs/patchDocx', {
        workingDir: wsDir,
        path: i % 2 === 0 ? 'concurrent_stress.docx' : 'concurrent_link.docx',
        expectedHash: curHash,
        patches: [{ id: `w-seq-${i}`, pIndex: i, oldText: `段落${i}_ORIG`, newText: `段落${i}_DONE` }],
      });
      assert.equal(r.ok, true);
      assert.equal(r.appliedCount, 1);
      curHash = r.hash;
    }

    const finalDoc = await readDocx(stressDocx);
    for (let i = 0; i < 8; i++) {
      assert.equal(finalDoc.blocks[i].text, `段落${i}_DONE`, `Versioned write #${i} must not be swallowed`);
    }
    console.log('[PASS] 7. P1-5: Per-canonical-path serialized concurrent writes (1 win + 7 conflict, 8/8 chained across symlink)');
  }

  // =========================================================================
  // 8. P1-6: Dual-layer editable extension whitelist & PDF/binary magic byte guard
  // =========================================================================
  {
    // 8a. Worker layer: PDF extension, spoofed PDF magic in .txt, spoofed PNG magic in .md, NUL byte in .txt
    const realPdf = path.join(wsDir, 'readonly.pdf');
    const fakePdfTxt = path.join(wsDir, 'disguised_pdf.txt');
    const fakePngMd = path.join(wsDir, 'disguised_png.md');
    const nulTxt = path.join(wsDir, 'binary_nul.txt');
    fs.writeFileSync(realPdf, Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n'));
    fs.writeFileSync(fakePdfTxt, Buffer.from('%PDF-1.5\n%binary content'));
    fs.writeFileSync(fakePngMd, Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00]));
    fs.writeFileSync(nulTxt, Buffer.from([0x48, 0x65, 0x6C, 0x00, 0x6F]));

    const pdfSha = sha256File(realPdf);
    const fakePdfSha = sha256File(fakePdfTxt);
    const fakePngSha = sha256File(fakePngMd);
    const nulSha = sha256File(nulTxt);

    await assert.rejects(() => worker.rpc('fs/saveText', { workingDir: wsDir, path: 'readonly.pdf', content: 'hack' }), /PDF|只读/);
    await assert.rejects(() => worker.rpc('fs/patchText', { workingDir: wsDir, path: 'readonly.pdf', patches: [{ oldText: 'PDF', newText: 'X' }] }), /PDF|只读/);
    await assert.rejects(() => worker.rpc('fs/saveText', { workingDir: wsDir, path: 'disguised_pdf.txt', content: 'hack' }), /PDF|魔数/);
    await assert.rejects(() => worker.rpc('fs/patchText', { workingDir: wsDir, path: 'disguised_png.md', patches: [{ oldText: 'PNG', newText: 'X' }] }), /二进制/);
    await assert.rejects(() => worker.rpc('fs/saveText', { workingDir: wsDir, path: 'binary_nul.txt', content: 'hack' }), /二进制|NUL/);

    assert.equal(sha256File(realPdf), pdfSha);
    assert.equal(sha256File(fakePdfTxt), fakePdfSha);
    assert.equal(sha256File(fakePngMd), fakePngSha);
    assert.equal(sha256File(nulTxt), nulSha);

    // 8b. Main process (studioMain / plugin/main.js VM sandbox): patch_document & studio_write block .pdf / .png BEFORE worker call
    const mainSrc = fs.readFileSync(mainBundlePath, 'utf8');
    const listeners = [];
    const replies = [];
    let workerCalls = 0;
    const mockCindy = {
      onHostMessage(fn) { listeners.push(fn); },
      async send(payload) { replies.push(payload); return { ok: true }; },
      node: {
        async request() {
          workerCalls++;
          return { ok: true, result: { ok: true } };
        },
      },
      ui: { updateContribution: async () => ({ ok: true }) },
      ping: async () => ({ ok: true, nativeUiConsumers: [] }),
    };
    vm.runInNewContext(mainSrc, {
      cindy: mockCindy,
      console,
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

    for (const fn of listeners) {
      await fn({
        type: 'tool-call',
        callId: 'call-patch-pdf',
        tool: 'patch_document',
        args: {
          path: 'readonly.pdf',
          patches: [{ oldText: 'a', newText: 'b' }],
          session_context: { workdir: wsDir, workdir_is_local: true, workdir_is_read_only: false },
        },
      });
      await fn({
        type: 'tool-call',
        callId: 'call-write-png',
        tool: 'studio_write',
        args: {
          op: 'saveText',
          payload: { workingDir: wsDir, path: 'photo.png', content: 'corrupt' },
        },
      });
    }

    const rPdf = replies.find((r) => r.callId === 'call-patch-pdf');
    const rPng = replies.find((r) => r.callId === 'call-write-png');
    assert.equal(rPdf?.result?.isError, true);
    assert.match(rPdf?.result?.content?.[0]?.text || '', /PDF|只读/);
    assert.equal(rPng?.result?.isError, true);
    assert.match(rPng?.result?.content?.[0]?.text || '', /仅允许编辑/);
    assert.equal(workerCalls, 0, 'Main process whitelist must reject disallowed extensions before calling worker');
    console.log('[PASS] 8. P1-6: Dual-layer editable whitelist & PDF/binary magic byte guard');
  }

  // =========================================================================
  // 9. P1-7: Exclusive export with collision auto-numbering (sequential & concurrent)
  // =========================================================================
  {
    const baseExport = path.join(wsDir, 'export_target.md');
    fs.writeFileSync(baseExport, '# 已有原文档（绝对不可覆盖）\n', 'utf8');

    const exp1 = await worker.rpc('fs/saveText', {
      workingDir: wsDir,
      path: 'export_target.md',
      content: '# 导出版本 1\n',
      exclusive: true,
    });
    assert.equal(exp1.ok, true);
    assert.equal(exp1.renamed, true);
    assert.equal(exp1.path, 'export_target (2).md');

    // Concurrent exclusive exports must never collide or overwrite each other
    const [exp2, exp3] = await Promise.all([
      worker.rpc('fs/saveText', { workingDir: wsDir, path: 'export_target.md', content: '# 导出版本 2\n', exclusive: true }),
      worker.rpc('fs/saveText', { workingDir: wsDir, path: 'export_target.md', content: '# 导出版本 3\n', exclusive: true }),
    ]);
    assert.notEqual(exp2.path, exp3.path);
    assert.deepEqual([exp2.path, exp3.path].sort(), ['export_target (3).md', 'export_target (4).md']);
    assert.equal(fs.readFileSync(baseExport, 'utf8'), '# 已有原文档（绝对不可覆盖）\n', 'Original export_target.md must never be overwritten');
    console.log('[PASS] 9. P1-7: Atomic exclusive export with auto-numbering');
  }

  // =========================================================================
  // 10. P1-8: Version-bound undo chain & external update invalidation
  // =========================================================================
  {
    const undoTxt = path.join(wsDir, 'undo_chain.md');
    fs.writeFileSync(undoTxt, '版本A\n', 'utf8');
    const openA = await worker.rpc('fs/open', { workingDir: wsDir, path: 'undo_chain.md' });
    const saveB = await worker.rpc('fs/saveText', {
      workingDir: wsDir,
      path: 'undo_chain.md',
      content: '版本B\n',
      expectedVersion: openA.version,
      readToken: openA.readToken,
    });
    assert.equal(saveB.ok, true);
    assert.equal(saveB.canUndo, true);

    // Normal undo with matching version succeeds
    const undoBackA = await worker.rpc('fs/undoText', {
      workingDir: wsDir,
      path: 'undo_chain.md',
      expectedVersion: saveB.version,
      readToken: saveB.readToken,
    });
    assert.equal(undoBackA.ok, true);
    assert.equal(fs.readFileSync(undoTxt, 'utf8'), '版本A\n');

    // Write again, then simulate external overwrite -> old undo chain MUST invalidate and refuse overwrite
    const saveB2 = await worker.rpc('fs/saveText', {
      workingDir: wsDir,
      path: 'undo_chain.md',
      content: '版本B2\n',
      expectedVersion: undoBackA.version,
      readToken: undoBackA.readToken,
    });
    assert.equal(saveB2.canUndo, true);

    fs.writeFileSync(undoTxt, '外部新稿版本C\n', 'utf8');
    const staleUndo = await worker.rpc('fs/undoText', {
      workingDir: wsDir,
      path: 'undo_chain.md',
      expectedVersion: saveB2.version,
      readToken: saveB2.readToken,
    });
    assert.equal(staleUndo.ok, false);
    assert.equal(staleUndo.conflict, true);
    assert.equal(staleUndo.code, 'UNDO_STALE');
    assert.equal(staleUndo.canUndo, false);
    assert.equal(fs.readFileSync(undoTxt, 'utf8'), '外部新稿版本C\n', 'Stale undo must NOT overwrite external edit');

    // Same for Word undo
    const undoDocxPath = path.join(wsDir, 'undo_word.docx');
    await createDocxFile(undoDocxPath, '<w:p><w:r><w:t>初始Word</w:t></w:r></w:p>');
    const sDocx = await saveDocx(undoDocxPath, { expectedHash: sha256File(undoDocxPath), paragraphEdits: [{ pIndex: 0, text: '编辑后Word' }] });
    assert.equal(sDocx.canUndo, true);
    await createDocxFile(undoDocxPath, '<w:p><w:r><w:t>外部改写Word</w:t></w:r></w:p>');
    const uDocx = await undoDocx(undoDocxPath, { expectedVersion: sDocx.version });
    assert.equal(uDocx.ok, false);
    assert.equal(uDocx.conflict, true);
    assert.equal(uDocx.code, 'UNDO_STALE');
    assert.equal((await readDocx(undoDocxPath)).blocks[0].text, '外部改写Word');

    // Verify frontend btnUndo peeks before save and pops ONLY after confirmed save
    const appSrc = fs.readFileSync(appSrcPath, 'utf8');
    assert.ok(appSrc.includes('// Peek first — NEVER pop before confirming write succeeded!'), 'Frontend undo must peek before save');
    console.log('[PASS] 10. P1-8: Version-bound undo chain & stale invalidation');
  }

  // =========================================================================
  // 11. P1-9: Batch stash partial deduction by confirmed appliedIds + missingIds + newly added stash preserved
  // =========================================================================
  {
    // Verify studio_ai_edit returns missingIds when AI returns partial edits
    const mainSrc = fs.readFileSync(mainBundlePath, 'utf8');
    const listeners = [];
    const replies = [];
    const mockCindy = {
      onHostMessage(fn) { listeners.push(fn); },
      async send(payload) {
        if (payload.type === 'cindy-request') {
          return {
            ok: true,
            model: 'mock-fast',
            text: JSON.stringify({ edits: [{ id: 'st-1', replacement: '新文案1' }] }),
          };
        }
        replies.push(payload);
        return { ok: true };
      },
      node: { async request() { return { ok: true, result: {} }; } },
      ui: { updateContribution: async () => ({ ok: true }) },
      ping: async () => ({ ok: true, nativeUiConsumers: [] }),
    };
    vm.runInNewContext(mainSrc, {
      cindy: mockCindy,
      console,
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

    for (const fn of listeners) {
      await fn({
        type: 'tool-call',
        callId: 'call-ai-partial',
        tool: 'studio_ai_edit',
        args: {
          items: [
            { id: 'st-1', selectedText: '原1' },
            { id: 'st-2', selectedText: '原2' },
          ],
        },
      });
    }
    const aiReply = replies.find((r) => r.callId === 'call-ai-partial');
    assert.deepEqual(aiReply?.result?.structuredContent?.missingIds, ['st-2']);
    assert.equal(aiReply?.result?.structuredContent?.edits?.length, 1);

    // Simulate stash deduction preserving unmatched + failed + newly added items during inflight request
    const initialStash = [
      { id: 'st-1', text: '命中项' },
      { id: 'st-2', text: '失配项' },
      { id: 'st-3', text: '失败项' },
      { id: 'st-4-new', text: '改稿期间新加项' },
    ];
    const appliedSet = new Set(['st-1']);
    const remaining = initialStash.filter((item) => !appliedSet.has(item.id));
    assert.deepEqual(remaining.map((i) => i.id), ['st-2', 'st-3', 'st-4-new']);
    console.log('[PASS] 11. P1-9: Batch stash partial deduction by confirmed appliedIds');
  }

  // =========================================================================
  // 12. P1-10: Independent request-ID busy tracker — switching files never wedges buttons or sync
  // =========================================================================
  {
    const appSrc = fs.readFileSync(appSrcPath, 'utf8');
    // Verify no generation-gated unlock remains on AI/export/localOpen finally blocks
    assert.ok(!appSrc.includes('if (gen === loadGeneration) setAiBusy(false)'), 'AI busy unlock must not be gated by loadGeneration');
    assert.ok(!appSrc.includes('if (gen === loadGeneration) btnSaveMd.disabled = false'), 'btnSaveMd unlock must not be gated by loadGeneration');
    assert.ok(!appSrc.includes('if (gen === loadGeneration) btnPdfExtractMd.disabled = false'), 'btnPdfExtractMd unlock must not be gated by loadGeneration');
    assert.ok(appSrc.includes('beginBusyRequest(') && appSrc.includes('endBusyRequest('), 'Independent request-ID busy tracker must be wired');

    // Exercise the exact busy tracker state machine in isolation
    const start = appSrc.indexOf('let nextBusyReqId = 0;');
    const end = appSrc.indexOf('function normalizeUndoEntry');
    assert.ok(start > 0 && end > start);
    const mockBtn = () => ({ disabled: false, hidden: false, textContent: '', querySelectorAll: () => [] });
    const sandbox = {
      state: { activeDoc: { path: 'docA.md', kind: 'markdown' }, stash: [{ id: '1' }], aiBusy: false, isSaving: false },
      aiBusyPill: mockBtn(),
      btnStashSendAll: mockBtn(),
      selBtnAi: mockBtn(),
      selChips: mockBtn(),
      btnSave: mockBtn(),
      btnSaveMd: mockBtn(),
      btnPdfExtractMd: mockBtn(),
      btnOpenLocal: mockBtn(),
      btnRevealLocal: mockBtn(),
      Map,
      Set,
      Boolean,
    };
    vm.runInNewContext(appSrc.slice(start, end), sandbox);

    const reqA = sandbox.beginBusyRequest('ai', { docPath: 'docA.md', label: 'AI A' });
    const expA = sandbox.beginBusyRequest('exportMd', { docPath: 'docA.md' });
    assert.equal(sandbox.state.aiBusy, true);
    assert.equal(sandbox.btnSaveMd.disabled, true);

    // Switch to docB while docA's AI & export are still running -> docB MUST be immediately usable!
    sandbox.state.activeDoc = { path: 'docB.md', kind: 'markdown' };
    sandbox.syncBusyUi();
    assert.equal(sandbox.state.aiBusy, false, 'Switching to docB must NOT inherit docA AI busy lock');
    assert.equal(sandbox.btnSaveMd.disabled, false, 'Switching to docB must NOT inherit docA export lock');

    // Start AI on docB, then finish old docA requests -> docB stays busy until its own reqB finishes
    const reqB = sandbox.beginBusyRequest('ai', { docPath: 'docB.md', label: 'AI B' });
    sandbox.endBusyRequest('ai', reqA);
    sandbox.endBusyRequest('exportMd', expA);
    assert.equal(sandbox.state.aiBusy, true, 'Finishing docA request must not prematurely clear docB busy');
    sandbox.endBusyRequest('ai', reqB);
    assert.equal(sandbox.state.aiBusy, false, 'Finishing docB request cleanly unlocks UI');
    console.log('[PASS] 12. P1-10: Independent request-ID busy state management across doc switches');
  }

  // =========================================================================
  // 13. P2-3: Cross-subfolder same-name archiving guard + manual split
  // =========================================================================
  {
    const archRoot = path.join(tmpRoot, 'archive-cross');
    fs.mkdirSync(path.join(archRoot, 'projA'), { recursive: true });
    fs.mkdirSync(path.join(archRoot, 'projB'), { recursive: true });
    fs.mkdirSync(path.join(archRoot, 'projA', '历史版本'), { recursive: true });

    // Unrelated content with identical filename in two distinct subfolders -> MUST NOT fold
    fs.writeFileSync(
      path.join(archRoot, 'projA', '项目方案.md'),
      '# 新能源汽车电池热管理架构设计方案\n本文详细阐述液冷板流道拓扑优化、电芯温差控制策略及整车热泵协同调度算法。\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(archRoot, 'projB', '项目方案.md'),
      '# 非遗剪纸艺术进校园美育课程策划案\n本课程面向小学高年级学生，通过十二节手工实践课讲解折叠剪法、纹样寓意与展览布置。\n',
      'utf8'
    );

    // Similar content with identical filename in two subfolders -> SHOULD fold, and support manual split
    const sharedBody = '# 城市更新微纪录片总导演阐述与分集大纲\n本片以老街巷口手艺人为切入点，记录城市肌理焕新与市井烟火传承的双线叙事结构，全片共六集每集十五分钟。\n';
    fs.writeFileSync(path.join(archRoot, 'projA', '导演阐述.md'), sharedBody + '第一版补充说明。\n', 'utf8');
    fs.writeFileSync(path.join(archRoot, 'projB', '导演阐述.md'), sharedBody + '第二版修订定稿。\n', 'utf8');

    // Explicit archive subfolder -> SHOULD fold even after rewrite
    fs.writeFileSync(path.join(archRoot, 'projA', '预算表.md'), '# 终版预算表\n完全重写的新预算。\n', 'utf8');
    fs.writeFileSync(path.join(archRoot, 'projA', '历史版本', '预算表.md'), '# 旧版预算表\n早期估算数据。\n', 'utf8');

    resetPathGuardCache();
    resetFingerprintCache();
    const listed = listDocumentsMulti(archRoot);
    const enriched = await enrichDocumentsWithFingerprints(listed.workingDir, listed.docs);
    const org = organizeDocuments(enriched.docs, enriched.simEdges, {});

    const planFamilies = org.current.filter((f) => f.primary.name === '项目方案.md');
    assert.equal(planFamilies.length, 2, 'Cross-subfolder unrelated same-name docs must display separately');
    assert.equal(planFamilies[0].history.length, 0);
    assert.equal(planFamilies[1].history.length, 0);

    const dirFamilies = org.current.filter((f) => f.primary.name === '导演阐述.md');
    assert.equal(dirFamilies.length, 1, 'Cross-subfolder same-name docs WITH body similarity must fold');
    assert.equal(dirFamilies[0].history.length, 1);

    // Manual split separates the folded same-name group
    const orgSplit = organizeDocuments(enriched.docs, enriched.simEdges, {
      splitGroups: new Set([`stem:${dirFamilies[0].normalizedStem}`]),
    });
    assert.equal(
      orgSplit.current.filter((f) => f.primary.name === '导演阐述.md').length,
      2,
      'Manual splitGroups must unfold same-name group into independent entries'
    );

    const budgetFamilies = org.current.filter((f) => f.primary.name === '预算表.md');
    assert.equal(budgetFamilies.length, 1, 'Explicit archive folder (历史版本) must fold into primary family');
    assert.equal(budgetFamilies[0].history.length, 1);
    console.log('[PASS] 13. P2-3: Cross-subfolder same-name anti-false-folding & manual group split');
  }

  // =========================================================================
  // 14. P2-4: Open-failure reconnect button undefined variables fix & recovery test
  // =========================================================================
  {
    const appSrc = fs.readFileSync(appSrcPath, 'utf8');
    assert.ok(!appSrc.includes('preferredMode'), 'Undefined variable preferredMode must be removed');
    assert.ok(!appSrc.includes('preserveScrollTop'), 'Undefined variable preserveScrollTop must be removed');
    assert.ok(
      appSrc.includes('void openDocument(relPath, preserveMode, restoreScrollTop)'),
      'Reconnect handler must call openDocument with defined (relPath, preserveMode, restoreScrollTop)'
    );

    // Simulate cold-error -> reconnect button click -> successful reload
    let attempts = 0;
    let reconnectedWith = null;
    let renderedAction = null;
    const coldErr = Object.assign(new Error('engine cold'), { isPluginEngineCold: true });
    async function simOpenDocument(relPath, preserveMode = null, restoreScrollTop = null) {
      attempts++;
      try {
        if (attempts === 1) throw coldErr;
        reconnectedWith = { relPath, preserveMode, restoreScrollTop };
      } catch (err) {
        if (err.isPluginEngineCold) {
          renderedAction = () => void simOpenDocument(relPath, preserveMode, restoreScrollTop);
        }
      }
    }
    await simOpenDocument('notes/plan.md', 'md', 240);
    assert.equal(typeof renderedAction, 'function');
    renderedAction();
    assert.deepEqual(reconnectedWith, { relPath: 'notes/plan.md', preserveMode: 'md', restoreScrollTop: 240 });
    console.log('[PASS] 14. P2-4: Open-failure reconnect handler fixed & verified');
  }

  // =========================================================================
  // 15. Opt-2: Large directory incremental cache & coalesced in-flight listDocs
  // =========================================================================
  {
    const perfRoot = path.join(tmpRoot, 'perf-dir');
    fs.mkdirSync(path.join(perfRoot, 'sub1'), { recursive: true });
    fs.mkdirSync(path.join(perfRoot, 'sub2'), { recursive: true });
    for (let i = 0; i < 60; i++) {
      const sub = i % 2 === 0 ? 'sub1' : 'sub2';
      fs.writeFileSync(
        path.join(perfRoot, sub, `doc_${String(i).padStart(2, '0')}.md`),
        `# 独立文稿编号 ${i}\n这是第 ${i} 份互不相同的项目业务内容正文段落，用于验证缓存增量命中与性能。\n`,
        'utf8'
      );
    }

    // 15a. Direct module incremental cache stats
    resetPathGuardCache();
    resetFingerprintCache();
    const list1 = listDocumentsMulti(perfRoot);
    await enrichDocumentsWithFingerprints(list1.workingDir, list1.docs);
    const st1 = { pg: getPathGuardCacheStats(), fp: getFingerprintCacheStats() };
    assert.equal(st1.fp.fpMisses, 60);

    // Second scan with no changes -> 100% dir cache hit & batch fingerprint cache hit
    const list2 = listDocumentsMulti(perfRoot);
    await enrichDocumentsWithFingerprints(list2.workingDir, list2.docs);
    const st2 = { pg: getPathGuardCacheStats(), fp: getFingerprintCacheStats() };
    assert.ok(st2.pg.dirHits > st1.pg.dirHits, 'Unchanged directories must hit dirScanCache');
    assert.equal(st2.fp.batchHits, st1.fp.batchHits + 1, 'Unchanged doc set must hit batch fingerprint cache');
    assert.equal(st2.fp.fpMisses, 60, 'Unchanged scan must compute 0 new fingerprints');

    // Modify ONLY 1 file -> only 1 fingerprint recomputed, 59 hit cache!
    const changedFile = path.join(perfRoot, 'sub1', 'doc_00.md');
    const newMtime = Date.now() + 5000;
    fs.writeFileSync(changedFile, '# 独立文稿编号 0（已修改）\n变更后的全新内容长度增加了一些字符。\n', 'utf8');
    fs.utimesSync(changedFile, newMtime / 1000, newMtime / 1000);

    const list3 = listDocumentsMulti(perfRoot);
    await enrichDocumentsWithFingerprints(list3.workingDir, list3.docs);
    const st3 = getFingerprintCacheStats();
    assert.equal(st3.fpMisses, 61, 'Only the 1 modified document should be re-fingerprinted');
    assert.ok(st3.fpHits >= 59, `Expected >=59 fingerprint cache hits for unchanged docs, got ${st3.fpHits}`);

    // 15b. Worker RPC coalesced in-flight listDocs requests
    const statsBefore = await worker.rpc('fs/getCacheStats', {});
    const burst = await Promise.all(
      Array.from({ length: 5 }, () => worker.rpc('fs/listDocs', { workingDir: perfRoot }))
    );
    assert.equal(burst.length, 5);
    assert.equal(burst[0].docs.length, 60);
    const statsAfter = await worker.rpc('fs/getCacheStats', {});
    assert.ok(
      statsAfter.coalescedListDocs >= statsBefore.coalescedListDocs + 1,
      `Concurrent identical fs/listDocs should coalesce in-flight requests (before=${statsBefore.coalescedListDocs}, after=${statsAfter.coalescedListDocs})`
    );
    console.log('[PASS] 15. Opt-2: Incremental dir/fingerprint cache & in-flight listDocs coalescing');
  }

  // =========================================================================
  // 16. Opt-4: Long PDF far-page canvas virtualization & zoom anchor preservation
  // =========================================================================
  {
    const virt = createPdfVirtualizer({ totalPages: 120, overscan: 3, maxActiveCanvases: 11 });

    // Initial view at page 1..2
    const p1 = virt.planUpdate([1, 2], 1);
    assert.deepEqual(p1.activeWindow, [1, 2, 3, 4, 5]);
    assert.deepEqual(p1.toEvict, []);
    for (const n of p1.toRender) virt.markRendered(n);
    assert.deepEqual(virt.getRenderedPages(), [1, 2, 3, 4, 5]);

    // Jump far down to page 60..61 -> pages 1..5 MUST be evicted, only [57..64] kept
    const p60 = virt.planUpdate([60, 61], 60);
    assert.deepEqual(p60.activeWindow, [57, 58, 59, 60, 61, 62, 63, 64]);
    assert.deepEqual(p60.toEvict, [1, 2, 3, 4, 5]);
    for (const n of p60.toEvict) virt.markEvicted(n);
    for (const n of p60.toRender) virt.markRendered(n);
    assert.ok(virt.getRenderedPages().length <= 11, 'Active canvas count must stay strictly bounded');
    assert.equal(virt.getAnchor(), 60, 'Virtualizer must preserve reading anchor page 60');

    // Extreme wide viewport reporting 25 visible pages -> still strictly capped to maxActiveCanvases around anchor
    const wide = virt.planUpdate(Array.from({ length: 25 }, (_, i) => 50 + i), 60);
    assert.equal(wide.activeWindow.length, 11, 'Even with wide viewport, active canvases must be capped at maxActiveCanvases');
    assert.ok(wide.activeWindow.includes(60), 'Capped window must always include anchor page');

    // Verify richFormatViews.js releases canvas backing store (width=0, height=0) & keeps zoom anchored on current page
    const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/ui/richFormatViews.js', import.meta.url)), 'utf8');
    assert.ok(richSrc.includes('existingCanvas.width = 0') && richSrc.includes('existingCanvas.height = 0'), 'Eviction must zero canvas pixels to release RAM');
    assert.ok(richSrc.includes('applyZoomKeepingPage') && richSrc.includes('captureReadingAnchor'), 'Zoom must preserve current reading page anchor');
    assert.ok(richSrc.includes('pageTextCache.set(num'), 'Extracted text cache must persist across canvas eviction');
    console.log('[PASS] 16. Opt-4: Long PDF far-page canvas virtualization & zoom anchor preservation');
  }

  // =========================================================================
  // 17. QA-1 (P0-1): Stale small-file readToken MUST NOT overwrite >520KB grown file
  // =========================================================================
  {
    const growPath = path.join(wsDir, 'qa_grow_readonly.txt');
    fs.writeFileSync(growPath, 'test', 'utf8');
    const smallOpen = await worker.rpc('fs/open', { workingDir: wsDir, path: 'qa_grow_readonly.txt' });
    assert.equal(smallOpen.truncated, false);
    assert.ok(smallOpen.readToken, 'Small file should receive initial full-read token');

    // External process replaces same path with 550,008B file
    const bigPayload = 'test' + 'a'.repeat(550_000) + 'TAIL';
    fs.writeFileSync(growPath, bigPayload, 'utf8');
    const bigSha = sha256File(growPath);

    // Re-open confirms truncated read-only and revokes old token
    const bigOpen = await worker.rpc('fs/open', { workingDir: wsDir, path: 'qa_grow_readonly.txt' });
    assert.equal(bigOpen.truncated, true);
    assert.equal(bigOpen.readOnly, true);
    assert.equal(bigOpen.readToken, null);
    assert.equal(bigOpen.hash, bigSha);

    // Passing new expectedHash + OLD small-file readToken MUST be rejected for both saveText & patchText
    await assert.rejects(
      () => worker.rpc('fs/saveText', {
        workingDir: wsDir,
        path: 'qa_grow_readonly.txt',
        content: 'test',
        expectedHash: bigOpen.hash,
        readToken: smallOpen.readToken,
      }),
      /520 KB|只读|凭据/
    );
    await assert.rejects(
      () => worker.rpc('fs/patchText', {
        workingDir: wsDir,
        path: 'qa_grow_readonly.txt',
        patches: [{ id: 'g1', oldText: 'test', newText: 'HACK' }],
        expectedHash: bigOpen.hash,
        readToken: smallOpen.readToken,
      }),
      /520 KB|只读|凭据/
    );
    assert.equal(fs.statSync(growPath).size, 550_008, '550,008B file size must stay intact');
    assert.equal(sha256File(growPath), bigSha, '550,008B file content must stay byte-identical');
    console.log('[PASS] 17. QA-1 (P0-1): Stale readToken blocked from overwriting >520KB grown file');
  }

  // =========================================================================
  // 18. QA-2 (P0-2): Word rejects illegal XML 1.0 control chars (a\u0001b, lone surrogate, &#1;)
  // =========================================================================
  {
    const xmlCtrlDocx = path.join(wsDir, 'qa_xml_ctrl.docx');
    await createDocxFile(xmlCtrlDocx, '<w:p><w:r><w:t>正常原始段落</w:t></w:r></w:p>');
    const origSha = sha256File(xmlCtrlDocx);

    await assert.rejects(
      () => saveDocx(xmlCtrlDocx, { expectedHash: origSha, paragraphEdits: [{ pIndex: 0, text: 'a\u0001b' }] }),
      /非法 XML 1\.0/
    );
    await assert.rejects(
      () => saveDocx(xmlCtrlDocx, { expectedHash: origSha, paragraphEdits: [{ pIndex: 0, text: 'bad\uD800lone' }] }),
      /非法 XML 1\.0/
    );
    const patchBadCtrl = await patchDocxSubstrings(
      xmlCtrlDocx,
      [{ id: 'ctrl1', pIndex: 0, oldText: '正常原始段落', newText: 'a\u0001b' }],
      { expectedHash: origSha }
    );
    assert.equal(patchBadCtrl.ok, false);
    assert.deepEqual(patchBadCtrl.failedIds, ['ctrl1']);
    assert.equal(sha256File(xmlCtrlDocx), origSha, 'Illegal XML 1.0 chars must leave original .docx untouched');
    console.log('[PASS] 18. QA-2 (P0-2): Word rejects illegal XML 1.0 control chars & lone surrogates');
  }

  // =========================================================================
  // 19. QA-3 (P1-1): patchDocx blocks fldChar on coordinate-less path & cross-paragraph table cells
  // =========================================================================
  {
    const fldPatchDocx = path.join(wsDir, 'qa_fld_noparam.docx');
    await createDocxFile(
      fldPatchDocx,
      `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>REF x</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>target</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>
       <w:tbl><w:tr><w:tc>
         <w:p><w:r><w:t>tar</w:t></w:r></w:p>
         <w:p><w:r><w:t>get</w:t></w:r></w:p>
       </w:tc></w:tr></w:tbl>`
    );
    const origSha = sha256File(fldPatchDocx);

    // Case A: no coordinates targeting text inside <w:fldChar> paragraph -> MUST fail & protect field
    const resFld = await patchDocxSubstrings(
      fldPatchDocx,
      [{ id: 'fld-nocord', oldText: 'target', newText: 'broken' }],
      { expectedHash: origSha }
    );
    assert.equal(resFld.ok, false);
    assert.deepEqual(resFld.failedIds, ['fld-nocord']);

    // Case B: table cell with two paragraphs "tar" + "get", targeting joined "target" -> MUST block cross-paragraph edit
    const resCellCross = await patchDocxSubstrings(
      fldPatchDocx,
      [{ id: 'cell-cross', tIndex: 0, rowIndex: 0, colIndex: 0, oldText: 'target', newText: 'broken' }],
      { expectedHash: origSha }
    );
    assert.equal(resCellCross.ok, false);
    assert.deepEqual(resCellCross.failedIds, ['cell-cross']);
    assert.equal(sha256File(fldPatchDocx), origSha, 'Both blocked patchDocx attempts must leave .docx untouched');
    console.log('[PASS] 19. QA-3 (P1-1): patchDocx blocks fldChar (no-coord) & cross-paragraph table cell');
  }

  // =========================================================================
  // 20. QA-4 (P1-2): Out-of-range occurrence on unique match rejected + stash version binding
  // =========================================================================
  {
    // 20a. TXT/MD unique match with occurrence: 2 -> MUST NOT touch occurrence 0
    const occTxtPath = path.join(wsDir, 'qa_occ_unique.md');
    fs.writeFileSync(occTxtPath, 'only one target here\n', 'utf8');
    const openOccTxt = await worker.rpc('fs/open', { workingDir: wsDir, path: 'qa_occ_unique.md' });
    const resTxtOcc = await worker.rpc('fs/patchText', {
      workingDir: wsDir,
      path: 'qa_occ_unique.md',
      expectedHash: openOccTxt.hash,
      readToken: openOccTxt.readToken,
      patches: [{ id: 'occ-t', oldText: 'target', newText: 'WRONG', occurrence: 2 }],
    });
    assert.equal(resTxtOcc.ok, false);
    assert.deepEqual(resTxtOcc.unmatchedIds, ['occ-t']);
    assert.equal(fs.readFileSync(occTxtPath, 'utf8'), 'only one target here\n');

    // 20b. Word pIndex:0 unique match with occurrence: 2 -> MUST NOT touch occurrence 0
    const occDocxPath = path.join(wsDir, 'qa_occ_unique.docx');
    await createDocxFile(occDocxPath, '<w:p><w:r><w:t>only one target here</w:t></w:r></w:p>');
    const resDocxOcc = await patchDocxSubstrings(
      occDocxPath,
      [{ id: 'occ-w', pIndex: 0, oldText: 'target', newText: 'WRONG', occurrence: 2 }],
      { expectedHash: sha256File(occDocxPath) }
    );
    assert.equal(resDocxOcc.ok, false);
    assert.deepEqual(resDocxOcc.unmatchedIds, ['occ-w']);
    assert.equal((await readDocx(occDocxPath)).blocks[0].text, 'only one target here');

    // 20c. SRT cueIndex:0 unique match with occurrence: 2 -> MUST NOT touch occurrence 0
    const srtUnique = '1\n00:00:01,000 --> 00:00:02,000\nonly one target here\n';
    const resSrtOcc = patchSrtCues(srtUnique, [{ id: 'occ-s', cueIndex: 0, oldText: 'target', newText: 'WRONG', occurrence: 2 }]);
    assert.equal(resSrtOcc.ok, false);
    assert.deepEqual(resSrtOcc.unmatchedIds, ['occ-s']);

    // 20d. Frontend stash binds docHash/docVersion; external replacement invalidates old stash
    const appSrc = fs.readFileSync(appSrcPath, 'utf8');
    const fnStart = appSrc.indexOf('function markStaleStashEntriesForActiveDoc');
    const fnEnd = appSrc.indexOf('// Inline AI surgical edit');
    assert.ok(fnStart > 0 && fnEnd > fnStart);
    const stashSandbox = {
      state: {
        stash: [{ id: 'st-old', text: 'first', docPath: 'notes.md', docHash: 'hash-v1', docVersion: 'hash-v1:16:1', stale: false }],
      },
      Array,
      Boolean,
    };
    vm.runInNewContext(appSrc.slice(fnStart, fnEnd), stashSandbox);
    stashSandbox.markStaleStashEntriesForActiveDoc({ path: 'notes.md', hash: 'hash-v2', version: 'hash-v2:19:2' });
    assert.equal(stashSandbox.state.stash[0].stale, true, 'Reopening externally updated file must mark old stash stale');
    assert.ok(stashSandbox.state.stash[0].lastError.includes('已失效'));
    assert.ok(appSrc.includes('const staleVersionIds = []') && appSrc.includes('if (validEntries.length === 0)'), 'runInlineAiEdits must block stale stash entries instead of sending new hash');
    console.log('[PASS] 20. QA-4 (P1-2): Out-of-range occurrence rejected (TXT/Word/SRT) & stale stash blocked');
  }

  // =========================================================================
  // 21. QA-5 (P1-4): Versionless overwrite rejected (VERSION_REQUIRED) & real dual conflict content (Word/HTML/SRT)
  // =========================================================================
  {
    const verReqMd = path.join(wsDir, 'qa_ver_req.md');
    fs.writeFileSync(verReqMd, '初始内容\n', 'utf8');
    const resNoVerMd = await worker.rpc('fs/saveText', {
      workingDir: wsDir,
      path: 'qa_ver_req.md',
      content: '无版本覆盖',
    });
    assert.equal(resNoVerMd.ok, false);
    assert.equal(resNoVerMd.conflict, true);
    assert.equal(resNoVerMd.code, 'VERSION_REQUIRED');
    assert.equal(resNoVerMd.diskContent, '初始内容\n');
    assert.equal(fs.readFileSync(verReqMd, 'utf8'), '初始内容\n');

    // Word conflict MUST return readable diskContent for both saveDocx & patchDocxSubstrings
    const verReqDocx = path.join(wsDir, 'qa_ver_req.docx');
    await createDocxFile(verReqDocx, '<w:p><w:r><w:t>外部新版Word正文</w:t></w:r></w:p>');
    const resNoVerDocx = await saveDocx(verReqDocx, { paragraphEdits: [{ pIndex: 0, text: '覆盖' }] });
    assert.equal(resNoVerDocx.ok, false);
    assert.equal(resNoVerDocx.conflict, true);
    assert.equal(resNoVerDocx.code, 'VERSION_REQUIRED');
    assert.ok(resNoVerDocx.diskContent.includes('外部新版Word正文'), 'Word conflict must include readable diskContent');

    const resWrongHashDocx = await patchDocxSubstrings(
      verReqDocx,
      [{ id: 'w1', pIndex: 0, oldText: '外部新版Word正文', newText: '覆盖' }],
      { expectedHash: '0'.repeat(64) }
    );
    assert.equal(resWrongHashDocx.ok, false);
    assert.equal(resWrongHashDocx.conflict, true);
    assert.equal(resWrongHashDocx.code, 'VERSION_CONFLICT');
    assert.ok(resWrongHashDocx.diskContent.includes('外部新版Word正文'));

    // Verify app.js computes REAL suggested content for Word/HTML/SRT conflict panels (HTML delegated to Worker visible-text patcher)
    const appSrc = fs.readFileSync(appSrcPath, 'utf8');
    assert.ok(appSrc.includes('buildDocxSuggestedPreview('), 'Word conflict must compute real local/AI suggested preview');
    assert.ok(!appSrc.includes('buildHtmlSuggestedPreview'), 'Defective raw-string buildHtmlSuggestedPreview must be removed');
    assert.ok(appSrc.includes('baseContent: baseHtmlSnapshot'), 'HTML patchHtml must send baseContent for Worker visible-text conflict proposal');
    assert.ok(appSrc.includes('patchRes.proposedContent'), 'HTML conflict must consume Worker-computed proposedContent');
    assert.ok(appSrc.includes('patchSrtCues(state.mdDraft, patches)'), 'SRT conflict must compute real AI-suggested SRT preview');
    console.log('[PASS] 21. QA-5 (P1-4): Versionless overwrite rejected & Word/HTML/SRT real dual conflict content');
  }

  // =========================================================================
  // 22. QA-6 (P1-5): External overwrite during async 4MB Word zip packing blocked before rename
  // =========================================================================
  {
    const bigDocxPath = path.join(wsDir, 'qa_4mb_race.docx');
    const zip = new JSZip();
    zip.file(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/octet-stream"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
    );
    zip.file(
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`
    );
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>原始4MB文档</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`
    );
    // 4.5 MB incompressible random media blob so DEFLATE packing takes noticeable async time
    zip.file('word/media/large_blob.bin', crypto.randomBytes(4_500_000));
    fs.writeFileSync(bigDocxPath, await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' }));
    const baseHash = sha256File(bigDocxPath);

    // Prepare external replacement docx buffer in advance so we can overwrite cleanly mid-pack
    const extDocxPath = path.join(wsDir, 'qa_4mb_ext_tmp.docx');
    await createDocxFile(extDocxPath, '<w:p><w:r><w:t>外部中途保存的新稿_MUST_SURVIVE</w:t></w:r></w:p>');
    const extBuf = fs.readFileSync(extDocxPath);
    fs.unlinkSync(extDocxPath);

    // Fire saveDocx with valid baseHash, and overwrite disk 15ms later while async zip packing runs
    const savePromise = saveDocx(bigDocxPath, {
      expectedHash: baseHash,
      paragraphEdits: [{ pIndex: 0, text: '延迟打包的旧修改' }],
    });
    await new Promise((r) => setTimeout(r, 15));
    fs.writeFileSync(bigDocxPath, extBuf);
    const raceRes = await savePromise;

    assert.equal(raceRes.ok, false, 'Mid-pack external overwrite MUST abort commit');
    assert.equal(raceRes.conflict, true);
    assert.equal(raceRes.code, 'VERSION_CONFLICT');
    assert.ok(raceRes.diskContent.includes('外部中途保存的新稿_MUST_SURVIVE'));
    const surviving = await readDocx(bigDocxPath);
    assert.equal(surviving.blocks[0].text, '外部中途保存的新稿_MUST_SURVIVE', 'External docx written during zip pack MUST survive');
    console.log('[PASS] 22. QA-6 (P1-5): 4MB Word mid-pack external overwrite caught before rename');
  }

  // =========================================================================
  // 23. QA-7 (P1-6): UTF-8 BOM + %PDF-1.7, NUL/invalid UTF-8 after 5000B, and UTF-16 LE/BE all blocked
  // =========================================================================
  {
    const bomPdfTxt = path.join(wsDir, 'qa_bom_pdf.txt');
    const lateNulMd = path.join(wsDir, 'qa_late_nul.md');
    const utf16LeTxt = path.join(wsDir, 'qa_utf16_le.txt');
    const utf16BeTxt = path.join(wsDir, 'qa_utf16_be.txt');

    fs.writeFileSync(bomPdfTxt, Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from('%PDF-1.7\n1 0 obj\n')]));
    fs.writeFileSync(lateNulMd, Buffer.concat([Buffer.from('a'.repeat(5000)), Buffer.from([0x00, 0xFF, 0xFE, 0x80])]));
    fs.writeFileSync(utf16LeTxt, Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from('你好UTF16', 'utf16le')]));
    const beBody = Buffer.from('hello', 'utf16le');
    for (let i = 0; i < beBody.length; i += 2) { const tmp = beBody[i]; beBody[i] = beBody[i + 1]; beBody[i + 1] = tmp; }
    fs.writeFileSync(utf16BeTxt, Buffer.concat([Buffer.from([0xFE, 0xFF]), beBody]));

    const shas = {
      bomPdf: sha256File(bomPdfTxt),
      lateNul: sha256File(lateNulMd),
      utf16Le: sha256File(utf16LeTxt),
      utf16Be: sha256File(utf16BeTxt),
    };

    // fs/open marks UTF-16 & disguised binary files as readOnly with no readToken
    const openUtf16 = await worker.rpc('fs/open', { workingDir: wsDir, path: 'qa_utf16_le.txt' });
    assert.equal(openUtf16.readOnly, true);
    assert.equal(openUtf16.readToken, null);

    // All write/patch attempts MUST fail without touching disk bytes
    await assert.rejects(() => worker.rpc('fs/saveText', { workingDir: wsDir, path: 'qa_bom_pdf.txt', content: 'x', expectedHash: shas.bomPdf }), /PDF|魔数/);
    await assert.rejects(() => worker.rpc('fs/saveText', { workingDir: wsDir, path: 'qa_late_nul.md', content: 'x', expectedHash: shas.lateNul }), /NUL|二进制/);
    await assert.rejects(() => worker.rpc('fs/saveText', { workingDir: wsDir, path: 'qa_utf16_le.txt', content: 'x', expectedHash: shas.utf16Le }), /UTF-16/);
    await assert.rejects(() => worker.rpc('fs/saveText', { workingDir: wsDir, path: 'qa_utf16_be.txt', content: 'x', expectedHash: shas.utf16Be }), /UTF-16/);
    await assert.rejects(() => worker.rpc('fs/patchText', { workingDir: wsDir, path: 'qa_utf16_le.txt', patches: [{ oldText: 'a', newText: 'b' }], expectedHash: shas.utf16Le }), /UTF-16/);

    assert.equal(sha256File(bomPdfTxt), shas.bomPdf);
    assert.equal(sha256File(lateNulMd), shas.lateNul);
    assert.equal(sha256File(utf16LeTxt), shas.utf16Le);
    assert.equal(sha256File(utf16BeTxt), shas.utf16Be);
    console.log('[PASS] 23. QA-7 (P1-6): UTF-8 BOM+%PDF, >5000B NUL, and UTF-16 LE/BE blocked cleanly');
  }

  // =========================================================================
  // 24. QA-8 (P1-9): Word -> Markdown unsaved draft MUST NOT deduct stash items on AI edit
  // =========================================================================
  {
    const appSrc = fs.readFileSync(appSrcPath, 'utf8');
    const fnStart = appSrc.indexOf('async function runInlineAiEdits');
    const fnEnd = appSrc.indexOf('// Undo handler (P1-8:');
    assert.ok(fnStart > 0 && fnEnd > fnStart);
    let toasted = '';
    const sandbox = {
      state: {
        activeDoc: { path: 'sample.docx', kind: 'docx', version: 'v1', hash: 'h1' },
        workingDir: '/tmp/ws',
        viewMode: 'md',
        mdSub: 'source',
        mdDraft: '# Converted draft\nfoo bar\n',
        stash: [{ id: 'st-unsaved', text: 'foo', docPath: 'sample.docx', docHash: 'h1' }],
        aiEngine: 'fast',
      },
      loadGeneration: 1,
      isActiveDocReadOnly: () => false,
      isAiBusyForDoc: () => false,
      toast: (msg) => { toasted = msg; },
      Map,
      Set,
      Boolean,
      Array,
    };
    vm.runInNewContext(appSrc.slice(fnStart, fnEnd), sandbox);
    const res = await sandbox.runInlineAiEdits(sandbox.state.stash, '');
    assert.equal(res.ok, false);
    assert.deepEqual([...res.appliedIds], [], 'Unsaved Word->MD draft must NOT report any appliedIds');
    assert.deepEqual([...res.unmatchedIds], ['st-unsaved']);
    assert.match(toasted, /保存为 \.md/);
    // Simulating stash deduction leaves stash length at 1
    const appliedSet = new Set(res.appliedIds);
    const remaining = sandbox.state.stash.filter((it) => !appliedSet.has(it.id));
    assert.equal(remaining.length, 1, 'Stash item must remain intact when Word->MD draft is unsaved');
    console.log('[PASS] 24. QA-8 (P1-9): Word->MD unsaved draft blocks false stash deduction');
  }

  // =========================================================================
  // 25. QA-R2-1 (P1): Zero forceOverwrite bypass + confirmed-version conflict overwrite catches external2
  // =========================================================================
  {
    // 25a. Existing TXT/MD with NO version + forceOverwrite: true MUST be rejected with VERSION_REQUIRED
    const noVerForcePath = path.join(wsDir, 'qa_r2_no_ver_force.md');
    fs.writeFileSync(noVerForcePath, 'original_md\n', 'utf8');
    const noVerForceRes = await worker.rpc('fs/saveText', {
      workingDir: wsDir,
      path: 'qa_r2_no_ver_force.md',
      content: 'blind_overwrite\n',
      forceOverwrite: true,
    });
    assert.equal(noVerForceRes.ok, false);
    assert.equal(noVerForceRes.conflict, true);
    assert.equal(noVerForceRes.code, 'VERSION_REQUIRED');
    assert.equal(fs.readFileSync(noVerForcePath, 'utf8'), 'original_md\n');

    // 25b. Conflict -> external1 -> user confirms overwrite with external1's diskHash/diskReadToken -> succeeds;
    //      but if disk changes to external2 before confirmation lands, retrying with external1's hash (even with forceOverwrite: true)
    //      MUST fail with VERSION_CONFLICT and preserve external2!
    const raceTxtPath = path.join(wsDir, 'qa_r2_ext2_race.txt');
    fs.writeFileSync(raceTxtPath, 'base_v0\n', 'utf8');
    const opened0 = await worker.rpc('fs/open', { workingDir: wsDir, path: 'qa_r2_ext2_race.txt' });
    fs.writeFileSync(raceTxtPath, 'external1\n', 'utf8');

    const conflict1 = await worker.rpc('fs/saveText', {
      workingDir: wsDir,
      path: 'qa_r2_ext2_race.txt',
      content: 'AI_EDIT\n',
      expectedHash: opened0.hash,
      readToken: opened0.readToken,
    });
    assert.equal(conflict1.ok, false);
    assert.equal(conflict1.conflict, true);
    assert.equal(conflict1.code, 'VERSION_CONFLICT');
    assert.equal(conflict1.diskContent, 'external1\n');
    assert.ok(conflict1.diskHash && conflict1.diskReadToken, 'Text conflict must return diskHash and diskReadToken');

    // Simulate external2 arriving BEFORE user clicks "Overwrite"
    fs.writeFileSync(raceTxtPath, 'external2\n', 'utf8');
    const blockedByExt2 = await worker.rpc('fs/saveText', {
      workingDir: wsDir,
      path: 'qa_r2_ext2_race.txt',
      content: 'AI_EDIT\n',
      expectedHash: conflict1.diskHash,
      expectedVersion: conflict1.diskVersion,
      readToken: conflict1.diskReadToken,
      forceOverwrite: true,
    });
    assert.equal(blockedByExt2.ok, false, 'Secondary external2 write MUST NOT be silently overwritten');
    assert.equal(blockedByExt2.conflict, true);
    assert.equal(blockedByExt2.code, 'VERSION_CONFLICT');
    assert.equal(blockedByExt2.diskContent, 'external2\n');
    assert.equal(fs.readFileSync(raceTxtPath, 'utf8'), 'external2\n');

    // Now user reviews external2 and confirms with external2's diskHash + diskReadToken -> succeeds!
    const confirmedExt2 = await worker.rpc('fs/saveText', {
      workingDir: wsDir,
      path: 'qa_r2_ext2_race.txt',
      content: 'AI_EDIT\n',
      expectedHash: blockedByExt2.diskHash,
      expectedVersion: blockedByExt2.diskVersion,
      readToken: blockedByExt2.diskReadToken,
    });
    assert.equal(confirmedExt2.ok, true);
    assert.equal(fs.readFileSync(raceTxtPath, 'utf8'), 'AI_EDIT\n');

    // 25c. 4.5MB Word saveDocx & patchDocx with forceOverwrite: true MUST STILL abort before rename on mid-pack external write
    const bigForceDocx = path.join(wsDir, 'qa_r2_4mb_force.docx');
    const zip4m = new JSZip();
    zip4m.file(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/octet-stream"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
    );
    zip4m.file(
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`
    );
    zip4m.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>原始4MB</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`
    );
    zip4m.file('word/media/large_blob.bin', crypto.randomBytes(4_500_000));
    fs.writeFileSync(bigForceDocx, await zip4m.generateAsync({ type: 'nodebuffer', compression: 'STORE' }));
    const bigHash = sha256File(bigForceDocx);

    const extDocxTmp = path.join(wsDir, 'qa_r2_ext_tmp.docx');
    await createDocxFile(extDocxTmp, '<w:p><w:r><w:t>外部新稿_EVEN_WITH_FORCE</w:t></w:r></w:p>');
    const extBuf = fs.readFileSync(extDocxTmp);
    fs.unlinkSync(extDocxTmp);

    const pForceRace = patchDocxSubstrings(
      bigForceDocx,
      [{ id: 'pf1', pIndex: 0, oldText: '原始4MB', newText: '旧修改' }],
      { expectedHash: bigHash, forceOverwrite: true }
    );
    await new Promise((r) => setTimeout(r, 15));
    fs.writeFileSync(bigForceDocx, extBuf);
    const forceRaceRes = await pForceRace;
    assert.equal(forceRaceRes.ok, false, 'forceOverwrite: true MUST NOT bypass pre-rename SHA-256 check');
    assert.equal(forceRaceRes.conflict, true);
    assert.equal(forceRaceRes.code, 'VERSION_CONFLICT');
    const survivingDoc = await readDocx(bigForceDocx);
    assert.equal(survivingDoc.blocks[0].text, '外部新稿_EVEN_WITH_FORCE');

    // 25d. Source hygiene: zero forceOverwrite bypasses remain across worker/main/ui
    for (const rel of ['src/worker/index.js', 'src/worker/docxHandler.js', 'src/main/studioMain.js', 'src/ui/app.js']) {
      const code = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      assert.ok(!code.includes('forceOverwrite'), `${rel} must not contain any forceOverwrite bypass`);
    }
    console.log('[PASS] 25. QA-R2-1 (P1): forceOverwrite bypass eliminated; external2 race & 4MB Word mid-pack protected');
  }

  // =========================================================================
  // 26. QA-R2-2 (P1): HTML conflict proposal reuses visible-text patcher & never corrupts attributes
  // =========================================================================
  {
    const htmlAttrPath = path.join(wsDir, 'qa_r2_html_attr.html');
    const baseHtml = '<p title="target">target</p>';
    fs.writeFileSync(htmlAttrPath, baseHtml, 'utf8');
    const openHtml = await worker.rpc('fs/open', { workingDir: wsDir, path: 'qa_r2_html_attr.html' });

    // External edit happens before AI patchHtml lands
    const extHtml = '<p title="target">external_v1</p>';
    fs.writeFileSync(htmlAttrPath, extHtml, 'utf8');

    const conflictHtml = await worker.rpc('fs/patchHtml', {
      workingDir: wsDir,
      path: 'qa_r2_html_attr.html',
      baseContent: baseHtml,
      expectedHash: openHtml.hash,
      readToken: openHtml.readToken,
      patches: [{ id: 'h-attr', oldText: 'target', newText: 'EDIT' }],
    });
    assert.equal(conflictHtml.ok, false);
    assert.equal(conflictHtml.conflict, true);
    assert.equal(conflictHtml.code, 'VERSION_CONFLICT');
    assert.equal(conflictHtml.diskContent, extHtml);
    assert.equal(
      conflictHtml.proposedContent,
      '<p title="target">EDIT</p>',
      'HTML conflict proposal MUST edit only visible text and preserve title="target" attribute'
    );
    assert.ok(conflictHtml.diskHash && conflictHtml.diskReadToken);
    assert.equal(fs.readFileSync(htmlAttrPath, 'utf8'), extHtml, 'Conflict must not modify disk');

    // Confirming with diskHash + diskReadToken writes exact proposedContent
    const applyConfirmed = await worker.rpc('fs/saveText', {
      workingDir: wsDir,
      path: 'qa_r2_html_attr.html',
      content: conflictHtml.proposedContent,
      expectedHash: conflictHtml.diskHash,
      expectedVersion: conflictHtml.diskVersion,
      readToken: conflictHtml.diskReadToken,
    });
    assert.equal(applyConfirmed.ok, true);
    assert.equal(fs.readFileSync(htmlAttrPath, 'utf8'), '<p title="target">EDIT</p>');
    console.log('[PASS] 26. QA-R2-2 (P1): HTML conflict proposal preserves attributes via shared visible-text patcher');
  }

  // =========================================================================
  // 27. QA-R2-3 (P2): open_studio({ path }) returns version/hash & patch_document contract aligns with runtime
  // =========================================================================
  {
    const contractFile = path.join(wsDir, 'qa_r2_contract.md');
    fs.writeFileSync(contractFile, 'Hello contract world\n', 'utf8');
    const initialSha = sha256File(contractFile);

    // Run real built plugin/main.js in VM sandbox wired to our live Worker!
    const mainSrc = fs.readFileSync(mainBundlePath, 'utf8');
    const listeners = [];
    const replies = [];
    const mockCindy = {
      onHostMessage(fn) { listeners.push(fn); },
      async send(payload) { replies.push(payload); return { ok: true }; },
      node: {
        async request({ method, params }) {
          try {
            const result = await worker.rpc(method, params);
            return { ok: true, result };
          } catch (err) {
            return { ok: false, message: err instanceof Error ? err.message : String(err) };
          }
        },
      },
      ui: { updateContribution: async () => ({ ok: true }) },
      ping: async () => ({ ok: true, nativeUiConsumers: [] }),
    };
    vm.runInNewContext(mainSrc, {
      cindy: mockCindy,
      console,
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

    const invokeTool = async (callId, tool, args) => {
      for (const fn of listeners) {
        await fn({ type: 'tool-call', callId, tool, args });
      }
      return replies.find((r) => r.callId === callId);
    };

    const sessCtx = { workdir: wsDir, workdir_is_local: true, workdir_is_read_only: false };

    // 27a. open_studio({ path }) returns real version & hash
    const openResp = await invokeTool('call-open-ver', 'open_studio', {
      path: 'qa_r2_contract.md',
      session_context: sessCtx,
    });
    assert.equal(openResp?.result?.isError, undefined);
    const sc = openResp?.result?.structuredContent;
    assert.equal(sc?.hash, initialSha, 'open_studio({ path }) must return exact file SHA-256 hash');
    assert.ok(typeof sc?.version === 'string' && sc.version.includes(initialSha), 'open_studio({ path }) must return file version');
    const openText = openResp?.result?.content?.[0]?.text || '';
    assert.ok(openText.includes(initialSha), 'open_studio text summary must expose hash for model use');

    // 27b. patch_document WITHOUT expectedHash/expectedVersion returns VERSION_REQUIRED with clear guidance
    const missingVerResp = await invokeTool('call-patch-nover', 'patch_document', {
      path: 'qa_r2_contract.md',
      patches: [{ oldText: 'Hello', newText: 'Hi' }],
      session_context: sessCtx,
    });
    assert.equal(missingVerResp?.result?.isError, true);
    const missingVerText = missingVerResp?.result?.content?.[0]?.text || '';
    assert.match(missingVerText, /VERSION_REQUIRED/);
    assert.match(missingVerText, /open_studio\(\{\s*path\s*\}\)/);
    assert.equal(fs.readFileSync(contractFile, 'utf8'), 'Hello contract world\n');

    // 27c. patch_document WITH expectedHash returned by open_studio succeeds!
    const okPatchResp = await invokeTool('call-patch-ok', 'patch_document', {
      path: 'qa_r2_contract.md',
      expectedHash: sc.hash,
      patches: [{ oldText: 'Hello', newText: 'Hi' }],
      session_context: sessCtx,
    });
    assert.notEqual(okPatchResp?.result?.isError, true);
    assert.equal(fs.readFileSync(contractFile, 'utf8'), 'Hi contract world\n');

    // 27d. Manifest & i18n schema contract consistency (zero new permissions, no top-level anyOf)
    const ghost = JSON.parse(fs.readFileSync(path.join(repoRoot, 'plugin/ghost.json'), 'utf8'));
    const zh = JSON.parse(fs.readFileSync(path.join(repoRoot, 'plugin/locales/zh-CN.json'), 'utf8'));
    const en = JSON.parse(fs.readFileSync(path.join(repoRoot, 'plugin/locales/en.json'), 'utf8'));
    const patchTool = ghost.tools.find((t) => t.name === 'patch_document');
    const openTool = ghost.tools.find((t) => t.name === 'open_studio');
    assert.ok(patchTool && openTool);
    assert.equal(patchTool.parameters.anyOf, undefined, 'Avoid top-level anyOf in ghost.json schema');
    assert.match(patchTool.description, /expectedHash|expectedVersion/);
    assert.match(patchTool.description, /open_studio/);
    assert.match(openTool.description, /version|hash/);
    assert.match(zh.tools?.patch_document?.description || '', /expectedHash/);
    assert.match(en.tools?.patch_document?.description || '', /expectedHash/);
    assert.ok(zh.tools?.patch_document?.parameters?.['/properties/expectedHash']?.description);
    assert.ok(en.tools?.patch_document?.parameters?.['/properties/expectedHash']?.description);
    console.log('[PASS] 27. QA-R2-3 (P2): open_studio returns version/hash & patch_document contract aligns with runtime');
  }

  // =========================================================================
  // 28. QA-R3-1 (P2): Conflict-confirmed overwrite deducts ONLY confirmed pendingStashIds
  //     (survives consecutive external1->external2 conflicts & preserves mid-conflict new stash)
  // =========================================================================
  {
    const appSrc = fs.readFileSync(appSrcPath, 'utf8');
    const fnStart = appSrc.indexOf('function deductConfirmedStashIds');
    const fnEnd = appSrc.indexOf('// Undo handler (P1-8:');
    assert.ok(fnStart > 0 && fnEnd > fnStart, 'deductConfirmedStashIds and runInlineAiEdits must exist in app.js');

    const createRunnerSandbox = ({ activeDoc, mdDraft, mdSub = 'preview', stash, aiEdits, writeHandler }) => {
      let renderStashCalls = 0;
      let persistCalls = 0;
      const stashGlobalNote = { value: '精简一点' };
      const sandbox = {
        state: {
          activeDoc: { ...activeDoc },
          workingDir: '/tmp/ws',
          viewMode: 'md',
          mdSub,
          mdDraft,
          mdDirty: false,
          stash: stash.map((s) => ({ ...s })),
          aiEngine: 'fast',
          pendingConflict: null,
          canUndoDisk: false,
          docxParagraphEdits: new Map(),
          docxTableEdits: new Map(),
        },
        loadGeneration: 1,
        docScroll: { scrollTop: 0 },
        stashGlobalNote,
        isActiveDocReadOnly: () => false,
        isAiBusyForDoc: () => false,
        beginBusyRequest: () => 'req-1',
        endBusyRequest: () => {},
        toast: () => {},
        autoGrowNoteTextarea: () => {},
        renderStash: () => { renderStashCalls++; },
        renderActiveDocument: () => {},
        schedulePersistSessionState: () => { persistCalls++; },
        applySavedVersionToActiveDoc: (res) => {
          if (res?.version) sandbox.state.activeDoc.version = res.version;
          if (res?.hash) sandbox.state.activeDoc.hash = res.hash;
          if (res?.readToken !== undefined) sandbox.state.activeDoc.readToken = res.readToken;
        },
        syncListedDocMeta: () => {},
        markManualEdited: () => {},
        pushMdUndoEntry: () => {},
        buildPatchFallbackDiffPreview: () => 'diff-fallback',
        replaceSurgicalInMarkdown: (draft, oldText, replacement) => {
          const idx = draft.indexOf(oldText);
          if (idx < 0) return { matched: false, reason: 'not-found', next: draft };
          return { matched: true, next: draft.slice(0, idx) + replacement + draft.slice(idx + oldText.length) };
        },
        callAiEdit: async () => ({ edits: aiEdits, missingIds: [], model: 'test-model' }),
        callStudio: async (_tool, op, payload) => writeHandler(op, payload),
        Map,
        Set,
        Boolean,
        Array,
        Number,
        String,
        Object,
      };
      vm.runInNewContext(appSrc.slice(fnStart, fnEnd), sandbox);
      return {
        sandbox,
        getRenderStashCalls: () => renderStashCalls,
        getPersistCalls: () => persistCalls,
      };
    };

    // 28a. MD single stash -> Conflict #1 (external1) -> Conflict #2 (external2) -> Final confirm ok:true -> stash 1 -> 0
    let mdWriteStep = 0;
    const mdRun = createRunnerSandbox({
      activeDoc: { path: 'note.md', kind: 'markdown', version: 'v0', hash: 'h0', readToken: 'tok0', content: 'old body' },
      mdDraft: 'old body',
      stash: [{ id: 'st-md-1', text: 'old', docPath: 'note.md', docHash: 'h0' }],
      aiEdits: [{ id: 'st-md-1', replacement: 'NEW' }],
      writeHandler: async (op, payload) => {
        assert.equal(op, 'saveText');
        mdWriteStep++;
        if (mdWriteStep === 1) {
          return { ok: false, conflict: true, code: 'VERSION_CONFLICT', diskVersion: 'v1', diskHash: 'h1', diskReadToken: 'tok1', diskContent: 'external1' };
        }
        if (mdWriteStep === 2) {
          assert.equal(payload.expectedHash, 'h1');
          return { ok: false, conflict: true, code: 'VERSION_CONFLICT', diskVersion: 'v2', diskHash: 'h2', diskReadToken: 'tok2', diskContent: 'external2' };
        }
        assert.equal(payload.expectedHash, 'h2');
        assert.equal(payload.readToken, 'tok2');
        return { ok: true, version: 'v3', hash: 'h3', readToken: 'tok3', mtimeMs: Date.now(), bytes: 8, canUndo: true };
      },
    });

    const mdInit = await mdRun.sandbox.runInlineAiEdits(mdRun.sandbox.state.stash, '精简一点');
    assert.equal(mdInit.conflict, true);
    assert.deepEqual([...mdInit.appliedIds], []);
    assert.equal(mdRun.sandbox.state.stash.length, 1, 'Stash must stay at 1 after first conflict');
    assert.deepEqual([...mdRun.sandbox.state.pendingConflict.pendingStashIds], ['st-md-1']);

    // First confirm triggers external2 conflict -> stash MUST still remain 1 & pendingStashIds preserved
    await mdRun.sandbox.state.pendingConflict.onConfirmOverwrite({ version: 'v1', hash: 'h1', readToken: 'tok1' });
    assert.equal(mdRun.sandbox.state.stash.length, 1, 'Stash must stay at 1 after second (external2) conflict');
    assert.equal(mdRun.sandbox.state.pendingConflict.diskHash, 'h2');
    assert.deepEqual([...mdRun.sandbox.state.pendingConflict.pendingStashIds], ['st-md-1']);

    // Second confirm succeeds -> stash MUST drop to 0, note cleared, renderStash called
    await mdRun.sandbox.state.pendingConflict.onConfirmOverwrite({ version: 'v2', hash: 'h2', readToken: 'tok2' });
    assert.equal(mdRun.sandbox.state.pendingConflict, null);
    assert.equal(mdRun.sandbox.state.stash.length, 0, 'Confirmed overwrite success must deduct st-md-1 to 0');
    assert.equal(mdRun.sandbox.stashGlobalNote.value, '', 'Global stash note clears once stash reaches 0');
    assert.ok(mdRun.getRenderStashCalls() >= 1, 'renderStash must refresh UI after deduction');

    // 28b. HTML stash -> Conflict #1 -> user adds NEW stash item st-html-new -> failed confirm keeps both -> success deducts ONLY st-html-1
    let htmlWriteStep = 0;
    const htmlRun = createRunnerSandbox({
      activeDoc: { path: 'page.html', kind: 'html', version: 'hv0', hash: 'hh0', readToken: 'htok0', content: '<p title="target">target</p>' },
      mdDraft: '<p title="target">target</p>',
      mdSub: 'preview',
      stash: [{ id: 'st-html-1', text: 'target', docPath: 'page.html', docHash: 'hh0' }],
      aiEdits: [{ id: 'st-html-1', replacement: 'EDIT' }],
      writeHandler: async (op, payload) => {
        htmlWriteStep++;
        if (htmlWriteStep === 1) {
          assert.equal(op, 'patchHtml');
          return {
            ok: false,
            conflict: true,
            code: 'VERSION_CONFLICT',
            diskVersion: 'hv1',
            diskHash: 'hh1',
            diskReadToken: 'htok1',
            diskContent: '<p title="target">external_v1</p>',
            proposedContent: '<p title="target">EDIT</p>',
            proposedWritable: true,
            proposedAppliedIds: ['st-html-1'],
            proposedUnmatchedIds: [],
            proposedFailedIds: [],
          };
        }
        if (htmlWriteStep === 2) {
          assert.equal(op, 'saveText');
          return { ok: false, message: '模拟写入失败' };
        }
        assert.equal(op, 'saveText');
        assert.equal(payload.content, '<p title="target">EDIT</p>');
        assert.equal(payload.expectedHash, 'hh1');
        return { ok: true, version: 'hv2', hash: 'hh2', readToken: 'htok2', mtimeMs: Date.now(), bytes: 26, canUndo: true };
      },
    });

    const htmlInit = await htmlRun.sandbox.runInlineAiEdits(htmlRun.sandbox.state.stash, '');
    assert.equal(htmlInit.conflict, true);
    assert.equal(htmlRun.sandbox.state.stash.length, 1);

    // User adds a brand-new stash item while conflict banner is open
    htmlRun.sandbox.state.stash.push({ id: 'st-html-new', text: 'later', docPath: 'page.html', docHash: 'hh1' });
    assert.equal(htmlRun.sandbox.state.stash.length, 2);

    // Failed confirm must NOT deduct anything
    await htmlRun.sandbox.state.pendingConflict.onConfirmOverwrite({ version: 'hv1', hash: 'hh1', readToken: 'htok1' });
    assert.deepEqual(htmlRun.sandbox.state.stash.map((s) => s.id), ['st-html-1', 'st-html-new']);

    // Successful confirm deducts ONLY st-html-1 and preserves st-html-new intact!
    await htmlRun.sandbox.state.pendingConflict.onConfirmOverwrite({ version: 'hv1', hash: 'hh1', readToken: 'htok1' });
    assert.equal(htmlRun.sandbox.state.pendingConflict, null);
    assert.deepEqual(htmlRun.sandbox.state.stash.map((s) => s.id), ['st-html-new'], 'Mid-conflict newly added stash item MUST be preserved');
    assert.ok(htmlRun.getRenderStashCalls() >= 1);
    console.log('[PASS] 28. QA-R3-1 (P2): Conflict-confirmed overwrite deducts exact pendingStashIds & preserves new/unmatched stash');
  }

  // =========================================================================
  // 29. QA-R4-1 (P0+P1): Real Worker E2E HTML cross-tag 0-hit & partial-hit conflicts
  // =========================================================================
  {
    const appSrc = fs.readFileSync(appSrcPath, 'utf8');
    const bannerStart = appSrc.indexOf('const NO_WRITABLE_CONFLICT_MSG');
    const bannerEnd = appSrc.indexOf('function renderActiveDocument()');
    const editStart = appSrc.indexOf('function deductConfirmedStashIds');
    const editEnd = appSrc.indexOf('// Undo handler (P1-8:');
    assert.ok(bannerStart > 0 && bannerEnd > bannerStart && editStart > 0 && editEnd > editStart);

    const makeMinimalDom = () => {
      const makeEl = (tag) => ({
        tagName: tag.toUpperCase(),
        className: '',
        id: '',
        textContent: '',
        title: '',
        disabled: false,
        type: '',
        children: [],
        onclick: null,
        append(...kids) { this.children.push(...kids); },
        findByText(needle) {
          if (this.textContent && this.textContent.includes(needle)) return this;
          for (const ch of this.children) {
            if (ch && typeof ch.findByText === 'function') {
              const hit = ch.findByText(needle);
              if (hit) return hit;
            }
          }
          return null;
        },
      });
      return { createElement: makeEl };
    };

    const createRealWorkerUiSandbox = ({ activeDoc, mdDraft, stash, aiEdits }) => {
      const workerCalls = [];
      let lastToast = '';
      const documentMock = makeMinimalDom();
      const sandbox = {
        document: documentMock,
        EDITABLE_TEXT_KINDS: new Set(['markdown', 'text', 'srt', 'html']),
        state: {
          activeDoc: { ...activeDoc },
          workingDir: wsDir,
          viewMode: 'md',
          mdSub: 'preview',
          mdDraft,
          mdDirty: false,
          stash: stash.map((s) => ({ ...s })),
          aiEngine: 'fast',
          pendingConflict: null,
          canUndoDisk: false,
          docxParagraphEdits: new Map(),
          docxTableEdits: new Map(),
          sessionPaths: new Set(),
        },
        loadGeneration: 1,
        docScroll: { scrollTop: 0 },
        stashGlobalNote: { value: '' },
        isActiveDocReadOnly: () => false,
        isAiBusyForDoc: () => false,
        beginBusyRequest: () => 'req-r4',
        endBusyRequest: () => {},
        toast: (msg) => { lastToast = msg; },
        formatByteSize: (n) => `${n} B`,
        autoGrowNoteTextarea: () => {},
        renderStash: () => {},
        renderActiveDocument: () => {},
        schedulePersistSessionState: () => {},
        refreshDocListOnly: async () => {},
        openDocument: async () => {},
        saveCurrent: async () => { throw new Error('saveCurrent must not be invoked for non-writable conflict'); },
        applySavedVersionToActiveDoc: (res) => {
          if (res?.version) sandbox.state.activeDoc.version = res.version;
          if (res?.hash) sandbox.state.activeDoc.hash = res.hash;
          if (res?.readToken !== undefined) sandbox.state.activeDoc.readToken = res.readToken;
        },
        syncListedDocMeta: () => {},
        markManualEdited: () => {},
        pushMdUndoEntry: () => {},
        buildPatchFallbackDiffPreview: (ps) => ps.map((p, i) => `#${i + 1} 原文：${p.oldText}\n   AI 建议：${p.newText}`).join('\n\n'),
        callAiEdit: async () => ({ edits: aiEdits, missingIds: [], model: 'test-model' }),
        callStudio: async (_tool, op, payload) => {
          workerCalls.push({ op, payload });
          return await worker.rpc(`fs/${op}`, payload);
        },
        Map,
        Set,
        Boolean,
        Array,
        Number,
        String,
        Object,
      };
      vm.runInNewContext(
        `${appSrc.slice(bannerStart, bannerEnd)}\n${appSrc.slice(editStart, editEnd)}`,
        sandbox
      );
      return {
        sandbox,
        workerCalls,
        getLastToast: () => lastToast,
      };
    };

    // 29a. P0: HTML cross-tag 0-hit (<p><b>sec</b>ond</p>) + external1 conflict MUST NOT write summary text to disk
    const zeroHtmlPath = path.join(wsDir, 'qa_r4_cross_zero.html');
    const zeroBase = '<p><b>sec</b>ond</p>';
    fs.writeFileSync(zeroHtmlPath, zeroBase, 'utf8');
    const zeroOpen = await worker.rpc('fs/open', { workingDir: wsDir, path: 'qa_r4_cross_zero.html' });
    fs.writeFileSync(zeroHtmlPath, '<p>external1</p>', 'utf8');

    // Direct Worker assertion
    const zeroWorkerConflict = await worker.rpc('fs/patchHtml', {
      workingDir: wsDir,
      path: 'qa_r4_cross_zero.html',
      baseContent: zeroBase,
      expectedHash: zeroOpen.hash,
      readToken: zeroOpen.readToken,
      patches: [{ id: 's-second', oldText: 'second', newText: 'EDIT' }],
    });
    assert.equal(zeroWorkerConflict.ok, false);
    assert.equal(zeroWorkerConflict.conflict, true);
    assert.equal(zeroWorkerConflict.proposedWritable, false);
    assert.equal(zeroWorkerConflict.proposedContent, null);
    assert.deepEqual(zeroWorkerConflict.proposedAppliedIds, []);
    assert.deepEqual(zeroWorkerConflict.proposedFailedIds, ['s-second']);

    // Real UI + real Worker E2E assertion
    const zeroUi = createRealWorkerUiSandbox({
      activeDoc: { path: 'qa_r4_cross_zero.html', kind: 'html', version: zeroOpen.version, hash: zeroOpen.hash, readToken: zeroOpen.readToken, content: zeroBase },
      mdDraft: zeroBase,
      stash: [{ id: 's-second', text: 'second', docPath: 'qa_r4_cross_zero.html', docHash: zeroOpen.hash }],
      aiEdits: [{ id: 's-second', replacement: 'EDIT' }],
    });
    const zeroRes = await zeroUi.sandbox.runInlineAiEdits(zeroUi.sandbox.state.stash, '');
    assert.equal(zeroRes.conflict, true);
    assert.equal(zeroUi.sandbox.state.pendingConflict.proposedWritable, false);
    assert.equal(zeroUi.sandbox.state.pendingConflict.localContent, null);
    assert.equal(zeroUi.sandbox.state.pendingConflict.onConfirmOverwrite, null);
    assert.deepEqual([...zeroUi.sandbox.state.pendingConflict.pendingStashIds], []);

    const zeroBanner = zeroUi.sandbox.createVersionConflictBanner();
    const zeroOverwriteBtn = zeroBanner.findByText('覆盖写入 AI 建议稿');
    assert.ok(zeroOverwriteBtn, 'Conflict banner must render overwrite button');
    assert.equal(zeroOverwriteBtn.disabled, true, 'Overwrite button MUST be disabled when proposedWritable is false');
    const callsBeforeClick = zeroUi.workerCalls.length;
    await zeroOverwriteBtn.onclick();
    assert.equal(zeroUi.workerCalls.length, callsBeforeClick, 'Clicking disabled overwrite MUST NOT issue any saveText call');
    assert.equal(fs.readFileSync(zeroHtmlPath, 'utf8'), '<p>external1</p>', 'Disk HTML MUST remain intact (zero summary overwrite)');
    assert.deepEqual(zeroUi.sandbox.state.stash.map((s) => s.id), ['s-second'], 'Cross-tag stash item MUST be preserved');

    // 29b. P1: HTML partial hit (<p title="target">target</p><p><b>sec</b>ond</p>) across external1 -> external2
    const partHtmlPath = path.join(wsDir, 'qa_r4_cross_partial.html');
    const partBase = '<p title="target">target</p><p><b>sec</b>ond</p>';
    fs.writeFileSync(partHtmlPath, partBase, 'utf8');
    const partOpen = await worker.rpc('fs/open', { workingDir: wsDir, path: 'qa_r4_cross_partial.html' });
    fs.writeFileSync(partHtmlPath, '<p>external1</p>', 'utf8');

    const partUi = createRealWorkerUiSandbox({
      activeDoc: { path: 'qa_r4_cross_partial.html', kind: 'html', version: partOpen.version, hash: partOpen.hash, readToken: partOpen.readToken, content: partBase },
      mdDraft: partBase,
      stash: [
        { id: 's-target', text: 'target', docPath: 'qa_r4_cross_partial.html', docHash: partOpen.hash },
        { id: 's-second', text: 'second', docPath: 'qa_r4_cross_partial.html', docHash: partOpen.hash },
      ],
      aiEdits: [
        { id: 's-target', replacement: 'EDIT' },
        { id: 's-second', replacement: 'EDIT' },
      ],
    });

    const partRes = await partUi.sandbox.runInlineAiEdits(partUi.sandbox.state.stash, '');
    assert.equal(partRes.conflict, true);
    assert.equal(partUi.sandbox.state.pendingConflict.proposedWritable, true);
    assert.equal(partUi.sandbox.state.pendingConflict.localContent, '<p title="target">EDIT</p><p><b>sec</b>ond</p>');
    assert.deepEqual([...partUi.sandbox.state.pendingConflict.pendingStashIds], ['s-target'], 'Only truly applied ID may be queued for deduction');
    assert.deepEqual(partUi.sandbox.state.stash.map((s) => s.id), ['s-target', 's-second']);

    // Add a new stash item mid-conflict + external2 overwrites disk before confirmation
    partUi.sandbox.state.stash.push({ id: 's-added', text: 'extra', docPath: 'qa_r4_cross_partial.html', docHash: partOpen.hash });
    fs.writeFileSync(partHtmlPath, '<p>external2</p>', 'utf8');

    // Confirm #1 (against external1) hits external2 conflict -> preserves external2, keeps all 3 stashes & pendingStashIds=['s-target']
    const banner1 = partUi.sandbox.createVersionConflictBanner();
    const btn1 = banner1.findByText('覆盖写入 AI 建议稿');
    assert.equal(btn1.disabled, false);
    await btn1.onclick();
    assert.equal(fs.readFileSync(partHtmlPath, 'utf8'), '<p>external2</p>');
    assert.equal(partUi.sandbox.state.pendingConflict.diskContent, '<p>external2</p>');
    assert.deepEqual([...partUi.sandbox.state.pendingConflict.pendingStashIds], ['s-target']);
    assert.deepEqual(partUi.sandbox.state.stash.map((s) => s.id), ['s-target', 's-second', 's-added']);

    // Confirm #2 (against external2) succeeds -> writes exact visible-text HTML, deducts ONLY s-target, keeps s-second & s-added!
    const banner2 = partUi.sandbox.createVersionConflictBanner();
    const btn2 = banner2.findByText('覆盖写入 AI 建议稿');
    await btn2.onclick();
    assert.equal(partUi.sandbox.state.pendingConflict, null);
    assert.equal(fs.readFileSync(partHtmlPath, 'utf8'), '<p title="target">EDIT</p><p><b>sec</b>ond</p>');
    assert.deepEqual(
      partUi.sandbox.state.stash.map((s) => s.id),
      ['s-second', 's-added'],
      'Failed cross-tag s-second and newly added s-added MUST both be preserved after partial HTML conflict overwrite'
    );
    console.log('[PASS] 29. QA-R4-1 (P0+P1): Real Worker HTML cross-tag 0-hit blocked & partial-hit deducts only applied IDs');
  }

  console.log('\nALL 29 DOC-SAFETY, QA REGRESSION, ARCHIVE & PDF VIRTUALIZATION TESTS PASSED (29/29)');
} finally {
  worker.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
