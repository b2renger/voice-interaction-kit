# Models and engines

The models are chosen in [Settings](view:settings), for each agent: they travel with it, so it sounds and answers the same on another computer. A model that isn't on the computer downloads the first time you choose it, with a progress bar, then stays.

## What runs where

| role | model, by default | size |
|---|---|---|
| hearing | Parakeet v3 | 750 MB |
| deciding | EmbeddingGemma 300M | 330 MB |
| writing a reply | Qwen3 1.7B, or a farm, or a service | 1.06 GB |
| speaking | Supertonic | 127 MB |

**Download everything once** (the menu **Files → Download all models**): afterwards the studio works without the internet.

## On a school network

Many school networks block QVAC's peer-to-peer network, where the voices and Parakeet come from. So VIK downloads them from a copy on GitHub, over HTTPS, and checks each file before using it: nothing to do.

Without internet in the room, download the voice files and Parakeet from the [models page](https://github.com/b2renger/voice-interaction-kit/releases/tag/models) on another computer, then put them in the models folder (**Files → Open models folder**), as they are. Copying that whole folder from a computer that has the models works too.

## Speech recognition

**Settings → Hearing and deciding → Speech recognition.**

| model | words wrong, English / French | |
|---|---|---|
| **Parakeet v3** (default) | 5 % / 5 % | the most accurate, and fast; hears the language by itself |
| TinyASR | 7 % / 8.5 % | light (37 MB per language), works without a graphics card, and **shows the words as they are spoken** |
| Whisper small | 8 % / 14.5 % | the default until 3.9: weaker in French |
| Whisper tiny, base | 12–16 % / 29–44 % | fast, many mistakes: not for French |
| Whisper large v3 turbo | 5.5 % / 6 % | accurate, slow without a graphics card |
| TranscribePsy EU (experimental) | not measured | very good in French, needs a graphics card or a Mac (below) |
| Vosk (French) | not measured | light, French only (below) |

Measured on sentences read by adults: children and a noisy room make more mistakes with all of them, so try them in the real conditions. If Parakeet or TinyASR cannot listen on a computer, Whisper small listens instead, and **Files → Server log** says why.

With **TinyASR**, Talk shows the words of the sentence while you are still saying it: a good way to see what the agent hears, and a live caption for an interface (`user.partial`).

**TranscribePsy EU (experimental)** is not a Whisper: a smaller model (307 MB) made for 25 European languages, very good in French. It needs a graphics card, or a Mac (on the processor alone the last words come late). VIK hears when someone speaks by the sound level, so a noisy room can start a turn by itself: set **Start-of-speech sensitivity** to **Low** in [Voice & timing](view:voice). In English, Parakeet v3 (the default) does better. Its download only comes from QVAC's peer-to-peer network, which some school networks block: download it once at home (choose it, then **Files → Download all models**).

**Vosk (French)** is light (57 MB) and quick on a computer without a graphics card: it hears French as it is spoken, and the turn ends at once. On real voices it makes more mistakes than Whisper, more so in a noisy room. It listens in French only: in another language, the default (Parakeet v3) listens instead. It hears that someone speaks by the sound level, as TranscribePsy does.

## The language model

**Settings → Language model** chooses who writes the replies that a pattern hands over (an **Answer**), and the free answers. A line said as written (a **Say**) never needs one.

- **On this computer**: a QVAC model, private and offline. A bigger model writes better replies but answers later: compare the felt wait. To stick to the agent's knowledge, **Qwen3.5 4B** is the best here (on a French agent: every fact right, nothing invented), with a graphics card. **Qwen3.5 2B** is fluent but invents details more often than the 4B ones. The small ones (Qwen3 0.6B and 1.7B) sometimes put a plant in the wrong place: a **Say** line is always exact.
- **An LLM farm**: a bigger model on another computer of the room (LlmOnLan). The farms the studio hears are listed: choose one. Not listed? Type the farm computer's address and click **Add**. On the farm computer, **Share compute** must be on. Some models think before they answer (Qwen3 and other thinking models), which means seconds of silence before each reply: VIK asks the farm's model not to, unless you tick **Let the model think before it answers**.
- **A service**: Ollama or LM Studio on this computer, or OpenAI, Gemini, Mistral or OpenRouter online, with a key from their website. Choose it in the list, type the key, then **List its models** and pick one. Gemini's models think before they answer: VIK asks them not to (their replies came out cut, or empty), and to think as little as they can when they cannot stop.

Hearing, deciding and speaking always stay on this computer. With a farm or a service, the persona, the knowledge found and the conversation go there as text (never the sound). With an online service, they go to that company, under its terms.

## Gemini Live

**Settings → Engine → Gemini Live, online.** Gemini then hears, decides and speaks by itself, at Google, with the persona and the knowledge in its prompt.

**Settings → Gemini Live → Model** suggests three models: Gemini 3.8 Live (the one VIK starts with), Gemini 4 Live, and Gemini Live 1, the newest and the one Google recommends. Any other name can be typed there. Gemini Live 1 sometimes starts to answer in its own words before it says a pattern's line. A free key allows few conversations with the newest models: when Google closes the session with "You exceeded your current quota", wait, or go back to another model.

**The patterns apply too: VIK acts, Gemini talks.** Once Gemini has heard what the person said, VIK's decision model picks the pattern, as with the local engine, and VIK does its actions: choices, mood, signals, OSC, the stage. So an OSC message or a signal goes out even when Gemini forgets the pattern. **Why it answered** shows each decision. Gemini answers in its own words: it gets the patterns in its prompt, and when it recognizes one it asks VIK for its words, said word for word for a **Say**. It sometimes misses one, or answers before VIK's actions are done. The pattern the conversation starts with, and those a client's signal fires, VIK runs entirely itself.

Not with Gemini: the words of the patterns kept for some people (VIK still does their actions when it recognizes the voice, see [People](people.md)), the patterns an OSC message fires (VIK listens for OSC with the local engine), **Change voice** (Gemini keeps its voice from the start), and **Change language** (change it with the language switch in Talk). A pattern changed during a conversation needs a new **Start**.

**Its language.** Gemini hears and chooses its language by itself, and a French sentence can be heard as Spanish. VIK tells it firmly to answer in the conversation's language (the agent's **Language**, or the one chosen with the switch in [Talk](view:talk) during the conversation), to take a sentence that sounds like another language for a mishearing, and to ask before changing language ("Do you want to continue in English?"), changing only after a clear yes. It can still slip now and then: Google offers no other way to hold its newest models to one language. The local engine hears only the agent's language.

It needs an API key (from aistudio.google.com) or a token server set up by your teacher. The key stays on this computer.

> **Data:** on Gemini's free tier, Google may use the conversations to improve its models. Agree on a clear rule about what is said.

## The simulated engine

The menu **Engine → Simulated** restarts the studio without any model: it hears a voice-like noise, replies with a short script, and speaks with a hum. The patterns still decide, with the words matcher. Useful to design an interface right away, or on a computer that is too weak.
