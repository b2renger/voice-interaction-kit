// TinyASR (Telegram, Apache-2.0): speech recognition in ~37 MB per group of languages, through its WebAssembly build
// (vendor/tinyasr/) on a worker thread (tinyasr-worker.mjs). Measured on FLEURS (150 sentences each, a Mac M1, one
// thread): 7.0 % of words wrong in English and 8.5 % in French, where Whisper small makes 7.9 % and 14.5 %.
// docs/OPEN_SOURCE_LANDSCAPE.md has the whole comparison.
//
//   createTinyAsr({config, log}) → {packOf(lang), packs(), file(pack), download(pack, onProgress), load(pack),
//                                    recognizer(pack, lang, onPartial), close()}
//
// A recognizer listens to ONE speech segment (engines/segmenter.mjs cuts them): start(), audio(float32) as it comes
// (the words so far go to onPartial: live captions), then finish() → its final text.
//
// The models: one file per group of languages, downloaded once from Hugging Face (a fixed revision; the SHA-256 of
// the file is checked) into QVAC's models folder, next to the other models: tinyasr-<pack>.tzf.
// config.json models.asr.tinyasr.url can point at another copy of the same .tzf.gz files (a school server).
import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const TINYASR_WASM_DIR = join(APP_DIR, 'vendor', 'tinyasr');
const REVISION = '0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239';     // TelegramMessenger/TinyASR, 2026-12-29
export const TINYASR_URL = `https://huggingface.co/TelegramMessenger/TinyASR/resolve/${REVISION}/models/`;

/** The groups of languages (one model each), with the size and SHA-256 of the file once uncompressed. */
export const TINYASR_PACKS = {
  'en-ru-uk': { langs: ['en', 'ru', 'uk'], size: 38257705, gzSize: 33400935, sha256: '78ab8bfdf294829dcc804ec9403283bb9ce4e69483ea59812c49ea5934b7ee69' },
  'fr-de': { langs: ['fr', 'de'], size: 37013290, gzSize: 32274593, sha256: '18d414e8063fc51930fde88790432d1072043f8a23962c494371471d3cdbb4dc' },
  'en-es-it-pt': { langs: ['en', 'es', 'it', 'pt'], size: 36923569, gzSize: 32201841, sha256: '93d31b5893148bc52012611ad0075fd84d1b51eee5b32bac8fca39fa1c8afdf3' },
};
// English from en-ru-uk: 7.0 % of words wrong on FLEURS, 8.6 % with en-es-it-pt's
const LANG_PACK = { en: 'en-ru-uk', ru: 'en-ru-uk', uk: 'en-ru-uk', fr: 'fr-de', de: 'fr-de', es: 'en-es-it-pt', it: 'en-es-it-pt', pt: 'en-es-it-pt' };
/** The languages of the kit (text.mjs LANGUAGES) TinyASR is downloaded for: "Download all models" fetches these. */
const KIT_PACKS = ['en-ru-uk', 'fr-de', 'en-es-it-pt'];

