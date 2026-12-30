// QVAC engine: speech recognition, language model (llama.cpp) and voice (Supertonic or Chatterbox), all local,
// through the @qvac/sdk SDK (tested against version 0.21 of its source code).
//
// Speech recognition (config.json models.asr, setting localAsr), three kinds, by the model's name:
//   PARAKEET_…  Parakeet TDT (NVIDIA, CC BY 4.0) through QVAC: the default. Its stream in QVAC 0.21 gives text only (no
//               voice detection, no end of turn after a silence), so VIK detects the voice itself (Silero VAD,
//               engines/vad.mjs), cuts the speech into segments and has QVAC transcribe each one (engines/segmented-asr.mjs).
//   TINYASR     TinyASR (Telegram, Apache-2.0), not QVAC: its WebAssembly build on a thread (engines/tinyasr.mjs), one
//               ~37 MB model per group of languages, the same segments, and the words shown as they are spoken.
//   WHISPER_…   Whisper through QVAC, whose stream has its own voice detection (Silero, VAD_SILERO_5_1_2) and end of turn.
// When Parakeet or TinyASR cannot listen (no voice detection without onnxruntime-node, a model that cannot be
// downloaded), Whisper (models.asr.fallback) listens instead, and the log says why.
//
// Interface shared by the engines (see engines/mock.mjs):
//   prepare(settings, onProgress)                      loads / reloads the models for these settings
//   models(), install(onProgress)                      (QVAC only) the models on this computer; downloads the missing ones
//   choices()                                          the models offered for listening and thinking (config "choices")
//   openAsr(opts, {onVad, onText, onPartial, onEndOfTurn, onError}) → {write(pcmS16le16k), close()}
//   generate({system, history, temperature, onDelta})   → {done: Promise<{text, firstTokenMs}>, cancel()}
//   speak({voice, speed, language, engine}) → {write(phrase), end(), cancel(), frames: AsyncIterable}
//
// The local voice engines (setting localVoiceEngine), from QVAC 0.21's text-to-speech docs and schemas:
//   supertonic  fast, 10 preset voices (F1–F5, M1–M5), 31 languages; voice, speed and language at load time.
//   chatterbox  multilingual (not ja/zh here: they need extra tokenizer assets); a T3 model + an S3Gen companion,
//               optional voice cloning from a WAV (an agent's recorded voice, or referenceAudio in config.json). 24 kHz. Every output carries
//               Resemble's Perth watermark.
// A fourth voice, Zonos (a voice designed with sliders), does not go through QVAC: engines/zonos.mjs wraps this
// engine and speaks through a Zonos server. Here 'zonos' is an unknown voice engine, so Supertonic is prepared:
// it is the voice that takes over when no Zonos server answers.
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import { isAbsolute, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWriteStream, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AsyncQueue, clamp, num } from '../util.mjs';
import { modelMatcher } from '../agent/matcher.mjs';
import { createSileroVad } from './vad.mjs';
import { openSegmentedAsr } from './segmented-asr.mjs';
import { createTinyAsr } from './tinyasr.mjs';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// QVAC's download folder: <home>/.qvac/models. Its worker takes that home from SNAP_USER_COMMON when it is set,
// which VIK does for a VIK folder chosen in Settings (app/electron/folder.cjs); otherwise the user's home folder.
const modelsDir = () => join(process.env.SNAP_USER_COMMON || homedir(), '.qvac', 'models');

/** The kind of a speech recognition model, from its name: 'parakeet', 'tinyasr' or 'whisper'. */
export function asrKind(src) {
  const n = String(src || '');
  return /^PARAKEET_/i.test(n) ? 'parakeet' : /^TINYASR/i.test(n) ? 'tinyasr' : 'whisper';
}
const ASR_NAMES = { parakeet: 'Parakeet', tinyasr: 'TinyASR', whisper: 'Whisper' };

/**
 * A catalogue model already on this computer: its path, or null. QVAC names a download "<hash>_<file name>",
 * the hash depending on where it came from (peer-to-peer or Hugging Face), so any copy of the right size will do,
 * and so will the bare file name (a file downloaded by hand from the mirror and put in the folder).
 * Loading from that path never touches the network: QVAC otherwise checks a Hugging Face file online at every
 * launch, and refuses a cached Whisper or Silero file (not GGUF) when it is offline.
 */
const fileOf = (c) => String(c.registryPath || '').split('/').pop();
function cachedFile(c) {
  const name = fileOf(c);
  if (!name || !c.expectedSize) return null;
  const dir = modelsDir();
  try {
    for (const f of readdirSync(dir)) {
      if ((f === name || f.endsWith(`_${name}`)) && statSync(join(dir, f)).size === c.expectedSize) return join(dir, f);
    }
  } catch { /* nothing downloaded yet */ }
  // a model QVAC downloads as a set of files keeps its name in a folder of its own: sets/<hash>/<file name>
  // (Parakeet, with the Core ML encoder QVAC adds on a Mac: loaded from this path, it finds the encoder beside it)
  try {
    for (const d of readdirSync(join(dir, 'sets'))) {
      const f = join(dir, 'sets', d, name);
      try { if (statSync(f).size === c.expectedSize) return f; } catch { /* not in this set */ }
    }
  } catch { /* no set */ }
  return null;
}

