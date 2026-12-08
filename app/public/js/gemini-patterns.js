// The agent's patterns while a Gemini Live conversation runs. Gemini got them in its prompt (gemini-prompt.js) and
// calls run_pattern when what the person says matches one: the server runs it (POST /api/agents/:id/gemini-pattern,
// src/gemini.mjs), this window shows what it did (choices, mood, signals, OSC, the stage, "Why it answered") and
// hands Gemini what to say. The pattern the conversation starts with, and the one a client's signal fires, are run
// here without Gemini deciding. The local engine runs its patterns in the server: nothing here applies to it.
import { api } from './api.js';
import { state } from './state.js';

let stage = '';                 // the conversation's stage (the server says when a pattern changes it)
let said = '';                  // what the person is saying, as Gemini transcribes it (the patterns' {said})

const gemini = (agent) => agent.engine === 'gemini' && agent.active && !!state.agent;

/** Runs a pattern on the server, shows what it did, and returns what to tell Gemini. */
async function run(agent, q) {
  const r = await api.geminiPattern(state.agentId, { ...q, stage, said });
  // the decision first: "Why it answered" writes the events under the turn that caused them (as the local engine)
  if (r.decision) agent.announce('decision', r.decision);
  for (const ev of r.events || []) agent.announce(ev.type, ev);
  if (r.stage) stage = r.stage;
  return r;
}

/**
 * A signal for the agent (a client, the Talk view): with Gemini, the pattern it fires in this stage, run here, and
 * Gemini says what it says; without such a pattern, or with the local engine, as before (agent.sendSignal).
 */
export async function sendSignal(agent, name, value) {
  if (gemini(agent)) {
    try {
      const r = await run(agent, { signal: { name, value: value == null ? '' : String(value) } });
      if (r.ok) { agent.prompt(`(The signal "${name}" arrived. ${r.result})`); return; }
    } catch { /* the server did not answer: Gemini gets the signal as before */ }
  }
  agent.sendSignal(name, value);
}

export function initGeminiPatterns(agent) {
  agent.on('start', () => {
    if (!gemini(agent)) return;
    stage = state.agent.interactions.start;
    said = '';
    // the pattern "when the conversation starts" (it replaced the greeting: state.js, engineSettings)
    run(agent, { start: true }).then((r) => { if (r.ok) agent.prompt(`(The conversation is starting. ${r.result})`); }, () => {});
  });
  agent.on('user.start', () => { said = ''; });
  agent.on('user.partial', (e) => { said = e.text || said; });
  agent.on('user.text', (e) => { said = e.text || said; });
  agent.on('tool.call', (c) => {
    if (c.name !== 'run_pattern' || !gemini(agent)) return;
    const args = c.args || {};
    run(agent, { id: String(args.id || ''), entry: String(args.entry || '') })
      .then((r) => agent.sendToolResult(c.id, { result: r.result }),
        (e) => agent.sendToolResult(c.id, { result: `The pattern could not run (${e.message}). Answer as yourself.` }));
  });
}
