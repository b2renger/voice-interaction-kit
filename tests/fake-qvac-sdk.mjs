// A FAKE @qvac/sdk: same function names and data shapes as version 0.27 (0.21 before it)
// (read from its source code), without any model. It also checks the options it is given.
// Used to test the adapter app/src/engines/qvac.mjs: QVAC_SDK=<path of this file>.
import { writeFileSync } from 'node:fs';
export const calls = [];
// When the process exits, the report (calls + problems) is written for the test.
// Also every 200 ms: on Windows, kill('SIGTERM') ends the process without an 'exit' event.
const writeReport = () => { try { writeFileSync(process.env.FAKE_QVAC_REPORT, JSON.stringify({ calls, problems })); } catch { /* */ } };
if (process.env.FAKE_QVAC_REPORT) { process.on('exit', writeReport); setInterval(writeReport, 200).unref(); }
const problems = [];
export function getProblems() { return problems.slice(); }
const need = (cond, what) => { if (!cond) problems.push(what); };

// expectedSize: odd sizes, so that no real download in ~/.qvac/models can pass for one of these
const entry = (name, source, path) => ({ name, src: `registry://${source}/${path}`, registrySource: source, registryPath: path, expectedSize: 1000 + name.length });
export const WHISPER_SMALL_Q8_0 = entry('WHISPER_SMALL_Q8_0', 'hf', 'ggerganov/whisper.cpp/resolve/x/ggml-small-q8_0.bin');
export const VAD_SILERO_5_1_2 = entry('VAD_SILERO_5_1_2', 'hf', 'ggml-org/whisper-vad/resolve/x/ggml-silero-v5.1.2.bin');
export const QWEN3_1_7B_INST_Q4 = entry('QWEN3_1_7B_INST_Q4', 'hf', 'unsloth/Qwen3-1.7B-GGUF/resolve/x/Qwen3-1.7B-Q4_0.gguf');
export const TTS_MULTILINGUAL_SUPERTONIC3_Q8_0 = entry('TTS_MULTILINGUAL_SUPERTONIC3_Q8_0', 's3', 'qvac_models_compiled/ggml/supertonic/x/supertonic3-q8_0.gguf');
export const TTS_MINI_V1_EN_PARLER_TTS_Q8_0 = entry('TTS_MINI_V1_EN_PARLER_TTS_Q8_0', 's3', 'qvac_models_compiled/ggml/parler-tts/x/parler-mini-v1-q8_0.gguf');
export const TTS_T3_MULTILINGUAL_CHATTERBOX_Q4_0 = entry('TTS_T3_MULTILINGUAL_CHATTERBOX_Q4_0', 's3', 'qvac_models_compiled/ggml/chatterbox/x/chatterbox-t3-mtl-q4_0.gguf');
export const TTS_S3GEN_MULTILINGUAL_CHATTERBOX_Q4_0 = entry('TTS_S3GEN_MULTILINGUAL_CHATTERBOX_Q4_0', 's3', 'qvac_models_compiled/ggml/chatterbox/x/chatterbox-s3gen-mtl-q4_0.gguf');
// the other models config.json offers (its "choices"): Hugging Face, some paths pointing at the web page (/blob/)
export const WHISPER_TINY_Q8_0 = entry('WHISPER_TINY_Q8_0', 'hf', 'ggerganov/whisper.cpp/resolve/x/ggml-tiny-q8_0.bin');
export const WHISPER_BASE_Q8_0 = entry('WHISPER_BASE_Q8_0', 'hf', 'ggerganov/whisper.cpp/resolve/x/ggml-base-q8_0.bin');
export const WHISPER_LARGE_V3_TURBO = entry('WHISPER_LARGE_V3_TURBO', 'hf', 'ggerganov/whisper.cpp/resolve/x/ggml-large-v3-turbo.bin');
// Parakeet TDT v3 (the default speech recognition): like QVAC 0.27's, on its peer-to-peer registry only (s3)
export const PARAKEET_TDT_0_6B_V3_Q8_0 = { ...entry('PARAKEET_TDT_0_6B_V3_Q8_0', 's3', 'qvac_models_compiled/ggml/parakeet/x/parakeet-tdt-0.6b-v3.q8_0.gguf'), addon: 'parakeet' };
export const QWEN3_600M_INST_Q4 = entry('QWEN3_600M_INST_Q4', 'hf', 'unsloth/Qwen3-0.6B-GGUF/blob/x/Qwen3-0.6B-Q4_0.gguf');
export const LLAMA_3_2_1B_INST_Q4_0 = entry('LLAMA_3_2_1B_INST_Q4_0', 'hf', 'unsloth/Llama-3.2-1B-Instruct-GGUF/blob/x/Llama-3.2-1B-Instruct-Q4_0.gguf');
export const QWEN3_4B_Q4_K_M = entry('QWEN3_4B_Q4_K_M', 'hf', 'unsloth/Qwen3-4B-GGUF/resolve/x/Qwen3-4B-Q4_K_M.gguf');
export const QWEN3_8B_INST_Q4_K_M = entry('QWEN3_8B_INST_Q4_K_M', 'hf', 'Qwen/Qwen3-8B-GGUF/blob/main/Qwen3-8B-Q4_K_M.gguf');
// QVAC 0.27's new choices: TranscribePsy (a Parakeet model: addon 'parakeet'), Qwen3.5, the Audio8 voice (2 files)
export const PARAKEET_TRANSCRIBEPSY_250M_EU_Q8_0 = { ...entry('PARAKEET_TRANSCRIBEPSY_250M_EU_Q8_0', 's3', 'qvac_models_compiled/ggml/transcribepsy/x/transcribepsy-250m-eu.gguf'), addon: 'parakeet' };
export const QWEN3_5_4B_MTP_Q4_K_M = entry('QWEN3_5_4B_MTP_Q4_K_M', 'hf', 'unsloth/Qwen3.5-4B-MTP-GGUF/resolve/x/Qwen3.5-4B-Q4_K_M.gguf');
export const QWEN3_5_2B_MTP_Q4_K_M = entry('QWEN3_5_2B_MTP_Q4_K_M', 'hf', 'unsloth/Qwen3.5-2B-MTP-GGUF/resolve/x/Qwen3.5-2B-Q4_K_M.gguf');
export const TTS_LM_MULTILINGUAL_AUDIO8_Q4_0 = entry('TTS_LM_MULTILINGUAL_AUDIO8_Q4_0', 's3', 'qvac_models_compiled/ggml/audio8/x/audio8-lm-q4_0.gguf');
export const TTS_CODEC_DECODER_AUDIO8_Q8_0 = entry('TTS_CODEC_DECODER_AUDIO8_Q8_0', 's3', 'qvac_models_compiled/ggml/audio8/x/audio8-codec-decoder-q8_0.gguf');
// the decision model (an embedding model)
export const EMBEDDINGGEMMA_300M_Q8_0 = entry('EMBEDDINGGEMMA_300M_Q8_0', 'hf', 'unsloth/embeddinggemma-300m-GGUF/resolve/x/embeddinggemma-300M-Q8_0.gguf');