/** Words of a TinyASR event → text: a word with join:true is written without a space before it. */
export function wordsText(words) {
  let s = '';
  for (const w of words || []) {
    const t = String(w && w.text || '');
    if (!t) continue;
    s += s && !w.join ? ` ${t}` : t;
  }
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Downloads `url` (a .tzf.gz), uncompressed on the way, to `dest`, which must end with `size` bytes and the SHA-256
 * `sha256` (otherwise nothing is kept). Gives up when nothing arrives for stallS seconds.
 */
export async function downloadPack(url, dest, { size, gzSize, sha256 }, onProgress = () => {}, stallS = 90) {
  mkdirSync(dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  const ac = new AbortController();
  let lastAt = Date.now();
  const tick = setInterval(() => { if (Date.now() - lastAt >= stallS * 1000) ac.abort(); }, 1000);
  const hash = createHash('sha256');
  let got = 0; let out = 0; let shown = -1;
  try {
    const res = await fetch(url, { signal: ac.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const total = gzSize || Number(res.headers.get('content-length')) || 0;
    const count = new Transform({
      transform(chunk, _, done) {
        lastAt = Date.now();
        got += chunk.length;
        const progress = total ? Math.min(100, Math.floor((got / total) * 100)) : 0;
        if (progress !== shown) { shown = progress; onProgress({ progress, downloaded: got, total }); }
        done(null, chunk);
      },
    });
    const check = new Transform({ transform(chunk, _, done) { out += chunk.length; hash.update(chunk); done(null, chunk); } });
    await pipeline(res.body, count, createGunzip(), check, createWriteStream(part), { signal: ac.signal });
    if (size && out !== size) throw new Error(`received ${out} bytes instead of ${size}`);
    if (sha256 && hash.digest('hex') !== sha256) throw new Error('the file received is not the right one (its SHA-256 differs)');
    renameSync(part, dest);
    return dest;
  } catch (e) {
    rmSync(part, { force: true });
    if (ac.signal.aborted) throw new Error(`nothing received in ${stallS} s from ${url}`);
    throw e.cause ? new Error(`${e.message}: ${e.cause.message || e.cause.code || e.cause}`) : e;
  } finally {
    clearInterval(tick);
  }
}

/**
 * @param {{modelsDir: () => string, vadPath: string, url?: string, wasmDir?: string, log?: (m: string) => void}} o
 */
export function createTinyAsr({ modelsDir, vadPath, url = TINYASR_URL, wasmDir = TINYASR_WASM_DIR, log = () => {} }) {
  let worker = null;
  let ready = null;
  const loaded = new Map();        // pack → Promise<langs>
  const waiting = new Map();       // session id → {onEvents, onFinal, onError}
  let nextId = 1;
  const base = String(url || TINYASR_URL).replace(/\/*$/, '/');
  const file = (pack) => join(modelsDir(), `tinyasr-${pack}.tzf`);
  const here = (pack) => { try { return statSync(file(pack)).size === TINYASR_PACKS[pack].size; } catch { return false; } };

  function start() {
    if (ready) return ready;
    worker = new Worker(new URL('./tinyasr-worker.mjs', import.meta.url));
    worker.unref();
    const loadWaits = new Map();
    worker.on('message', (m) => {
      if (m.type === 'events' || m.type === 'final' || (m.type === 'error' && m.id !== undefined)) {
        const w = waiting.get(m.id);
        if (!w) return;
        if (m.type === 'events') w.onEvents(m.ev);
        else if (m.type === 'final') { waiting.delete(m.id); w.onFinal(m.ev); } else { waiting.delete(m.id); w.onError(new Error(m.message)); }
      } else if (m.type === 'loaded' || (m.type === 'error' && m.pack)) {
        const w = loadWaits.get(m.pack);
        loadWaits.delete(m.pack);
        if (w) { if (m.type === 'loaded') w.resolve(m); else w.reject(new Error(m.message)); }
      }
    });
    const failAll = (e) => {
      for (const w of waiting.values()) w.onError(e);
      waiting.clear();
      for (const w of loadWaits.values()) w.reject(e);
      loadWaits.clear();
      worker = null; ready = null; loaded.clear();
    };
    worker.on('error', (e) => { log(`✖ TinyASR: ${e.message}`); failAll(e); });
    worker.on('exit', (code) => { if (worker) failAll(new Error(`TinyASR's thread stopped (${code})`)); });
    worker.loadPack = (pack) => new Promise((resolve, reject) => {
      loadWaits.set(pack, { resolve, reject });
      worker.postMessage({ type: 'load', pack, path: file(pack), vadPath });
    });
    ready = new Promise((resolve, reject) => {
      const onMsg = (m) => {
        if (m.type === 'ready') { worker.off('message', onMsg); log(`▸ TinyASR: ${m.build} (library version ${m.version})`); resolve(worker); }
        if (m.type === 'error' && m.id === undefined && !m.pack) { worker.off('message', onMsg); reject(new Error(m.message)); }
      };
      worker.on('message', onMsg);
      worker.once('error', reject);
      worker.postMessage({ type: 'init', wasmDir });
    });
    ready.catch(() => {});
    return ready;
  }

  return {
    /** The group of languages that has `lang`, or null. */
    packOf: (lang) => LANG_PACK[String(lang || '').toLowerCase()] || null,
    /** What "Download all models" fetches: every language of the kit. */
    packs: () => KIT_PACKS.map((pack) => ({ pack, size: TINYASR_PACKS[pack].size, url: `${base}${pack}.tzf.gz`, file: here(pack) ? file(pack) : null })),
    file: (pack) => (here(pack) ? file(pack) : null),
    async download(pack, onProgress, stallS) {
      if (here(pack)) return file(pack);
      const t0 = Date.now();
      const f = await downloadPack(`${base}${pack}.tzf.gz`, file(pack), TINYASR_PACKS[pack], onProgress, stallS);
      log(`▸ TinyASR (${pack}): downloaded (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
      return f;
    },
    /** Loads a group of languages on the thread (once): its language codes. */
    load(pack) {
      if (!loaded.has(pack)) {
        const p = start().then((w) => w.loadPack(pack)).then((m) => { log(`▸ TinyASR (${pack}): ready (${m.ms} ms; ${m.langs.join(', ')})`); return m.langs; });
        p.catch(() => loaded.delete(pack));
        loaded.set(pack, p);
      }
      return loaded.get(pack);
    },
    recognizer(pack, lang, onPartial = () => {}) {
      const id = nextId++;
      let committed = [];
      let started = false;
      let finished = null;
      let failed = null;
      const take = (ev) => {
        let partial = null;
        for (const e of ev) {
          if (e.type === 'commit') committed.push(...(e.words || []));
          else if (e.type === 'replace') committed = [...(e.words || [])];
          else if (e.type === 'partial') partial = [...(e.open || []), ...(e.tail || [])];
        }
        const live = wordsText([...committed, ...(partial || [])]);
        if (live) onPartial(live);
      };
      return {
        start() {
          if (started || !worker) return;
          started = true;
          waiting.set(id, { onEvents: take, onFinal: () => {}, onError: (e) => { failed = e; } });
          worker.postMessage({ type: 'start', id, pack, lang });
        },
        audio(pcm) {
          if (!started || finished || !worker) return;
          const copy = Float32Array.from(pcm);
          worker.postMessage({ type: 'push', id, pcm: copy }, [copy.buffer]);
        },
        finish() {
          if (finished) return finished;
          finished = new Promise((resolve, reject) => {
            if (!started || !worker) { resolve(''); return; }
            if (failed) { reject(failed); return; }
            waiting.set(id, {
              onEvents: take,
              onFinal: (ev) => { take(ev); resolve(wordsText(committed)); },
              onError: reject,
            });
            worker.postMessage({ type: 'finish', id });
          });
          return finished;
        },
        close() {
          if (!started || finished) return;
          finished = Promise.resolve('');
          waiting.delete(id);
          if (worker) worker.postMessage({ type: 'drop', id });
        },
      };
    },
    async close() {
      const w = worker;
      worker = null; ready = null; loaded.clear();
      for (const x of waiting.values()) x.onError(new Error('closed'));
      waiting.clear();
      if (w) await w.terminate();
    },
  };
}