/**
 * Downloads catalogue model `c` over HTTPS from `url` (the mirror, config "modelMirror") into QVAC's models
 * folder as "mirror_<file name>", where cachedFile() finds it. The file must have the catalogue's size and
 * SHA-256, or it is deleted. Gives up when nothing arrives for stallS seconds. Returns its path.
 */
export async function downloadFromMirror(c, url, onProgress = () => {}, stallS = 90) {
  mkdirSync(modelsDir(), { recursive: true });
  const dest = join(modelsDir(), `mirror_${fileOf(c)}`);
  const part = `${dest}.part`;
  const ac = new AbortController();
  let lastAt = Date.now();
  const tick = setInterval(() => { if (Date.now() - lastAt >= stallS * 1000) ac.abort(); }, 1000);
  const hash = createHash('sha256');
  let got = 0;
  let shown = -1;
  try {
    const res = await fetch(url, { signal: ac.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const total = c.expectedSize || Number(res.headers.get('content-length')) || 0;
    const count = new Transform({
      transform(chunk, _, done) {
        lastAt = Date.now();
        got += chunk.length;
        hash.update(chunk);
        const progress = total ? Math.floor((got / total) * 100) : 0;
        if (progress !== shown) { shown = progress; onProgress({ progress, downloaded: got, total }); }
        done(null, chunk);
      },
    });
    await pipeline(res.body, count, createWriteStream(part), { signal: ac.signal });
    if (c.expectedSize && got !== c.expectedSize) throw new Error(`received ${got} bytes instead of ${c.expectedSize}`);
    if (c.sha256Checksum && hash.digest('hex') !== c.sha256Checksum) throw new Error('the file received is not the right one (its SHA-256 differs from the catalogue\'s)');
    renameSync(part, dest);
    return dest;
  } catch (e) {
    rmSync(part, { force: true });
    if (ac.signal.aborted) throw new Error(`nothing received in ${stallS} s from ${url}`);
    throw e.cause ? new Error(`${e.message}: ${e.cause.message || e.cause.code || e.cause}`) : e;   // "fetch failed: getaddrinfo ENOTFOUND…"
  } finally {
    clearInterval(tick);
  }
}
/**
 * Windows: QVAC starts its worker (bare.exe, a console program) with stdin and stdout inherited and no
 * windowsHide. Opened from the Start menu, the app has no console, so Windows opened one for the worker: an
 * empty terminal window that stopped the models when closed. Here the worker gets no window: windowsHide, and
 * no inherited handle (Windows only skips the console when none is inherited). Its stdout is relayed to ours,
 * so `npm start` still shows it. Applied once; any other program starts as before.
 */
export function hideWorkerConsole(cp = childProcess, platform = process.platform) {
  if (platform !== 'win32' || cp.spawn.vikHidesWorker) return;
  const spawn = cp.spawn;
  const hidden = function (file, args, opts) {
    if (!/(^|[\\/])bare\.exe$/i.test(String(file)) || !Array.isArray(args) || !opts || typeof opts !== 'object') return spawn.apply(this, arguments);
    const err = Array.isArray(opts.stdio) && opts.stdio[2] !== undefined ? opts.stdio[2] : 'pipe';
    const child = spawn.call(this, file, args, { ...opts, windowsHide: true, stdio: ['ignore', 'pipe', err] });
    if (child && child.stdout) child.stdout.on('data', (d) => { try { process.stdout.write(d); } catch { /* no console */ } });
    return child;
  };
  hidden.vikHidesWorker = true;
  cp.spawn = hidden;
}

// (Parler was one until 3.8.0: English only, and poor in French. An agent still set to it speaks with Supertonic.)
export const VOICE_ENGINES = ['supertonic', 'chatterbox'];
const SUPERTONIC_VOICES = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'];
// Chatterbox multilingual languages, minus ja and zh (they need mecabDictSrc / cangjieTsvSrc)
const CHATTERBOX_LANGUAGES = ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'tr', 'sv', 'da', 'fi', 'no', 'el', 'ms', 'sw', 'ar', 'ko', 'he', 'ru', 'hi'];
const NATIVE_RATE = { supertonic: 44100, chatterbox: 24000 };
export function voiceEngineOf(s) { return VOICE_ENGINES.includes(s && s.localVoiceEngine) ? s.localVoiceEngine : 'supertonic'; }
/**
 * Chatterbox (o: its section of config.json) uses the graphics card on a Mac only, unless its own useGpu says
 * otherwise. On Windows with QVAC 0.21, Chatterbox next to the other models filled a 4 GB card and crashed QVAC's
 * worker, every model with it (checked on an RTX 3050 Ti; alone, it ran).
 */
export function bigVoiceOnGpu(o, tts, platform = process.platform) {
  return o.useGpu == null ? platform === 'darwin' && tts.useGpu !== false : o.useGpu !== false;
}

export async function createQvacEngine(config, log) {
  // QVAC gives its worker process 30 s to start. A cold start (first launch after a restart, the antivirus
  // scanning ~200 MB of native libraries, the GPU driver waking up) can take longer; a warm one takes 3–5 s.
  process.env.QVAC_RPC_INIT_TIMEOUT_MS ||= '180000';
  hideWorkerConsole();
  let sdk;
  try {
    // QVAC_SDK lets the tests plug in a fake SDK (tests/fake-qvac-sdk.mjs).
    sdk = await import(process.env.QVAC_SDK || '@qvac/sdk');
  } catch (e) {
    throw new Error(`The QVAC SDK is not installed: run "npm install" in the app folder. (${e.message})`);
  }
  const M = config.models;
  const st = {
    asr: null, asrKey: '', asrSrc: String(M.asr.src), asrKind: asrKind(M.asr.src), asrFallback: false, asrJobs: Promise.resolve(),
    vad: null, tiny: null, tinyPack: '', asrLang: 'en',
    llm: null, llmKey: '', llmSrc: String(M.llm.src),
    tts: null, ttsKey: '', ttsRate: 44100, ttsEngine: 'supertonic', ttsSrc: String(M.tts.src),
    asrClosing: null, asrDrainedAt: 0,
    embed: null, embedTried: false, matcher: null,   // the decision model (EmbeddingGemma), loaded once
  };
  /**
   * The model a setting asks for (localAsr, localLlm), if config.json offers it in "choices"; otherwise the
   * config's own. A persona file (shared between students) can thus only pick a model the config offers.
   */
  const pick = (wanted, m) => (wanted && (m.choices || []).some((c) => c && c.src === wanted) ? String(wanted) : String(m.src));
  /** What the window offers: the config's model first if "choices" lacks it, then each choice. */
  function offer(m) {
    const list = (m.choices || []).filter((c) => c && c.src);
    if (!list.some((c) => c.src === String(m.src))) list.unshift({ src: String(m.src), label: String(m.src) });
    return list.map((c) => {
      if (asrKind(c.src) === 'tinyasr') {
        // every language of the kit, one model per group: here when all are
        const packs = tiny().packs();
        return { src: c.src, label: String(c.label || c.src), default: c.src === String(m.src), size: packs.filter((x) => !x.file).reduce((n, x) => n + x.size, 0) || packs.reduce((n, x) => n + x.size, 0), here: packs.every((x) => x.file), p2pOnly: false };
      }
      const e = sdk[c.src] && sdk[c.src].src ? sdk[c.src] : null;
      // here: null for a path or a URL from config.json (not in the catalogue: unknown)
      return { src: c.src, label: String(c.label || c.src), default: c.src === String(m.src), size: e ? e.expectedSize || 0 : 0, here: e ? !!cachedFile(e) : null, p2pOnly: e ? p2pOnly(e) : false };
    });
  }
  // QVAC releases a recognition stream a little AFTER it has drained: leave it that time before
  // opening another one or unloading the model.
  const ASR_RELEASE_MS = 300;
  // Both read at once, before any wait: a Whisper stream sets st.asrClosing to its own close right after asking.
  const asrReleased = async () => {
    const closing = st.asrClosing;
    await st.asrJobs;                                  // a Parakeet transcription still running
    if (closing) await closing;
    const wait = st.asrDrainedAt ? ASR_RELEASE_MS - (Date.now() - st.asrDrainedAt) : 0;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  };

  /** A catalogue entry's Hugging Face address, or null. Some catalogue paths point at the web page (/blob/), not the file. */
  const hfUrl = (c) => (c.registrySource === 'hf' && c.registryPath ? `https://huggingface.co/${c.registryPath.replace('/blob/', '/resolve/')}` : null);
  /** The mirror's address for a model QVAC serves only peer-to-peer (config "modelMirror"; none if "download": "p2p"). */
  const mirrorUrl = (c) => (config.modelMirror && config.download !== 'p2p' && !hfUrl(c) && fileOf(c) ? `${String(config.modelMirror).replace(/\/*$/, '/')}${fileOf(c)}` : null);
  /** Only QVAC's peer-to-peer network has it (no Hugging Face source, no mirror): some networks block it. */
  const p2pOnly = (c) => !hfUrl(c) && !mirrorUrl(c);
  /**
   * A model that is not on this computer and comes from the mirror: downloaded before QVAC is asked for it.
   * If the mirror fails, QVAC's peer-to-peer network is tried as before.
   */
  async function viaMirror(name, stage, onProgress) {
    const c = sdk[name];
    const url = c && c.src && !cachedFile(c) && mirrorUrl(c);
    if (!url) return;
    const t0 = Date.now();
    try {
      await downloadFromMirror(c, url, (p) => { if (onProgress) onProgress({ stage, ...p }); });
      log(`▸ ${stage}: downloaded from the mirror (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    } catch (e) {
      log(`✖ ${stage}: the mirror (${url}): ${e.message}. Trying QVAC's peer-to-peer network.`);
    }
  }

  /** Silero VAD for Parakeet and TinyASR: created once, its runtime loaded the first time it is asked. */
  function vad() {
    if (!st.vad) st.vad = createSileroVad({ modelPath: localPath(M.asr.vadModel || 'models/silero-vad-v6.3.onnx'), log });
    return st.vad;
  }
  /** TinyASR: its models in QVAC's models folder, its thread started when a model first loads. */
  function tiny() {
    if (!st.tiny) st.tiny = createTinyAsr({ modelsDir, vadPath: localPath(M.asr.vadModel || 'models/silero-vad-v6.3.onnx'), url: (M.asr.tinyasr || {}).url, log });
    return st.tiny;
  }

  /** A model source: a name from the QVAC catalogue (e.g. WHISPER_SMALL_Q8_0), a local path or a URL. */
  function source(name, modelType) {
    const c = sdk[name];
    if (!c || typeof c !== 'object' || !c.src) return { modelSrc: name, modelType };
    const file = cachedFile(c);
    if (file) return { modelSrc: file, modelType };
    const http = hfUrl(c);
    if (config.download === 'http' && http) return { modelSrc: http, modelType };
    if (config.download !== 'p2p' && http) return { modelSrc: c, modelType, fallbackSrc: http };
    return { modelSrc: c, modelType };
  }
  /** A companion file (Chatterbox's S3Gen…): the catalogue entry itself, or a local path / URL. */
  function asset(name) {
    const c = sdk[name];
    if (c && typeof c === 'object' && c.src) return cachedFile(c) || c;
    return localPath(name);
  }
  /** A path relative to the app folder becomes absolute; URLs and absolute paths stay as they are. */
  function localPath(p) {
    const v = String(p || '');
    if (!v || /^[a-z][a-z0-9+.-]*:\/\//i.test(v) || isAbsolute(v)) return v;
    return join(APP_DIR, v);
  }
  // A companion file takes no fallbackSrc, so unless "p2p" Silero comes straight from Hugging Face.
  function vadSource() {
    const c = sdk[M.asr.vad];
    if (!c || !c.src) return M.asr.vad;
    return cachedFile(c) || (config.download !== 'p2p' && hfUrl(c)) || c;
  }

  /** Every catalogue model these settings can use (all the voices), and whether it is on this computer. */
  function models() {
    const C = M.tts.chatterbox || {};
    // the recognition model chosen (not the one listening instead after a failure: the chosen one is what to download)
    const asrWanted = st.asrFallback ? st.asrWanted : st.asrSrc;
    const kind = asrKind(asrWanted);
    const wanted = [
      ...(kind === 'tinyasr' ? [] : [['speech recognition', asrWanted]]),
      // QVAC's voice detection is Whisper's only: Parakeet and TinyASR use VIK's own (models/silero-vad-v6.3.onnx)
      ...(kind === 'whisper' ? [['voice detection', M.asr.vad]] : []),
      ['language model', st.llmSrc], ['voice (supertonic)', M.tts.src],
      ['voice (chatterbox)', C.src || 'TTS_T3_MULTILINGUAL_CHATTERBOX_Q4_0'],
      ['voice (chatterbox, part 2)', C.s3gen || 'TTS_S3GEN_MULTILINGUAL_CHATTERBOX_Q4_0'],
      ['decision model', (M.decide || {}).src],
    ];
    const seen = new Set();
    const list = wanted.filter(([, n]) => sdk[n] && sdk[n].src && !seen.has(n) && seen.add(n))
      .map(([stage, name]) => ({ stage, name, size: sdk[name].expectedSize || 0, p2pOnly: p2pOnly(sdk[name]), mirror: mirrorUrl(sdk[name]), file: cachedFile(sdk[name]) }));
    // TinyASR: a model per group of languages, from Hugging Face (not QVAC's catalogue)
    if (kind === 'tinyasr') {
      list.unshift(...tiny().packs().map((x) => ({
        stage: `speech recognition (TinyASR ${x.pack})`, name: `TINYASR_${x.pack}`, size: x.size, p2pOnly: false, mirror: null, file: x.file, tinyasr: x.pack,
      })));
    }
    return list;
  }

  /**
   * Downloads, without loading them, the models not yet on this computer. Returns those that failed.
   * The voices come from the mirror first (HTTPS), then from QVAC's peer-to-peer network.
   * A download that receives nothing for STALL_S seconds is cancelled: on a network that blocks QVAC's
   * peer-to-peer registry, no data ever comes and the download would never end.
   */
  async function install(onProgress, STALL_S = 90) {
    const todo = models().filter((m) => !m.file);
    const failed = [];
    for (const [i, m] of todo.entries()) {
      const stage = `${i + 1}/${todo.length} ${m.stage}`;
      if (m.tinyasr) {
        onProgress({ stage, progress: 0 });
        try { await tiny().download(m.tinyasr, (p) => onProgress({ stage, ...p }), STALL_S); } catch (e) {
          log(`✖ ${m.stage}: ${e.message}`);
          failed.push(m);
        }
        continue;
      }
      const c = sdk[m.name];
      if (m.mirror) {
        onProgress({ stage, progress: 0 });
        try {
          await downloadFromMirror(c, m.mirror, (p) => onProgress({ stage, ...p }), STALL_S);
          log(`▸ ${m.stage}: downloaded from the mirror`);
          continue;
        } catch (e) {
          log(`✖ ${m.stage}: the mirror (${m.mirror}): ${e.message}. Trying QVAC's peer-to-peer network.`);
        }
      }
      const http = config.download !== 'p2p' && hfUrl(c);
      let last = { stage, progress: 0 };
      let lastAt = Date.now();
      let stalled = false;
      onProgress(last);
      const op = sdk.downloadAsset({
        assetSrc: http || c,
        onProgress: (p) => { last = { stage, progress: p.percentage, downloaded: p.downloaded, total: p.total }; lastAt = Date.now(); onProgress(last); },
      });
      const tick = setInterval(() => {
        const waitS = Math.round((Date.now() - lastAt) / 1000);
        if (waitS >= STALL_S) { stalled = true; clearInterval(tick); sdk.cancel({ requestId: op.requestId }).catch(() => {}); } else if (waitS >= 3) onProgress({ ...last, waitS });
      }, 1000);
      try {
        await op;
        log(`▸ ${m.stage}: downloaded`);
      } catch (e) {
        log(`✖ ${m.stage}: ${stalled ? `nothing received in ${STALL_S} s${http ? '' : " from QVAC's peer-to-peer network (this network seems to block it)"}` : e.message}`);
        failed.push(m);
      } finally {
        clearInterval(tick);
      }
    }
    // the decision model may be on this computer now: the next preparation tries to load it again
    if (!st.embed) st.embedTried = false;
    // so may the recognition model that could not load (Whisper listening instead): the next preparation tries again
    if (st.asrFallback) st.asrKey = '';
    return failed;
  }

  async function load(stage, src, modelConfig, onProgress) {
    const t0 = Date.now();
    let last = { stage, progress: 0 };
    let lastAt = t0;
    const report = (p) => { last = p; lastAt = Date.now(); if (onProgress) onProgress(p); };
    report(last);
    // No news (a stalled download, the peer-to-peer registry, loading into memory): say how long, every second.
    const tick = setInterval(() => {
      const waitS = Math.round((Date.now() - lastAt) / 1000);
      if (waitS >= 3 && onProgress) onProgress({ ...last, waitS });
    }, 1000);
    try {
      const id = await sdk.loadModel({
        ...src,
        modelConfig,
        onProgress: (p) => report({ stage, progress: p.percentage, downloaded: p.downloaded, total: p.total }),
      });
      if (onProgress) onProgress({ stage, progress: 100 });
      log(`▸ ${stage}: ready (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
      return id;
    } catch (e) {
      if (!/registry/i.test(e.message)) throw e;
      throw new Error(`Could not download a model (${stage}) from QVAC's peer-to-peer network: this network seems to block it. `
        + `Connect once to another network (home Wi-Fi, a phone hotspot) and choose Files → Download all models: the models then stay on this computer. (${e.message})`);
    } finally {
      clearInterval(tick);
    }
  }
  async function unload(id) {
    if (!id) return;
    try { await sdk.unloadModel({ modelId: id, autoClose: false }); } catch (e) { log(`(unloading: ${e.message})`); }
  }

  /** Whisper through QVAC; on a graphics card already full, on the processor. */
  async function loadWhisper(src, asrConfig, onProgress) {
    try {
      st.asr = await load('speech recognition', source(src, 'whisper'), asrConfig, onProgress);
    } catch (e) {
      // a graphics card already full (4 GB: the language model, Zonos in the window, other apps) cannot take
      // Whisper ("Failed to initialize Whisper context"): it listens on the processor instead, a little slower
      if (!asrConfig.contextParams.use_gpu) throw e;
      log(`(speech recognition could not start on the graphics card, ${e.message}: it runs on the processor instead)`);
      st.asr = await load('speech recognition', source(src, 'whisper'), { ...asrConfig, contextParams: { use_gpu: false } }, onProgress);
    }
    st.asrKind = 'whisper';
  }
  /** Parakeet (QVAC) or TinyASR, and VIK's voice detection, which both need. */
  async function loadSegmented(kind, src, language, onProgress) {
    if (!(await vad().ready())) throw new Error('VIK\'s voice detection (Silero VAD) cannot run here: onnxruntime-node is missing (npm install in the app folder).');
    if (kind === 'parakeet') {
      // QVAC has Parakeet on its peer-to-peer network only: from the mirror first (config "modelMirror")
      await viaMirror(src, 'speech recognition', onProgress);
      const P = M.asr.parakeet || {};
      st.asr = await load('speech recognition', source(src, 'parakeet-transcription'), { maxThreads: P.threads || M.asr.threads || 4, useGPU: P.useGpu === true }, onProgress);
    } else {
      const t = tiny();
      const pack = t.packOf(language);
      if (!pack) throw new Error(`TinyASR has no model for the language "${language}".`);
      if (!t.file(pack)) {
        const stage = 'speech recognition';
        if (onProgress) onProgress({ stage, progress: 0 });
        await t.download(pack, (p) => { if (onProgress) onProgress({ stage, ...p }); });
      }
      await t.load(pack);
      st.asr = null; st.tinyPack = pack;
    }
    st.asrKind = kind;
  }
  /** The recognition model off: a QVAC model is unloaded; TinyASR's stay on its thread (37 MB each). */
  async function unloadAsr() {
    if (st.asrKind !== 'tinyasr') await unload(st.asr);
    st.asr = null; st.tinyPack = '';
  }
  /** Parakeet: one segment (16 kHz float) → its text, one transcription at a time (QVAC takes one job per model). */
  function transcribeSegment(audio) {
    const pcm = new Int16Array(audio.length);
    for (let i = 0; i < audio.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(audio[i] * 32767)));
    const modelId = st.asr;
    const job = st.asrJobs.then(() => sdk.transcribe({ modelId, audioChunk: Buffer.from(pcm.buffer) }));
    st.asrJobs = job.then(() => {}, () => {});
    return job;
  }

  // Whisper: only one recognition stream at a time per model: QVAC refuses to open a second one until the
  // previous one has finished closing. So we close cleanly (end, then let the stream drain)
  // and the next stream waits for that close.
  function whisperStream(opts, cb) {
    let closed = false;
    let session = null;
    const queued = [];
    let markDrained;
    const drained = new Promise((r) => { markDrained = r; });
    let drainedOnce = false;
    const doneDraining = () => { if (drainedOnce) return; drainedOnce = true; st.asrDrainedAt = Date.now(); markDrained(); };
    const previous = asrReleased();
    st.asrClosing = drained;
    const params = { modelId: st.asr, emitVadEvents: true, endOfTurnSilenceMs: clamp(num(opts.endSilenceMs, 800), 200, 5000) };
    const open = async () => {
      await previous;
      if (closed) { doneDraining(); return; }
      let s;
      try { s = await sdk.transcribeStream(params); } catch (e) {
        // a close still in progress on QVAC's side: try once more, a little later
        if (closed) { doneDraining(); return; }
        await new Promise((r) => setTimeout(r, 600));
        s = await sdk.transcribeStream(params);
      }
      if (closed) { try { s.end(); } catch { /* closed */ } }
      session = s;
      for (const b of queued.splice(0)) { if (!closed) s.write(b); }
      try {
        for await (const ev of s) {
          if (closed) continue;                      // drain the stream to the end
          if (ev.type === 'text') cb.onText(String(ev.text || ''));
          else if (ev.type === 'vad') cb.onVad(!!ev.speaking);
          else if (ev.type === 'endOfTurn') cb.onEndOfTurn();
        }
      } catch (e) { if (!closed) cb.onError(e); }
      doneDraining();
    };
    open().catch((e) => { doneDraining(); if (!closed) cb.onError(e); });
    return {
      write(buf) {
        if (closed) return;
        if (session) session.write(buf); else if (queued.length < 600) queued.push(buf);
      },
      close() {
        if (closed) return;
        closed = true;
        try { if (session) session.end(); } catch { /* closed */ }
        // safety net: if the stream does not drain, destroy it
        setTimeout(() => { try { if (session) session.destroy(); } catch { /* closed */ } doneDraining(); }, 3000);
      },
    };
  }

  return {
    name: 'qvac',
    models,
    install,
    /** The models the window offers for speech recognition and the language model (config.json "choices"). */
    choices() { return { asr: offer(M.asr), llm: offer(M.llm) }; },
    /** The decision model's matcher, once loaded (otherwise null: the words matcher decides). */
    matcher() { return st.matcher; },
    info() {
      return {
        engine: 'qvac',
        voiceEngine: st.ttsEngine,
        // only Supertonic has preset voices: an interface hides its voice picker otherwise
        voices: st.ttsEngine === 'supertonic' ? (M.tts.voices || SUPERTONIC_VOICES) : [],
        // llm: '' while a farm or a service answers (no local language model loaded)
        // asr: the model listening (Whisper when the chosen one could not: asrWanted says which)
        models: { asr: st.asrSrc, llm: st.llm ? st.llmSrc : '', tts: st.ttsSrc, ...(st.asrFallback ? { asrWanted: st.asrWanted } : {}) },
      };
    },

    /** voiceOnly: the voice alone (Voice & timing → Listen): never a reload of speech recognition or the language model. */
    async prepare(s, onProgress, { voiceOnly = false } = {}) {
      if (!voiceOnly) {
        // — speech recognition: the model (its kind: Whisper, Parakeet, TinyASR), the language, the sensitivity —
        const endSilence = clamp(num(s.endSilenceMs, 800), 200, 5000);
        const language = s.language || M.asr.language || 'en';
        // Whisper's: language and sensitivity are load-time settings (its stream detects the voice)
        const whisperConfig = {
          vadModelSrc: vadSource(),
          audio_format: 's16le',
          language,
          strategy: 'greedy',
          n_threads: M.asr.threads || 4,
          no_timestamps: true,
          suppress_blank: true,
          suppress_nst: true,
          temperature: 0,
          vad_params: {
            threshold: s.startSensitivity === 'low' ? 0.6 : 0.45,
            min_speech_duration_ms: 250,
            // a sentence is transcribed after this silence; it stays shorter than the end of turn
            min_silence_duration_ms: Math.min(s.endSensitivity === 'low' ? 500 : 300, Math.max(150, endSilence - 150)),
            max_speech_duration_s: 30,
            speech_pad_ms: 100,
          },
          contextParams: { use_gpu: M.asr.useGpu !== false },
        };
        const asrSrc = pick(s.localAsr, M.asr);
        const kind = asrKind(asrSrc);
        // Parakeet hears the language by itself (25 European languages); TinyASR loads the model of the language;
        // the sensitivity of both goes to VIK's voice detection when a stream opens (openAsr)
        const wantedKey = JSON.stringify(kind === 'whisper' ? [asrSrc, whisperConfig] : [asrSrc, kind === 'tinyasr' ? language : '']);
        // Whisper listening instead of the chosen model follows the sensitivity, without trying that model again
        const asrKey = st.asrFallback && st.asrFallbackFor === wantedKey ? JSON.stringify([wantedKey, whisperConfig]) : wantedKey;
        if (asrKey !== st.asrKey) {
          await asrReleased();                             // the current stream must be released before unloading the model
          await unloadAsr();
          st.asrKey = '';                                  // if the load fails, the next prepare loads again
          st.asrWanted = asrSrc; st.asrFallback = false;
          try {
            if (kind === 'whisper') await loadWhisper(asrSrc, whisperConfig, onProgress);
            else await loadSegmented(kind, asrSrc, language, onProgress);
            st.asrSrc = asrSrc;
          } catch (e) {
            if (kind === 'whisper') throw e;
            // the chosen model cannot listen here: Whisper does, and the next "Download all models" tries again
            const fb = String(M.asr.fallback || 'WHISPER_SMALL_Q8_0');
            log(`✖ speech recognition (${ASR_NAMES[kind]}): ${e.message} Listening with ${fb} instead.`);
            await unloadAsr();
            await loadWhisper(fb, whisperConfig, onProgress);
            st.asrSrc = fb; st.asrFallback = true; st.asrFallbackFor = wantedKey;
          }
          st.asrKey = st.asrFallback ? JSON.stringify([wantedKey, whisperConfig]) : wantedKey;
          st.asrLang = language;
        }
        // — the language model: none while a farm or a service answers (llm), so its memory is free —
        if (s.llm === 'farm' || s.llm === 'service') {
          await unload(st.llm);
          st.llm = null; st.llmKey = '';
        } else {
          const llmSrc = pick(s.localLlm, M.llm);
          const llmConfig = { ctx_size: M.llm.ctxSize || 4096, device: M.llm.useGpu === false ? 'cpu' : 'gpu' };
          if (M.llm.thinking === false) llmConfig.reasoning_budget = 0;      // Qwen3: no reasoning = fast replies
          const llmKey = JSON.stringify([llmSrc, llmConfig]);
          if (llmKey !== st.llmKey) {
            await unload(st.llm);
            st.llm = null; st.llmKey = '';
            st.llm = await load('language model', source(llmSrc, 'llm'), llmConfig, onProgress);
            st.llmKey = llmKey; st.llmSrc = llmSrc;
          }
        }
      }
      // — the voice: the engine, and its load-time settings —
      const engine = voiceEngineOf(s);
      const speed = clamp(num(s.localSpeed, M.tts.speed || 1), 0.5, 2);
      let ttsSrc; let ttsConfig;
      if (engine === 'chatterbox') {
        const C = M.tts.chatterbox || {};
        ttsSrc = String(C.src || 'TTS_T3_MULTILINGUAL_CHATTERBOX_Q4_0');
        ttsConfig = {
          ttsEngine: 'chatterbox',
          language: CHATTERBOX_LANGUAGES.includes(s.language) ? s.language : 'en',
          s3genModelSrc: asset(C.s3gen || 'TTS_S3GEN_MULTILINGUAL_CHATTERBOX_Q4_0'),
          ttsSpeed: speed,
          useGPU: bigVoiceOnGpu(C, M.tts),
        };
        // the voice to clone: the agent's recording (a saved voice; app-server.mjs gives its path), or config.json's
        const reference = String(s.referenceAudioPath || C.referenceAudio || '').trim();
        if (reference) ttsConfig.referenceAudioSrc = localPath(reference);
      } else {
        ttsSrc = String(M.tts.src);
        ttsConfig = {
          ttsEngine: 'supertonic',
          language: s.language || M.tts.language || 'en',
          voice: s.localVoice || M.tts.voice || 'F1',
          ttsSpeed: speed,
          ttsNumInferenceSteps: M.tts.steps || 5,
          useGPU: M.tts.useGpu !== false,
        };
      }
      const ttsKey = JSON.stringify([ttsSrc, ttsConfig]);
      if (ttsKey !== st.ttsKey) {
        await unload(st.tts);
        st.tts = null; st.ttsKey = '';
        // a voice not on this computer: from the mirror first (QVAC only has it on its peer-to-peer network)
        await viaMirror(ttsSrc, `voice (${engine})`, onProgress);
        if (engine === 'chatterbox') {
          const s3gen = (M.tts.chatterbox || {}).s3gen || 'TTS_S3GEN_MULTILINGUAL_CHATTERBOX_Q4_0';
          await viaMirror(s3gen, 'voice (chatterbox, part 2)', onProgress);
          ttsConfig.s3genModelSrc = asset(s3gen);
        }
        st.tts = await load(`voice (${engine})`, source(ttsSrc, 'tts'), ttsConfig, onProgress);
        st.ttsKey = JSON.stringify([ttsSrc, ttsConfig]); st.ttsEngine = engine; st.ttsSrc = ttsSrc; st.ttsRate = NATIVE_RATE[engine];
      }
      // — the decision model: loaded once; if it cannot be (not downloaded, offline), the words matcher decides —
      const D = M.decide || {};
      if (D.src && !st.embed && !st.embedTried) {
        st.embedTried = true;
        try {
          st.embed = await load('decision model', source(String(D.src), 'embeddings'), { device: D.useGpu === false ? 'cpu' : 'gpu' }, onProgress);
          st.matcher = modelMatcher({
            id: String(D.src), name: String(D.name || 'EmbeddingGemma 300M'), ...(D.calibration ? { calibration: D.calibration } : {}),
            embed: async (texts) => { const r = await sdk.embed({ modelId: st.embed, text: texts }); return r.embedding; },
          });
        } catch (e) {
          log(`✖ decision model: ${e.message} The words matcher decides instead (Files → Download all models).`);
        }
      }
    },

    /**
     * A recognition stream. Whisper: QVAC's own (voice detection and end of turn inside). Parakeet and TinyASR:
     * VIK's voice detection cuts the speech, each segment is transcribed (engines/segmented-asr.mjs).
     */
    openAsr(opts, cb) {
      if (st.asrKind === 'parakeet') {
        return openSegmentedAsr({ vad: vad(), opts, cb, makeRecognizer: () => ({ start() {}, audio() {}, finish: (audio) => transcribeSegment(audio), close() {} }) });
      }
      if (st.asrKind === 'tinyasr') {
        const pack = st.tinyPack; const lang = st.asrLang;
        return openSegmentedAsr({ vad: vad(), opts, cb, makeRecognizer: (onPartial) => tiny().recognizer(pack, lang, onPartial) });
      }
      return whisperStream(opts, cb);
    },

    generate({ system, history, temperature, onDelta }) {
      const t0 = Date.now();
      const run = sdk.completion({
        modelId: st.llm,
        history: [{ role: 'system', content: system }, ...history],
        stream: true,
        generationParams: { temp: clamp(num(temperature, 0.7), 0, 2), predict: M.llm.maxTokens || 320 },
      });
      let cancelled = false;
      const done = (async () => {
        let text = '';
        let firstTokenMs = null;
        try {
          for await (const ev of run.events) {
            if (cancelled) break;
            if (ev.type === 'contentDelta' && ev.text) {
              if (firstTokenMs === null) firstTokenMs = Date.now() - t0;
              text += ev.text;
              onDelta(ev.text);
            } else if (ev.type === 'completionDone') break;
          }
        } catch (e) { if (!cancelled) throw e; }
        try { await run.final; } catch { /* cancelled */ }
        return { text, firstTokenMs, cancelled };
      })();
      return {
        done,
        cancel() {
          if (cancelled) return;
          cancelled = true;
          sdk.cancel({ requestId: run.requestId }).catch(() => {});
        },
      };
    },

    speak(o = {}) {
      const q = new AsyncQueue();
      let cancelled = false;
      let current = null;
      let chain = Promise.resolve();
      const mode = M.tts.mode || 'sentence';
      if (mode === 'stream') return streamSpeak();
      // One sentence at a time: we know exactly which sentence is being said (captions), and can cut cleanly.
      return {
        frames: q,
        write(sentence) {
          chain = chain.then(async () => {
            if (cancelled) return;
            // a voice that failed to load: say so, instead of replies without sound
            if (!st.tts) { q.fail(new Error('No voice is loaded: the last voice change failed (see the error above). Choose a voice again, or Files → Download all models.')); return; }
            let r;
            let samples;
            try {
              r = sdk.textToSpeech({ modelId: st.tts, text: sentence, inputType: 'text', stream: false });   // can throw at once
              current = r;
              samples = await r.buffer;
            } catch (e) { if (!cancelled) q.fail(e); return; }
            const rate = (await r.sampleRate) || st.ttsRate;
            current = null;
            if (cancelled || !samples || !samples.length) return;
            const pcm = Int16Array.from(samples);
            const frame = Math.round(rate * 0.25);
            for (let i = 0; i < pcm.length; i += frame) q.push({ pcm: pcm.subarray(i, i + frame), sampleRate: rate, text: i === 0 ? sentence : '' });
          });
        },
        end() { chain = chain.then(() => q.end(), () => q.end()); },
        cancel() {
          cancelled = true;
          // Supertonic: a cancel stays set in QVAC's engine (tts-ggml 0.10.2, measured 2026-11-16), and every later
          // sentence fails "cancelled before duration" until the voice is reloaded: the agent goes silent for good the
          // first time someone talks over it. A Supertonic sentence takes a fraction of a second: let it end, unheard.
          if (current && current.requestId && st.ttsEngine !== 'supertonic') sdk.cancel({ requestId: current.requestId }).catch(() => {});
          q.end();
        },
      };

      // Variant: continuous streaming voice (textToSpeechStream). Setting "tts.mode": "stream".
      function streamSpeak() {
        let session = null;
        const ready = sdk.textToSpeechStream({ modelId: st.tts, inputType: 'text', accumulateSentences: true, sentenceDelimiterPreset: 'latin' })
          .then((s) => {
            session = s;
            if (cancelled) { try { s.destroy(); } catch { /* closed */ } q.end(); return s; }
            (async () => {
              try {
                for await (const m of s) {
                  if (cancelled) break;
                  if (m.buffer && m.buffer.length) q.push({ pcm: Int16Array.from(m.buffer), sampleRate: m.sampleRate || st.ttsRate, text: m.sentenceChunk || '' });
                  if (m.done) break;
                }
              } catch (e) { if (!cancelled) q.fail(e); }
              q.end();
            })();
            return s;
          }, (e) => { q.fail(e); return null; });
        return {
          frames: q,
          write(sentence) { ready.then((s) => { if (s && !cancelled) s.write(`${sentence} `); }); },
          end() { ready.then((s) => { if (s && !cancelled) s.end(); }); },
          cancel() {
            cancelled = true;
            if (session) { sdk.cancel({ requestId: session.requestId }).catch(() => {}); try { session.destroy(); } catch { /* closed */ } }
            q.end();
          },
        };
      }
    },

    async close() {
      await asrReleased();                               // a recognition stream closing: let it drain first
      await unloadAsr();
      for (const id of [st.llm, st.tts, st.embed]) await unload(id);
      if (st.tiny) await st.tiny.close();
      if (st.vad) await st.vad.close();
      try { await sdk.close(); } catch { /* closed */ }
    },
  };
}
