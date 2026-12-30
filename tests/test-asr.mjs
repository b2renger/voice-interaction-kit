// Speech recognition with Parakeet and TinyASR: VIK's own voice detection and the stream they share.
//   the segmenter (app/src/engines/segmenter.mjs): speech start, padding, the two thresholds, the end of a segment,
//     the end of turn, a segment too long;
//   the stream (engines/segmented-asr.mjs) with a fake recognizer: texts in order, one per segment, live words,
//     a recognizer that fails;
//   a conversation (session.mjs) fed those events: a noise-only segment does not hold the turn, live words shown;
//   Silero VAD (engines/vad.mjs) for real, when onnxruntime-node is installed, on LibriSpeech voices;
//   TinyASR (engines/tinyasr.mjs): its WebAssembly builds load in this Node, its words become text, and, when one of
//     its models is on this computer (~/.qvac/models/tinyasr-en-ru-uk.tzf), it recognizes a LibriSpeech voice.
//   node tests/test-asr.mjs
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, check, skip, summary, until, sleep } from './helpers.mjs';

const src = (p) => pathToFileURL(join(ROOT, 'app', 'src', p)).href;
const { createSegmenter, WINDOW_MS } = await import(src('engines/segmenter.mjs'));
const { openSegmentedAsr, segmenterSettings } = await import(src('engines/segmented-asr.mjs'));
const { createSileroVad, VAD_WINDOW } = await import(src('engines/vad.mjs'));
const { createTinyAsr, wordsText, TINYASR_WASM_DIR } = await import(src('engines/tinyasr.mjs'));
const { Session } = await import(src('session.mjs'));
const { mutex } = await import(src('util.mjs'));

// — the segmenter, fed probabilities window by window (32 ms) —
function runSegmenter(o, probs) {
  const ev = [];
  let audioWindows = 0;
  const seg = createSegmenter(o, {
    onStart: () => ev.push(['start', audioWindows]),
    onAudio: (a) => { audioWindows += a.length / VAD_WINDOW; },
    onEnd: (a) => ev.push(['end', a.length / VAD_WINDOW]),
    onEndOfTurn: () => ev.push(['eot']),
  });
  probs.forEach((p, i) => { seg.push(new Float32Array(VAD_WINDOW).fill(i), p); });
  return { ev, audioWindows };
}
const windows = (ms) => Math.round(ms / WINDOW_MS);
const repeat = (p, ms) => new Array(windows(ms)).fill(p);
const base = { threshold: 0.45, minSpeechMs: 256, minSilenceMs: 320, padMs: 96, maxSpeechS: 30, endSilenceMs: 800 };
{
  const r = runSegmenter(base, [...repeat(0.02, 500), ...repeat(0.9, 160), ...repeat(0.02, 2000)]);
  check(r.ev.length === 0, 'segmenter: a sound shorter than minSpeechMs is no speech, and ends no turn', r.ev);
}
{
  const r = runSegmenter(base, [...repeat(0.02, 500), ...repeat(0.9, 1000), ...repeat(0.02, 2000)]);
  const end = r.ev.find((e) => e[0] === 'end');
  check(r.ev.map((e) => e[0]).join() === 'start,end,eot', 'segmenter: speech → start, end, then one end of turn', r.ev);
  check(end && end[1] === windows(96) + windows(1000) + windows(320), 'segmenter: the segment = the padding before, the speech, the silence that ended it', end);
  check(r.audioWindows === end[1], '... and its audio came live (onAudio), window by window, the same', r.audioWindows);
}
{
  // 0.38: under the threshold (0.45) but above the silence threshold (0.30): the speech goes on
  const r = runSegmenter(base, [...repeat(0.9, 600), ...repeat(0.38, 800), ...repeat(0.9, 400), ...repeat(0.02, 1500)]);
  check(r.ev.filter((e) => e[0] === 'end').length === 1, 'segmenter: a voice hovering just under the threshold does not cut the sentence (two thresholds)', r.ev);
}
{
  // two sentences 500 ms apart: two segments, ONE end of turn (after the last), 800 ms after it
  const r = runSegmenter(base, [...repeat(0.9, 700), ...repeat(0.02, 500), ...repeat(0.9, 700), ...repeat(0.02, 760), ...repeat(0.02, 1000)]);
  check(r.ev.map((e) => e[0]).join() === 'start,end,start,end,eot', 'segmenter: a short pause makes two segments, and the turn ends after the last one only', r.ev);
}
{
  const r = runSegmenter({ ...base, endSilenceMs: 800 }, [...repeat(0.9, 700), ...repeat(0.02, 640)]);
  check(!r.ev.some((e) => e[0] === 'eot'), 'segmenter: no end of turn before endSilenceMs of silence', r.ev);
}
{
  const r = runSegmenter({ ...base, maxSpeechS: 1 }, [...repeat(0.9, 2500), ...repeat(0.02, 1500)]);
  check(r.ev.map((e) => e[0]).join() === 'start,end,start,end,start,end,eot', 'segmenter: speech longer than maxSpeechS is cut and goes on at once', r.ev);
}
check(segmenterSettings({ endSilenceMs: 250, endSensitivity: 'low', startSensitivity: 'low' }).minSilenceMs === 150 && segmenterSettings({ startSensitivity: 'low' }).threshold === 0.6
  && segmenterSettings({}).minSilenceMs === 300 && segmenterSettings({ endSensitivity: 'low' }).minSilenceMs === 500,
'segmenter settings: the same as Whisper\'s vad_params (threshold, silence kept shorter than the end of turn)');

