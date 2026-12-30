// The models on this computer, with the QVAC adapter on the fake SDK: a QVAC download is found by its name
// and size and loaded from its path (no network), and "Download all models" downloads only the missing ones,
// giving up on a peer-to-peer download that receives nothing.
//   node tests/test-models.mjs
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { ROOT, check, summary } from './helpers.mjs';

// a home folder of our own, set before the engine is imported (it reads ~/.qvac/models)
const home = mkdtempSync(join(tmpdir(), 'vik-home-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
const FAKE = pathToFileURL(join(ROOT, 'tests', 'fake-qvac-sdk.mjs')).href;
process.env.QVAC_SDK = FAKE;
process.env.VIK_VOSK_API = pathToFileURL(join(ROOT, 'tests', 'fake-vosk.mjs')).href;
delete process.env.QVAC_RPC_INIT_TIMEOUT_MS;
const fake = await import(FAKE);
const dir = join(home, '.qvac', 'models');
mkdirSync(dir, { recursive: true });
const whisperFile = join(dir, '0123456789abcdef_ggml-small-q8_0.bin');
writeFileSync(whisperFile, Buffer.alloc(fake.WHISPER_SMALL_Q8_0.expectedSize));
writeFileSync(join(dir, 'fedcba9876543210_supertonic3-q8_0.gguf'), Buffer.alloc(10));   // an interrupted download

const { loadConfig } = await import(pathToFileURL(join(ROOT, 'app', 'src', 'config.mjs')).href);
const { createQvacEngine, hideWorkerConsole, bigVoiceOnGpu, createLevelDetector } = await import(pathToFileURL(join(ROOT, 'app', 'src', 'engines', 'qvac.mjs')).href);
const config = loadConfig(join(home, 'none.json'));
check(config.models.asr.src === 'PARAKEET_TDT_0_6B_V3_Q8_0' && config.models.asr.fallback === 'WHISPER_SMALL_Q8_0', 'speech recognition: Parakeet by default, Whisper small when it cannot listen', config.models.asr);
// Whisper as the default in the checks below, which are about QVAC's files (found by name and size, downloaded,
// mirrored); Parakeet and TinyASR have their own part ("Parakeet and TinyASR"), with the defaults as they are
config.models.asr.src = 'WHISPER_SMALL_Q8_0';
const MIRROR = 'https://github.com/b2renger/voice-interaction-kit/releases/download/models/';
check(config.modelMirror === MIRROR && JSON.parse(readFileSync(join(ROOT, 'app', 'config.json'), 'utf8')).modelMirror === MIRROR,
  'the voices\' mirror: the "models" release, in the defaults and in config.json', config.modelMirror);
config.modelMirror = '';   // until "the mirror" below: QVAC's sources only
const logs = [];
const engine = await createQvacEngine(config, (m) => logs.push(m));
check(process.env.QVAC_RPC_INIT_TIMEOUT_MS === '180000', 'the QVAC worker gets 3 minutes to start (a cold start), not 30 s', process.env.QVAC_RPC_INIT_TIMEOUT_MS);

// — Windows: QVAC's worker (bare.exe) starts with no console window (an empty terminal, in 3.0.0) —
{
  const calls = [];
  let relays = 0;
  const cp = { spawn(file, args, opts) { calls.push({ file, args, opts }); return { stdout: { on: () => { relays++; } } }; } };
  hideWorkerConsole(cp, 'win32');
  hideWorkerConsole(cp, 'win32');   // applied once
  // QVAC 0.27 (bare-sidecar): a 4th channel, the worker's messages ('overlapped'), which must stay
  cp.spawn('C:\\VIK\\resources\\app\\node_modules\\bare-runtime-win32-x64\\bin\\bare.exe', ['worker.js', '{}'], { platform: 'win32', arch: 'x64', stdio: ['inherit', 'inherit', 'pipe', 'overlapped'] });
  const w = calls[0];
  check(calls.length === 1 && w.opts.windowsHide === true && w.opts.stdio.join() === 'ignore,pipe,pipe,overlapped' && w.opts.arch === 'x64' && w.args[0] === 'worker.js' && relays === 1,
    'the worker: windowsHide, no inherited handle, its output relayed once, its message channel kept (QVAC 0.27), the rest as QVAC asked', calls);
  cp.spawn('C:\\VIK\\Update.exe', ['--createShortcut=VIK.exe'], { detached: true, stdio: 'ignore' });
  check(calls[1].opts.windowsHide === undefined && calls[1].opts.stdio === 'ignore', 'any other program starts as before', calls[1]);
  const mac = { spawn() {} };
  const own = mac.spawn;
  hideWorkerConsole(mac, 'darwin');
  check(mac.spawn === own, 'on a Mac (or Linux) nothing changes');
  const real = (await import('node:child_process')).default;
  check(Boolean(real.spawn.vikHidesWorker) === (process.platform === 'win32'), 'the engine applies it, on Windows only', process.platform);
}

// — Chatterbox: the graphics card on a Mac only, unless config.json says otherwise —
check(!bigVoiceOnGpu({}, { useGpu: true }, 'win32') && bigVoiceOnGpu({}, { useGpu: true }, 'darwin') && !bigVoiceOnGpu({}, { useGpu: false }, 'darwin'),
  'Chatterbox: on the CPU on Windows (it filled a 4 GB card), on the GPU on a Mac (unless tts.useGpu is false)');
check(bigVoiceOnGpu({ useGpu: true }, { useGpu: true }, 'win32') && !bigVoiceOnGpu({ useGpu: false }, { useGpu: true }, 'darwin'), '... and their own useGpu in config.json decides, everywhere');

// — what is on this computer —
const list = engine.models();
const byName = (n) => list.find((m) => m.name === n);
check(list.length === 7 && byName('TTS_S3GEN_MULTILINGUAL_CHATTERBOX_Q4_0') && byName('EMBEDDINGGEMMA_300M_Q8_0'), 'the models: recognition, detection, language, the 2 voices (Chatterbox in 2 files), the decision model', list.map((m) => m.name));
check(byName('WHISPER_SMALL_Q8_0').file === whisperFile, 'a download of the right size is found, whatever its prefix', byName('WHISPER_SMALL_Q8_0'));
check(!byName('TTS_MULTILINGUAL_SUPERTONIC3_Q8_0').file, 'a file of the wrong size (an interrupted download) is not');
check(list.filter((m) => m.p2pOnly).length === 3 && list.filter((m) => m.p2pOnly).every((m) => m.name.startsWith('TTS_')), 'the 3 voice files come from the peer-to-peer registry only');

// — loading: from the file on disk when there is one —
await engine.prepare(config.defaults, () => {});
const loads = fake.calls.filter((c) => c.fn === 'loadModel');
const w = loads.find((c) => c.modelType === 'whisper');
check(w && w.src === whisperFile, 'Whisper loads from its file on disk (no network)', w);
check(w && /^https:\/\/huggingface\.co\//.test(w.modelConfig.vadModelSrc), 'Silero, not on disk, still comes from Hugging Face', w && w.modelConfig.vadModelSrc);
check(loads.find((c) => c.modelType === 'tts').src === 'TTS_MULTILINGUAL_SUPERTONIC3_Q8_0', 'Supertonic, incomplete on disk, comes from the QVAC registry');
const emb = loads.find((c) => c.modelType === 'embeddings');
check(emb && /^https:\/\/huggingface\.co\/.*embeddinggemma/.test(emb.src) && emb.modelConfig.device === 'gpu', 'the decision model (EmbeddingGemma) loads too, from Hugging Face', emb);
// QVAC 0.27 moved it to its own registry as another file: VIK keeps the one it always used (same calibration, HTTPS)
check(emb && emb.src === 'https://huggingface.co/unsloth/embeddinggemma-300m-GGUF/resolve/6661a6504c30d8304af13455cb4a5d4f5bc6011f/embeddinggemma-300M-Q8_0.gguf'
  && byName('EMBEDDINGGEMMA_300M_Q8_0').size === 328577056 && !byName('EMBEDDINGGEMMA_300M_Q8_0').p2pOnly,
  'the decision model stays the file of QVAC 0.21 (Hugging Face, 328577056 bytes), whatever the SDK\'s catalogue says', emb && emb.src);
check(logs.some((l) => l.startsWith('▸ speech recognition: ready (') && l.endsWith(`, from this computer, ${whisperFile})`))
  && logs.some((l) => /^▸ voice \(supertonic\): ready \(.*, not on this computer, from QVAC \(s3: supertonic3-q8_0\.gguf\)\)$/.test(l)),
  'the log says where each model came from: a file on this computer, or a download (a Mac that downloads again at each launch shows it)', logs.filter((l) => /ready/.test(l)));

// — someone talks over the agent: its sentence is cut, and the next one must still sound —
// (QVAC tts-ggml 0.10.2: a cancelled Supertonic sentence leaves the voice cancelled until it is reloaded; the fake does
// the same, so the adapter must let a Supertonic sentence finish, unheard, instead of cancelling it in QVAC)
{
  const samples = async (t) => { let n = 0; for await (const f of t.frames) n += f.pcm.length; return n; };
  const voice = { voice: 'F1', speed: 1, language: 'en', engine: 'supertonic' };
  const cut = engine.speak(voice);
  cut.write('A sentence cut while it is being made.');
  await new Promise((r) => setTimeout(r, 10));            // the fake makes a sentence in 40 ms: this one is under way
  cut.cancel();
  await samples(cut);
  const next = engine.speak(voice);
  next.write('The next sentence.');
  next.end();
  const n = await samples(next).catch((e) => e.message);
  check(n > 0 && !fake.getProblems().some((p) => /Supertonic/.test(p)), 'talking over the agent: the next sentence still sounds (a Supertonic sentence is never cancelled in QVAC)', { samples: n, problems: fake.getProblems() });
}
const m = engine.matcher();
check(m && m.name === 'EmbeddingGemma 300M' && m.calibration.similar[0] === 0.55, 'it becomes the matcher of the decision model (with its calibration from config.json)', m && m.name);
const [va, vb, vc] = await m.vectors(['when do you open', 'what time do you open', 'tickets please'], 'similar');
check(m.score(va, vb) > m.score(va, vc) && fake.calls.some((x) => x.fn === 'embed' && x.n === 3), 'its vectors come from QVAC (embed: one batch, with the model\'s prompts)', [m.score(va, vb), m.score(va, vc)]);
// QVAC's embedding model takes one job at a time: requests made together must wait for each other
const together = await Promise.all([m.vectors(['p1', 'p2'], 'similar'), m.vectors(['q1'], 'query'), m.vectors(['r1'], 'document', ['R'])]).catch((e) => e);
check(Array.isArray(together) && !fake.getProblems().some((p) => /second job/.test(p)), 'requests made at the same time are sent one after the other (QVAC refuses two jobs at once)', fake.getProblems());

// — "Download all models", on a network that blocks peer-to-peer —
process.env.FAKE_P2P = 'blocked';
const progress = [];
const t0 = Date.now();
const failed = await engine.install((p) => progress.push(p), 1);
const dl = fake.calls.filter((c) => c.fn === 'downloadAsset');
check(dl.length === 6 && !dl.some((c) => /ggml-small/.test(c.src)), 'downloads the 6 missing models, not Whisper', dl.map((c) => c.src));
check(dl.filter((c) => /^https:\/\/huggingface\.co\//.test(c.src)).length === 3, 'Silero, Qwen3 and EmbeddingGemma over HTTPS (default "http")');
check(failed.length === 3 && failed.every((m) => m.p2pOnly), 'the 3 voice files, receiving nothing, are reported as failed', failed.map((m) => m.name));
check(fake.calls.filter((c) => c.fn === 'cancel').length === 3 && Date.now() - t0 < 15000, 'each stalled download is cancelled, in time', Date.now() - t0);
check(logs.some((l) => /peer-to-peer network \(this network seems to block it\)/.test(l)), 'the log says the network seems to block peer-to-peer', logs);
check(progress.some((p) => p.stage === '1/6 voice detection'), 'the progress names each model ("1/6 voice detection")', progress.slice(0, 3));

// — the mirror: the voices over HTTPS, on a network that blocks peer-to-peer (a school's) —
{
  // a mirror of the 3 voice files; the fake catalogue gets their SHA-256, as the real one has
  const VOICES = ['TTS_MULTILINGUAL_SUPERTONIC3_Q8_0', 'TTS_T3_MULTILINGUAL_CHATTERBOX_Q4_0', 'TTS_S3GEN_MULTILINGUAL_CHATTERBOX_Q4_0'];
  const served = {};
  for (const n of VOICES) {
    const body = Buffer.alloc(fake[n].expectedSize, n.length);
    served[fake[n].registryPath.split('/').pop()] = body;
    fake[n].sha256Checksum = createHash('sha256').update(body).digest('hex');
  }
  const asked = [];
  let mode = {};   // file name → 'bad' (other bytes, same size) or 'hang' (headers, then nothing)
  const server = createServer((req, res) => {
    const name = decodeURIComponent(req.url.split('/').pop());
    asked.push(name);
    const body = served[name];
    if (!req.url.startsWith('/models/') || !body) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-length': body.length });
    if (mode[name] === 'hang') return;
    res.end(mode[name] === 'bad' ? Buffer.alloc(body.length, 7) : body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  config.modelMirror = `http://127.0.0.1:${server.address().port}/models`;   // no final slash: added
  const here = () => readdirSync(dir);
  const p2pTried = (n) => fake.calls.some((c) => c.fn === 'downloadAsset' && c.src === n);

  check(engine.models().every((x) => !x.p2pOnly) && engine.models().filter((x) => x.mirror).length === 3,
    'with a mirror, no model depends on peer-to-peer only any more (the 3 voice files have a mirror address)', engine.models().map((x) => [x.name, x.mirror]));

  // Start with Chatterbox, not on this computer: both its files come from the mirror before QVAC loads them
  const before = fake.calls.length;
  const seen = [];
  await engine.prepare({ ...config.defaults, localVoiceEngine: 'chatterbox' }, (p) => seen.push(p));
  const tts = fake.calls.slice(before).find((c) => c.fn === 'loadModel' && c.modelType === 'tts');
  check(tts && tts.src === join(dir, 'mirror_chatterbox-t3-mtl-q4_0.gguf') && tts.modelConfig.s3genModelSrc === join(dir, 'mirror_chatterbox-s3gen-mtl-q4_0.gguf'),
    'Start with Chatterbox: its two files come from the mirror, then load from disk', tts);
  check(tts && tts.modelConfig.useGPU === (process.platform === 'darwin'), '... on the graphics card on a Mac only', tts && tts.modelConfig.useGPU);
  check(seen.some((p) => p.stage === 'voice (chatterbox, part 2)' && p.progress === 100) && logs.some((l) => /voice \(chatterbox\): downloaded from the mirror/.test(l)),
    '... with their progress in the banner, and a line in the log', seen.filter((p) => /voice/.test(p.stage)).slice(-2));

  // a copy put in the models folder by hand, under its own name, counts
  writeFileSync(join(dir, 'supertonic3-q8_0.gguf'), served['supertonic3-q8_0.gguf']);
  check(engine.models().find((x) => x.name === 'TTS_MULTILINGUAL_SUPERTONIC3_Q8_0').file === join(dir, 'supertonic3-q8_0.gguf'),
    'a voice downloaded by hand and put in the models folder (its own file name) is found');
  rmSync(join(dir, 'supertonic3-q8_0.gguf'));      // missing again, for what follows

  // the mirror sends the wrong bytes: refused, deleted, and QVAC's peer-to-peer network is tried
  mode = { 'supertonic3-q8_0.gguf': 'bad' };
  asked.length = 0;
  let failed2 = await engine.install(() => {}, 1);
  check(asked.join() === 'supertonic3-q8_0.gguf' && failed2.map((x) => x.name).join() === 'TTS_MULTILINGUAL_SUPERTONIC3_Q8_0' && p2pTried('TTS_MULTILINGUAL_SUPERTONIC3_Q8_0'),
    '"Download all models": only the missing voice is asked for; wrong bytes → peer-to-peer is tried (blocked here): failed', { asked, failed2: failed2.map((x) => x.name) });
  check(!here().some((f) => /^mirror_supertonic|\.part$/.test(f)) && logs.some((l) => /SHA-256 differs/.test(l)),
    '... the wrong file is not kept (nor a .part), and the log says why', here());

  // the mirror stops sending: given up after the stall delay
  mode = { 'supertonic3-q8_0.gguf': 'hang' };
  const t1 = Date.now();
  failed2 = await engine.install(() => {}, 1);
  check(failed2.length === 1 && logs.some((l) => /the mirror .*nothing received in 1 s/.test(l)) && Date.now() - t1 < 10000,
    'a mirror that sends nothing is given up after the stall delay', Date.now() - t1);

  // the mirror works: the voice arrives, checked, and nothing fails
  mode = {};
  const shown = [];
  failed2 = await engine.install((p) => shown.push(p), 1);
  check(failed2.length === 0 && here().includes('mirror_supertonic3-q8_0.gguf') && engine.models().filter((x) => VOICES.includes(x.name)).every((x) => x.file),
    'the mirror works: the voice is downloaded and checked, the 4 voices are now on this computer', { failed2, here: here() });
  check(shown.some((p) => /^\d\/\d voice \(supertonic\)$/.test(p.stage) && p.progress === 100 && p.total === fake.TTS_MULTILINGUAL_SUPERTONIC3_Q8_0.expectedSize),
    '... with its progress ("1/4 voice (supertonic)", to 100 %)', shown.filter((p) => /voice/.test(p.stage)).slice(-1));

  // "download": "p2p" means QVAC's network only, and an empty modelMirror means no mirror
  config.download = 'p2p';
  check(engine.models().filter((x) => x.mirror).length === 0, '"download": "p2p": no mirror');
  config.download = 'http';
  config.modelMirror = '';
  server.close();
}
delete process.env.FAKE_P2P;

// — the models offered in the window (config.json "choices") —
const offer = engine.choices();
const small = offer.asr.find((c) => c.src === 'WHISPER_SMALL_Q8_0');
check(offer.asr.length === 8 && offer.llm.length === 7 && small.default && small.here === true && small.size === fake.WHISPER_SMALL_Q8_0.expectedSize,
  'choices: 8 speech recognitions and 7 language models; Whisper small is the default here, on this computer, with its size', offer.asr);
const psy = offer.asr.find((c) => c.src === 'PARAKEET_TRANSCRIBEPSY_250M_EU_Q8_0');
check(psy && /experimental/.test(psy.label) && psy.p2pOnly && offer.llm.some((c) => c.src === 'QWEN3_5_2B_MTP_Q4_K_M'),
  'choices: TranscribePsy EU (experimental, from QVAC\'s registry only) and Qwen3.5 2B are offered', { psy, llm: offer.llm.map((c) => c.src) });
const tinyOffer = offer.asr.find((c) => c.src === 'TINYASR');
check(offer.asr.map((c) => c.src.split('_')[0]).join() === 'PARAKEET,TINYASR,WHISPER,WHISPER,WHISPER,WHISPER,PARAKEET,VOSK' && tinyOffer.here === false && tinyOffer.size > 100e6 && !tinyOffer.p2pOnly,
  'choices: Parakeet, TinyASR (its 3 models to download: every language of the kit), the 4 Whispers, TranscribePsy, Vosk', offer.asr.map((c) => [c.src, c.size, c.here]));
check(offer.llm.filter((c) => c.default).map((c) => c.src).join() === 'QWEN3_1_7B_INST_Q4' && offer.llm.every((c) => c.here === false && c.size > 0 && !c.p2pOnly && /—/.test(c.label)),
  'choices: the others are to download (over HTTPS), with a size and a label', offer.llm);
const llmLoads = () => fake.calls.filter((c) => c.fn === 'loadModel' && c.modelType === 'llm');
let n = llmLoads().length;
await engine.prepare({ ...config.defaults, localLlm: 'QWEN3_600M_INST_Q4' }, () => {});
check(llmLoads().length === n + 1 && llmLoads()[n].src === 'https://huggingface.co/unsloth/Qwen3-0.6B-GGUF/resolve/x/Qwen3-0.6B-Q4_0.gguf' && engine.info().models.llm === 'QWEN3_600M_INST_Q4',
  'choices: localLlm loads that model, from Hugging Face (a /blob/ path made a download link)', llmLoads()[n]);
n = llmLoads().length;
await engine.prepare({ ...config.defaults, localLlm: 'https://example.com/anything.gguf' }, () => {});
check(llmLoads().length === n + 1 && /Qwen3-1\.7B/.test(llmLoads()[n].src), 'choices: a model config.json does not offer (a shared persona file) → the default one instead', llmLoads()[n]);
const unloads = fake.calls.filter((c) => c.fn === 'unloadModel').length;
n = llmLoads().length;
await engine.prepare({ ...config.defaults, llm: 'farm', llmUrl: 'http://192.168.1.20:4000/v1' }, () => {});
check(llmLoads().length === n && fake.calls.filter((c) => c.fn === 'unloadModel').length === unloads + 1 && engine.info().models.llm === '',
  'farm: with an LLM farm chosen, the local language model is unloaded (its memory freed), none loads', engine.info().models);
await engine.prepare({ ...config.defaults, llm: 'local' }, () => {});
check(llmLoads().length === n + 1 && engine.info().models.llm === 'QWEN3_1_7B_INST_Q4', 'farm: back to the local model → it loads again', engine.info().models);
const asrLoads = () => fake.calls.filter((c) => c.fn === 'loadModel' && c.modelType === 'whisper');
n = asrLoads().length;
await engine.prepare({ ...config.defaults, localAsr: 'WHISPER_TINY_Q8_0' }, () => {});
check(asrLoads().length === n + 1 && /ggml-tiny-q8_0/.test(asrLoads()[n].src) && engine.models().some((m) => m.name === 'WHISPER_TINY_Q8_0'),
  'choices: localAsr reloads speech recognition with that model ("Download all models" then fetches it too)', asrLoads()[n]);
// — Listen (Voice & timing): the voice alone, never speech recognition or the language model again —
n = asrLoads().length;
const llmBefore = llmLoads().length;
const ttsLoads = () => fake.calls.filter((c) => c.fn === 'loadModel' && c.modelType === 'tts');
const ttsBefore = ttsLoads().length;
await engine.prepare({ ...config.defaults, localAsr: 'WHISPER_TINY_Q8_0', language: 'fr', localLlm: 'QWEN3_600M_INST_Q4', localVoice: 'M3' }, () => {}, { voiceOnly: true });
check(asrLoads().length === n && llmLoads().length === llmBefore && ttsLoads().length === ttsBefore + 1 && ttsLoads()[ttsBefore].modelConfig.language === 'fr',
  'listen: a voice in another language loads that voice only (not speech recognition, not the language model)', { asr: asrLoads().length - n, llm: llmLoads().length - llmBefore, tts: ttsLoads().length - ttsBefore });
// — a graphics card too full for Whisper: it listens on the processor —
process.env.FAKE_GPU_FULL = 'whisper';
n = asrLoads().length;
let fullGpu = null;
try { await engine.prepare({ ...config.defaults, language: 'fr' }, () => {}); } catch (e) { fullGpu = e; }
delete process.env.FAKE_GPU_FULL;
check(!fullGpu && asrLoads().length === n + 1 && asrLoads()[n].modelConfig.contextParams.use_gpu === false   // (the fake records only the load that works)
  && logs.some((l) => /could not start on the graphics card, Failed to activate model, error: Failed to initialize Whisper context: it runs on the processor instead/.test(l)),
  'full graphics card: Whisper fails there ("Failed to initialize Whisper context"), so it loads on the processor, and the log says why', { error: fullGpu && fullGpu.message, loads: asrLoads().slice(n).map((c) => c.modelConfig.contextParams) });
n = asrLoads().length;
await engine.prepare({ ...config.defaults, language: 'fr' }, () => {});
check(asrLoads().length === n, '… and the same settings again load nothing more');
// — another language, other sensitivities: changed in place, no reload of Whisper —
{
  const reloads = () => fake.calls.filter((c) => c.fn === 'reloadConfig');
  const r0 = reloads().length; const c0 = fake.calls.length;
  n = asrLoads().length;
  await engine.prepare({ ...config.defaults, language: 'en', endSensitivity: 'low' }, () => {});
  const r = reloads()[r0];
  check(asrLoads().length === n && reloads().length === r0 + 1 && r.modelConfig.language === 'en' && r.modelConfig.vad_params.min_silence_duration_ms === 500
    && !fake.calls.slice(c0).some((c) => c.fn === 'unloadModel' && c.modelId === r.modelId) && logs.some((l) => /speech recognition: now en, without reloading/.test(l)),
    'another language and sensitivity: Whisper changes in place (language, vad_params), not unloaded, nothing loaded', { loads: asrLoads().length - n, reload: r });
  process.env.FAKE_RELOAD_FAIL = '1';
  n = asrLoads().length;
  await engine.prepare({ ...config.defaults, language: 'fr' }, () => {});
  delete process.env.FAKE_RELOAD_FAIL;
  check(asrLoads().length === n + 1 && asrLoads()[n].modelConfig.language === 'fr' && logs.some((l) => /could not change in place, fake: config reload not supported: it reloads/.test(l)),
    'a change in place that fails: Whisper reloads instead', asrLoads().slice(n).map((c) => c.modelConfig.language));
  process.env.FAKE_ASR_FAIL = '1';
  let err = null;
  try { await engine.prepare({ ...config.defaults, localAsr: 'WHISPER_TINY_Q8_0' }, () => {}); } catch (e) { err = e; }
  delete process.env.FAKE_ASR_FAIL;
  check(err && /^Speech recognition \(WHISPER_TINY_Q8_0\) could not load, neither on the graphics card \(fake: whisper cannot load\) nor on the processor \(fake: whisper cannot load\)\. Click Start to try again\.$/.test(err.message),
    'Whisper loads nowhere: the error says which model, that the processor was tried too, and to click Start', err && err.message);
  n = asrLoads().length;
  await engine.prepare({ ...config.defaults, localAsr: 'WHISPER_TINY_Q8_0' }, () => {});
  check(asrLoads().length === n + 1 && fake.calls.filter((c) => c.fn === 'reloadConfig').length === reloads().length,
    '… and the next preparation loads it again (nothing left half-loaded)', asrLoads().length - n);
}
// — QVAC 0.27's new choices —
// the speech detector Parakeet listens with (QVAC's Silero only works with Whisper)
{
  const tone = (ms, amp) => Int16Array.from({ length: 16 * ms }, (_, i) => Math.round(amp * 32767 * Math.sin(2 * Math.PI * 200 * i / 16000)));
  const hiss = (ms, amp) => Int16Array.from({ length: 16 * ms }, () => Math.round(amp * 32767 * (Math.random() * 2 - 1)));
  const d = createLevelDetector({});
  const quiet = d.push(hiss(2000, 0.002));
  const start = d.push(tone(400, 0.2));
  const mid = d.push(hiss(150, 0.002));                          // a short pause inside a sentence
  const end = d.push(hiss(400, 0.002));
  check(!quiet.length && start.join() === 'start' && !mid.length && end.join() === 'end',
    'Parakeet\'s detector: room noise is not speech; speech starts it; a 150 ms pause does not end it; 300 ms of silence does', { quiet, start, mid, end });
  const fan = createLevelDetector({});
  fan.push(hiss(1000, 0.001));
  const ev = [];
  for (let i = 0; i < 35; i++) ev.push(...fan.push(hiss(1000, 0.05)));
  check(ev[0] === 'start' && ev.includes('end'), 'Parakeet\'s detector: a loud steady noise (a fan) does not keep a segment open for ever (30 s at most)', ev);
}
// TranscribePsy EU: a Parakeet model, its route from the language, VIK's own end of turn
{
  const pk = () => fake.calls.filter((c) => c.fn === 'loadModel' && c.modelType === 'parakeet');
  await engine.prepare({ ...config.defaults, language: 'fr', localAsr: 'PARAKEET_TRANSCRIBEPSY_250M_EU_Q8_0' }, () => {});
  const l = pk()[0];
  check(l && l.modelConfig.language === 'other' && l.modelConfig.streaming === true && l.modelConfig.streamingChunkMs === 500 && l.modelConfig.streamingRightLookaheadMs === 1000
    && !('vadModelSrc' in l.modelConfig) && l.src === 'PARAKEET_TRANSCRIBEPSY_250M_EU_Q8_0',
    'TranscribePsy: loads as a Parakeet model (no Whisper settings), streaming in 500 ms windows with 1 s of look-ahead, French on the non-English route', l);
  const r0 = fake.calls.filter((c) => c.fn === 'reloadConfig').length;
  await engine.prepare({ ...config.defaults, language: 'en', localAsr: 'PARAKEET_TRANSCRIBEPSY_250M_EU_Q8_0' }, () => {});
  const r = fake.calls.filter((c) => c.fn === 'reloadConfig')[r0];
  check(pk().length === 1 && r && r.modelType === 'parakeet' && r.modelConfig.language === 'en', 'TranscribePsy: English switches it to its English route in place', r);
  await engine.prepare({ ...config.defaults, language: 'de', localAsr: 'PARAKEET_TRANSCRIBEPSY_250M_EU_Q8_0' }, () => {});
  const seen = { vad: [], text: '', eot: [], errors: [] };
  const asr = engine.openAsr({ endSilenceMs: 800 }, {
    onVad: (v) => seen.vad.push(v),
    onText: (t, glued) => { seen.text += glued ? t : `|${t}`; },
    onEndOfTurn: (done) => seen.eot.push({ done, text: seen.text }),
    onError: (e) => seen.errors.push(e.message),
  });
  const pcm = (ms, amp, noise = false) => { const a = Int16Array.from({ length: 16 * ms }, (_, i) => Math.round(amp * 32767 * (noise ? Math.random() * 2 - 1 : Math.sin(2 * Math.PI * 200 * i / 16000)))); return Buffer.from(a.buffer); };
  const feed = async (ms, amp, noise) => { for (let t = 0; t < ms; t += 100) { asr.write(pcm(100, amp, noise)); await new Promise((res) => setTimeout(res, 2)); } };
  const streams = () => fake.calls.filter((c) => c.fn === 'transcribeStream').length;
  const s0 = streams();
  await feed(2000, 0.002, true);                                   // the room, before anyone speaks
  const before = streams() - s0;
  await feed(1500, 0.2);                                           // someone speaks
  await feed(1500, 0.002, true);                                   // and stops
  const t = Date.now();
  while (!seen.eot.length && Date.now() - t < 2000) await new Promise((res) => setTimeout(res, 20));
  check(before === 0 && streams() - s0 === 1 && seen.vad.join() === 'true,false',
    'TranscribePsy: no stream on the room\'s noise; one opens when speech starts (so it never invents "Thank you." from the noise)', { before, streams: streams() - s0, vad: seen.vad });
  check(seen.eot.length === 1 && seen.eot[0].done === true && seen.eot[0].text === 'Sentence 1 heard by the fake parakeet.' && !/Thank you/.test(seen.text),
    'TranscribePsy: the end of turn comes after the stream has given its last words (glued pieces), all of them', seen);
  await feed(150, 0.2);                                            // a cough
  await feed(1500, 0.002, true);
  const t2 = Date.now();                                           // (its stream opens once the last one is released)
  while (streams() - s0 < 2 && Date.now() - t2 < 2000) await new Promise((res) => setTimeout(res, 20));
  await new Promise((res) => setTimeout(res, 200));
  check(streams() - s0 === 2 && seen.eot.length === 1, 'TranscribePsy: a noise with no words opens a stream but ends no turn', { streams: streams() - s0, eot: seen.eot.length });
  await feed(300, 0.2);                                            // someone starts to speak, and the conversation stops:
  asr.close();                                                     // its stream is still to open when another model loads
  await engine.prepare({ ...config.defaults }, () => {});
  await new Promise((res) => setTimeout(res, 300));
  check(!seen.errors.length && !fake.getProblems().length, 'TranscribePsy: closed with a stream still to open: the model is unloaded only after that stream has ended', { errors: seen.errors, problems: fake.getProblems() });
}
// Audio8: a voice of its own (only listed for download once in use), Qwen3.5 2B
{
  check(!engine.models().some((m) => /AUDIO8/.test(m.name)), 'Audio8: not in "Download all models" while another voice speaks (841 MB, not on the mirror)');
  const t0 = fake.calls.length;
  await engine.prepare({ ...config.defaults, localVoiceEngine: 'audio8', language: 'fr', localLlm: 'QWEN3_5_2B_MTP_Q4_K_M' }, () => {});
  const a8 = fake.calls.slice(t0).find((c) => c.fn === 'loadModel' && c.modelType === 'tts');
  check(a8 && a8.modelConfig.ttsEngine === 'audio8' && a8.modelConfig.audio8CodecDecoderModelSrc === 'TTS_CODEC_DECODER_AUDIO8_Q8_0' && a8.modelConfig.seed === 42
    && !('language' in a8.modelConfig) && engine.info().voiceEngine === 'audio8' && engine.info().voices.length === 0,
    'Audio8: its language model and its decoder, a fixed seed (the same voice each time), no language (read from the text), no preset voices', a8);
  check(engine.models().filter((m) => /AUDIO8/.test(m.name)).length === 2, 'Audio8: once in use, its 2 files are in "Download all models"');
  const sp = engine.speak({ voice: 'F1', speed: 1, language: 'fr', engine: 'audio8' });
  sp.write('Bonjour.'); sp.end();
  let rate = 0; for await (const f of sp.frames) rate = f.sampleRate;
  check(rate === 44100, 'Audio8: it speaks (44.1 kHz)', rate);
  const q = fake.calls.slice(t0).find((c) => c.fn === 'loadModel' && c.modelType === 'llm');
  check(q && /Qwen3\.5-2B/.test(q.src) && /^https:\/\/huggingface\.co\//.test(q.src) && q.modelConfig.reasoning_budget === 0,
    'Qwen3.5 2B: from Hugging Face, thinking off like Qwen3', q);
  await engine.prepare({ ...config.defaults }, () => {});
}
// Vosk (not QVAC's: engines/vosk.mjs): its library and its model downloaded over HTTPS, checked, unzipped; French only
{
  const V = await import(pathToFileURL(join(ROOT, 'app', 'src', 'engines', 'vosk.mjs')).href);
  const fakeVosk = (await import(pathToFileURL(join(ROOT, 'tests', 'fake-vosk.mjs')).href));
  // a zip of {name: content} (stored, and deflated for the bigger files), as Alpha Cephei's
  const { deflateRawSync } = await import('node:zlib');
  const zipOf = (files) => {
    const locals = []; const central = []; let offset = 0;
    for (const [n, content] of Object.entries(files)) {
      const name = Buffer.from(n); const data = Buffer.from(content); const deflate = data.length > 20; const packed = deflate ? deflateRawSync(data) : data;
      const head = Buffer.alloc(26); head.writeUInt16LE(20, 0); head.writeUInt16LE(deflate ? 8 : 0, 4); head.writeUInt32LE(packed.length, 14); head.writeUInt32LE(data.length, 18); head.writeUInt16LE(name.length, 22);
      const sig = (x) => { const b = Buffer.alloc(4); b.writeUInt32LE(x); return b; };
      const local = Buffer.concat([sig(0x04034b50), head, name, packed]);
      const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50, 0); head.copy(entry, 6); entry.writeUInt32LE(offset, 42);
      central.push(Buffer.concat([entry, name])); locals.push(local); offset += local.length;
    }
    const dir = Buffer.concat(central); const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, dir, end]);
  };
  const lib = zipOf({ 'vosk-test-lib/': '', 'vosk-test-lib/libvosk.dll': 'a fake library, long enough to be deflated' });
  const mdl = zipOf({ 'vosk-model-test/am/final.mdl': 'a fake acoustic model, long enough to be deflated', 'vosk-model-test/conf/model.conf': 'x' });
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  const served = { 'lib.zip': lib, 'model.zip': mdl };
  const server = createServer((req, res) => { const b = served[req.url.slice(1)]; if (!b) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-length': b.length }); res.end(b); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${server.address().port}/`;
  const LIB = { url: `${at}lib.zip`, size: lib.length, sha256: sha(lib), dir: 'vosk-test-lib', file: 'libvosk.dll' };
  V.VOSK_LIBS[process.platform] = LIB;
  V.VOSK_MODELS.fr = { url: `${at}model.zip`, size: mdl.length, sha256: sha(mdl), dir: 'vosk-model-test' };
  // unzip refuses a name that would leave its folder
  let escaped = null;
  try { V.unzip(zipOf({ '../outside.txt': 'x' }), join(home, 'zipslip')); } catch (e) { escaped = e.message; }
  check(/outside the folder/.test(escaped || ''), 'Vosk: a zip entry that would leave the models folder is refused', escaped);
  const offerV = engine.choices().asr.find((c) => c.src === 'VOSK_SMALL_FR');
  check(offerV && /French/.test(offerV.label) && offerV.here === false && offerV.size === lib.length + mdl.length, 'Vosk: offered, with its size (library + model), not yet here', offerV);
  // a download whose bytes are not the ones expected is refused, nothing loads
  V.VOSK_MODELS.fr = { ...V.VOSK_MODELS.fr, sha256: '0'.repeat(64) };
  let bad = null;
  try { await engine.prepare({ ...config.defaults, language: 'fr', localAsr: 'VOSK_SMALL_FR' }, () => {}); } catch (e) { bad = e.message; }
  check(/SHA-256 differs/.test(bad || '') && !fakeVosk.calls.some((c) => c.fn === 'model'), 'Vosk: a model whose SHA-256 differs is refused, nothing loads', bad);
  V.VOSK_MODELS.fr = { ...V.VOSK_MODELS.fr, sha256: sha(mdl) };
  const progress = [];
  await engine.prepare({ ...config.defaults, language: 'fr', localAsr: 'VOSK_SMALL_FR' }, (p) => progress.push(p));
  check(existsSync(join(dir, 'vosk', 'vosk-test-lib', 'libvosk.dll')) && existsSync(join(dir, 'vosk', 'vosk-model-test', 'am', 'final.mdl'))
    && fakeVosk.calls.some((c) => c.fn === 'model' && /vosk-model-test$/.test(c.path)) && engine.info().models.asr === 'VOSK_SMALL_FR'
    && progress.some((p) => p.stage === 'speech recognition' && p.total) && logs.some((l) => /^▸ speech recognition: ready \(Vosk fr, .*from this computer/.test(l)),
    'Vosk: downloaded (library, model), checked, unzipped in the models folder, loaded; the log says so', { asr: engine.info().models.asr, log: logs.filter((l) => /Vosk/.test(l)) });
  const listed = engine.models().find((m) => m.vosk);
  check(listed && listed.file && !listed.p2pOnly && engine.choices().asr.find((c) => c.src === 'VOSK_SMALL_FR').here === true, 'Vosk: then on this computer ("Download all models" has nothing to fetch)', listed);
  // listening: a turn per speech, its text at the end (whole words, not glued), nothing on the room's noise
  const seen = { vad: [], text: [], eot: [], errors: [] };
  const asr = engine.openAsr({ endSilenceMs: 800 }, {
    onVad: (v) => seen.vad.push(v), onText: (t, glued) => seen.text.push([t, !!glued]),
    onEndOfTurn: (done) => seen.eot.push(done), onError: (e) => seen.errors.push(e.message),
  });
  const pcm = (ms, amp, noise = false) => { const a = Int16Array.from({ length: 16 * ms }, (_, i) => Math.round(amp * 32767 * (noise ? Math.random() * 2 - 1 : Math.sin(2 * Math.PI * 200 * i / 16000)))); return Buffer.from(a.buffer); };
  const feed = async (ms, amp, noise) => { for (let t = 0; t < ms; t += 100) { asr.write(pcm(100, amp, noise)); await new Promise((r) => setTimeout(r, 2)); } };
  const recs = () => fakeVosk.calls.filter((c) => c.fn === 'recognizer').length;
  const r0 = recs();
  await feed(1500, 0.002, true);
  const before = recs() - r0;
  await feed(1200, 0.2);
  await feed(1500, 0.002, true);
  const t = Date.now();
  while (!seen.eot.length && Date.now() - t < 2000) await new Promise((r) => setTimeout(r, 20));
  await feed(150, 0.2);                                            // a cough
  await feed(1500, 0.002, true);
  await new Promise((r) => setTimeout(r, 200));
  check(before === 0 && seen.vad.slice(0, 2).join() === 'true,false' && seen.eot.length === 1 && seen.eot[0] === true
    && seen.text.length === 1 && /^phrase \d+ du faux vosk$/.test(seen.text[0][0]) && seen.text[0][1] === false && !seen.errors.length,
    'Vosk: nothing on the room\'s noise; a turn when someone speaks, its words at its end, then the end of turn (text complete); a cough ends no turn', seen);
  asr.close();
  // English: Vosk has no model for it here, the config's model (Whisper) listens instead
  const w0 = fake.calls.filter((c) => c.fn === 'loadModel' && c.modelType === 'whisper').length;
  await engine.prepare({ ...config.defaults, language: 'en', localAsr: 'VOSK_SMALL_FR' }, () => {});
  check(fake.calls.filter((c) => c.fn === 'loadModel' && c.modelType === 'whisper').length === w0 + 1 && engine.info().models.asr === 'WHISPER_SMALL_Q8_0'
    && fakeVosk.calls.some((c) => c.fn === 'freeModel') && logs.some((l) => /Vosk only listens in fr here: the conversation is in en, so WHISPER_SMALL_Q8_0 listens/.test(l)),
    'Vosk: in English, Whisper listens instead (the log says why); Vosk\'s model is freed', engine.info().models);
  server.close();
}
// — Parakeet and TinyASR (the defaults as they are: Parakeet listens) —
{
  const { downloadPack } = await import(pathToFileURL(join(ROOT, 'app', 'src', 'engines', 'tinyasr.mjs')).href);
  const base = loadConfig(join(home, 'none.json'));
  base.modelMirror = '';
  const pkLoads = () => fake.calls.filter((c) => c.fn === 'loadModel' && c.modelType === 'parakeet' && /tdt/i.test(c.src));
  // QVAC keeps a model downloaded as a set (Parakeet, with its Core ML encoder on a Mac) in sets/<hash>/<file name>
  mkdirSync(join(dir, 'sets', '613e0886c3f2e0f2'), { recursive: true });
  const pkFile = join(dir, 'sets', '613e0886c3f2e0f2', 'parakeet-tdt-0.6b-v3.q8_0.gguf');
  writeFileSync(pkFile, Buffer.alloc(fake.PARAKEET_TDT_0_6B_V3_Q8_0.expectedSize));

  // no voice detection here (onnxruntime-node missing): Whisper listens instead, and says why
  process.env.VIK_VAD_FAKE = 'missing';
  const plogs = [];
  const e1 = await createQvacEngine(base, (m) => plogs.push(m));
  const list1 = e1.models();
  check(list1.find((x) => x.stage === 'speech recognition').name === 'PARAKEET_TDT_0_6B_V3_Q8_0' && list1.find((x) => x.name === 'PARAKEET_TDT_0_6B_V3_Q8_0').file === pkFile
    && !list1.some((x) => x.stage === 'voice detection'),
  'Parakeet: found in QVAC\'s sets folder; no QVAC voice detection to download (VIK brings its own)', list1.map((x) => [x.name, x.file]));
  let n = pkLoads().length;
  await e1.prepare({ ...base.defaults }, () => {});
  check(pkLoads().length === n && e1.info().models.asr === 'WHISPER_SMALL_Q8_0' && e1.info().models.asrWanted === 'PARAKEET_TDT_0_6B_V3_Q8_0'
    && plogs.some((l) => /speech recognition \(Parakeet\): VIK's voice detection .* onnxruntime-node is missing.* Listening with WHISPER_SMALL_Q8_0 instead/.test(l)),
  'no voice detection (onnxruntime-node missing): Whisper small listens instead of Parakeet, and the log says why', { info: e1.info().models, logs: plogs.slice(-3) });
  check(e1.models().some((x) => x.name === 'PARAKEET_TDT_0_6B_V3_Q8_0'), '... "Download all models" still means Parakeet (the model chosen)');
  const wl = fake.calls.filter((c) => c.fn === 'loadModel' && c.modelType === 'whisper').length;
  await e1.prepare({ ...base.defaults }, () => {});
  check(fake.calls.filter((c) => c.fn === 'loadModel' && c.modelType === 'whisper').length === wl, '... and the next conversations do not try again (nothing loads)');
  const rc = fake.calls.filter((c) => c.fn === 'reloadConfig').length;
  await e1.prepare({ ...base.defaults, endSensitivity: 'low' }, () => {});
  const tuned = fake.calls.filter((c) => c.fn === 'reloadConfig').slice(rc);
  check(fake.calls.filter((c) => c.fn === 'loadModel' && c.modelType === 'whisper').length === wl && tuned.length === 1 && tuned[0].modelConfig.vad_params.min_silence_duration_ms === 500,
    '... the Whisper listening instead follows the sensitivity (in place, without trying Parakeet again)', tuned);
  await e1.close();

  // with it: Parakeet loads from that file, on the processor, and transcribes each spoken segment
  process.env.VIK_VAD_FAKE = 'energy';
  const e2 = await createQvacEngine(base, (m) => plogs.push(m));
  n = pkLoads().length;
  await e2.prepare({ ...base.defaults }, () => {});
  const pk = pkLoads()[n];
  check(pk && pk.src === pkFile && pk.modelConfig.threads === 4 && pk.modelConfig.useGpu === false && !pk.modelConfig.streaming && e2.info().models.asr === 'PARAKEET_TDT_0_6B_V3_Q8_0' && !e2.info().models.asrWanted,
    'Parakeet: loads from its file (no network), 4 threads, on the processor, not streamed (QVAC 0.27\'s keys)', pk);
  await e2.prepare({ ...base.defaults, endSensitivity: 'low', startSensitivity: 'low' }, () => {});
  check(pkLoads().length === n + 1, '... the sensitivity does not reload it (it goes to VIK\'s voice detection)');
  const ev = [];
  const at0 = Date.now();
  const stream = e2.openAsr({ endSilenceMs: 600 }, {
    onVad: (v) => ev.push(['vad', v]), onText: (t, i) => ev.push(['text', t, !!(i && i.segment)]), onPartial: (t) => ev.push(['partial', t]),
    onEndOfTurn: () => ev.push(['eot']), onError: (x) => ev.push(['error', x.message]),
  });
  const tone = (sec, level) => { const b = Buffer.alloc(Math.round(sec * 16000) * 2); for (let k = 0; k < b.length / 2; k++) b.writeInt16LE(Math.round(level * 32767 * Math.sin(2 * Math.PI * 180 * k / 16000)), k * 2); return b; };
  for (const [sec, lv] of [[1, 0.3], [1.2, 0.001], [0.5, 0.3], [1.2, 0.001]]) { const b = tone(sec, lv); for (let i = 0; i < b.length; i += 3200) stream.write(b.subarray(i, i + 3200)); }
  await stream.settled();
  stream.close();
  const texts = ev.filter((x) => x[0] === 'text');
  // (the audio goes in faster than real time: the texts may come after both segments, in order; the conversation
  // waits for a segment's text after its end of turn)
  check(ev.filter((x) => x[0] !== 'text').map((x) => x.join(':')).join() === 'vad:true,vad:false,eot,vad:true,vad:false,eot',
    'Parakeet\'s stream: speech → vad true, the segment ends → vad false, then the end of turn (twice)', ev);
  check(texts.length === 2 && texts.every((x) => x[2]) && /Sentence 1 heard by the fake parakeet/.test(texts[0][1]) && Date.now() - at0 < 5000,
    '... one transcription per segment, each text marked as the segment\'s', texts);
  await e2.close();

  // TinyASR: its models from Hugging Face (here: a server that has none of them)
  const asked = [];
  const server = createServer((req, res) => { asked.push(req.url); res.writeHead(404); res.end(); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const tcfg = loadConfig(join(home, 'none.json'));
  tcfg.modelMirror = '';
  tcfg.models.asr.tinyasr = { url: `http://127.0.0.1:${server.address().port}/tinyasr` };
  const e3 = await createQvacEngine(tcfg, (m) => plogs.push(m));
  await e3.prepare({ ...tcfg.defaults, localAsr: 'TINYASR', language: 'fr' }, () => {});
  check(asked.join() === '/tinyasr/fr-de.tzf.gz' && e3.info().models.asr === 'WHISPER_SMALL_Q8_0' && e3.info().models.asrWanted === 'TINYASR'
    && plogs.some((l) => /speech recognition \(TinyASR\): HTTP 404 .* Listening with WHISPER_SMALL_Q8_0 instead/.test(l)),
  'TinyASR in French: its French-German model is asked for; it cannot download, so Whisper listens instead', { asked, info: e3.info().models });
  const tl = e3.models().filter((x) => x.tinyasr);
  check(tl.map((x) => x.tinyasr).join() === 'en-ru-uk,fr-de,en-es-it-pt' && tl.every((x) => !x.file && x.size > 36e6 && !x.p2pOnly) && !e3.models().some((x) => /^(PARAKEET|WHISPER)/.test(x.name) || x.stage === 'voice detection'),
    'TinyASR: "Download all models" means its 3 models (every language of the kit), and no QVAC recognition', e3.models().map((x) => x.name));
  asked.length = 0;
  const failedT = await e3.install(() => {}, 1);
  check(failedT.filter((x) => x.tinyasr).length === 3 && asked.length === 3, '... which a server without them fails for, each reported', failedT.map((x) => x.name));
  await e3.close();
  server.close();

  // downloadPack: a .tzf.gz uncompressed on the way, its size and SHA-256 checked (nothing kept otherwise)
  const { gzipSync } = await import('node:zlib');
  const body = Buffer.from('TZF7 a tiny model, for the test '.repeat(100));
  const gz = gzipSync(body);
  const badGz = gzipSync(Buffer.alloc(body.length, 1));
  const srv2 = createServer((req, res) => { const b = req.url.endsWith('bad.tzf.gz') ? badGz : gz; res.writeHead(200, { 'content-length': b.length }); res.end(b); });
  await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
  const u = `http://127.0.0.1:${srv2.address().port}/`;
  const meta = { size: body.length, gzSize: gz.length, sha256: createHash('sha256').update(body).digest('hex') };
  const dest = join(dir, 'tinyasr-test.tzf');
  const prog = [];
  const got = await downloadPack(`${u}ok.tzf.gz`, dest, meta, (p) => prog.push(p.progress));
  check(got === dest && readFileSync(dest).equals(body) && prog[prog.length - 1] === 100, 'TinyASR\'s download: uncompressed on the way, checked, kept', prog);
  rmSync(dest);
  const bad = await downloadPack(`${u}bad.tzf.gz`, dest, meta).catch((x) => x.message);
  check(/SHA-256 differs/.test(bad) && !readdirSync(dir).some((f) => /^tinyasr-test/.test(f)), '... a wrong file is refused, and nothing is kept (nor a .part)', bad);
  srv2.close();
  delete process.env.VIK_VAD_FAKE;
  rmSync(join(dir, 'sets'), { recursive: true, force: true });
}

// — the server: a warm-up that fails (the voice cannot download) is not final —
delete process.env.FAKE_P2P;
process.env.FAKE_LOAD_FAIL = 'tts';
const { startServer } = await import(pathToFileURL(join(ROOT, 'app', 'src', 'app-server.mjs')).href);
const srvLogs = [];
const srv = await startServer({ config, port: 19900 + Math.floor(Math.random() * 90), log: (m) => srvLogs.push(String(m)) });
await srv.ready;
const health = async () => (await fetch(`http://127.0.0.1:${srv.port}/health`)).json();
const h1 = await health();
check(h1.models === 'ready' && /fake: this download is blocked \(Click Start to try again\.\)/.test(h1.error || ''), 'warm-up failed: the lab window says so, and to click Start', h1);
check(srv.models().length === 7, '... and the models can still be listed (to offer "Download all models")', srv.models().length);
// with Gemini, the studio asks VIK's decision model what the person said: loaded then, if the warm-up stopped before it
{
  const bundle = JSON.parse(readFileSync(join(ROOT, 'app', 'skills', 'vik-agent', 'references', 'example.vik.json'), 'utf8'));
  bundle.id = 'garden-models';
  const base = `http://127.0.0.1:${srv.port}`;
  const made = await (await fetch(`${base}/api/agents`, { method: 'POST', body: JSON.stringify({ bundle }) })).json();
  const before = (await health()).matcher;
  const r = await (await fetch(`${base}/api/agents/${made.id}/gemini-decide`, { method: 'POST', body: JSON.stringify({ said: 'when do you open', stage: 'welcome' }) })).json();
  check(before === 'Words' && r.decision && r.decision.matcher === 'EmbeddingGemma 300M' && (await health()).matcher === 'EmbeddingGemma 300M',
    'Gemini: the warm-up stopped before the decision model; the first sentence loads it, and it decides', { before, decision: r.decision && r.decision.matcher, error: r.error });
}
const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/voice`);
const msgs = [];
ws.onmessage = (e) => { if (typeof e.data === 'string') msgs.push(JSON.parse(e.data)); };
await new Promise((r) => { ws.onopen = r; });
ws.send(JSON.stringify({ type: 'start', settings: { ...config.defaults, name: 'Test', persona: 'A test.' } }));
const t1 = Date.now();
while (!msgs.some((m) => m.type === 'ready' || (m.type === 'error' && m.fatal)) && Date.now() - t1 < 5000) await new Promise((r) => setTimeout(r, 50));
check(msgs.some((m) => m.type === 'ready') && !msgs.some((m) => m.type === 'error' && m.fatal), 'Start loads the voice again, and the conversation opens', msgs.filter((m) => m.type !== 'status'));
check((await health()).error === null, '... and the error is gone');
// — the recognition stream stops during the conversation (QVAC ended it, or failed): it opens again, a few times —
{
  const streams = () => fake.calls.filter((c) => c.fn === 'transcribeStream').length;
  const reopened = async (s0) => { const t = Date.now(); while (streams() === s0 && Date.now() - t < 4000) await new Promise((r) => setTimeout(r, 50)); return streams() > s0; };
  await new Promise((r) => setTimeout(r, 300));
  let s0 = streams();
  fake.endStreams();
  check(await reopened(s0) && srvLogs.some((l) => /speech recognition stopped: the recognition stream ended by itself\. It opens again\./.test(l)),
    'a recognition stream that ends by itself: a new one opens, and the log says so', srvLogs.slice(-3));
  await new Promise((r) => setTimeout(r, 300));
  s0 = streams();
  fake.endStreams(new Error('fake: the worker failed'));
  check(await reopened(s0) && !msgs.some((m) => m.type === 'error'), 'a recognition stream that fails: a new one opens, no error for the person', msgs.filter((m) => m.type === 'error'));
  await new Promise((r) => setTimeout(r, 300));
  s0 = streams();
  fake.endStreams(new Error('fake: the worker failed'));
  await reopened(s0);
  await new Promise((r) => setTimeout(r, 300));
  fake.endStreams(new Error('fake: the worker failed'));
  const t = Date.now();
  while (!msgs.some((m) => m.type === 'error') && Date.now() - t < 3000) await new Promise((r) => setTimeout(r, 50));
  const e = msgs.find((m) => m.type === 'error');
  check(e && e.fatal === false && /^Speech recognition stopped \(fake: the worker failed\) and does not restart: click Stop, then Start\.$/.test(e.message),
    'a 4th stop within a minute: no new stream, the person is told to click Stop, then Start', e);
}
ws.close();
await srv.close();
check(fake.getProblems().length === 0, 'the adapter calls the SDK with the right options', fake.getProblems());

rmSync(home, { recursive: true, force: true });
process.exit(summary() ? 1 : 0);
