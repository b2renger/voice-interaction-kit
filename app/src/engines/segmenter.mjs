// Cuts the microphone's audio into speech segments, from the speech probability of each 32 ms window (Silero VAD,
// engines/vad.mjs), for the speech recognizers that take a finished stretch of speech (Parakeet) or a live one
// (TinyASR). It mirrors what whisper.cpp does inside QVAC with the same vad_params (engines/qvac.mjs, prepare):
//
//   onStart()              speech has started (it lasted minSpeechMs above the threshold): the stretch begins
//                          padMs before that speech
//   onAudio(float32)       the audio of the current segment, as it comes (its first call: the padding and the start)
//   onEnd(float32)         the segment has ended (minSilenceMs below the threshold), or reached maxSpeechS: its whole audio
//   onEndOfTurn()          endSilenceMs of silence after the last speech (once per turn)
//
// Two thresholds, as in Silero's own get_speech_timestamps: speech starts above `threshold` and only counts as
// silence below `threshold - 0.15`, so a voice hovering around the threshold does not cut a sentence in two.
// Pure logic, no model: tests feed it probabilities.
export const WINDOW_MS = 32;

export function createSegmenter(o = {}, cb = {}) {
  const threshold = num(o.threshold, 0.45);
  const negThreshold = Math.max(0.01, threshold - 0.15);
  const minSpeech = Math.max(1, Math.round(num(o.minSpeechMs, 250) / WINDOW_MS));
  const minSilence = Math.max(1, Math.round(num(o.minSilenceMs, 300) / WINDOW_MS));
  const pad = Math.max(0, Math.round(num(o.padMs, 100) / WINDOW_MS));
  const maxSpeech = Math.max(minSpeech + 1, Math.round(num(o.maxSpeechS, 30) * 1000 / WINDOW_MS));
  const endSilence = Math.max(minSilence, Math.round(num(o.endSilenceMs, 800) / WINDOW_MS));

  let speaking = false;
  let before = [];          // the windows before the speech: padding + the run that is not yet speech
  let run = 0;              // windows in a row above the threshold, before speech starts
  let segment = [];         // the windows of the current segment
  let quiet = 0;            // windows in a row below the low threshold, while speaking
  let sinceSpeech = 0;      // windows since the last speech ended (for the end of turn)
  let turnOpen = false;     // speech since the last end of turn

  const join = (list) => {
    const out = new Float32Array(list.reduce((n, w) => n + w.length, 0));
    let k = 0;
    for (const w of list) { out.set(w, k); k += w.length; }
    return out;
  };
  const start = (first) => {
    speaking = true; quiet = 0; turnOpen = true;
    segment = first;
    if (cb.onStart) cb.onStart();
    if (cb.onAudio && first.length) cb.onAudio(join(first));
  };
  const end = () => {
    speaking = false;
    const audio = join(segment);
    segment = []; before = []; run = 0; sinceSpeech = quiet;
    if (cb.onEnd) cb.onEnd(audio);
  };

  return {
    /** One window of audio and its speech probability. */
    push(win, p) {
      if (!speaking) {
        before.push(win);
        run = p >= threshold ? run + 1 : 0;
        if (run >= minSpeech) { start(before.slice(-(run + pad))); before = []; run = 0; return; }
        if (before.length > pad + minSpeech) before.shift();
        // a window that may be speech starting again is no silence: the countdown to the end of turn waits
        if (turnOpen && p < threshold && ++sinceSpeech >= endSilence) { turnOpen = false; if (cb.onEndOfTurn) cb.onEndOfTurn(); }
        return;
      }
      segment.push(win);
      if (cb.onAudio) cb.onAudio(win);
      quiet = p < negThreshold ? quiet + 1 : 0;
      if (quiet >= minSilence) { end(); if (sinceSpeech >= endSilence) { turnOpen = false; if (cb.onEndOfTurn) cb.onEndOfTurn(); } return; }
      if (segment.length >= maxSpeech) { end(); sinceSpeech = 0; start([]); }  // too long: cut, and go on at once
    },
    get speaking() { return speaking; },
  };
}

function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
