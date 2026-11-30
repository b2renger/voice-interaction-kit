# Draft with an AI assistant

An AI assistant (ChatGPT, Gemini, Claude, Le Chat, Copilot…) can draft a whole agent with you: it asks what the agent is for, writes its persona, turns what it must know into tables, writes its patterns, and gives you one file to import here. You then try it and improve it in the studio.

What makes this work is a **skill**: instructions written for the assistant, with the exact format of an agent file and an example agent. Download it here, then give it to your assistant.

## Download the skill

[Download for a chat: vik-agent-skill.md](download:vik-agent-skill.md)

[Download the skill folder: vik-agent.zip](download:vik-agent.zip)

**vik-agent-skill.md** is what you need in most cases: one file to attach to a conversation. **vik-agent.zip** is the same skill as a folder, with a checker the assistant can run, for assistants that install skills (see [below](#in-an-assistant-that-installs-skills)).

The agent the assistant makes carries no model, key or address: it runs with the language model chosen in [Settings](view:settings), whichever it is.

## In a chat

1. Start a new conversation with your assistant, and attach **vik-agent-skill.md**.
2. Write what you want, for example: *Follow this skill: make me a VIK agent for our school library. Students aged 11 to 15 will ask where to find books and when the library is open.* Say where the agent will be, who will talk to it, what they will ask, and its language.
3. Give it your real data: paste your list, your menu, your prices, your steps, or attach your spreadsheet. The assistant puts them in tables. What it has to invent, it lists at the end.
4. Answer its questions. It then gives the agent as a file to download, or as text in a code block.
5. Save it as a file whose name ends in **.vik.json**, for example `library.vik.json` (see [Saving the file](#saving-the-file)).
6. Here, open the **Manage** menu next to the agent's name, then **Import a file…**, and pick it.

In a project, a custom GPT or a Gem, put **vik-agent-skill.md** in its knowledge once: every new conversation then knows how to make an agent.

## Saving the file

When the assistant gives the agent as text in a code block:

- copy the whole block (most assistants have a **Copy** button on it);
- paste it into a plain text editor: **Notepad** on Windows, **TextEdit** on a Mac after **Format ▸ Make Plain Text**;
- save it with a name ending in `.vik.json`. In Notepad, choose **Save as type: All files**, or Windows adds `.txt`.

If the import says "This file is not an agent (not JSON)", the file is incomplete or was changed by the copy: ask the assistant for the whole file again, as one block.

## In an assistant that installs skills

Some assistants keep skills and use them by themselves when they are needed: Claude (in its settings, where skills are added), Claude Code, Codex… Give them **vik-agent.zip** as a skill (for Claude Code: unzip it into the `skills` folder of `.claude`, in your home folder). Then just ask for a VIK agent: the assistant follows the skill, writes the file, and checks it with the checker before giving it to you.

## Then, in the studio

The assistant has never heard your visitors. Try the agent before they do:

- [Interactions](view:interactions) → **Try a sentence**: type the sentences people will really say, and see which pattern fires (see [How it decides](decisions.md)). A pattern that doesn't fire needs examples closer to what people say.
- [Knowledge](view:knowledge): check the tables, and the facts the assistant listed as invented.
- [Talk](view:talk) → **Start**, and talk to it.

Change what you want here directly. To have the assistant change it, export the agent (**Manage ▸ Export to a file**), give the file back to the assistant with what to change, and import the new one: it is added next to the old one, never over it.

## Good to know

- **What you paste goes to the assistant's company.** Don't give it what identifies real people (names, voices, private details) unless you are allowed to.
- **The assistant can be wrong**, about facts as about the file. It says what it invented: check those facts before an audience does.
- **One agent per conversation** works best. For another agent, start a new conversation with the skill.
