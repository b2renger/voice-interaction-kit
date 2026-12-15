// A FAKE libvosk (the functions app/src/engines/vosk.mjs calls through koffi), without any model: VIK_VOSK_API=<this file>.
// A recognizer "hears" the loud samples it is given; its final text names how much speech it got.
let n = 0;
export const calls = [];
const level = (buf) => { let s = 0; const k = buf.length >> 1; for (let i = 0; i < k; i++) { const v = buf.readInt16LE(i * 2) / 32768; s += v * v; } return Math.sqrt(s / Math.max(1, k)); };
export default {
  logLevel() {},
  model(path) { calls.push({ fn: 'model', path }); return { path }; },
  freeModel(m) { calls.push({ fn: 'freeModel', path: m.path }); },
  recognizer(m, rate) { calls.push({ fn: 'recognizer', rate }); return { id: ++n, speech: 0, freed: false }; },
  accept: Object.assign(() => { throw new Error('fake: use accept.async (koffi\'s worker threads)'); }, {
    async(r, buf, len, cb) {
      if (r.freed) { cb(new Error('fake: a freed recognizer')); return; }
      if (level(Buffer.from(buf)) > 0.03) r.speech += len / 32000;
      setTimeout(() => cb(null, 0), 2);
    },
  }),
  result() { return '{"text": ""}'; },
  final(r) { return JSON.stringify({ text: r.speech >= 0.5 ? `phrase ${r.id} du faux vosk` : '' }); },
  free(r) { r.freed = true; calls.push({ fn: 'free', id: r.id }); },
};
