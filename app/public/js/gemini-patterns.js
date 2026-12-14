// The agent's patterns while a Gemini Live conversation runs (src/gemini.mjs explains the split):
//   - once Gemini has transcribed what the person said, VIK's decision model picks the pattern and the server does its
//     actions (POST /api/agents/:id/gemini-decide); this window shows them ("Why it answered", choices, mood) and tells
//     Gemini when the stage changes;
//   - Gemini got the patterns in its prompt (gemini-prompt.js) and calls run_pattern for what to say: the server gives
//     it the words (POST /api/agents/:id/gemini-pattern), nothing more;
//   - the pattern the conversation starts with, and the one a client's signal fires, are run here without Gemini.
// The local engine runs its patterns in the server: nothing here applies to it.
import { api } from './api.js';
import { state } from './state.js';

let stage = '';                 // the conversation's stage (the server says when a pattern changes it)
let said = '';                  // what the person is saying, as Gemini transcribes it (the patterns' {said})
let saidIn = '';                // the stage they said it in: Gemini's call for it is judged there, whatever VIK's decision did since

const gemini = (agent) => agent.engine === 'gemini' && agent.active && !!state.agent;

/** Runs a pattern on the server, shows what it did, and returns what to tell Gemini. */
async function run(agent, q) {
  const r = await api.geminiPattern(state.agentId, { stage, said, ...q });
  // the decision first: "Why it answered" writes the events under the turn that caused them (as the local engine)
  if (r.decision) agent.announce('decision', r.decision);
  for (const ev of r.events || []) agent.announce(ev.type, ev);
  if (r.decision && r.stage) stage = r.stage;          // the start, a signal: Gemini's own call moves nothing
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
  // what Gemini must know (the stage changed): once its reply is over, as the speaker's name; sent while it prepares
  // or says its reply, it would cut it off
  let toTell = '';
  const flush = () => { if (toTell && agent.state === 'listening' && agent.sendContext(toTell)) toTell = ''; };
  const tell = (text) => { toTell = text; flush(); };
  agent.on('state', (e) => { if (e.state === 'listening') flush(); });
  agent.on('start', () => {
    if (!gemini(agent)) return;
    stage = state.agent.interactions.start;
    said = ''; saidIn = ''; toTell = '';
    // the pattern "when the conversation starts" (it replaced the greeting: state.js, engineSettings)
    run(agent, { start: true }).then((r) => { if (r.ok) agent.prompt(`(The conversation is starting. ${r.result})`); }, () => {});
  });
  agent.on('user.start', () => { said = ''; saidIn = stage; });
  // what the person said, as Gemini transcribed it (or typed): VIK decides and acts, whatever Gemini does
  agent.on('user.text', (e) => {
    if (!gemini(agent) || !e.text) return;
    const was = stage;
    if (e.typed) saidIn = stage;
    const id = state.agentId;
    api.geminiDecide(id, { said: e.text, stage, speaker: typeof e.speaker === 'string' ? e.speaker : null }).then((r) => {
      if (!gemini(agent) || state.agentId !== id) return;                       // over, or another agent
      agent.announce('decision', r.decision);
      for (const ev of r.events || []) agent.announce(ev.type, ev);
      // its stage, unless another pattern (a client's signal) moved it meanwhile
      if (r.stage && r.stage !== was && stage === was) { stage = r.stage; if (r.told) tell(`(${r.told})`); }
    }, () => { /* the server did not answer: Gemini goes on by itself */ });
  });
  agent.on('user.partial', (e) => { said = e.text || said; });
  agent.on('user.text', (e) => { said = e.text || said; });
  agent.on('tool.call', (c) => {
    if (c.name !== 'run_pattern' || !gemini(agent)) return;
    const args = c.args || {};
    run(agent, { id: String(args.id || ''), entry: String(args.entry || ''), stage: saidIn || stage })
      .then((r) => agent.sendToolResult(c.id, { result: r.result }),
        (e) => agent.sendToolResult(c.id, { result: `The pattern could not run (${e.message}). Answer as yourself.` }));
  });
}