// Text-to-speech, per engine (QVAC 0.21: docs ai-capabilities/text-to-speech.mdx, schemas/text-to-speech.ts).
// The load schemas are STRICT: an unknown key is refused.
const LAVASR = ['lavasrDenoiserModelSrc', 'lavasrEnhancerModelSrc'];
const TTS_LOAD_KEYS = {
  supertonic: ['ttsEngine', 'language', 'voice', 'ttsSpeed', 'pace', 'ttsNumInferenceSteps', 'useGPU', 'outputSampleRate', 'threads', 'nGpuLayers', 'seed', 'vulkanCacheDir', 'backendsDir', 'openclCacheDir', ...LAVASR],
  parler: ['ttsEngine', 'description', 'voiceDescription', 'voice', 'emotion', 'pitch', 'pace', 'expressivity', 'noise', 'reverb', 'quality', 'useGPU', 'outputSampleRate', 'streamChunkTokens', 'streamFirstChunkTokens', 'threads', 'nGpuLayers', 'seed', 'temperature', 'topK', 'topP', 'maxFrames', 'minNewTokens', 'normalizeNumbers', 'backendsDir', ...LAVASR],
  // Audio8 (QVAC 0.27 schemas/text-to-speech.ts): no language, no voice, no speed; its decoder is required
  audio8: ['ttsEngine', 'audio8CodecDecoderModelSrc', 'audio8CodecEncoderModelSrc', 'referenceAudioSrc', 'referenceText', 'greedy', 'temperature', 'topK', 'topP', 'maxFrames', 'useGpu', 'outputSampleRate', 'threads', 'nGpuLayers', 'seed', ...LAVASR],
  chatterbox: ['ttsEngine', 'language', 'voice', 'useGPU', 'outputSampleRate', 'ttsSpeed', 'nCtx', 'kvCacheType', 'streamChunkTokens', 'streamFirstChunkTokens', 'cfmSteps', 'cfgRate', 'threads', 'nGpuLayers', 'seed', 'backendsDir', 'openclCacheDir', 's3genModelSrc', 'referenceAudioSrc', 'mecabDictSrc', 'cangjieTsvSrc', ...LAVASR],
};
const SUPERTONIC_LANGUAGES = ['en', 'ko', 'ja', 'ar', 'bg', 'cs', 'da', 'de', 'el', 'es', 'et', 'fi', 'fr', 'hi', 'hr', 'hu', 'id', 'it', 'lt', 'lv', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'tr', 'uk', 'vi'];
const CHATTERBOX_LANGUAGES = ['en', 'es', 'fr', 'de', 'it', 'ja', 'pt', 'nl', 'pl', 'tr', 'sv', 'da', 'fi', 'no', 'el', 'ms', 'sw', 'ar', 'ko', 'he', 'ru', 'zh', 'hi'];
// Parler's free-text description and its voice-template fields: Parler only, and never together
const PARLER_DESCRIPTION = ['description', 'voiceDescription'];
const PARLER_TEMPLATE = ['voice', 'emotion', 'pitch', 'pace', 'expressivity', 'noise', 'reverb', 'quality'];
const TTS_RATE = { supertonic: 44100, parler: 44100, chatterbox: 24000, audio8: 44100 };
const MODEL_ENGINE = (name) => (/PARLER/.test(name) ? 'parler' : /CHATTERBOX/.test(name) ? 'chatterbox' : /SUPERTONIC/.test(name) ? 'supertonic' : /AUDIO8/.test(name) ? 'audio8' : null);
// Parakeet's load schema (QVAC 0.27 schemas/transcription-config.ts, strict): Whisper's keys are refused
const PARAKEET_KEYS = ['threads', 'useGpu', 'backend', 'sampleRate', 'channels', 'captionEnabled', 'timestampsEnabled', 'seed', 'streaming', 'streamingChunkMs', 'streamingHistoryMs',
  'streamingEmitPartials', 'streamingEnergyVad', 'streamingEnergyVadThresholdDb', 'streamingEnergyVadWindowMs', 'streamingEnergyVadHangoverMs', 'streamingLeftContextMs', 'streamingRightLookaheadMs',
  'language', 'prewarm', 'prewarmAudioSeconds', 'longFormWindowFrames', 'longFormContextFrames'];
