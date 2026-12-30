// The backend configuration: config.json merged with the default values.
import { readFileSync, existsSync } from 'node:fs';

export function loadConfig(file) {
  const base = {
    port: 8790, host: '127.0.0.1', download: 'http', warmup: true,
    // where the voices QVAC serves only peer-to-peer (blocked by many school networks) are downloaded over HTTPS:
    // the "models" release (.github/workflows/models.yml), or a folder on the school's own web server; "" = none
    modelMirror: 'https://github.com/b2renger/voice-interaction-kit/releases/download/models/',
    // the app looks for a new version at launch and every hour (electron/updates.cjs); false = only Files → Check for updates
    updates: true,
    // the pages that can open a conversation (cables.gl, the studio, offline cables); ["*"] = all
    allowedOrigins: ['https://cables.gl', 'https://sandbox.cables.gl', 'https://dev.cables.gl', 'http://localhost:*', 'http://127.0.0.1:*', 'cables:*', 'file:*', 'https://editor.p5js.org', 'https://preview.p5js.org'],
    models: {
      // choices: the models the window offers (QVAC catalogue names, Hugging Face downloads); src is the default
      // speech recognition: Parakeet by default (engines/qvac.mjs: the three kinds); fallback: the Whisper that listens
      // when Parakeet or TinyASR cannot; vad: Whisper's voice detection (QVAC); vadModel: VIK's (Parakeet, TinyASR);
      // parakeet.useGpu: Parakeet on the graphics card (off: the language model needs it more; on a Mac, Core ML is used
      // anyway); tinyasr.url: another copy of TinyASR's .tzf.gz models ('' = Hugging Face)
      asr: {
        src: 'PARAKEET_TDT_0_6B_V3_Q8_0', fallback: 'WHISPER_SMALL_Q8_0', vad: 'VAD_SILERO_5_1_2', vadModel: 'models/silero-vad-v6.3.onnx',
        language: 'en', useGpu: true, threads: 4, parakeet: { useGpu: false }, tinyasr: { url: '' },
        choices: [
          { src: 'PARAKEET_TDT_0_6B_V3_Q8_0', label: 'Parakeet v3 — the most accurate, and fast' },
          { src: 'TINYASR', label: 'TinyASR — light (37 MB per language), shows the words as they are spoken' },
          { src: 'WHISPER_TINY_Q8_0', label: 'Whisper tiny — the fastest, many mistakes, not for French' },
          { src: 'WHISPER_BASE_Q8_0', label: 'Whisper base — fast, a few mistakes, poor in French' },
          { src: 'WHISPER_SMALL_Q8_0', label: 'Whisper small — accurate in English, less in French' },
          { src: 'WHISPER_LARGE_V3_TURBO', label: 'Whisper large v3 turbo — accurate, slow without a graphics card' },
          // Parakeet streamed by QVAC (engines/qvac.mjs, openParakeet): 25 European languages, needs a graphics card or a Mac
          { src: 'PARAKEET_TRANSCRIBEPSY_250M_EU_Q8_0', label: 'TranscribePsy EU (experimental) — 25 European languages, good in French, needs a graphics card' },
          // Vosk (engines/vosk.mjs): not QVAC's; French only (another language: src listens)
          { src: 'VOSK_SMALL_FR', label: 'Vosk (French) — light and fast without a graphics card, less accurate on real voices' },
        ],
      },
      llm: {
        src: 'QWEN3_1_7B_INST_Q4', ctxSize: 4096, maxTokens: 320, thinking: false, useGpu: true,
        choices: [
          { src: 'QWEN3_600M_INST_Q4', label: 'Qwen3 0.6B — the fastest, simple replies' },
          { src: 'LLAMA_3_2_1B_INST_Q4_0', label: 'Llama 3.2 1B — fast, best in English' },
          { src: 'QWEN3_1_7B_INST_Q4', label: 'Qwen3 1.7B — balanced' },
          { src: 'QWEN3_5_2B_MTP_Q4_K_M', label: 'Qwen3.5 2B — fluent, but invents details more often' },
          { src: 'QWEN3_4B_Q4_K_M', label: 'Qwen3 4B — smarter, slower: a graphics card helps' },
          // measured on 2026-12-15 (a French agent, 6 questions on its knowledge): every fact right, nothing invented
          { src: 'QWEN3_5_4B_MTP_Q4_K_M', label: 'Qwen3.5 4B — follows the knowledge best, needs a graphics card' },
          { src: 'QWEN3_8B_INST_Q4_K_M', label: 'Qwen3 8B — the smartest here, needs a strong graphics card' },
        ],
      },
      // the decision model (docs/DESIGN.md, 3): an embedding model, and the range of its cosines (unrelated → same
      // meaning) when it compares two sentences, and when it searches the knowledge (agent/matcher.mjs)
      decide: { src: 'EMBEDDINGGEMMA_300M_Q8_0', name: 'EmbeddingGemma 300M', calibration: { similar: [0.55, 0.95], search: [0.35, 0.7] }, useGpu: true },
      tts: {
        src: 'TTS_MULTILINGUAL_SUPERTONIC3_Q8_0', engine: 'supertonic', language: 'en', voice: 'F1', speed: 1, steps: 5, useGpu: true, mode: 'sentence',
        // the other QVAC voice engine (setting localVoiceEngine): Chatterbox (multilingual; referenceAudio = optional
        // path of a WAV file to clone a voice)
        chatterbox: { src: 'TTS_T3_MULTILINGUAL_CHATTERBOX_Q4_0', s3gen: 'TTS_S3GEN_MULTILINGUAL_CHATTERBOX_Q4_0', referenceAudio: '' },
        // Audio8 (QVAC 0.27): multilingual, its own voice, reads the language from the text; a language model and
        // its audio decoder. Fast with a graphics card (or a Mac), slow on the processor alone.
        audio8: { src: 'TTS_LM_MULTILINGUAL_AUDIO8_Q4_0', decoder: 'TTS_CODEC_DECODER_AUDIO8_Q8_0' },
        // Zonos (ZONOS3-Mini, a voice designed with sliders): not a QVAC model (engines/zonos.mjs).
        // mode 'web': its in-browser engine runs in the studio's window (WebGPU); 'server': a Zonos server at url.
        // voice = a default voice's id or name ('' = the first one); token = a server's access token.
        // engineDir, models, modelsDir: where the engine and its model come from (engines/zonos-files.mjs)
        zonos: { mode: 'web', url: 'http://127.0.0.1:1919', voice: '', token: '' },
      },
    },
    // Smart Turn, the end-of-turn model (setting turnDetection: 'smart'): a path relative to the app folder, or absolute
    turn: { smartTurn: { model: 'models/smart-turn-v3.2-cpu.onnx', threshold: 0.5, threads: 1 } },
    defaults: { language: 'en', localVoice: 'F1', localSpeed: 1, endSilenceMs: 800, startSensitivity: 'high', endSensitivity: 'high' },
  };
  if (!existsSync(file)) return base;
  let user;
  try { user = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { console.error(`✖ ${file} is not valid JSON: ${e.message}`); process.exit(1); }
  return mergeConfig(base, user);
}

/** A config.json over another one: each section is merged, not replaced. */
export function mergeConfig(base, user) {
  const m = (user && user.models) || {};
  const tts = m.tts || {};
  const turn = (user && user.turn) || {};
  const bt = base.models.tts || {};
  return {
    ...base, ...user,
    models: {
      asr: { ...base.models.asr, ...m.asr },
      llm: { ...base.models.llm, ...m.llm },
      decide: { ...base.models.decide, ...m.decide },
      tts: { ...bt, ...tts, chatterbox: { ...bt.chatterbox, ...tts.chatterbox }, audio8: { ...bt.audio8, ...tts.audio8 }, zonos: { ...bt.zonos, ...tts.zonos } },
    },
    turn: { ...base.turn, ...turn, smartTurn: { ...(base.turn || {}).smartTurn, ...turn.smartTurn } },
    defaults: { ...base.defaults, ...((user && user.defaults) || {}) },
  };
}
