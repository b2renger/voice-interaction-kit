# The VIK studio (Windows and Mac M1)

A **desktop app** to install on each student's computer. It is the **brain** of the kit: you build an agent in it, you talk to it, and you see why it answered. It listens, decides and speaks on the computer, with open models and no key. The replies that need writing can come from a model on the computer, from an LLM farm on the local network, or from an online service. **Gemini Live** is there too, as an all-online mode to compare with.

| role | model | size |
|---|---|---|
| hearing | Parakeet v3 (by default), with the Silero speech detector (in the app) | 750 MB |
| deciding | EmbeddingGemma 300M: compares what was said with the agent's patterns and knowledge | 330 MB |
| writing a reply | Qwen3 1.7B (by default, thinking turned off to reply quickly); or an LLM farm, or a service | 1.06 GB |
| speaking | Supertonic 3: 31 languages including English and French, voices F1–F5 and M1–M5 | 127 MB |
| knowing when you have finished (optional) | Smart Turn v3.2 | 8.7 MB, included in the app |

These models run on Tether's [QVAC](https://github.com/tetherto/qvac) SDK (llama.cpp, whisper.cpp, Parakeet, GGML). On first launch the app downloads them (about 2.3 GB) and shows the progress, then offers to download the other voice engine, Chatterbox, once and for all (see "Downloading the models").

## The studio

One window, a few views. Edits are saved a moment after you type, **Save** (Ctrl+S, Files → Save) saves them at once, and the top bar says whether all is saved. **Start** / **Stop** stay at the top, so you can talk to the agent while you change it.

| view | what you do there |
|---|---|
| **Talk** | talk with the agent: its presence (rings that follow the voices, in the colour of the state), the words, the choice buttons, the measured waits, and **Why it answered**: for each turn, the pattern chosen, how sure it was, the entry found, what came close, the signals sent, the stage reached |
| **Persona** | its name, title, language, greeting, and the persona: a markdown text the language model reads before every reply. "What the model reads" shows the whole prompt |
| **Knowledge** | its tables, as a spreadsheet: one per kind of thing (artworks, dishes, departures). The first column is how people name an entry (other names after a `\|`); a cell that names an entry of another table links the two (shown in blue). Import a CSV from a spreadsheet, export one. "What it would look up" tries a sentence |
| **Interactions** | its **stages** and **patterns**, "When … → Then …". When the person says something like these examples, mentions an entry of this table, when the conversation starts, when a client sends a signal, or when nothing else fits; then say a line (filled from the entry: `{price}`), let the language model answer (with an instruction), show choices, set a mood, send a signal to the clients, go to another stage. **Try a sentence** shows what the agent would decide, and why. **Confidence** sets how close a sentence must be for a pattern to fire |
| **Voice & timing** | the voice, turn-taking, and what it does while it thinks |
| **Settings** | the agent's settings: the engine, the language model, speech recognition, its people, OSC, the clients. They travel with the agent; keys and passwords stay on this computer |
| **Guide** | the documentation, built in: eleven short pages for students, from getting started to troubleshooting, and the **tutorial**. Each view's intro links to its page |