const srcName = (src) => (typeof src === 'string' ? src : src && src.name);

let nextId = 1;
const models = new Map();
const running = new Map();

const failedOnce = new Set();
export async function loadModel(o) {
  // A loaded Whisper's settings changed in place (QVAC: {modelId, modelType, modelConfig}, no modelSrc; asr-ggml reload()
  // fails the stream in progress: "Model was reloaded"; contextParams and the VAD model are not applied in place)
  if ('modelId' in o && !('modelSrc' in o)) {
    const m = models.get(o.modelId);
    calls.push({ fn: 'reloadConfig', modelId: o.modelId, modelType: o.modelType, modelConfig: { ...(o.modelConfig || {}) } });
    need(m && ((m.type === 'whisper' && o.modelType === 'whisper') || (m.type === 'parakeet' && o.modelType === 'parakeet')), 'reloadConfig: only a loaded whisper (or parakeet) model, with its own type');
    need(!(m && m.type === 'parakeet') || Object.keys(o.modelConfig || {}).every((k) => k === 'language'), 'reloadConfig (parakeet): only its language route');
    need(!(m && m.streamActive), 'reloadConfig: the model still has an open recognition stream (QVAC fails it)');
    need(Object.keys(o.modelConfig || {}).every((k) => !['contextParams', 'vadModelSrc', 'audio_format'].includes(k)), 'reloadConfig: a key QVAC does not apply in place');
    if (process.env.FAKE_RELOAD_FAIL) throw new Error('fake: config reload not supported');
    if (!m) throw new Error(`Model not found: ${o.modelId}`);
    Object.assign(m.config, o.modelConfig);
    return o.modelId;
  }
  // FAKE_ASR_FAIL: Whisper loads nowhere, neither on the graphics card nor on the processor
  if (process.env.FAKE_ASR_FAIL && o.modelType === 'whisper') throw new Error('fake: whisper cannot load');
  // FAKE_LOAD_FAIL=tts: the first load of that type fails (a blocked download), the next ones work
  if (process.env.FAKE_LOAD_FAIL === o.modelType && !failedOnce.has(o.modelType)) { failedOnce.add(o.modelType); throw new Error('fake: this download is blocked'); }
  // FAKE_GPU_FULL=whisper: the graphics card has no room left for it (as QVAC 0.21 says it on Windows); the processor works
  if (process.env.FAKE_GPU_FULL === o.modelType && (o.modelConfig || {}).contextParams && o.modelConfig.contextParams.use_gpu) throw new Error('Failed to activate model, error: Failed to initialize Whisper context');
  const mc = o.modelConfig || {};
  calls.push({
    fn: 'loadModel', modelType: o.modelType, fallbackSrc: o.fallbackSrc, src: typeof o.modelSrc === 'string' ? o.modelSrc : o.modelSrc && o.modelSrc.name,
    modelConfig: { ...mc, ...(mc.s3genModelSrc ? { s3genModelSrc: srcName(mc.s3genModelSrc) } : {}), ...(mc.audio8CodecDecoderModelSrc ? { audio8CodecDecoderModelSrc: srcName(mc.audio8CodecDecoderModelSrc) } : {}) },
  });
  need(o.modelSrc, 'loadModel without modelSrc');
  need(['whisper', 'parakeet', 'llm', 'tts', 'embeddings'].includes(o.modelType), `unexpected modelType: ${o.modelType}`);
  const tdt = o.modelType === 'parakeet' && /tdt/i.test(srcName(o.modelSrc) || '');
  if (o.modelType === 'parakeet') {
    const unknown = Object.keys(o.modelConfig || {}).filter((k) => !PARAKEET_KEYS.includes(k));
    need(!unknown.length, `parakeet: keys refused by the strict load schema: ${unknown.join(', ')}`);
    need(!/WHISPER/.test(srcName(o.modelSrc) || ''), 'parakeet: a Whisper model loaded as Parakeet');
    if (tdt) {
      // QVAC streams TDT in windows of 30 s at least: VIK transcribes its segments one by one (transcribe)
      need((o.modelConfig || {}).streaming !== true, 'parakeet (TDT): no streaming expected (VIK transcribes segments)');
    } else {
      need((o.modelConfig || {}).streaming === true, 'parakeet: streaming:true expected (transcribeStream needs it)');
      need(['en', 'other'].includes((o.modelConfig || {}).language), `parakeet: TranscribePsy EU's route must be en or other ('auto' waits 20 s): ${(o.modelConfig || {}).language}`);
    }
  }
  if (o.modelType === 'embeddings') need(Object.keys(o.modelConfig || {}).every((k) => ['gpuLayers', 'device', 'batchSize', 'pooling', 'attention', 'embdNormalize'].includes(k)), 'embeddings: unknown modelConfig keys');
  const c = o.modelConfig || {};
  if (o.modelType === 'whisper') {
    need(c.vadModelSrc, 'whisper without vadModelSrc (required for streaming)');
    need(c.audio_format === 's16le', 'whisper: audio_format must be s16le (the browser sends 16-bit PCM)');
    need(c.vad_params && c.vad_params.min_silence_duration_ms > 0, 'whisper: vad_params.min_silence_duration_ms missing');
    need(c.contextParams && typeof c.contextParams.use_gpu === 'boolean', 'whisper: contextParams.use_gpu missing');
  }
  if (o.modelType === 'tts') {
    const eng = c.ttsEngine;
    need(TTS_LOAD_KEYS[eng], `tts: unknown ttsEngine ${eng}`);
    if (TTS_LOAD_KEYS[eng]) {
      const unknown = Object.keys(c).filter((k) => !TTS_LOAD_KEYS[eng].includes(k));
      need(!unknown.length, `tts (${eng}): keys refused by the strict load schema: ${unknown.join(', ')}`);
    }
    const modelEngine = MODEL_ENGINE(srcName(o.modelSrc) || '');
    need(!modelEngine || modelEngine === eng, `tts: a ${modelEngine} model loaded with ttsEngine ${eng}`);
    if (eng === 'supertonic') {
      need(!(c.ttsSpeed !== undefined && c.pace !== undefined), 'tts: ttsSpeed and pace are mutually exclusive');
      need(/^[FM][1-5]$/.test(c.voice), `tts: unexpected voice ${c.voice}`);
      need(SUPERTONIC_LANGUAGES.includes(c.language || 'en'), `tts (supertonic): unsupported language ${c.language}`);
    }
    if (eng === 'parler') {
      const desc = PARLER_DESCRIPTION.filter((k) => c[k] !== undefined);
      need(!(desc.length && PARLER_TEMPLATE.some((k) => c[k] !== undefined)), 'tts (parler): description and the voice-template fields are mutually exclusive');
    }
    if (eng === 'audio8') need(c.audio8CodecDecoderModelSrc, 'tts (audio8): audio8CodecDecoderModelSrc is required');
    if (eng === 'chatterbox') {
      need(c.s3genModelSrc, 'tts (chatterbox): s3genModelSrc is required');
      need(CHATTERBOX_LANGUAGES.includes(c.language || 'en'), `tts (chatterbox): unsupported language ${c.language}`);
      need(c.language !== 'ja' || c.mecabDictSrc, 'tts (chatterbox): mecabDictSrc is required when Chatterbox language is "ja"');
      need(c.language !== 'zh' || c.cangjieTsvSrc, 'tts (chatterbox): cangjieTsvSrc is required when Chatterbox language is "zh"');
      need(c.ttsSpeed === undefined || (c.ttsSpeed >= 0.25 && c.ttsSpeed <= 4), `tts (chatterbox): ttsSpeed out of 0.25–4 (${c.ttsSpeed})`);
    }
  }
  if (o.modelType === 'llm') need(c.ctx_size > 0, 'llm: ctx_size missing');
  if (o.onProgress) { o.onProgress({ percentage: 50, downloaded: 5e6, total: 1e7 }); o.onProgress({ percentage: 100, downloaded: 1e7, total: 1e7 }); }
  const id = `m${nextId++}`;
  models.set(id, { type: o.modelType, config: c, tdt });
  return id;
}

