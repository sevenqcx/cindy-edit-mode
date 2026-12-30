import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const pluginDir = path.join(root, 'plugin');

async function buildMain() {
  const outPath = path.join(pluginDir, 'main.js');
  await esbuild.build({
    entryPoints: [path.join(root, 'src/main/studioMain.js')],
    outfile: outPath,
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    minify: false,
    logLevel: 'info',
  });
  const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(1);
  console.log(`Built ${path.relative(root, outPath)} (${sizeKb} KB)`);
}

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

async function buildMdEngine() {
  const outPath = path.join(pluginDir, 'ui/md-engine.mjs');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(root, 'src/ui/mdEngineEntry.js')],
    outfile: outPath,
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    charset: 'utf8',
    legalComments: 'none',
    minify: true,
    logLevel: 'info',
  });
  const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(1);
  console.log(`Built ${path.relative(root, outPath)} (${sizeKb} KB, lazy-loaded only on Markdown preview)`);
}

async function buildUi() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/ui/app.js')],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    charset: 'utf8',
    legalComments: 'none',
    minify: true,
    external: ['@modelcontextprotocol/ext-apps', '@cindy/ext-apps', './pdf-engine.mjs', './md-engine.mjs'],
    logLevel: 'info',
  });

  // Trim indentation before markup in multiline templates; preserve the line break.
  const jsCode = result.outputFiles[0].text.replace(/\n {4,}(?=<[a-z/])/g, '\n').replace(/<\/script/gi, '<\\/script');
  const rawCss = fs.readFileSync(path.join(root, 'src/ui/styles.css'), 'utf8');
  const cssRes = await esbuild.transform(rawCss, { loader: 'css', charset: 'utf8', legalComments: 'none', minify: true });
  const cssCode = cssRes.code;
  const template = fs.readFileSync(path.join(root, 'src/ui/template.html'), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><');

  const html = template
    .replace('/*__STUDIO_JS__*/', () => jsCode);

  const outPath = path.join(pluginDir, 'ui/studio.html');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(path.join(pluginDir, 'ui/studio.css'), cssCode, 'utf8');
  fs.writeFileSync(outPath, html, 'utf8');
  const sizeKb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  console.log(`Built ${path.relative(root, outPath)} (${sizeKb} KB)`);
}

function verifyManifestContract() {
  const manifestPath = path.join(pluginDir, 'ghost.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.panel) {
    throw new Error('[manifest guard] Legacy top-level "panel" must not be declared; use single mcpApps view.');
  }
  const hostViews = manifest?.mcpApps?.host?.views || [];
  if (hostViews.length !== 1 || hostViews[0]?.id !== 'studio' || hostViews[0]?.scope !== 'global') {
    throw new Error('[manifest guard] ghost.json must declare exactly one global-scoped persistent view with id "studio".');
  }
  if (!Array.isArray(manifest?.subscribe?.topics) || !manifest.subscribe.topics.includes('session')) {
    throw new Error('[manifest guard] ghost.json must subscribe to "session" topic for foreground session following.');
  }
  const views = new Map(hostViews.map((v) => [v.id, v]));
  const contributions = manifest?.mcpApps?.host?.contributions || [];
  if (contributions.length !== 1 || contributions[0]?.id !== 'titlebar-editor' || contributions[0]?.position !== 'window.titlebar') {
    throw new Error('[manifest guard] ghost.json must declare exactly one window.titlebar contribution "titlebar-editor".');
  }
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
  const uiTools = manifest?.mcpApps?.ui?.tools || {};
  for (const toolName of ['flow_overview', 'flow_snapshot', 'flow_worker_detail', 'flow_open_session', 'flow_node_feed', 'flow_sessions', 'flow_team_options', 'flow_save_presets', 'flow_launch_team', 'flow_pick_model', 'flow_interaction_detail', 'flow_interaction_answer']) {
    const vis = uiTools[toolName]?.visibility;
    if (!Array.isArray(vis) || vis.length !== 1 || vis[0] !== 'app') {
      throw new Error(`[manifest guard] Workflow tool "${toolName}" must be app-only (visibility: ["app"]).`);
    }
  }
}

verifyManifestContract();
await buildMain();
await buildWorker();
await buildPdfEngine();
await buildMdEngine();
await buildUi();

async function buildChancery() {
  const dir = path.join(pluginDir, 'ui');
  const source = file => path.join(root, 'src/ui', file);
  fs.copyFileSync(source('chancery.html'), path.join(dir,'chancery.html'));
  // Adapt the shared MCP stylesheet to Cindy's injected scheme, including when
  // the host disagrees with the OS. Do not shadow the host's color-scheme.
  const base = fs.readFileSync(source('styles.css'),'utf8')
    .replace('color-scheme: light dark;', '')
    .replaceAll('@media (prefers-color-scheme: dark) {\n  :root:not([style*="color-scheme: light"])', '@media all {\n  :root[data-scheme="dark"]')
    .replaceAll(':root:not([style*="color-scheme: light"])', ':root[data-scheme="dark"]')
    .replaceAll(':root[style*="color-scheme: dark"]', ':root[data-scheme="dark"]');
  const css = base + '\n' + fs.readFileSync(source('chancery.css'),'utf8');
  const result = await esbuild.transform(css,{loader:'css',minify:true,charset:'utf8'});
  fs.writeFileSync(path.join(dir,'chancery.css'),result.code);
  await esbuild.build({entryPoints:[source('chancery.js')],outfile:path.join(dir,'chancery.js'),
    bundle:true,format:'iife',platform:'browser',target:'es2022',minify:true,charset:'utf8'});
}
await buildChancery();
