import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const pluginDir = path.join(root, 'plugin');

async function buildWorker() {
  await esbuild.build({
    entryPoints: [path.join(root, 'src/worker/index.js')],
    outfile: path.join(pluginDir, 'node/worker.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    minify: false,
    logLevel: 'info',
  });
}

async function buildPdfEngine() {
  const outPath = path.join(pluginDir, 'ui/pdf-engine.mjs');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(root, 'src/ui/pdfEngineEntry.js')],
    outfile: outPath,
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    minify: true,
    logLevel: 'info',
  });
  const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(1);
  console.log(`Built ${path.relative(root, outPath)} (${sizeKb} KB, lazy-loaded only on PDF open)`);
}

async function buildUi() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/ui/app.js')],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    minify: true,
    external: ['@modelcontextprotocol/ext-apps', '@cindy/ext-apps', './pdf-engine.mjs'],
    logLevel: 'info',
  });

  const jsCode = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const cssCode = fs.readFileSync(path.join(root, 'src/ui/styles.css'), 'utf8');
  const template = fs.readFileSync(path.join(root, 'src/ui/template.html'), 'utf8');

  const html = template
    .replace('/*__STUDIO_CSS__*/', () => cssCode)
    .replace('/*__STUDIO_JS__*/', () => jsCode);

  const outPath = path.join(pluginDir, 'ui/studio.html');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, html, 'utf8');
  const sizeKb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  console.log(`Built ${path.relative(root, outPath)} (${sizeKb} KB)`);
}

function verifyManifestContract() {
  const manifestPath = path.join(pluginDir, 'ghost.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const views = new Map((manifest?.mcpApps?.host?.views || []).map((v) => [v.id, v]));
  const contributions = manifest?.mcpApps?.host?.contributions || [];
  for (const c of contributions) {
    const view = c?.view ? views.get(c.view) : null;
    if (c?.position === 'window.titlebar' && view?.scope === 'task') {
      if (c.visible !== false) {
        throw new Error(
          `[manifest guard] window.titlebar contribution "${c.id}" targets task-scoped view "${c.view}" and must declare "visible": false to avoid appearing on non-chat pages.`
        );
      }
      if (manifest.launch !== 'resident') {
        throw new Error(
          `[manifest guard] ghost.json must declare "launch": "resident" when dynamically toggling "${c.id}" visibility, otherwise idle eviction hides/stales the button.`
        );
      }
    }
  }
}

verifyManifestContract();
await buildWorker();
await buildPdfEngine();
await buildUi();