/**
 * embed({modelId, text}): one vector per text (EmbeddingGemma's prompts expected). The fake vector: the words
 * after the prompt, hashed into 256 numbers, so that close sentences get close vectors.
 */
export function embed({ modelId, text }) {
  const m = models.get(modelId);
  need(m && m.type === 'embeddings', 'embed on a model that is not an embedding model');
  // like the real one: one job at a time per model ("Cannot set new job: a job is already set or being processed")
  if (m && m.embedding) {
    need(false, 'embed: a second job while one is running (QVAC refuses it)');
    const p = Promise.reject(new Error('Cannot set new job: a job is already set or being processed'));
    p.requestId = `e${nextId++}`;
    return p;
  }
  if (m) m.embedding = true;
  const list = Array.isArray(text) ? text : [text];
  need(list.every((x) => /^(task: [a-z ]+ \| query: |title: .* \| text: )/.test(x)), `embed: a text without EmbeddingGemma's prompt: ${list.find((x) => !/^(task|title): /.test(x))}`);
  calls.push({ fn: 'embed', n: list.length });
  const vec = (s) => {
    const v = new Array(256).fill(0);
    for (const w of s.replace(/^.*? \| (?:query|text): /, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) {
      let h = 7; for (const c of w) h = (h * 31 + c.charCodeAt(0)) >>> 0; v[h % 256] += 1;
    }
    return v;
  };
  const p = new Promise((resolve) => setTimeout(() => {
    if (m) m.embedding = false;
    resolve({ embedding: Array.isArray(text) ? list.map(vec) : vec(list[0]) });
  }, 5));
  p.requestId = `e${nextId++}`;
  return p;
}

export async function unloadModel({ modelId, autoClose }) {
  calls.push({ fn: 'unloadModel', modelId, autoClose });
  need(autoClose === false, 'unloadModel: autoClose:false expected in a server (otherwise the worker closes)');
  const m = models.get(modelId);
  need(!(m && m.streamActive), 'unloadModel: the model still has an open recognition stream');
  models.delete(modelId);
}

export async function cancel({ requestId }) {
  calls.push({ fn: 'cancel', requestId });
  const r = running.get(requestId);
  if (r) r.cancel();
}

// Download only. FAKE_P2P=blocked: a peer-to-peer download (a catalogue entry) never receives anything, until cancelled.
export function downloadAsset(o) {
  const requestId = `d${nextId++}`;
  calls.push({ fn: 'downloadAsset', requestId, src: typeof o.assetSrc === 'string' ? o.assetSrc : o.assetSrc && o.assetSrc.name });
  need(o.assetSrc, 'downloadAsset without assetSrc');
  const p = new Promise((resolve, reject) => {
    if (typeof o.assetSrc !== 'string' && process.env.FAKE_P2P === 'blocked') {
      running.set(requestId, { cancel: () => reject(new Error(`INFERENCE_CANCELLED: Inference request "${requestId}" was cancelled`)) });
      return;
    }
    if (o.onProgress) o.onProgress({ percentage: 100, downloaded: 1e7, total: 1e7 });
    resolve(requestId);
  });
  return Object.assign(p, { requestId });
}

export async function close() { calls.push({ fn: 'close' }); }

class Queue {
  constructor() { this.items = []; this.wait = null; this.ended = false; this.error = null; }
  push(x) { if (this.wait) { const w = this.wait; this.wait = null; w({ value: x, done: false }); } else this.items.push(x); }
  end() { this.ended = true; if (this.wait) { const w = this.wait; this.wait = null; w({ value: undefined, done: true }); } }
  fail(e) { this.error = e; if (this.wait) { const w = this.wait; this.wait = null; w({ error: e }); } }
  [Symbol.asyncIterator]() {
    const done = () => { if (this.onDrained) this.onDrained(); return { done: true, value: undefined }; };
    return {
      next: () => this.error ? Promise.reject(this.error) : this.items.length ? Promise.resolve({ value: this.items.shift(), done: false })
        : this.ended ? Promise.resolve(done())
          : new Promise((r, j) => { this.wait = (x) => (x.error ? j(x.error) : r(x.done ? done() : x)); }),
    };
  }
}

// the recognition streams open now: endStreams() ends them as QVAC can (its worker, a reload), with an error or not
const openStreams = new Set();
export function endStreams(error) {
  for (const s of openStreams) { calls.push({ fn: 'transcribeStream:ended', error: !!error }); if (error) { s.q.fail(error); s.release(); } else s.q.end(); }
  openStreams.clear();
}

export async function transcribeStream(o) {
  calls.push({ fn: 'transcribeStream', o: { ...o } });
  const m = models.get(o.modelId);
  need(!(m && m.tdt), 'transcribeStream on Parakeet TDT: QVAC streams it in windows of 30 s at least (VIK transcribes its segments)');
  if (m && m.type === 'parakeet') return parakeetStream(o, m);
  need(m && m.type === 'whisper', 'transcribeStream on a model that is not whisper');
  need(o.emitVadEvents === true, 'transcribeStream: emitVadEvents expected');
  need(o.endOfTurnSilenceMs > 0, 'transcribeStream: endOfTurnSilenceMs expected');
  // Like QVAC: one stream at a time per model. The previous one is only released a little AFTER it drains.
  if (m.streamActive) {
    calls.push({ fn: 'transcribeStream:refused' });
    m.refusals = (m.refusals || 0) + 1;
    need(m.refusals < 2, 'transcribeStream: refused twice in a row (STREAMING_SESSION_ACTIVE)');
    throw Object.assign(new Error('A streaming session is already active for this model'), { code: 'STREAMING_SESSION_ACTIVE' });
  }
  m.refusals = 0;
  m.streamActive = true;
  const release = () => setTimeout(() => { m.streamActive = false; }, 80);
  let released = false;
  const q = new Queue();
  const handle = { q, release: () => releaseOnce() };
  const releaseOnce = () => { openStreams.delete(handle); if (!released) { released = true; release(); } };
  openStreams.add(handle);
  q.onDrained = releaseOnce;
  let speaking = false; let above = 0; let below = 0; let seg = 0; let eot = true; let carry = Buffer.alloc(0);
  const BLOCK = 1600;
  let n = 0;
  return {
    write(buf) {
      need(buf instanceof Uint8Array, 'write: Uint8Array expected');
      carry = carry.length ? Buffer.concat([carry, buf]) : Buffer.from(buf);
      while (carry.length >= BLOCK) {
        const b = carry.subarray(0, BLOCK); carry = carry.subarray(BLOCK);
        let s = 0; for (let i = 0; i < b.length; i += 2) { const v = b.readInt16LE(i) / 32768; s += v * v; }
        const level = Math.sqrt(s / (b.length / 2));
        if (level > 0.03) { above += 50; below = 0; if (!speaking && above >= 150) { speaking = true; seg = 0; eot = false; q.push({ type: 'vad', speaking: true, probability: 1, source: 'silero' }); } if (speaking) seg += 50; }
        else {
          above = 0; below += 50;
          if (speaking && below >= 300) { speaking = false; q.push({ type: 'vad', speaking: false, probability: 0, source: 'silero' }); q.push({ type: 'text', text: ` Sentence ${++n} heard by the fake whisper.` }); }
          if (!speaking && !eot && below >= o.endOfTurnSilenceMs) { eot = true; q.push({ type: 'endOfTurn', source: 'whisper', silenceDurationMs: below }); }
        }
      }
    },
    end() { q.end(); },
    destroy() { q.end(); releaseOnce(); },
    [Symbol.asyncIterator]() { return q[Symbol.asyncIterator](); },
  };
}

/**
 * A Parakeet stream, as TranscribePsy behaves (measured on 2026-12-14): plain-string pieces that cut through words,
 * no VAD and no end of turn; the last piece only comes out when the stream ends; and a stream whose first half
 * second is background noise invents "Thank you." (the adapter must not feed it noise before the speech).
 */
function parakeetStream(o, m) {
  need(o.emitVadEvents === undefined && o.endOfTurnSilenceMs === undefined, 'transcribeStream (parakeet): emitVadEvents and endOfTurnSilenceMs are Whisper-only');
  need(!m.streamActive, 'transcribeStream (parakeet): a second stream while one is open (one at a time per model)');
  m.streamActive = true;
  const q = new Queue();
  let carry = Buffer.alloc(0);
  let blocks = 0; let speech = 0; let noiseFirst = 0; let given = 0;
  const BLOCK = 1600;                                    // 50 ms
  const sentence = `Sentence ${(m.heard = (m.heard || 0) + 1)} heard by the fake parakeet.`;
  q.onDrained = () => setTimeout(() => { m.streamActive = false; }, 80);
  return {
    write(buf) {
      need(buf instanceof Uint8Array, 'write: Uint8Array expected');
      carry = carry.length ? Buffer.concat([carry, buf]) : Buffer.from(buf);
      while (carry.length >= BLOCK) {
        const b = carry.subarray(0, BLOCK); carry = carry.subarray(BLOCK);
        let s = 0; for (let i = 0; i < b.length; i += 2) { const v = b.readInt16LE(i) / 32768; s += v * v; }
        const level = Math.sqrt(s / (b.length / 2));
        blocks++;
        if (blocks <= 10 && !speech && level > 0.0005 && level <= 0.03) noiseFirst++;
        if (blocks === 10 && noiseFirst >= 10) q.push('Thank you.');
        // every 500 ms of speech, 7 more characters of its sentence (cutting through words)
        if (level > 0.03 && ++speech % 10 === 0 && given < sentence.length - 7) { q.push(sentence.slice(given, given + 7)); given += 7; }
      }
    },
    // the last words only come out now
    end() { if (given) q.push(sentence.slice(given)); q.end(); },
    destroy() { q.end(); m.streamActive = false; },
    [Symbol.asyncIterator]() { return q[Symbol.asyncIterator](); },
  };
}

/**
 * transcribe({modelId, audioChunk}): Parakeet on one segment (16-bit PCM, 16 kHz, mono), the whole text at once, like
 * QVAC 0.27: a promise with requestId and stats. One job at a time per model. Its marker for no speech:
 * "[No speech detected]" (when the segment's level stays under 0.03).
 */
export function transcribe(o) {
  const m = models.get(o.modelId);
  const buf = o.audioChunk;
  calls.push({ fn: 'transcribe', bytes: buf && buf.length });
  need(m && m.type === 'parakeet' && m.tdt, 'transcribe on a model that is not Parakeet TDT (VIK only transcribes segments with Parakeet TDT)');
  need(buf instanceof Uint8Array && buf.length % 2 === 0, 'transcribe: 16-bit PCM in a Uint8Array expected');
  need(!(m && m.transcribing), 'transcribe: a second job while one is running (QVAC refuses it)');
  if (m) m.transcribing = true;
  let peak = 0;
  if (buf instanceof Uint8Array) for (let i = 0; i + 1 < buf.length; i += 2) { const v = Math.abs(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength).readInt16LE(i)) / 32768; if (v > peak) peak = v; }
  const p = new Promise((resolve) => setTimeout(() => {
    if (m) m.transcribing = false;
    resolve(peak > 0.03 ? ` Sentence ${++m.heard} heard by the fake parakeet.` : '[No speech detected]');
  }, 30));
  if (m) m.heard = m.heard || 0;
  return Object.assign(p, { requestId: `t${nextId++}`, stats: Promise.resolve({ audioDuration: (buf.length / 2 / 16) | 0 }) });
}

