# The VIK agent file (.vik.json): the exact format

One JSON file holds a whole agent. The person imports it in VIK with **Manage ▸ Import a file…** (VIK 3.8 or later). A complete working example is `example.vik.json`, next to this file.

Contents: [Top level](#top-level) · [persona](#persona) · [knowledge](#knowledge) · [interactions](#interactions) · [Patterns: when](#when) · [Patterns: then](#then) · [Placeholders](#placeholders) · [voices](#voices) · [JSON pitfalls](#json-pitfalls)

## Top level

```json
{
  "vik": "agent",
  "version": 1,
  "id": "botanical-garden",
  "persona": "---\nname: Iris\ntitle: Botanical garden\nlanguage: en\n---\n\nYou are Iris, ...\n",
  "knowledge": { "plants": "name,zone,description\nLavender,Mediterranean garden,...\n" },
  "interactions": { "version": 1, "start": "welcome", "stages": [], "confidence": 0.5, "patterns": [] }
}
```

| key | | what it is |
|---|---|---|
| `vik` | required | always `"agent"` |
| `version` | | `1` |
| `id` | | lower case, digits and dashes (`botanical-garden`). VIK adds `-2` if an agent already has it |
| `persona` | required | ONE string: the whole persona.md, settings block and text |
| `knowledge` | | an object: table id → that table as ONE string of CSV text |
| `interactions` | | an object: stages and patterns |
| `voices` | | saved voices, rarely needed |

Never put `people`, `voiceAudio` (recordings of real people's voices), keys or passwords in the file.

## persona

The string is a small markdown file: a settings block between two `---` lines, then the character sheet the language model reads before every reply.

```
---
name: Iris
title: Botanical garden
language: en
greeting: Hello, welcome to the garden! Are you looking for a plant?
freeTalk: false
---

You are Iris, the voice of a small botanical garden...
```

The settings block: one `key: value` per line, each on a single line (a value never holds a line break). A value is text, a number, or `true`/`false`. Text that would read as a number or as true/false, or that starts with `"` or `#`, is written in double quotes: `greeting: "42"`.

Settings to write:

| key | value | what it does |
|---|---|---|
| `name` | text, required | the name the agent gives itself |
| `title` | text | how the agent shows in VIK's list (the place, the role): `Botanical garden` |
| `language` | `en` `fr` `es` `de` `it` `pt` | the language it hears and speaks, AND the language everything in the file is written in |
| `greeting` | text | what it says first, on Start. Leave it out: it waits to be spoken to |
| `freeTalk` | `true` / `false` | `true`: it chats about anything, as its character. `false`: it keeps to its subject (it answers only what its knowledge covers; anything else gets the `otherwise` pattern) |
| `shortAnswers` | `true` (default) / `false` | short spoken replies, one question at a time |
| `creativity` | 0 to 2 (default 1) | low: steady and predictable; high: surprising |
| `repairLine` | text | said when nothing was understood |
| `repromptLine` + `awayAfterMs` | text + milliseconds | said once when the person stays silent that long (`8000`) |
| `fillerLines` | `Hmm…\|Let me see…` | short phrases said while a slow reply is prepared, separated by `\|` |
| `endSilenceMs` | milliseconds (default 800) | the silence that ends someone's turn: 500 for a hurried kiosk, 1200 for children or a relaxed chat |
| `interruptAfterMs` | 0 to 2000 (default 0) | 0: any speech stops the agent at once. 600: an "mm-hm" does not stop it |
| `replyDelayMs` | milliseconds | a pause before it answers (a slow, thoughtful character) |
| `localVoice` | `F1`…`F5`, `M1`…`M5` | the default voice (Supertonic): F female, M male |
| `localSpeed` | 0.5 to 2 (default 1) | how fast that voice speaks |
| `geminiVoice`, `speakingStyle` | text | only for VIK's Gemini Live engine: a Gemini voice name, and a way of speaking (`warm, with a smile`) |
| `uiTools` | `true` (default) / `false` | the language model may show choice buttons and set a mood by itself |
| `oscIn` | a port (`9000`) | only when a board or software sends OSC messages to the agent: VIK listens on that port. VIK asks before using it |
| `oscTo` | `host:port` | only when patterns send OSC: where the messages go (`127.0.0.1:10000`) |

Leave out `engine`, `llm`, `llmUrl`, `llmModel`, `llmKey`, `localLlm`, `localAsr`, `geminiModel`, `apiKey` and the microphone settings. On first opening, the person's VIK fills them with the model and microphone it already uses: that is what lets the agent run on any language model (on the computer, on a farm, on an OpenAI-compatible service, or Gemini Live).

The text after the block is the persona: see SKILL.md, "Write the persona".

## knowledge

An object: each key is a table id (lower case, digits, dashes: `plants`, `opening-hours`), each value is that table as ONE string of CSV text, lines separated by `\n`.

```
name,family,zone,in bloom,description
Water lily | Nymphaea,Nymphaeaceae,Pond,June to September,"Its flowers open in the morning and close in the evening."
Lavender | Lavandula,Lamiaceae,Mediterranean garden,June to August,Bees love it.
```

- The first line holds the column names. They matter: patterns use them as `{zone}`, and the model reads them.
- Each other line is one **entry**. **Its first cell is how people name it.** Other names, nicknames and translations go in the same cell, separated by `|`: `Water lily | Nymphaea | nénuphar`. The entry is found by any of them.
- Every line has exactly as many cells as there are columns (an empty cell is fine: `a,,c`).
- A cell holding a comma, a line break or a double quote is written in double quotes; a double quote inside it is doubled: `"She said ""hello"", then left."` Simpler: avoid double quotes inside cells.
- **Links**: a cell whose text is exactly the name of an entry of ANOTHER table links them (`Pond` in the plants' `zone` column → the entry `Pond` of `zones`). When the agent talks about the water lily, it also knows about the pond.
- Up to 5000 lines and 50 columns per table. A long table costs nothing: for each sentence VIK looks up only the entries that matter.

## interactions

```json
{
  "version": 1,
  "start": "welcome",
  "stages": [{ "id": "welcome", "name": "Welcome" }, { "id": "walk", "name": "Choosing a walk" }],
  "confidence": 0.5,
  "patterns": [ ... ]
}
```

- `stages`: the steps of the conversation, `{id, name}`. One stage (`main`) is enough for most agents.
- `start`: the stage every conversation starts in.
- `confidence`: how close a sentence must be for a pattern to fire, 0 to 1. Keep `0.5`.
- `patterns`: "When … → Then …" rules, below.

A pattern:

```json
{
  "id": "opening-hours", "name": "Opening hours", "stage": "", "on": true,
  "when": { "kind": "says", "examples": ["when do you open", "what are your opening hours", "what time do you close tonight"] },
  "then": [{ "do": "say", "text": "We are open every day from nine to six." }]
}
```

| field | what it is |
|---|---|
| `id` | unique, lower case and dashes (made from the name if absent) |
| `name` | a short name, shown in VIK |
| `stage` | `""`: applies in every stage; a stage id: only in that stage |
| `on` | `true` |
| `when` | what fires it, below |
| `who` | rarely: only these people (recognized by their voice in VIK) may fire it: `["Léo", "Mum"]`. Spoken patterns only |
| `then` | what it does, in order, below |

### when

| `kind` | fields | fires when |
|---|---|---|
| `says` | `examples`: 4 to 8 whole sentences | the person says something close in meaning to one of the examples (in any language) |
| `mentions` | `table`: a table id | the person names (or describes) an entry of that table; the entry found fills `{column}` placeholders |
| `start` | none | the conversation starts (it replaces the greeting) |
| `signal` | `name` | a client of VIK (a web page, p5.js, cables.gl) sends this signal |
| `osc` | `address` (`/button`), `test`: `any`, `above` or `below`, `threshold` (a number) | an OSC message arrives at that address (an Arduino, an ESP32, a show controller). `any`: every message (a button sending only presses). `above`/`below`: the value crossing the threshold (a sensor; a button sending 1 then 0 uses `above` `0.5`) |
| `otherwise` | none | nothing else fits, in this stage. Only when `freeTalk` is `false` |

### then

| `do` | fields | what it does |
|---|---|---|
| `say` | `text` | says the line exactly, at once. Several lines separated by `\|`: one is picked at random |
| `answer` | `instruction` | the language model writes the reply, as the persona, following the instruction, with the knowledge found |
| `choices` | `question`, `options`: 2 to 6 short labels | shows buttons on the screen; tapping one counts as saying it |
| `mood` | `mood`: `neutral` `happy` `curious` `focused` `sorry` `surprised` `excited` | a mood for the interface |
| `go` | `stage`: a stage id | moves the conversation to that stage |
| `language` | `language`: a language code, or `""` for the agent's own | the conversation switches language |
| `voice` | `voice`: the id of a saved voice, or `""` for the agent's own | the agent speaks with that voice from now on |
| `signal` | `name`, `value` | sends a signal to VIK's clients (a page shows the plant) |
| `osc` | `address`, `value` | sends an OSC message (to `oscTo`): lights, a motor, ArtLux |

### Placeholders

In `say` text, `answer` instructions, `signal` values and `osc` addresses and values:

- `{column}`: a column of the entry found, in a `mentions` pattern (`{zone}`, `{price}`). Its name, the first column, too (`{name}` if the first column is called `name`).
- `{value}` and `{address}`: the message received, in an `osc` pattern.
- `{said}`: what the person said. `{speaker}`: who said it, when VIK recognizes voices.

A placeholder nothing fills stays empty.

## voices

Rarely needed: `localVoice` in the persona already picks a voice. Saved voices let a pattern switch voices (a storyteller who becomes the wolf):

```json
"voices": [{ "name": "The wolf", "settings": { "localVoiceEngine": "supertonic", "localVoice": "M3", "localSpeed": 0.9 } }]
```

A pattern then switches with `{ "do": "voice", "voice": "the-wolf" }` (the id is made from the name). Keep to Supertonic voices (`F1`…`M5`): the other engines depend on what the person's computer has.

## JSON pitfalls

The persona and each table are strings inside JSON:

- every line break is written `\n`;
- every double quote is written `\"` (so a quoted CSV cell becomes `\"...\"`, and a doubled quote inside it `\"\"`);
- no raw tab or line break inside a string;
- no comment and no trailing comma anywhere in the file.