The menu **Manage** (next to the agent's name) creates, duplicates, exports, imports and deletes agents, and brings back the examples.

**The tutorial** ("Build your first agent", about ten minutes) is offered on first launch, in the navigation, and in **Guide**. It walks through a café agent step by step: a ring shows where to act, a card says what to do, and each step moves on when the studio shows it done. **Do it for me** does a step in your place. It can be left and picked up later, and it only edits the agent it made.

**The Guide's pages** are markdown files in `public/guide/`, listed in `pages.json` (order, title, group): a teacher can reword a page or add one, then rebuild the installers. Links can open another page (`knowledge.md#links-between-tables`), a view (`view:interactions`), the tutorial (`tour:first-agent`) or a website; `node tests/test-guide.mjs` checks that none leads nowhere.

## Agents: the files you build

An agent is a folder, readable and editable by hand (the format is in [`../docs/DESIGN.md`](../docs/DESIGN.md)):

```
museum-guide/
  persona.md            the persona (markdown), with its settings at the top
  knowledge/
    artworks.csv        the tables, one CSV file each
    artists.csv
  interactions.json     the stages and the patterns
```

- **Where they live:** in the app's settings folder: `%APPDATA%\VIK\agents` on Windows, `~/Library/Application Support/VIK/agents` on a Mac (menu **Files → Open agents folder**). A file changed there by hand (a table edited in a spreadsheet) is seen at once.
- **The examples** (museum guide, station kiosk, chef, gardener) are copied there on first launch, so they can be changed. **Manage → Add the example agents** brings back the ones deleted.
- **Sharing:** **Manage → Export to a file** makes one `.vik.json` file (persona, knowledge, interactions); **Import a file…** opens it on another computer. The JSON files of the earlier "Voice Lab" app import too, and its personas become agents on first launch.
- **Deleting** moves the folder to `agents/.trash`, from where it can be put back by hand.
- **An agent is a project:** its folder holds its settings (engine, models, language model, OSC, microphone, clients), its voices and its people, so it behaves the same on another computer. Never a key or a password. An export includes the people and the recorded voices only if you say so. Importing an agent that sends things elsewhere (a farm or a service, Gemini, OSC, clients allowed to start), VIK lists them and asks first.

## The decision model

Before any language model writes a word, the agent decides: it compares what was said with the patterns of its current stage, and the closest one at or above the **confidence** fires. Otherwise the stage's "otherwise" pattern does, if there is one, or the language model answers freely, with the entries of the knowledge closest to the sentence and the entry in focus (the last one found: "who painted it?" is answered about the right artwork).

It runs on **EmbeddingGemma 300M** (Google, multilingual), through QVAC. It understands paraphrases ("I need a taxi" finds the taxis entry) and other languages: French sentences against English patterns and tables work. A decision takes about 20 ms. Until EmbeddingGemma is downloaded and loaded (and with the simulated engine), a **words** matcher decides instead: it only matches close wordings. **Settings → Hearing and deciding** says which one is at work, and each decision in **Why it answered** says it too.

Writing good patterns:

- **Examples are whole sentences**, as people say them: a single word ("paintings") matches too many things ("who painted it?").
- **Try your sentences** in **Interactions → Try a sentence**, and watch the runners-up: a pattern that comes close to another one needs clearer examples.
- **A vague question that fits every entry** ("who painted it?" fits every painting) is not taken as a mention: the language model answers it with the entry in focus.
- **A line said as written** (a `say`) is instant and exact: use it for facts (opening hours, prices, platforms). An `answer` is the language model's own words: use it for stories and explanations.
- **Other languages:** examples in English match French speech, but entry names need their other names in the first cell (`Water Lilies | Nymphéas`).

## For students: install

| | |
|---|---|
| **Windows** (x64) | run `VIK-Setup-<version>-windows-x64.exe`. If Windows shows "Windows protected your PC", click **More info → Run anyway** (the app is not signed). |
| **Mac Apple Silicon** (M1 or later) | open `VIK-<version>-mac-arm64.dmg` and drag the app into Applications, then launch it once. The app is not signed, so macOS blocks it: see below. Then allow the mic. |

The installers are on the **Releases** page of the kit's GitHub repository. If your teacher built them on their own machine, they are called `VIK-Setup.exe` and `VIK.dmg`.

**Unblocking the app on a Mac** (once per computer):

1. Launch "VIK". macOS says it cannot verify the app: click **Done** (or **OK**).
2. Open **System Settings → Privacy & Security**, scroll down to the line "VIK was blocked…" and click **Open Anyway**, then confirm with your login password.
3. Launch the app again: from now on it opens normally.

On macOS 15 (Sequoia) and later, "right-click → Open" is no longer enough: go through System Settings as above. If macOS instead says the app **is damaged** and offers to move it to the Trash (this happens with a file downloaded from GitHub), open Terminal and type:

```bash
xattr -cr "/Applications/VIK.app"
```

then launch it again. This command only removes the "downloaded from the Internet" mark.

You also need:

- **On Windows**: an up-to-date graphics driver. QVAC needs **Vulkan 1.4**, even without a dedicated graphics card; recent NVIDIA, AMD and Intel drivers have it.
- **On Mac**: 16 GB of memory is comfortable. With 8 GB, choose lighter models (see "Choosing the models").
- **About 2 GB of disk space** for the models, in `~/.qvac/models` (menu **Files → Open models folder**), or in the VIK folder chosen in **Settings → VIK folder** (**Move…** takes the agents, the people and the models to another folder or drive, then VIK restarts there). Add about 1.1 GB for Chatterbox.

On first launch, the banner follows the model download. When it says "The models are ready", click **Start** and talk.

**New versions.** VIK looks for one at launch, then every hour. **Files → Check for updates…** (or **Settings → Version**) opens the **Updates** window: the version you have, and what the last check found, as it happens (looking, the latest version, downloading, ready, could not check and why).

- **On Windows**, installed with `VIK-Setup`: it downloads the new version in the background, installs it next to the current one, then the Updates window opens by itself with **Restart now** (or close it: the new version starts the next time you open VIK). Your agents, settings and models stay. It does not need administrator rights. The portable `.zip` cannot update itself: it gets the notice below.
- **On a Mac**: the Updates window opens by itself: "VIK 3.2.0 is available", with a link to the download page. A Mac app updates itself only if it is code-signed, and VIK is not: download the new `.dmg` and drag the app into Applications again.

It only asks GitHub (and, on Windows, update.electronjs.org, which reads the kit's GitHub releases), over HTTPS. To keep a version fixed (an exhibition), set `"updates": false` in your `config.json`: VIK then only looks when you ask.

The menu **Engine → Simulated** restarts the app **without models**: the agent hears a "voice-like noise", replies with a short pre-written script (choices, mood, a long reply you can cut off) and speaks with a hum. The patterns still decide, with the words matcher. Useful to design the interface right away, for a repeatable demo, or on a machine that is too weak.

## For the teacher: build the installers

**The simplest way: let GitHub build them.** Put the kit on GitHub, then push a version tag (`v3.0.0`). The **Release** workflow (`.github/workflows/release.yml`) builds the Windows installer on a Windows machine and the Mac installer on an Apple Silicon Mac, then publishes a GitHub Release with `VIK-Setup-<version>-windows-x64.exe`, `VIK-<version>-mac-arm64.dmg` and a `.zip` of each. Step by step: [`../PUBLISHING.md`](../PUBLISHING.md). To build without publishing: **Actions → Release → Run workflow**, then download them from the run page, under "Artifacts".

**On your own machine.** Each platform is built **on that platform**: QVAC's native libraries are installed for the machine doing the build.

```bash
cd app
npm install
npm start            # try the app as is (the models download)
npm run make         # → out/make/: VIK-Setup.exe (Windows) or VIK.dmg (Mac), plus a .zip
```

You need **Node.js 22.17 or later** on the build machine, not on the students' machines. Packaging goes through QVAC's Electron Forge plugin (`@qvac/sdk/electron-forge`); `qvac.config.json` limits the app to the five building blocks it uses (Whisper, Parakeet, llama.cpp completion, llama.cpp embeddings, TTS); TinyASR and Vosk are not QVAC's: TinyASR's WebAssembly build is in `vendor/tinyasr/`, and Vosk's library is downloaded when it is chosen. The icons (`build/icon.ico`, `build/icon.icns`) are made from `public/logo.svg` by `node scripts/make-icons.mjs`.

**QVAC is pinned to exactly version 0.27.0** (in `package.json`; 0.21.0 until VIK 3.8.8): QVAC ships often, with breaking changes. Upgrade between terms only: change the version, run `npm run selftest` on a Windows PC and on a Mac, check the decision model (its score ranges are measured on its file, see `models.decide.calibration`), then publish a new release. QVAC 0.27 moved EmbeddingGemma to its own registry as another file: `PINNED` in `src/engines/qvac.mjs` keeps the Hugging Face file VIK has always used. Since 0.27 the QVAC worker talks to the app through a fourth channel: `hideWorkerConsole` keeps it. A leftover `qvac/` folder from packaging with an older SDK stops `npm start` ("generated by an older @qvac/sdk"): delete it, packaging makes it again.

**`@qvac/inference` is pinned too** (`overrides` in `package.json`, to the version released with the SDK). The SDK 0.21.0 accepts any `@qvac/inference` 0.21.x, but 0.21.1 asks for newer llama.cpp addons as *peer* dependencies: npm then puts two copies apart, Electron's packager drops the one `@qvac/inference` uses, and in the installed app the QVAC worker cannot start, so no model loads or downloads (while `npm start` works). When you upgrade the SDK, set this pin to the `@qvac/inference` version its release names. `node scripts/check-package.mjs`, after `npm run package` or `make`, checks that the packaged app has QVAC's worker and its addons, and the Guide's pages; the Release workflow runs it before publishing.

**Other commands:**

```bash
npm run start:mock   # the app with the simulated engine
npm run selftest     # checks QVAC without a window: loads the models, makes the voice speak, listens back to it,
                     # asks Smart Turn whether the sentence is finished, asks for a reply (selftest-*.wav)
npm run server       # the server alone, without a window (the studio in a browser: http://localhost:8790)
npm run server:mock
```

`npm run server` uses the same agents folder as the app; `--agents <folder>` (or the `VIK_AGENTS` environment variable) points it elsewhere.

## Choosing the models

**Settings → Language model** and **Settings → Hearing and deciding** show what writes and what listens, and offer other models. Each choice gives its size and says whether it is already downloaded; one that isn't downloads the first time you choose it (with a progress bar), then stays on the computer. A change applies at once, even during a conversation. These are **this computer's** choices: an agent does not carry them.

| Speech recognition (listens) | size | words wrong, English / French | |
|---|---|---|---|
| **Parakeet v3** (default) | 750 MB | 5.3 % / 5.3 % | the most accurate, and fast; hears the language by itself (25 European languages) |
| TinyASR | 37 MB per group of languages (112 MB for the kit's 6) | 7.0 % / 8.5 % | light, works without a graphics card; shows the words **as they are spoken** |
| Whisper tiny | 44 MB | 15.6 % / 44.4 % | the fastest, many mistakes, not for French |
| Whisper base | 82 MB | 11.7 % / 28.6 % | fast, a few mistakes, poor in French |
| Whisper small | 264 MB | 7.9 % / 14.5 % | accurate in English, less in French (the default until 3.9) |
| Whisper large v3 turbo | 1.6 GB | 5.4 % / 6.2 % | accurate, slow without a graphics card |
| TranscribePsy EU (experimental) | 307 MB | not measured | 25 European languages, very good in French; needs a graphics card or a Mac; peer-to-peer download only |
| Vosk (French) | 57 MB | not measured | light and fast without a graphics card; less accurate on real voices; French only (another language: the default listens). Not a QVAC model: `src/engines/vosk.mjs` downloads `libvosk` and the model from Alpha Cephei over HTTPS, checked by SHA-256, and loads them with `koffi` |

The words wrong were measured on 150 English and 150 French sentences of the FLEURS test set (read speech, adults), on a Mac M1, with the app's own settings: the whole comparison is in [OPEN_SOURCE_LANDSCAPE.md](../docs/OPEN_SOURCE_LANDSCAPE.md#speech-recognition-measured-december-2026). Children, accents and a noisy room make more mistakes with all of them: try them in the real conditions.

**How they hear.** Whisper detects the voice itself, inside QVAC. Parakeet v3 (NVIDIA, CC BY 4.0, through QVAC) and TinyASR (Telegram, Apache-2.0, a WebAssembly build that runs in the app) don't: VIK detects the voice with Silero VAD (`models/silero-vad-v6.3.onnx`, run by `onnxruntime-node`), cuts the speech at each short silence, and has each piece transcribed. TranscribePsy and Vosk listen by turns, with a detector on the sound level. The settings below (sensitivities, end-of-turn silence) mean the same for all of them. TinyASR also sends the words of the sentence being spoken: Talk shows them as they come (`user.partial`), and so can a client. If Parakeet v3 or TinyASR cannot listen (`onnxruntime-node` missing, a model that cannot download), **Whisper small listens instead**, the server log says why, and **Files → Download all models** tries again.

| Language model (writes the replies) | size | |
|---|---|---|
| Qwen3 0.6B | 382 MB | the fastest, simple replies |
| Llama 3.2 1B | 773 MB | fast, best in English |
| **Qwen3 1.7B** (default) | 1.06 GB | balanced |
| Qwen3.5 2B | 1.33 GB | fluent, but invents details more often |
| Qwen3 4B | 2.5 GB | smarter, slower: a graphics card helps |
| Qwen3.5 4B | 2.8 GB | follows the knowledge best (every fact right, nothing invented, on a French agent); needs a graphics card |
| Qwen3 8B | 5.0 GB | the smartest here, needs a strong graphics card |

A bigger model writes better replies, but you wait longer: compare the **felt wait** of each turn. With the patterns, many turns need no language model at all (a line said as written). All these models but TranscribePsy and Vosk download from Hugging Face, so they work on networks that block QVAC's peer-to-peer downloads.

These lists are the `choices` in `config.json` (`models.asr.choices` and `models.llm.choices`). A teacher can add or remove models there: any name from the QVAC catalogue (or a file path or a URL), with a label. `src` stays the default. The app only loads the models in these lists.

## Language models elsewhere: an LLM farm, a service

**Settings → Language model** has three choices. Hearing, deciding and speaking always stay on this computer; only the text of the replies to write goes elsewhere.

**An LLM farm** ([LlmOnLan](https://github.com/b2renger/LlmOnLan)) is a computer with a graphics card that serves a language model (by default Gemma 4 12B) to the whole room:

1. On the farm computer, start the LlmOnLan Farm app and turn on **Settings → Share compute** (a farm is private until then).
2. In VIK, **Settings → Language model → An LLM farm**. The farms the app hears are listed with their model and how many places are taken. Choose one.
3. If it has a password, type it in **Farm password**.

Not in the list? A farm announces itself by broadcast, and some networks don't carry it (another subnet, some school Wi-Fi): type the farm computer's address and click **Add**. The first time you look for a farm, Windows may ask whether VIK can use the network: allow it on private networks (adding by address works anyway).

**A service** is any OpenAI-compatible address: **Ollama** or **LM Studio** on this computer (no key), or **OpenAI**, **Gemini**, **Mistral**, **OpenRouter** online (a key from their website). Choose one in the list (it fills the address), type the key, then **List its models** and pick one.

Good to know:

- With a farm or a service, the local language model is unloaded, which frees its memory.
- **What goes there:** the persona, the knowledge entries found and the conversation, as text (never the sound). On a farm, over the local network; with an online service, to that company, under its terms.
- When it is off, full, or refuses the key, each reply fails with a message that says so: choose another model.
- The address and the model are the agent's settings and travel with it (importing an agent that uses one, VIK asks first). The key stays on this computer, never exported.

## Downloading the models

**Download everything once.** When the app is ready, it offers to download all the models it does not have yet, the three voices and the decision model included (about 4 GB, once): click **Download everything**. It is also in the menu **Files → Download all models**. Afterwards, nothing downloads again, and the app works without the internet.

Whisper, Silero, Qwen, EmbeddingGemma and TinyASR come straight from **Hugging Face** over HTTPS (`"download": "http"`, the default), which works on most networks. The voices (Supertonic, Chatterbox) and Parakeet only exist in QVAC's registry, which downloads **peer to peer** (Hyperswarm), and many school networks block this. So VIK gets them from a **mirror** over HTTPS first: the [`models` release](https://github.com/b2renger/voice-interaction-kit/releases/tag/models) of this repository (`"modelMirror"` in `config.json`). Each file must have the size and SHA-256 of QVAC's catalogue, or it is refused; if the mirror fails, QVAC's peer-to-peer network is tried, and a download that receives nothing for 90 seconds is given up. While a model loads, the banner shows a progress bar; "waiting for data" that keeps counting means the network is blocking the download.

TinyASR's models are files of their own (`tinyasr-en-ru-uk.tzf`, `tinyasr-fr-de.tzf`, `tinyasr-en-es-it-pt.tzf`, about 37 MB each, their SHA-256 checked): **Download all models** fetches all three when TinyASR is chosen; otherwise the model of the conversation's language downloads the first time. `models.asr.tinyasr.url` can point at another copy of TinyASR's `models/` folder (the `.tzf.gz` files). On a Mac, Parakeet downloaded through QVAC brings a Core ML encoder (450 MB more, kept in `sets/`), which makes it about five times faster there; from the mirror, it runs without it, still twice as fast as Whisper small.

**By hand** (a classroom without internet, a USB key): download the voice files from the `models` release and put them in the models folder (**Files → Open models folder**, i.e. `~/.qvac/models`), under their own names; or copy that whole folder from a computer that has the models. VIK finds any file of the right size whose name is the catalogue's file name, alone or after a prefix (`<hash>_` for QVAC's downloads, `mirror_` for the mirror's).

**For the teacher:** the **Models mirror** workflow (Actions → Models mirror → Run workflow) fills the `models` release (tick **publish**; without it, a trial run only keeps the files as the run's artifact `voice-models`, to check them first): it downloads the voices `config.json` names from QVAC's registry on GitHub's servers, checks them against the catalogue, and adds their licences. Run it again after changing a voice in `config.json`. A school can also serve the files from its own web server: set `"modelMirror"` to that folder's address in the personal `config.json` (or `""` for no mirror).

`"download"` in `config.json` can also be `"auto"` (QVAC's registry first, Hugging Face after it gives up) or `"p2p"` (the registry only, no mirror). If the network blocks everything: copy the `~/.qvac/models` folder from one computer to another, or put the **path of a model file** in `config.json` instead of its name.

## Changing the app's settings

The menu **Files → Open settings folder** creates a personal `config.json`, which takes priority over the app's own: write in it only the keys you change (each section is merged with the app's), so that the app's next versions still apply their own settings.

```json
"models": {
  "asr": { "src": "PARAKEET_TDT_0_6B_V3_Q8_0", "fallback": "WHISPER_SMALL_Q8_0", "vad": "VAD_SILERO_5_1_2", "vadModel": "models/silero-vad-v6.3.onnx",
           "useGpu": true, "parakeet": { "useGpu": false }, "tinyasr": { "url": "" }, "choices": [ … ] },
  "llm": { "src": "QWEN3_1_7B_INST_Q4", "ctxSize": 4096, "maxTokens": 320, "thinking": false, "choices": [ … ] },
  "decide": { "src": "EMBEDDINGGEMMA_300M_Q8_0", "calibration": { "similar": [0.55, 0.95], "search": [0.35, 0.7] } },
  "tts": {
    "src": "TTS_MULTILINGUAL_SUPERTONIC3_Q8_0", "voice": "F1", "speed": 1, "mode": "sentence",
    "chatterbox": { "src": "TTS_T3_MULTILINGUAL_CHATTERBOX_Q4_0", "s3gen": "TTS_S3GEN_MULTILINGUAL_CHATTERBOX_Q4_0", "referenceAudio": "" }
  }
},
"turn": { "smartTurn": { "model": "models/smart-turn-v3.2-cpu.onnx", "threshold": 0.5, "threads": 1 } }
```

In `asr`: `fallback` is the Whisper that listens when Parakeet or TinyASR cannot; `vad` is Whisper's speech detector (QVAC's), `vadModel` VIK's own (Parakeet, TinyASR); `useGpu` is Whisper's graphics card, `parakeet.useGpu` Parakeet's (off by default: the language model needs the card more, and on a Mac Parakeet uses Core ML anyway); `tinyasr.url` another copy of TinyASR's models (`""` = Hugging Face). `decide.calibration` is the decision model's measured range of cosines, for two sentences (`similar`) and for a sentence against an entry (`search`): change it only with another embedding model. A few optional keys: `parler.seed`, `parler.useGpu`, `chatterbox.useGpu` (by default Chatterbox uses the graphics card on a Mac only: on Windows, next to the other models it filled a 4 GB card and crashed QVAC's worker; `true` is for a large card), and a `mock` section for the simulated engine (`llmDelayMs`: a slower reply, to try fillers; `shortText`: what a short sound is heard as).

| if… | try |
|---|---|
| the machine is modest (8 GB, no graphics card) | TinyASR and Qwen3 0.6B in Settings, or an LLM farm |
| you want better replies | Qwen3 4B, an LLM farm, or a service |
| you only speak French | Parakeet (the default) or TinyASR: both make about half the mistakes of Whisper small in French |
| you want to show the words while someone speaks | TinyASR: `user.partial` comes as the words are recognized |
| the voice needs to come out faster | `"steps": 3` (slightly lower quality) |
| you want the voice as a continuous stream | `"mode": "stream"` (by default, `"sentence"` says one sentence at a time) |
| Smart Turn ends turns too early, or too late | `"threshold"` in `turn.smartTurn`: higher = it needs to be surer that you have finished |

A change in `config.json` takes effect when you restart the app.

## What the settings do here

| setting | with the local engine |
|---|---|
| Confidence (Interactions) | the score (0–1) a pattern needs to fire. 50 % by default |
| Speech recognition, Language model (Settings) | reloaded when they change |
| End-of-turn silence | silence after which the speech detector declares the end of the turn. With Smart Turn, it becomes the longest wait |
| End of turn | "silence only", or "silence and the Smart Turn model" (see below) |
| Start-of-speech sensitivity | Silero detector threshold (0.45 for "high", 0.6 for "low") |
| End-of-speech sensitivity | silence that splits a sentence (300 or 500 ms) |
| Microphone gain, gate (Talk → Microphone) | in the window, before anything listens: the gain multiplies the mic; under the gate's threshold (dBFS, after the gain) the agent hears silence, from 300 ms after the last loud sound. Both engines get the same sound |
| Can be interrupted | as soon as Silero hears someone over the agent's voice, generation and voice are cancelled (with "Talk over it this long" at 0) |
| Talk over it this long to interrupt | above 0, the agent's voice drops to 30 % within 80 ms, and the app waits up to 1.5 s for the transcript. A backchannel ("mm-hm", "yeah", "d'accord") or a noise: the voice comes back, and your words are not a turn. A stop phrase ("stop", "wait", "attends", "chut"): the agent stops and listens. Anything else, or talking longer than this: a real interruption |
| Away after, said once when the person stays silent | after this much silence while listening, the `user.away` event; the line is said as written, once |
| Extra delay before replying | wait added before deciding and replying |
| Filler lines, Say a filler after | if the reply's voice hasn't started this long after the end of your turn, one filler is said, then the reply follows |
| When nothing was understood | said when speech recognition hears nothing useful, including Whisper's phantom phrases ("Thanks for watching!") |
| Can show choices and a mood by itself | the language model writes `[[choices: A \| B]]` and `[[mood: happy]]`: they become buttons and a mood, never read aloud. Patterns can also show choices and set a mood |
| Voice engine, voice, speed, language | the voice is reloaded (one or two seconds; the first use of Chatterbox downloads it) |

## Smart Turn: knowing when you have finished

**What it is.** [Smart Turn v3.2](https://github.com/pipecat-ai/smart-turn) is a small open model from Pipecat (BSD-2, © Daily, about 8 million parameters). It listens to **how** your sentence ends (intonation, rhythm), not to the words, in 23 languages, French included. Silence alone cannot tell "I'd like to… um…" from "I'd like a coffee." Smart Turn can, most of the time.

**How the app uses it** (Voice & timing → End of turn = "Silence and the Smart Turn model"). After each piece of speech, if the agent isn't speaking, the model looks at your turn so far (up to the last 8.5 s): above 0.5, the sentence sounds finished and the turn ends now; otherwise the end-of-turn silence decides. So set the **silence to 2,000 ms** with Smart Turn: the agent replies quickly to a finished sentence and still waits during a hesitation. "Every event" in Talk shows each verdict, and cables gets it on `Turn probability (local)`.

**What it needs.** The model file is inside the app (`models/smart-turn-v3.2-cpu.onnx`, with its license). It runs on `onnxruntime-node`, an **optional** dependency that `npm install` adds. If it is missing, nothing breaks: the banner says once "Smart Turn is unavailable here: using silence only." Settings in `config.json`, under `turn.smartTurn`: `model`, `threshold` (0.5), `threads` (1).

## The three voice engines

Choose one in **Voice & timing → Voice engine** (it belongs to the agent). A change reloads the voice.

| engine | the voice | languages | download | good to know |
|---|---|---|---|---|
| **Supertonic** (default) | 10 preset voices (F1–F5, M1–M5), speed | 31, including English and French | 127 MB | fast. Its makers archived the project in September 2026: it keeps working, but there will be no new voices |
| **Chatterbox** | its default voice, speed, and **voice cloning** from a short recording | many, including English, French, Spanish, German, Italian (not Japanese or Chinese here) | about 345 MB + 788 MB, on first use | every output carries a watermark (Resemble AI's "Perth"), so it can be identified as synthetic |

**Voice cloning (Chatterbox).** In **Voice & timing**, choose Chatterbox, then **Clone a voice**: tick the consent, type whose voice it is, and read the text shown aloud (10 to 30 seconds), or choose a WAV file. The recording is kept in the agent (`voices/<name>.wav`) and becomes one of its saved voices, in use at once. Chatterbox loads its voice once: another voice reloads it, and on Windows it runs on the processor, about a minute for each sentence. `models.tts.chatterbox.referenceAudio` in `config.json` stays the voice of an agent that has none.

> **Consent first.** A voice is personal: it identifies someone, like a face. Only clone a voice with the clear, written consent of the person, for this exercise only, and delete the recording afterwards. Never clone a public figure, a classmate who isn't there, or a teacher as a joke. The watermark does not make a clone harmless: it only helps detect it.

## Using Gemini Live

**Settings → Engine → Gemini Live, online.** Gemini then hears, decides and speaks by itself, with the agent's persona and its knowledge in its prompt. It also gets the patterns, and calls the one that matches a sentence (a tool, `run_pattern`): the studio runs its actions and tells Gemini what to say. Give it access in one of two ways:

**A. An API key** (to test on your own): create one at [aistudio.google.com/apikey](https://aistudio.google.com/apikey) and paste it in **Settings → Gemini Live → API key**. It stays on this computer and is never exported.

**B. A token server** (for a class, or a shared key): the key stays on one computer, and the studio gets a single-use token, valid for 30 minutes.

```bash
cd cables/token-server
cp .env.example .env        # then put your key in .env: GEMINI_API_KEY=...
node server.mjs             # Node 18 or later, nothing to install
```

In **Settings → Gemini Live**, the token server = `http://localhost:8787/token`. Then click **Start**: every client follows the conversation exactly as with the local engine.

> **Data:** on Gemini's free tier, Google may use the conversations to improve its models, and people may review them. For students' voices, use a paid project or set a clear rule about what is said. The mic only opens with **Start**, and closes with **Stop**.

## Clients: cables.gl, p5.js, your own pages

Any number of clients can follow the conversation and drive it, at the same time, through `ws://localhost:8790/events` (**Settings → Clients**, or the menu **Engine → Copy address for clients**). They get the states, the words, the levels, the choices and the mood, and what the agent decided: the pattern, the entry, the stage, and the **signals** its patterns send (`show-artwork: Water Lilies`). They send Start, Stop, Interrupt, a typed message, context, a choice, and **signals** of their own (a sensor, a button: the agent's patterns "when a client sends this signal" answer them). In **Talk**, **Send a signal…** does the same by hand.

- **cables.gl**: the `VoiceAgent` op, see [`../cables/README.md`](../cables/README.md). From cables.gl online, Chrome may ask for permission to access the "local network": accept it.
- **p5.js, or a plain web page**: start from [`../examples/`](../examples/). Open them through a local web server (VS Code's Live Server, `npx serve`) or the p5.js web editor: a page opened by double-click is refused.
- **Your own**: the messages are in [`../CONTRACT.md`](../CONTRACT.md), "The clients protocol". Allowed pages are listed in `allowedOrigins` (`config.json`); clients on other computers are not accepted.

**Who can connect, honestly.** Any patch on cables.gl and any sketch in the p5.js editor (the default `allowedOrigins`), opened in a browser of this computer, can connect while VIK is open, and receives everything said during a conversation. Any program of this computer, or another account of it, can connect too, change the agents and follow a conversation: a program does not say where it comes from. A web page cannot pretend to be this computer (requests must be named `127.0.0.1` or `localhost`). A client **starts** a conversation, and so opens the microphone, only if **Settings → Clients → Clients may start a conversation** is on: it is off at first. Turn it on for an installation that starts by itself.

**The app must stay open**: its window is the one that listens and speaks.

## Known limits

- **No echo cancellation.** With speakers, the agent may hear itself and cut itself off. Use headphones, or untick "Listens while speaking".
- **Small language models** make more mistakes and are weaker in languages other than English. The patterns help: a fact said as written is never wrong.
- **The words matcher** (simulated engine, or EmbeddingGemma not loaded) only matches close wordings.
- **The app is not signed.** Hence the Windows and macOS warnings the first time you open it.
- **What has been checked.** The studio, the decision model and the conversation are covered by automated tests against faithful fakes (QVAC, Electron, an LLM farm, Gemini Live). On a Windows computer with the real QVAC 0.21, the default models load and EmbeddingGemma decides as intended (34 sentences, English and French); the packaged Windows app (3.0.0) boots, loads them and decides. **Not yet** checked for real: the Mac installer, Chatterbox, the models other than the defaults (Llama 3.2 above all, since the app turns off a "thinking" it doesn't have), a real LlmOnLan farm and the online services, `onnxruntime-node` inside the packaged app. First step on a real machine: `npm install`, `npm run selftest`, then `npm start`.

## If something goes wrong

| symptom | what to check |
|---|---|
| Vulkan error (Windows) | update the graphics driver |
| loading stays stuck at 0% ("waiting for data") | the network blocks the download (often peer to peer, for the voices): see "Downloading the models" |
| no sound from the mic (Mac) | System Settings → Privacy & Security → Microphone → allow "VIK" |
| the first reply is slow | the models load at startup: wait for "The models are ready" |
| a pattern never fires | try the sentence in **Interactions → Try a sentence**: its score is below the confidence. Add examples closer to what people say, or lower the confidence. Check that the pattern is on and in the right stage |
| a pattern fires when it shouldn't | its examples are too short (one word): write whole sentences, or raise the confidence |
| "Decides with Words" while QVAC runs | EmbeddingGemma did not load: **Files → Download all models**, and look at **Files → Server log** |
| "No column fills {…}" under a line | the placeholder is not a column of the table the pattern mentions |
| `npm run make` fails on native libraries | build on the target platform, run `npm install` again, or let GitHub build the installers |
| the installed app never loads a model ("RPC initialization timed out", and `Cannot find module '@qvac/llm-llamacpp'` in the server log), while `npm start` works | the package lost QVAC's llama.cpp addons: check the `@qvac/inference` pin (see "For the teacher"), then `node scripts/check-package.mjs` after packaging |
| Windows, 3.0.0: an empty terminal window opens with the app, titled `…\bare.exe` | QVAC's worker, which runs the models: leave it open (closing it stops them), or install 3.0.1 or later, which hides it (`hideWorkerConsole` in `src/engines/qvac.mjs`) |
| "Smart Turn is unavailable here: using silence only." | `onnxruntime-node` is missing: run `npm install` again, then `npm run selftest` |
| after choosing Chatterbox, nothing is said for a long time | the first use downloads the voice (over 1 GB): watch the banner |
| the agent stops for a "mm-hm" | "Talk over it this long to interrupt" is at 0: try 600 ms |
| Files → Server log | the server's latest messages, to understand an error |
| the Updates window says "Could not check for a new version" | the network blocks GitHub or update.electronjs.org: the new versions are on the Releases page (**Open the download page**). The reason follows the message, and is in Files → Server log |
