# vik-agent: have an AI assistant draft a VIK agent

A skill that any AI assistant can follow to make a VIK agent with you: it asks what the agent is for, drafts the persona, turns what it must know into tables, writes its patterns and stages, and gives you one `.vik.json` file. In VIK: **Manage ▸ Import a file…**.

The file carries no model, key or address: the agent runs on whatever language model your VIK uses (on the computer, an LLM farm, an OpenAI-compatible service, Gemini Live).

| File | What it is |
|---|---|
| `SKILL.md` | the instructions the assistant follows |
| `references/format.md` | the exact format of an agent file |
| `references/example.vik.json` | a complete small agent: a botanical garden guide (import it to see what the skill makes) |
| `scripts/check-agent.mjs` | checks an agent file before you import it: `node scripts/check-agent.mjs my-agent.vik.json` (Node 18 or later) |
| `evals/` | test requests for the skill (`claude plugin eval`) |

## With your assistant

In VIK, the Guide's page **Draft with an AI assistant** (also in the **Manage** menu) downloads the skill as one file for a chat (`vik-agent-skill.md`: this skill and its references) or as this folder (`vik-agent.zip`), and explains how to use it. The page is `app/public/guide/assistant.md`.

- **A chat (ChatGPT, Gemini, Claude, Mistral, Le Chat…)**: attach `vik-agent-skill.md` (or `SKILL.md`, `references/format.md` and `references/example.vik.json`), then write: *Follow SKILL.md: make me a VIK agent for …*. In a project, a custom GPT or a Gem, put the three files in its knowledge once. The assistant gives the file in a code block: save it as `name.vik.json` (plain text, UTF-8).
- **An assistant that reads skills (Claude Code, Claude, Codex…)**: put this folder in its skills folder (for Claude Code, `~/.claude/skills/vik-agent/`), then just ask for a VIK agent. It writes the file and checks it.

Describe the place, the people who will talk to it, what they will ask, and give your real data (a menu, a list of artworks, prices, steps): the assistant puts it in tables.

## After importing

Try it in VIK before an audience does: **Interactions → Try a sentence** with the sentences people will really say (it shows which pattern fires), **Knowledge → What it would look up**, then **Talk → Start**. Check the facts the assistant was not given: it lists them when it hands the file over.

To improve an agent, export it (**Manage ▸ Export to a file**), give the file to the assistant with what to change, and import the new one: VIK adds it next to the old one.
