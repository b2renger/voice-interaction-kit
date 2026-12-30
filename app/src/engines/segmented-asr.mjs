// The recognition stream (openAsr, see engines/qvac.mjs) of the speech recognizers that bring no voice detection of
// their own through QVAC: Parakeet and TinyASR. Silero VAD (engines/vad.mjs) hears the speech, the segmenter
// (engines/segmenter.mjs) cuts it, and a recognizer turns each segment into text. The events are Whisper's, so a
// conversation (session.mjs) cannot tell the difference:
//   onVad(true)  speech starts · onVad(false)  the segment ended · onText(text, {segment: true})  its text (possibly
//   '' : noise), one per segment, in order · onEndOfTurn()  the silence of endSilenceMs · onPartial(text)  the words
//   of the segment so far (TinyASR only: live captions) · onError(e)
//
// makeRecognizer(onPartial) → {start(), audio(float32), finish(float32 whole segment) → Promise<text>, close()}
import { VAD_WINDOW } from './vad.mjs';
import { createSegmenter } from './segmenter.mjs';
import { clamp, num } from '../util.mjs';

/** The segmenter's settings from the conversation's (the same as Whisper's vad_params, engines/qvac.mjs). */
export function segmenterSettings(opts = {}) {
  const endSilenceMs = clamp(num(opts.endSilenceMs, 800), 200, 5000);
  return {
    threshold: opts.startSensitivity === 'low' ? 0.6 : 0.45,
    minSpeechMs: 250,
    minSilenceMs: Math.min(opts.endSensitivity === 'low' ? 500 : 300, Math.max(150, endSilenceMs - 150)),
    padMs: 100,
    maxSpeechS: 30,
    endSilenceMs,
  };
}

/** QVAC's "nothing heard" markers ([No speech detected], [BLANK_AUDIO]…) are no text. */
const cleanText = (t) => String(t || '').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();

export function openSegmentedAsr({ vad, makeRecognizer, opts = {}, cb }) {
  const stream = vad.stream();
  let closed = false;
  let rec = null;                    // the recognizer of the segment being spoken
  let texts = Promise.resolve();     // the segments' texts, delivered in order
  let carry = new Float32Array(0);
  let carryByte = null;              // an odd byte left from a write
  let chain = Promise.resolve();
  let vadFailed = false;

  const seg = createSegmenter(segmenterSettings(opts), {
    onStart() {
      if (closed) return;
      cb.onVad(true);
      const r = makeRecognizer((text) => { if (!closed && rec === r && cb.onPartial) cb.onPartial(text); });
      rec = r;
      r.start();
    },
    onAudio(audio) { if (rec) rec.audio(audio); },
    onEnd(audio) {
      const r = rec;
      rec = null;
      if (closed || !r) return;
      cb.onVad(false);
      texts = texts.then(() => r.finish(audio)).then(
        (t) => { if (!closed) cb.onText(cleanText(t), { segment: true }); },
        // the segment is done (its turn does not wait for it), then the error: the conversation reopens the stream
        (e) => { if (!closed) { cb.onText('', { segment: true }); cb.onError(e); } },
      );
    },
    onEndOfTurn() { if (!closed) cb.onEndOfTurn(); },
  });

  /** 16-bit PCM (little-endian) → float samples, keeping an odd byte for the next write. */
  function toFloat(buf) {
    let b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
    if (carryByte) { b = Buffer.concat([carryByte, b]); carryByte = null; }
    if (b.length & 1) { carryByte = Buffer.from(b.subarray(b.length - 1)); b = b.subarray(0, b.length - 1); }
    const out = new Float32Array(b.length >> 1);
    for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(i * 2) / 32768;
    return out;
  }

  return {
    write(buf) {
      if (closed || vadFailed) return;
      const f = toFloat(buf);
      const all = new Float32Array(carry.length + f.length);
      all.set(carry, 0); all.set(f, carry.length);
      const n = all.length - (all.length % VAD_WINDOW);
      carry = all.slice(n);
      if (!n) return;
      const audio = all.subarray(0, n);
      chain = chain.then(async () => {
        if (closed) return;
        let probs;
        try { probs = await stream.probs(audio); } catch (e) {
          if (!vadFailed && !closed) { vadFailed = true; cb.onError(e); }
          return;
        }
        for (let i = 0; i < probs.length && !closed; i++) seg.push(audio.subarray(i * VAD_WINDOW, (i + 1) * VAD_WINDOW), probs[i]);
      });
    },
    close() {
      if (closed) return;
      closed = true;
      if (rec) { rec.close(); rec = null; }
    },
    /** For the tests: resolves once every write so far is through the segmenter and every text delivered. */
    settled() { return chain.then(() => texts); },
  };
}
