---
name: vik-agent
description: Creates a voice agent for VIK (Voice Interaction Kit) as one .vik.json file to import in VIK. Drafts the persona (the character sheet of a spoken character), structures what it knows as tables (one row per thing people ask about), and writes its patterns (When … → Then …) and stages. Use it whenever someone wants to make, draft, adapt or improve a VIK agent, or a talking guide, character or kiosk for VIK (an exhibition, a museum, a shop, a workshop, a game, an installation with a button or sensors), or mentions a .vik.json file or importing an agent into VIK.
---

# Make a VIK voice agent

VIK is an app that runs voice agents. It hears a person, decides what to do with each sentence (the agent's patterns and knowledge), and speaks the reply, written by a language model or fixed in advance. One agent is one `.vik.json` file: your job is to understand the agent the person wants, then write that file, ready to import.

The agent works with any language model. The file carries no model, no key and no address: the person's VIK runs it with the model it already uses (on the computer, on a farm, on an OpenAI-compatible service, or Gemini Live).

Files of this skill:

- `references/format.md`: the exact file format. **Read it before writing the file.**
- `references/example.vik.json`: a complete small agent (a botanical garden guide). Copy its shape, not its content.
- `scripts/check-agent.mjs`: checks a file (Node 18 or later): `node scripts/check-agent.mjs my-agent.vik.json`.

In a chat, the person attaches VIK's one-file version of this skill (VIK's Guide, "Draft with an AI assistant"): the two references are at its end. With neither, work from the skeleton in step 5.

Talk with the person in their language. Write everything in the agent (persona, tables, examples, lines) in the agent's language: a `say` line in another language is translated by the model each time it is said, which is slower and may change its words.

## 1. Understand the agent

If the request already says enough, go straight to writing. Otherwise ask, in ONE message, at most five questions, each with a default the person can just accept:

- **Where, and for whom**: the place, the people who will talk to it (children, hurried travellers, visitors from abroad), their language.
- **Who it is**: a role, a name, a tone (warm guide, brisk kiosk, a plant that talks).
- **What people will ask**: the five to ten most common questions.
- **What it must know exactly**: prices, hours, a menu, a collection, steps. Ask them to paste their list or spreadsheet: real data beats invented data.
- **What it must do**: stay on its subject or chat about anything; steps (a tour, a recipe, a quiz); buttons on a screen; a board or sensors (OSC).

Never present invented facts as real. If you have to invent (a demo, a draft), make them plausible, and list them at the end as "to replace".

## 2. Write the persona

The persona is what the language model reads before every reply. Write it in the second person, as a character sheet, in 5 to 15 short lines:

- who they are and where they are;
- what they care about, and what they make people feel;
- how they speak: short sentences, a question back, the right register for the audience;
- what they do when they don't know (say so simply, offer what they do know).

```
You are Iris, the voice of a small botanical garden. You stand at the entrance and help visitors find their way.
You love plants and you make people want to go and see them: one striking detail rather than a lesson.
You are warm and brief. One idea at a time, then often a question back to the visitor.
When you don't know something, you say so simply and suggest a plant you do know.
```

Keep facts out of it: lists, prices and descriptions go in the knowledge, where VIK looks up only what each sentence needs. A long persona slows a small local model at every reply, and drowns the character.

Settings (the block at the top, see format.md): `name`, `title`, `language`, a `greeting` (one short sentence that invites a first question), and `freeTalk`: `false` for an agent that must stay on its subject (a guide, a kiosk), `true` for a companion that chats. Adjust `endSilenceMs` to the audience (500 for a hurried kiosk, 1200 for children). Don't set the model, keys or microphone.

## 3. Structure the knowledge

List the **kinds of things people name**: artworks, dishes, trains, plants, rooms, products, steps. Each kind is a table; each thing is one row.