export function completion(o) {
  calls.push({ fn: 'completion', history: o.history, generationParams: o.generationParams });
  const m = models.get(o.modelId);
  need(m && m.type === 'llm', 'completion on a model that is not llm');
  need(o.stream === true, 'completion: stream:true expected');
  need(Array.isArray(o.history) && o.history[0] && o.history[0].role === 'system', 'completion: the system prompt must be the first message');
  const requestId = `r${nextId++}`;
  const q = new Queue();
  let cancelled = false;
  const reply = '<think>\n\n</think>\n\nHello, I am the fake model. Would you like to see room A or room B? [[choices: Room A | Room B]]';
  const words = reply.split(/(?<=\s)/);
  let i = 0;
  let rejectFinal; let resolveFinal;
  const final = new Promise((res, rej) => { resolveFinal = res; rejectFinal = rej; });
  final.catch(() => {});
  const tick = () => {
    if (cancelled) { q.push({ type: 'completionDone', stopReason: 'cancelled' }); q.end(); rejectFinal(Object.assign(new Error('cancelled'), { code: 52419 })); return; }
    if (i >= words.length) { q.push({ type: 'completionDone', stopReason: 'eos' }); q.end(); resolveFinal({ contentText: reply }); running.delete(requestId); return; }
    q.push({ type: 'contentDelta', text: words[i++] });
    setTimeout(tick, 15);
  };
  setTimeout(tick, 100);
  running.set(requestId, { cancel() { cancelled = true; } });
  return { requestId, events: q, final };
}