// — the stream, with the fake voice detection (the level) and a fake recognizer —
process.env.VIK_VAD_FAKE = 'energy';
const fakeVad = createSileroVad({});
const tone = (sec, level) => {
  const b = Buffer.alloc(Math.round(sec * 16000) * 2);
  for (let k = 0; k < b.length / 2; k++) b.writeInt16LE(Math.round(level * 32767 * Math.sin(2 * Math.PI * 180 * k / 16000)), k * 2);
  return b;
};
const speech = (parts) => Buffer.concat(parts.map(([sec, level]) => tone(sec, level)));
async function feed(stream, buf, step = 3201) {   // odd sizes: a sample cut in two must survive
  for (let i = 0; i < buf.length; i += step) stream.write(buf.subarray(i, i + step));
  await stream.settled();
}
{
  const ev = [];
  let n = 0;
  const recognizers = [];
  const stream = openSegmentedAsr({
    vad: fakeVad, opts: { endSilenceMs: 600 },
    cb: { onVad: (v) => ev.push(`vad:${v}`), onText: (t, i) => ev.push(`text:${t}:${!!(i && i.segment)}`), onPartial: (t) => ev.push(`partial:${t}`), onEndOfTurn: () => ev.push('eot'), onError: (e) => ev.push(`error:${e.message}`) },
    makeRecognizer: (onPartial) => {
      const k = ++n; let samples = 0;
      const r = {
        start() {}, audio(a) { samples += a.length; if (samples > 8000 && samples - a.length <= 8000) onPartial(`words ${k}`); },
        finish: (a) => new Promise((res, rej) => setTimeout(() => (k === 3 ? rej(new Error('the recognizer failed')) : res(k === 2 ? ' [No speech detected] ' : `Sentence ${k} (${Math.round(a.length / 16)} ms)`)), k === 1 ? 120 : 10)),
        close() {},
      };
      recognizers.push(r);
      return r;
    },
  });
  await feed(stream, speech([[0.3, 0.001], [1, 0.3], [0.5, 0.001], [0.4, 0.3], [0.9, 0.001], [0.6, 0.3], [1, 0.001]]));
  const texts = ev.filter((e) => e.startsWith('text:'));
  check(texts.length === 3 && /^text:Sentence 1 \(\d+ ms\):true$/.test(texts[0]) && texts[1] === 'text::true' && texts[2] === 'text::true',
    'stream: one text per segment, in order even when the first takes longer; "[No speech detected]" and a failure become "" (still the segment\'s)', texts);
  const len = Number((texts[0].match(/\((\d+) ms\)/) || [])[1]);
  check(len >= 1000 + 64 && len <= 1000 + 100 + 350, 'stream: the recognizer gets the whole segment (its padding and the silence that ended it)', len);
  check(ev.includes('error:the recognizer failed'), 'stream: a recognizer that fails is reported (onError)', ev);
  check(ev.filter((e) => e === 'eot').length === 2 && ev.indexOf('vad:true') < ev.indexOf('partial:words 1') && ev.indexOf('partial:words 1') < ev.indexOf('vad:false'),
    'stream: live words while the segment is spoken, and an end of turn after each long silence', ev);
  stream.close();
  const before = ev.length;
  stream.write(tone(1, 0.3));
  await sleep(100);
  check(ev.length === before, 'stream: closed, it hears nothing more', ev.slice(before));
}

// — a conversation fed these events —
{
  let cb = null;
  const ws = new EventEmitter();
  const sent = [];
  ws.sendJson = (o) => sent.push(o);
  ws.send = () => {}; ws.close = () => {};
  const engine = {
    info: () => ({ engine: 'test', voices: [], models: {} }),
    prepare: async () => {},
    openAsr: (_, c) => { cb = c; return { write() {}, close() {} }; },
    generate: () => ({ done: new Promise(() => {}), cancel() {} }),
    speak: () => ({ frames: (async function* () {})(), write() {}, end() {}, cancel() {} }),
  };
  const session = new Session(ws, engine, mutex(), () => {});
  ws.emit('message', JSON.stringify({ type: 'start', settings: { name: 'T', persona: 'A test.', greeting: '', endSilenceMs: 600 } }), false);
  await until(() => cb && sent.some((m) => m.type === 'ready'), 3000);
  cb.onVad(true); cb.onPartial('Hello the'); cb.onPartial('Hello there');
  check(sent.filter((m) => m.type === 'user.partial').map((m) => m.text).join('|') === 'Hello the|Hello there', 'conversation: the words so far are shown as they come (user.partial)', sent.filter((m) => m.type === 'user.partial'));
  cb.onVad(false); cb.onText('Hello there.', { segment: true });
  cb.onVad(true); cb.onPartial('how'); cb.onVad(false);
  check(sent.filter((m) => m.type === 'user.partial').pop().text === 'Hello there. how', '... after the turn\'s text so far');
  cb.onPartial('late words');
  check(sent.filter((m) => m.type === 'user.partial').pop().text === 'Hello there. how', '... and none once the segment has ended (its text is coming)');
  const t0 = Date.now();
  cb.onEndOfTurn();
  await sleep(50);
  check(!sent.some((m) => m.type === 'user.text'), 'conversation: the end of turn waits for the last segment\'s text');
  cb.onText('', { segment: true });
  await until(() => sent.some((m) => m.type === 'user.text'), 1000);
  const ut = sent.find((m) => m.type === 'user.text');
  check(ut && ut.text === 'Hello there.' && Date.now() - t0 < 1000, 'conversation: a segment that was only noise ("") lets the turn end at once, not 2.5 s later', { ut, ms: Date.now() - t0 });
  session.close && session.close();
}

