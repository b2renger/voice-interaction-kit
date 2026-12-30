// Silero VAD v6.3 (MIT, models/silero-vad-v6.3.onnx): the voice detection of the speech recognizers that bring none
// of their own through QVAC (Parakeet, TinyASR). Whisper keeps QVAC's (Silero v5.1.2 inside whisper.cpp).
//
//   createSileroVad({modelPath, threads, log}) →
//     {name, ready(): Promise<boolean>, stream(): {probs(Float32Array) → Promise<number[]>}, close()}
//
// stream() is the state of one recognition stream (Silero is recurrent); probs() takes a whole number of windows of
// VAD_WINDOW samples (16 kHz mono float) and gives the probability of speech of each one. The model is shared.
// As in Silero's own wrapper (utils_vad.OnnxWrapper), each window goes in with the last 64 samples before it.
//
// The runtime, onnxruntime-node, is the OPTIONAL dependency Smart Turn and the speaker model use: loaded with import()
// the first time. If it (or the model) is missing, ready() resolves false and the reason is logged once: the engine
// then listens with Whisper (engines/qvac.mjs).
//
// Test hook: VIK_VAD_FAKE=energy → a window is speech when its level (RMS) is above 0.03, as in the simulated
// engine and the fake QVAC (no onnxruntime, no model).
import { existsSync } from 'node:fs';

export const VAD_RATE = 16000;
export const VAD_WINDOW = 512;                 // 32 ms at 16 kHz, Silero's window
const CONTEXT = 64;                            // samples of the window before, prepended (16 kHz)

export function createSileroVad({ modelPath, threads = 1, log = () => {} } = {}) {
  if (process.env.VIK_VAD_FAKE) return energyVad(String(process.env.VIK_VAD_FAKE));
  let ort = null;
  let session = null;
  const loading = (async () => {
    try {
      if (!modelPath) throw new Error('no model path (models.asr.vadModel in config.json)');
      if (!existsSync(modelPath)) throw new Error(`model not found: ${modelPath}`);
      let mod;
      try { mod = await import('onnxruntime-node'); } catch (e) {
        throw new Error(`the onnxruntime-node runtime is not installed (${String(e && e.message).split('\n')[0]})`);
      }
      ort = mod.default && mod.default.InferenceSession ? mod.default : mod;
      session = await ort.InferenceSession.create(modelPath, {
        executionMode: 'sequential', interOpNumThreads: 1, intraOpNumThreads: Math.max(1, Math.round(Number(threads) || 1)), graphOptimizationLevel: 'all',
      });
      return true;
    } catch (e) {
      log(`✖ voice detection (Silero VAD) unavailable: ${e && e.message ? e.message : e}`);
      return false;
    }
  })();

  return {
    name: 'silero-vad-v6.3',
    ready: () => loading,
    stream() {
      let state = new Float32Array(2 * 128);
      let context = new Float32Array(CONTEXT);
      let chain = Promise.resolve();
      return {
        /** Speech probabilities of consecutive windows (in order, even when called again before the last call ends). */
        probs(audio) {
          const run = chain.then(async () => {
            if (!(await loading) || !session) throw new Error('voice detection unavailable');
            const out = [];
            const sr = new ort.Tensor('int64', BigInt64Array.from([BigInt(VAD_RATE)]), []);
            for (let i = 0; i + VAD_WINDOW <= audio.length; i += VAD_WINDOW) {
              const x = new Float32Array(CONTEXT + VAD_WINDOW);
              x.set(context, 0);
              x.set(audio.subarray(i, i + VAD_WINDOW), CONTEXT);
              const r = await session.run({
                input: new ort.Tensor('float32', x, [1, x.length]),
                state: new ort.Tensor('float32', state, [2, 1, 128]),
                sr,
              });
              state = Float32Array.from(r.stateN.data);
              context = x.slice(x.length - CONTEXT);
              out.push(Number(r.output.data[0]));
            }
            return out;
          });
          chain = run.catch(() => {});
          return run;
        },
      };
    },
    async close() {
      try { if (session && session.release) await session.release(); } catch { /* released */ }
      session = null;
    },
  };
}

function energyVad(kind) {
  const ok = kind === 'energy';
  return {
    name: `silero-vad (fake: ${kind})`,
    ready: async () => ok,
    stream() {
      return {
        async probs(audio) {
          if (!ok) throw new Error('voice detection unavailable');
          const out = [];
          for (let i = 0; i + VAD_WINDOW <= audio.length; i += VAD_WINDOW) {
            let s = 0;
            for (let k = i; k < i + VAD_WINDOW; k++) s += audio[k] * audio[k];
            out.push(Math.sqrt(s / VAD_WINDOW) > 0.03 ? 0.95 : 0.02);
          }
          return out;
        },
      };
    },
    async close() {},
  };
}
