// The thread that runs TinyASR (Telegram, Apache-2.0): its WebAssembly build (vendor/tinyasr/), driven through its
// C API (include/tinyasr.h of github.com/dkaraush/tinyasr) as its own demo page's worker does. It runs here, off the
// server's thread: listening costs about half of a processor core while someone speaks.
// Messages in:  {type:'init', wasmDir} · {type:'load', pack, path, vadPath} · {type:'start', id, pack, lang}
//               {type:'push', id, pcm: Float32Array} · {type:'finish', id} · {type:'drop', id}
// Messages out: {type:'ready', build} · {type:'loaded', pack, langs, ms} · {type:'events', id, ev: [...]}
//               {type:'final', id, ev: [...]} · {type:'error', id?, pack?, message}
import { parentPort } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let x = null;
const models = new Map();          // pack → tinyasr_models pointer
const sessions = new Map();        // id → tinyasr_session pointer
const BEAM = 4;                    // the full-context passes of a session (the library's default)

const mem = () => new Uint8Array(x.memory.buffer);
const put = (b) => { const p = x.tinyasr_alloc(b.length); mem().set(b, p); return [p, b.length]; };
const free = ([p, n]) => x.tinyasr_dealloc(p, n);
const str = (p) => { if (!p) return ''; const m = mem(); let e = p; while (m[e]) e++; return new TextDecoder().decode(m.subarray(p, e)); };
const json = (p) => { const s = str(p); return s ? JSON.parse(s) : []; };
function withPcm(a, f) {
  const p = x.tinyasr_alloc(a.length * 4);
  new Float32Array(x.memory.buffer, p, a.length).set(a);
  try { return f(p); } finally { x.tinyasr_dealloc(p, a.length * 4); }
}

/** The build with relaxed SIMD where this runtime has it, else the plain SIMD one (same results). */
function instantiate(wasmDir) {
  const env = { now: () => performance.now() / 1000 };
  for (const build of ['tinyasr-relaxed.wasm', 'tinyasr.wasm']) {
    try { return { ex: new WebAssembly.Instance(new WebAssembly.Module(readFileSync(join(wasmDir, build))), { env }).exports, build }; } catch (e) {
      if (build === 'tinyasr.wasm') throw e;
    }
  }
  return null;
}

function load(pack, path, vadPath) {
  if (models.has(pack)) return models.get(pack);
  const t0 = performance.now();
  const a = put(readFileSync(path)), v = put(readFileSync(vadPath)), err = x.tinyasr_alloc(512);
  mem()[err] = 0;
  const m = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 512);
  free(a); free(v);
  const e = str(err); x.tinyasr_dealloc(err, 512);
  if (!m) throw new Error(e || `cannot load ${path}`);
  models.set(pack, m);
  const langs = [];
  for (let i = 0; i < x.tinyasr_lang_count(m); i++) langs.push(str(x.tinyasr_lang(m, i)));
  return { m, langs, ms: Math.round(performance.now() - t0) };
}

function start(id, pack, lang) {
  const m = models.get(pack);
  if (!m) throw new Error(`TinyASR: the model ${pack} is not loaded`);
  const l = put(new TextEncoder().encode(`${lang}\0`)), err = x.tinyasr_alloc(512);
  mem()[err] = 0;
  const s = x.tinyasr_session_new(m, l[0], x.tinyasr_clock(), BEAM, 0, err, 512);
  const e = str(err);
  free(l); x.tinyasr_dealloc(err, 512);
  if (!s) throw new Error(e || `TinyASR cannot listen in "${lang}"`);
  sessions.set(id, s);
}

function drop(id) {
  const s = sessions.get(id);
  if (s) x.tinyasr_session_free(s);
  sessions.delete(id);
}

parentPort.on('message', (msg) => {
  try {
    if (msg.type === 'init') {
      const r = instantiate(msg.wasmDir);
      x = r.ex;
      parentPort.postMessage({ type: 'ready', build: r.build, version: x.tinyasr_version() });
    } else if (msg.type === 'load') {
      try {
        const r = load(msg.pack, msg.path, msg.vadPath);
        parentPort.postMessage({ type: 'loaded', pack: msg.pack, langs: r.langs || [], ms: r.ms || 0 });
      } catch (e) { parentPort.postMessage({ type: 'error', pack: msg.pack, message: e.message }); }
    } else if (msg.type === 'start') {
      drop(msg.id);
      start(msg.id, msg.pack, msg.lang);
    } else if (msg.type === 'push') {
      const s = sessions.get(msg.id);
      if (!s) return;                                   // dropped meanwhile
      const ev = json(withPcm(msg.pcm, (p) => x.tinyasr_session_push(s, p, msg.pcm.length)));
      if (ev.length) parentPort.postMessage({ type: 'events', id: msg.id, ev });
    } else if (msg.type === 'finish') {
      const s = sessions.get(msg.id);
      const ev = s ? json(x.tinyasr_session_finish(s)) : [];
      drop(msg.id);
      parentPort.postMessage({ type: 'final', id: msg.id, ev });
    } else if (msg.type === 'drop') {
      drop(msg.id);
    }
  } catch (e) {
    if (msg.id !== undefined) drop(msg.id);
    parentPort.postMessage({ type: 'error', id: msg.id, message: e && e.message ? e.message : String(e) });
  }
});