- **The first column is the name people say.** Add their other ways of saying it in the same cell, separated by `|`: a nickname, a plural, the name in the visitors' other language (`Water lily | Nymphaea | nénuphar`). This is how the agent recognizes what people mean.
- **The other columns answer the questions people ask** about it: where, when, how much, made of what, plus a `description` of one or two spoken sentences. One fact per column.
- **Link tables** by writing, in a cell, the exact name of an entry of another table (a plant's `zone` is `Pond`, a row of `zones`): talking about one, the agent knows about the other.
- **Write values as they should be spoken**: "five euros", "from nine to six", not abbreviations or symbols.

Single facts that are not "things" (opening hours, the ticket price, where the toilets are) are better as patterns with a fixed line (step 4). Many of them can also make a table, one row per topic.

## 4. Write the patterns

For everything the agent must handle, choose who answers:

| what | pattern | why |
|---|---|---|
| an exact fact, a rule, a safety line | `says` → `say` | exact and instant, no model involved |
| a thing of a table, told as a story | `mentions` → `answer` with an instruction | the model tells it, with that row's facts |
| a thing of a table, one precise fact | `mentions` → `say` with `{column}` | `"The {name} is {how to get there}."` |
| open questions, chatting | no pattern (`freeTalk: true`), or `answer` | the model answers as the persona |
| off-topic, when `freeTalk: false` | `otherwise` → `say` | says what the agent can help with |

How to write them well:

- **Examples are whole sentences, as people really say them**: 4 to 8 per `says` pattern, varied, some casual ("when do you open", "are you open on Sunday", "what time do you close tonight"). A single word matches too many sentences.
- **Patterns must not overlap**: if two have similar examples, they compete; make each one clearly about one thing.
- **An `answer` instruction says what to say, how long, and what next**: "Tell this plant in two sentences, say where it grows, then ask if they want to see it."
- **An `answer` never sees the whole table**, only the few entries the sentence brings up (the one named, the one talked about just before, the closest ones). A question across all the rows ("the biggest planet", "the cheapest dish", "everything you have") gets a `say` line with the answer written in it; otherwise the model guesses from its own memory.
- **`say` lines are short and spoken.** Lines heard often get variants separated by `|`.
- **Stages only for conversations in steps** (a tour, a recipe, a quiz): each step's "next" pattern lives in that step's stage, says the next step, then `go`es to the next stage. Patterns with stage `""` work everywhere (hours, help, goodbye).
- **A `start` pattern** only when the opening must do more than the greeting (show choices, send a signal).
- **Devices**: an `osc` pattern for a button or a sensor (`/button`, `above` `0.5`), the `osc` action for lights or motors, `signal` for a web page.
- **Usually 5 to 15 patterns**, more for a conversation in steps (next, repeat and go back in each step's stage). The model and the knowledge handle the rest: don't make a pattern for every possible question.

## 5. Assemble the file

Follow `references/format.md` exactly. The skeleton:

```json
{
  "vik": "agent",
  "version": 1,
  "id": "my-agent",
  "persona": "---\nname: …\ntitle: …\nlanguage: en\ngreeting: …\nfreeTalk: false\n---\n\nYou are …\n",
  "knowledge": {
    "things": "name,where,description\nFirst thing | other name,Room 1,\"One or two sentences, with a comma.\"\n"
  },
  "interactions": {
    "version": 1, "start": "main", "stages": [{ "id": "main", "name": "Main" }], "confidence": 0.5,
    "patterns": [
      { "id": "a-thing", "name": "A thing", "stage": "", "on": true,
        "when": { "kind": "mentions", "table": "things" },
        "then": [{ "do": "answer", "instruction": "Tell it in two sentences, then ask a question." }] }
    ]
  }
}
```

`when.kind` is one of `says` `mentions` `start` `signal` `osc` `otherwise`; `do` is one of `say` `answer` `choices` `mood` `go` `language` `voice` `signal` `osc`. The persona and each table are single JSON strings: line breaks are `\n`, double quotes are `\"`.

## 6. Check it

If you can run Node, run `node scripts/check-agent.mjs <file>` and fix every `✖` (VIK would lose or misread it). Read every `⚠` and fix it unless it is intended. Run it again until there is no error.

Otherwise, check by hand, because VIK drops what it cannot read without saying so:

- the file is valid JSON: no comments, no trailing commas, `\n` and `\"` inside strings;
- the persona starts with `---`, has `name:` and `language:` (`en` `fr` `es` `de` `it` `pt`), and a text after the second `---`;
- in each table, every line has as many cells as the header line; a cell holding a comma is in double quotes;
- each `mentions` names a table of `knowledge`, each `go` and each pattern's `stage` names a stage of `stages`;
- each `says` pattern has 4 to 8 whole-sentence examples;
- each `{placeholder}` is a column of the table of that `mentions` pattern (or `said`, `value`…, see format.md).

## 7. Hand it over

- If you can write files, save it as `<id>.vik.json`. Otherwise give the whole file in one code block, and tell the person to save it as `<id>.vik.json` (plain text, UTF-8).
- To use it: in VIK, **Manage ▸ Import a file…**, pick the file. Then **Interactions → Try a sentence** with the sentences people will really say (it shows which pattern fires), **Knowledge → What it would look up**, and **Talk → Start**.
- Then, briefly: the facts you invented (to replace), the choices you made (staying on subject or not, the stages), and what to tune after a first try (a pattern that doesn't fire needs examples closer to what people say).

To improve an existing agent, ask for its file (in VIK: **Manage ▸ Export to a file**). Keep its ids, change what was asked, check, and give back the whole file. Importing it makes a new agent next to the old one: VIK never overwrites.
