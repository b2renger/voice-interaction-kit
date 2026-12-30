// The models on this computer, with the QVAC adapter on the fake SDK: a QVAC download is found by its name
// and size and loaded from its path (no network), and "Download all models" downloads only the missing ones,
// giving up on a peer-to-peer download that receives nothing.
//   node tests/test-models.mjs
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs';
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
delete process.env.QVAC_RPC_INIT_TIMEOUT_MS;
const fake = await import(FAKE);
const dir = join(home, '.qvac', 'models');
mkdirSync(dir, { recursive: true });
const whisperFile = join(dir, '0123456789abcdef_ggml-small-q8_0.bin');
writeFileSync(whisperFile, Buffer.alloc(fake.WHISPER_SMALL_Q8_0.expectedSize));
writeFileSync(join(dir, 'fedcba9876543210_supertonic3-q8_0.gguf'), Buffer.alloc(10));   // an interrupted download

const { loadConfig } = await import(pathToFileURL(join(ROOT, 'app', 'src', 'config.mjs')).href);
const { createQvacEngine, hideWorkerConsole, bigVoiceOnGpu } = await import(pathToFileURL(join(ROOT, 'app', 'src', 'engines', 'qvac.mjs')).href);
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
  cp.spawn('C:\\VIK\\resources\\app\\node_modules\\bare-runtime-win32-x64\\bin\\bare.exe', ['worker.js', '{}'], { platform: 'win32', arch: 'x64', stdio: ['inherit', 'inherit', 'pipe'] });
  const w = calls[0];
  check(calls.length === 1 && w.opts.windowsHide === true && w.opts.stdio.join() === 'ignore,pipe,pipe' && w.opts.arch === 'x64' && w.args[0] === 'worker.js' && relays === 1,
    'the worker: windowsHide, no inherited handle, its output relayed once, the rest as QVAC asked', calls);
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
check(offer.asr.length === 6 && offer.llm.length === 5 && small.default && small.here === true && small.size === fake.WHISPER_SMALL_Q8_0.expectedSize,
  'choices: 6 speech recognitions and 5 language models; Whisper small is the default here, on this computer, with its size', offer.asr);
const tinyOffer = offer.asr.find((c) => c.src === 'TINYASR');
check(offer.asr.map((c) => c.src.split('_')[0]).join() === 'PARAKEET,TINYASR,WHISPER,WHISPER,WHISPER,WHISPER' && tinyOffer.here === false && tinyOffer.size > 100e6 && !tinyOffer.p2pOnly,
  'choices: Parakeet, TinyASR (its 3 models to download: every language of the kit), then the 4 Whispers', offer.asr.map((c) => [c.src, c.size, c.here]));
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
// — Parakeet and TinyASR (the defaults as they are: Parakeet listens) —
{
  const { downloadPack } = await import(pathToFileURL(join(ROOT, 'app', 'src', 'engines', 'tinyasr.mjs')).href);
  const base = loadConfig(join(home, 'none.json'));
  base.modelMirror = '';
  const pkLoads = () => fake.calls.filter((c) => c.fn === 'loadModel' && c.modelType === 'parakeet-transcription');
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
  await e1.prepare({ ...base.defaults, endSensitivity: 'low' }, () => {});
  const wl2 = fake.calls.filter((c) => c.fn === 'loadModel' && c.modelType === 'whisper');
  check(wl2.length === wl + 1 && wl2[wl2.length - 1].modelConfig.vad_params.min_silence_duration_ms === 500, '... the Whisper listening instead follows the sensitivity', wl2.length - wl);
  await e1.close();

  // with it: Parakeet loads from that file, on the processor, and transcribes each spoken segment
  process.env.VIK_VAD_FAKE = 'energy';
  const e2 = await createQvacEngine(base, (m) => plogs.push(m));
  n = pkLoads().length;
  await e2.prepare({ ...base.defaults }, () => {});
  const pk = pkLoads()[n];
  check(pk && pk.src === pkFile && pk.modelConfig.maxThreads === 4 && pk.modelConfig.useGPU === false && e2.info().models.asr === 'PARAKEET_TDT_0_6B_V3_Q8_0' && !e2.info().models.asrWanted,
    'Parakeet: loads from its file (no network), 4 threads, on the processor', pk);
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
const srv = await startServer({ config, port: 19900 + Math.floor(Math.random() * 90), log: () => {} });
await srv.ready;
const health = async () => (await fetch(`http://127.0.0.1:${srv.port}/health`)).json();
const h1 = await health();
check(h1.models === 'ready' && /fake: this download is blocked \(Click Start to try again\.\)/.test(h1.error || ''), 'warm-up failed: the lab window says so, and to click Start', h1);
check(srv.models().length === 7, '... and the models can still be listed (to offer "Download all models")', srv.models().length);
const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/voice`);
const msgs = [];
ws.onmessage = (e) => { if (typeof e.data === 'string') msgs.push(JSON.parse(e.data)); };
await new Promise((r) => { ws.onopen = r; });
ws.send(JSON.stringify({ type: 'start', settings: { ...config.defaults, name: 'Test', persona: 'A test.' } }));
const t1 = Date.now();
while (!msgs.some((m) => m.type === 'ready' || (m.type === 'error' && m.fatal)) && Date.now() - t1 < 5000) await new Promise((r) => setTimeout(r, 50));
check(msgs.some((m) => m.type === 'ready') && !msgs.some((m) => m.type === 'error' && m.fatal), 'Start loads the voice again, and the conversation opens', msgs.filter((m) => m.type !== 'status'));
check((await health()).error === null, '... and the error is gone');
ws.close();
await srv.close();
check(fake.getProblems().length === 0, 'the adapter calls the SDK with the right options', fake.getProblems());

rmSync(home, { recursive: true, force: true });
process.exit(summary() ? 1 : 0);