// — Silero VAD for real (onnxruntime-node and models/silero-vad-v6.3.onnx) —
delete process.env.VIK_VAD_FAKE;
{
  const logs = [];
  const vad = createSileroVad({ modelPath: join(ROOT, 'app', 'models', 'silero-vad-v6.3.onnx'), log: (m) => logs.push(m) });
  if (!(await vad.ready())) skip('Silero VAD for real: onnxruntime-node is not installed here', logs.join(' '));
  else {
    const pcm = (f) => { const b = readFileSync(join(ROOT, 'tests', 'fixtures', 'voices', f)); const a = new Float32Array(b.length / 2); for (let i = 0; i < a.length; i++) a[i] = b.readInt16LE(i * 2) / 32768; return a; };
    const s = vad.stream();
    const voice = await s.probs(pcm('a1.pcm'));
    const quiet = await vad.stream().probs(new Float32Array(16000).map((_, i) => 0.003 * Math.sin(i)));
    const share = voice.filter((p) => p > 0.5).length / voice.length;
    check(voice.length === Math.floor(32000 / VAD_WINDOW) && share > 0.6 && quiet.every((p) => p < 0.2),
      'Silero VAD (v6.3, onnxruntime): a LibriSpeech voice is speech, a near-silence is not', { share: share.toFixed(2), quietMax: Math.max(...quiet).toFixed(3) });
    const tones = await vad.stream().probs(new Float32Array(16000).map((_, k) => 0.3 * Math.sin(2 * Math.PI * 180 * k / 16000)));
    check(tones.filter((p) => p > 0.5).length < tones.length / 2, '... and a steady tone is not a voice (it is not just loudness)', Math.max(...tones).toFixed(2));
    await vad.close();
  }
}

// — TinyASR —
check(wordsText([{ text: 'Hello,' }, { text: 'world' }, { text: '!', join: true }, { text: 'Ça' }, { text: 'va' }]) === 'Hello, world! Ça va', 'TinyASR: its words become text (join: no space before)');
{
  const env = { now: () => performance.now() / 1000 };
  const builds = ['tinyasr-relaxed.wasm', 'tinyasr.wasm'].map((f) => {
    try { return new WebAssembly.Instance(new WebAssembly.Module(readFileSync(join(TINYASR_WASM_DIR, f))), { env }).exports.tinyasr_version(); } catch (e) { return e.message; }
  });
  check(builds[1] === 10 && (builds[0] === 10 || /relaxed|SIMD|opcode/i.test(String(builds[0]))), `TinyASR: its WebAssembly builds load in Node ${process.versions.node} (library version 10)`, builds);
  const models = join(homedir(), '.qvac', 'models');
  if (!existsSync(join(models, 'tinyasr-en-ru-uk.tzf'))) skip('TinyASR recognizing a voice: its English model is not on this computer (~/.qvac/models/tinyasr-en-ru-uk.tzf)');
  else {
    const t = createTinyAsr({ modelsDir: () => models, vadPath: join(ROOT, 'app', 'models', 'silero-vad-v6.3.onnx') });
    const langs = await t.load('en-ru-uk');
    const b = Buffer.concat([readFileSync(join(ROOT, 'tests', 'fixtures', 'voices', 'a1.pcm')), readFileSync(join(ROOT, 'tests', 'fixtures', 'voices', 'b1.pcm'))]);
    const a = new Float32Array(b.length / 2); for (let i = 0; i < a.length; i++) a[i] = b.readInt16LE(i * 2) / 32768;
    const partials = [];
    const r = t.recognizer('en-ru-uk', 'en', (p) => partials.push(p));
    r.start();
    for (let i = 0; i < a.length; i += 1600) { r.audio(a.subarray(i, i + 1600)); await sleep(5); }
    const text = await r.finish();
    check(langs.join() === 'en,ru,uk' && text.split(' ').length >= 6 && partials.length >= 2 && /^[A-Z]/.test(text),
      'TinyASR for real: LibriSpeech voices become text (capitalized), with words shown on the way', { text, partials: partials.length });
    await t.close();
  }
}

process.exit(summary() ? 1 : 0);
