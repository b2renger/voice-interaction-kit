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

Measured on sentences read by adults: children and a noisy room make more mistakes with all of them, so try them in the real conditions. If Parakeet or TinyASR cannot listen on a computer, Whisper small listens instead, and **Files → Server log** says why.

With **TinyASR**, Talk shows the words of the sentence while you are still saying it: a good way to see what the agent hears, and a live caption for an interface (`user.partial`).

## The language model

**Settings → Language model** chooses who writes the replies that a pattern hands over (an **Answer**), and the free answers. A line said as written (a **Say**) never needs one.

- **On this computer**: a QVAC model, private and offline. A bigger model writes better replies but answers later: compare the felt wait.
- **An LLM farm**: a bigger model on another computer of the room (LlmOnLan). The farms the studio hears are listed: choose one. Not listed? Type the farm computer's address and click **Add**. On the farm computer, **Share compute** must be on. Some models think before they answer (Qwen3 and other thinking models), which means seconds of silence before each reply: VIK asks the farm's model not to, unless you tick **Let the model think before it answers**.
- **A service**: Ollama or LM Studio on this computer, or OpenAI, Gemini, Mistral or OpenRouter online, with a key from their website. Choose it in the list, type the key, then **List its models** and pick one.

Hearing, deciding and speaking always stay on this computer. With a farm or a service, the persona, the knowledge found and the conversation go there as text (never the sound). With an online service, they go to that company, under its terms.

## Gemini Live

**Settings → Engine → Gemini Live, online.** Gemini then hears, decides and speaks by itself, at Google, with the persona and the knowledge in its prompt. The patterns don't apply: Gemini improvises. Comparing a designed agent with an improvising one is a good exercise.

It needs an API key (from aistudio.google.com) or a token server set up by your teacher. The key stays on this computer.

> **Data:** on Gemini's free tier, Google may use the conversations to improve its models. Agree on a clear rule about what is said.

## The simulated engine

The menu **Engine → Simulated** restarts the studio without any model: it hears a voice-like noise, replies with a short script, and speaks with a hum. The patterns still decide, with the words matcher. Useful to design an interface right away, or on a computer that is too weak.
