// Vosk (Alpha Cephei, Apache 2.0): offline speech recognition (Kaldi), here its small French model (41 MB), on the
// processor. Measured on 2026-12-14 against Whisper small on 16 French sentences (synthetic voices): as accurate
// (2.9 % of words wrong), its last words 30 ms after the speech, 2.3× faster than real time on the processor (Whisper
// small there: 3.4 s a sentence). On real voices its makers give 19–27 % of words wrong (Whisper does better).
//
// Its library (libvosk, a C library loaded with koffi) and its model are not in the installers: they are downloaded
// the first time Vosk is chosen, checked (size and SHA-256, as measured when this was written) and unzipped in the
// models folder (<models>/vosk/), then used from there, offline. Loaded only when Vosk is chosen: without koffi, or on a
// system with no libvosk here, choosing Vosk says so and nothing else changes.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';

const RELEASES = 'https://github.com/alphacep/vosk-api/releases/download';
/** libvosk per system (Windows x64; macOS universal: Apple silicon and Intel). The last builds Alpha Cephei made. */
export const VOSK_LIBS = {
  win32: { url: `${RELEASES}/v0.3.45/vosk-win64-0.3.45.zip`, size: 14882445, sha256: 'f1dcc9cca460630f81ea8f71794f69c80bed6556d2a4e6237b5785e1d2dff34b', dir: 'vosk-win64-0.3.45', file: 'libvosk.dll' },
  darwin: { url: `${RELEASES}/v0.3.42/vosk-osx-0.3.42.zip`, size: 4702506, sha256: '65395f196c9d0583d79949142b25560acaf9c295f36284e18433097f3adb0ea1', dir: 'vosk-osx-0.3.42', file: 'libvosk.dylib' },
};
/** The models, per language (small ones: ~300 MB of memory; "Lightweight wideband model" for Alpha Cephei). */
export const VOSK_MODELS = {
  fr: { url: 'https://alphacephei.com/vosk/models/vosk-model-small-fr-0.22.zip', size: 42233323, sha256: 'cabf6180e177eb9b3a9a9d43a437bd5e549f3a7d09525e5d69a3fed787be12ad', dir: 'vosk-model-small-fr-0.22' },
};

/**
 * Unzips `zip` (a Buffer) into `dest`: the entries stored or deflated (all Alpha Cephei's zips have). A name that
 * would leave `dest` is refused.
 */
export function unzip(zip, dest) {
  let eocd = zip.length - 22;
  while (eocd >= 0 && zip.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a zip file');
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  const root = resolve(dest);
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('damaged zip file');
    const method = zip.readUInt16LE(p + 10);
    const size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.toString('utf8', p + 46, p + 46 + nameLen).replace(/\\/g, '/');
    p += 46 + nameLen + extraLen + commentLen;
    const out = resolve(root, `.${sep}${name}`);
    if (!out.startsWith(root + sep)) throw new Error(`a file outside the folder in the zip: ${name}`);
    if (name.endsWith('/')) { mkdirSync(out, { recursive: true }); continue; }
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    if (method !== 0 && method !== 8) throw new Error(`an entry compressed in a way this reader does not know (${method}): ${name}`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, method === 8 ? inflateRawSync(data) : data);
  }
}

/** Vosk's files in the models folder: where they are, whether they are there, and their download. */
export function voskFiles(modelsDir, platform = process.platform) {
  const base = join(modelsDir, 'vosk');
  const lib = VOSK_LIBS[platform] || null;
  const libPath = lib ? join(base, lib.dir, lib.file) : null;
  const modelPath = (lang) => (VOSK_MODELS[lang] ? join(base, VOSK_MODELS[lang].dir) : null);
  const modelHere = (lang) => !!modelPath(lang) && existsSync(join(modelPath(lang), 'am', 'final.mdl'));
  return {
    lib, libPath, modelPath,
    /** Its size to download (library + model), for the window's list of models. */
    size: (lang) => (lib ? lib.size : 0) + (VOSK_MODELS[lang] ? VOSK_MODELS[lang].size : 0),
    present: (lang) => !!libPath && existsSync(libPath) && modelHere(lang),
    /** Downloads what is missing (download(entry, url, onProgress) → the file's path: qvac.mjs downloadFromMirror). */
    async install(lang, download, onProgress = () => {}) {
      if (!lib) throw new Error(`Vosk does not run on this system (${platform}) in VIK: choose another speech recognition.`);
      const parts = [[lib, existsSync(libPath)], [VOSK_MODELS[lang], modelHere(lang)]];
      for (const [f, here] of parts) {
        if (here) continue;
        const entry = { registryPath: f.url, expectedSize: f.size, sha256Checksum: f.sha256 };
        const zip = await download(entry, f.url, onProgress);
        unzip(readFileSync(zip), base);
        rmSync(zip, { force: true });
      }
    },
  };
}

/** libvosk loaded with koffi (once per process), and a model from its folder. */
let api = null;
async function voskApi(libPath) {
  if (api) return api;
  // VIK_VOSK_API lets the tests plug in a fake libvosk (tests/fake-vosk.mjs), as QVAC_SDK a fake SDK
  if (process.env.VIK_VOSK_API) { api = (await import(process.env.VIK_VOSK_API)).default; return api; }
  let koffi;
  try { koffi = (await import('koffi')).default; } catch (e) { throw new Error(`Vosk needs koffi, which is not installed here (${e.message}).`); }
  if (process.platform === 'win32') process.env.Path = `${dirname(libPath)};${process.env.Path || ''}`;   // its own DLLs, next to it
  const lib = koffi.load(libPath);
  koffi.opaque('VoskModel'); koffi.opaque('VoskRecognizer');
  api = {
    logLevel: lib.func('void vosk_set_log_level(int)'),
    model: lib.func('VoskModel *vosk_model_new(const char *)'),
    freeModel: lib.func('void vosk_model_free(VoskModel *)'),
    recognizer: lib.func('VoskRecognizer *vosk_recognizer_new(VoskModel *, float)'),
    accept: lib.func('int vosk_recognizer_accept_waveform(VoskRecognizer *, const char *, int)'),
    result: lib.func('const char *vosk_recognizer_result(VoskRecognizer *)'),
    final: lib.func('const char *vosk_recognizer_final_result(VoskRecognizer *)'),
    free: lib.func('void vosk_recognizer_free(VoskRecognizer *)'),
  };
  api.logLevel(-1);
  return api;
}

/**
 * A loaded model: recognizer() → {accept(pcm s16le): Promise<text of a finished phrase, or ''>, final(): text, free()}.
 * Recognizing runs on koffi's worker threads (accept.async): the server stays free meanwhile.
 */
export async function loadVoskModel(files, lang) {
  const v = await voskApi(files.libPath);
  const handle = v.model(files.modelPath(lang));
  if (!handle) throw new Error(`Vosk could not load its model (${files.modelPath(lang)}).`);
  const text = (json) => { try { return String(JSON.parse(json || '{}').text || '').trim(); } catch { return ''; } };
  return {
    lang,
    recognizer() {
      const r = v.recognizer(handle, 16000);
      return {
        accept: (buf) => new Promise((ok, fail) => {
          v.accept.async(r, buf, buf.length, (e, done) => (e ? fail(e) : ok(done ? text(v.result(r)) : '')));
        }),
        final: () => text(v.final(r)),
        free: () => v.free(r),
      };
    },
    free() { v.freeModel(handle); },
  };
}
