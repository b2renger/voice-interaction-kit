// Checks a packaged VIK before it is published: what the app needs at run time must be inside it.
//   node scripts/check-package.mjs              every packaged app under out/ (after npm run package / make)
//   node scripts/check-package.mjs <app dir>    one packaged app: …/resources/app, or …/VIK.app/Contents/Resources/app
//
// 1. QVAC's worker (since QVAC 0.27: qvac/worker/, bundled by its Forge plugin with the native addons it loads, while
//    the addon packages are left out of node_modules) is there, made by the SDK the app runs, with the addons VIK
//    uses (speech recognition, llama.cpp completion and embeddings, voices) for this platform, and bare-sidecar,
//    which starts it. (With QVAC 0.21, a missing addon left the worker unable to start: "models do not download".)
// 2. The Guide's pages (public/guide/pages.json and each page) are there.
// 3. Zonos's in-browser engine (zonos-engine/, built by scripts/build-zonos-engine.mjs) is there.
// 4. The speaker model (Settings → People) and its runtime, onnxruntime-node (an optional dependency) are there.
// 5. The voice detection of Parakeet and TinyASR (models/silero-vad-v6.3.onnx) and TinyASR's WebAssembly builds are there.
// Exits with 1 if anything is missing.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The packaged apps under out/ (Windows and Linux: resources/app; Mac: VIK.app/Contents/Resources/app). */
function packagedApps() {
  const out = join(APP, 'out');
  if (!existsSync(out)) return [];
  const found = [];
  for (const d of readdirSync(out, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name === 'make') continue;
    const base = join(out, d.name);
    for (const c of [join(base, 'resources', 'app'), join(base, 'VIK.app', 'Contents', 'Resources', 'app')]) if (existsSync(join(c, 'package.json'))) found.push(c);
  }
  return found;
}

/** Where Node would find package `name` when required from inside `fromDir` (a package's folder), or null. */
function resolveFrom(fromDir, name, root) {
  let dir = fromDir;
  for (;;) {
    const candidate = join(dir, 'node_modules', ...name.split('/'));
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    if (resolve(dir) === resolve(root)) return null;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

function check(appDir) {
  const problems = [];
  const worker = join(appDir, 'qvac', 'worker');
  let addons = [];
  for (const f of ['index.js', 'index.bundle', 'package.json']) if (!existsSync(join(worker, f))) problems.push(`qvac/worker/${f} is missing (the QVAC Forge plugin did not run?)`);
  const sdk = resolveFrom(appDir, '@qvac/sdk', appDir);
  if (!sdk) problems.push('@qvac/sdk is missing');
  if (sdk && existsSync(join(worker, 'package.json'))) {
    const made = JSON.parse(readFileSync(join(worker, 'package.json'), 'utf8')).qvacSdkVersion;
    const runs = JSON.parse(readFileSync(join(sdk, 'package.json'), 'utf8')).version;
    if (made !== runs) problems.push(`qvac/worker was bundled by @qvac/sdk ${made}, the app runs ${runs}`);
  }
  const found = [];
  const walk = (d) => { for (const e of existsSync(d) ? readdirSync(d, { withFileTypes: true }) : []) { if (e.isDirectory()) walk(join(d, e.name)); else if (/^qvac__.*\.bare$/.test(e.name)) found.push(e.name); } };
  walk(join(worker, 'index.bundle.d'));
  addons = found;
  for (const a of ['asr-ggml', 'llm-llamacpp', 'embed-llamacpp', 'tts-ggml']) if (!found.some((f) => f.startsWith(`qvac__${a}`))) problems.push(`QVAC's ${a} addon is not in qvac/worker (speech recognition, the language model, the decision model or the voices would not load)`);
  if (!resolveFrom(worker, 'bare-sidecar', appDir)) problems.push('bare-sidecar (which starts QVAC\'s worker) cannot be found from qvac/worker');
  for (const f of ['engine.js', 'worker.js', 'codec-worker.js']) if (!existsSync(join(appDir, 'zonos-engine', f))) problems.push(`zonos-engine/${f} is missing (the voice engine "Zonos": npm run zonos:engine before packaging)`);
  if (!existsSync(join(appDir, 'models', 'campplus-voxceleb.onnx'))) problems.push('models/campplus-voxceleb.onnx is missing (recognizing people)');
  if (!resolveFrom(appDir, 'onnxruntime-node', appDir)) problems.push('onnxruntime-node is missing (recognizing people, Smart Turn, the voice detection of Parakeet and TinyASR)');
  if (!resolveFrom(appDir, 'koffi', appDir)) problems.push('koffi is missing (the speech recognition Vosk)');
  if (!existsSync(join(appDir, 'models', 'silero-vad-v6.3.onnx'))) problems.push('models/silero-vad-v6.3.onnx is missing (the voice detection of Parakeet, the default speech recognition, and TinyASR)');
  for (const f of ['tinyasr-relaxed.wasm', 'tinyasr.wasm']) if (!existsSync(join(appDir, 'vendor', 'tinyasr', f))) problems.push(`vendor/tinyasr/${f} is missing (the speech recognition "TinyASR")`);
  const pagesFile = join(appDir, 'public', 'guide', 'pages.json');
  if (!existsSync(pagesFile)) problems.push('public/guide/pages.json is missing');
  else for (const p of JSON.parse(readFileSync(pagesFile, 'utf8'))) if (!existsSync(join(appDir, 'public', 'guide', `${p.id}.md`))) problems.push(`the Guide's page ${p.id}.md is missing`);
  return { addons, problems };
}

const dirs = process.argv[2] ? [resolve(process.argv[2])] : packagedApps();
if (!dirs.length) { console.error('No packaged app found: run npm run package (or make) first, or give the app folder.'); process.exit(1); }
let failed = false;
for (const d of dirs) {
  const { addons, problems } = check(d);
  if (problems.length) {
    failed = true;
    console.error(`✖ ${d}\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  } else console.log(`✔ ${d}: QVAC's worker with ${addons.length} QVAC addons; the Guide is complete`);
}
process.exit(failed ? 1 : 0);