export function textToSpeech(o) {
  const m = models.get(o.modelId);
  const eng = m && m.config && m.config.ttsEngine;
  calls.push({ fn: 'textToSpeech', text: o.text, stream: o.stream, engine: eng, description: o.description, voice: o.voice });
  need(m && m.type === 'tts', 'textToSpeech on a model that is not tts');
  need(typeof o.text === 'string' && o.text.length > 0, 'textToSpeech: empty text');
  need(!/\[\[|<think>|\*\*/.test(o.text), `textToSpeech: the text is not cleaned up (${o.text})`);
  const desc = PARLER_DESCRIPTION.filter((k) => o[k] !== undefined);
  const template = PARLER_TEMPLATE.filter((k) => o[k] !== undefined);
  need(!(desc.length && template.length), 'textToSpeech: description and the voice-template fields (voice…) are mutually exclusive');
  need(desc.every((k) => typeof o[k] === 'string' && o[k].length > 0), 'textToSpeech: an empty description');
  if (eng && eng !== 'parler') need(!desc.length && !template.length, `textToSpeech: ${[...desc, ...template].join(', ')} is Parler-only (refused by ${eng})`);
  const requestId = `r${nextId++}`;
  const rate = TTS_RATE[eng] || 44100;
  const n = Math.round(rate * Math.min(3, 0.05 * o.text.length));
  const samples = new Array(n);
  for (let k = 0; k < n; k++) samples[k] = Math.round(8000 * Math.sin(2 * Math.PI * 180 * k / rate) * Math.sin(Math.PI * k / n));
  let cancelled = false;
  // as QVAC tts-ggml 0.10.2 (measured 2026-11-16): a cancelled Supertonic sentence leaves the engine cancelled, and
  // every later sentence fails "cancelled before duration" until the voice is loaded again
  running.set(requestId, { cancel() {
    cancelled = true;
    if (eng === 'supertonic') { m.poisoned = true; need(false, 'cancel on a Supertonic sentence: the voice then stays silent until it is reloaded (QVAC tts-ggml 0.10.2)'); }
  } });
  const poisoned = m.poisoned;
  const buffer = new Promise((res, rej) => setTimeout(() => (cancelled ? rej(new Error('cancelled'))
    : poisoned ? rej(new Error('supertonic.synthesize: Supertonic Engine: cancelled before duration')) : res(samples)), 40));
  buffer.catch(() => {});
  return { requestId, buffer, sampleRate: Promise.resolve(rate), done: buffer.then(() => true, () => false) };
}

export async function textToSpeechStream(o) {
  calls.push({ fn: 'textToSpeechStream' });
  const q = new Queue();
  const requestId = `r${nextId++}`;
  let chain = Promise.resolve();
  return {
    requestId,
    write(t) {
      chain = chain.then(async () => {
        const voiceFields = Object.fromEntries([...PARLER_DESCRIPTION, ...PARLER_TEMPLATE].filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
        const r = textToSpeech({ modelId: o.modelId, text: String(t).trim(), ...voiceFields });
        const b = await r.buffer.catch(() => []);
        if (b.length) q.push({ type: 'textToSpeechStream', buffer: b, sampleRate: await r.sampleRate, sentenceChunk: String(t).trim(), done: false });
      });
    },
    end() { chain = chain.then(() => { q.push({ buffer: [], done: true }); q.end(); }); },
    destroy() { q.end(); },
    [Symbol.asyncIterator]() { return q[Symbol.asyncIterator](); },
  };
}
