// The agent's patterns with Gemini Live. Gemini hears and decides by itself: the studio gives it the patterns in its
// prompt and a tool, run_pattern (app/public/js/gemini-prompt.js). When Gemini calls it, the studio asks the server
// to run the pattern (POST /api/agents/:id/gemini-pattern): this module does what the local engine's session does
// with a pattern's actions (session.mjs, perform), and says to Gemini what to say. The studio shows the events and
// hands the text to Gemini as the tool's result. Also for the patterns the studio runs itself: the start of the
// conversation, a client's signal. PURE but for the OSC it sends.
import { entriesOf, describe, entryNamedIn, namedLength, normalize, withLinks, fill } from './agent/knowledge.mjs';
import { oscTargets, oscArgs } from './osc.mjs';

/** The entry Gemini names ("the lavender", "Lavandula"): by one of its names, the longest said. */
function entryNamed(entries, name, table) {
  const n = String(name || '').trim();
  if (!n) return null;
  const pool = entries.filter((e) => !table || e.table === table);
  const exact = pool.find((e) => e.names.some((x) => normalize(x) === normalize(n)));
  if (exact) return exact;
  const said = pool.filter((e) => entryNamedIn(n, e)).sort((a, b) => namedLength(n, b) - namedLength(n, a));
  return said[0] || null;
}
const pickLine = (text, random) => { const l = String(text || '').split('|').map((x) => x.trim()).filter(Boolean); return l.length ? l[Math.floor(random() * l.length)] : ''; };

/**
 * Runs a pattern of an agent for Gemini: the one Gemini called (id), the one the conversation starts with (start),
 * or the one a client's signal fires (signal).
 * @param {object} agent  the agent, as the store gives it ({settings, tables, interactions})
 * @param {{id?: string, start?: boolean, signal?: {name: string, value?: string}, entry?: string, said?: string, stage?: string}} q
 * @param {{sendOsc?: (targets, address, args) => void, random?: () => number}} [o]
 * @returns {{ok: boolean, none?: boolean, result: string, events: object[], stage: string, decision: object|null}}
 *   result: what Gemini is told to do (the tool's result); events: for the studio to show (choices, mood, signal,
 *   osc, stage); stage: the stage after it. none: no pattern for this start or this signal.
 */
export function runPattern(agent, q, { sendOsc = () => {}, random = Math.random } = {}) {
  const it = agent.interactions;
  const stage = it.stages.some((s) => s.id === q.stage) ? q.stage : it.start;
  const here = (x) => x.on && (!x.stage || x.stage === stage) && !(x.who && x.who.length);
  const p = q.start ? it.patterns.find((x) => here(x) && x.when.kind === 'start')
    : q.signal ? it.patterns.find((x) => here(x) && x.when.kind === 'signal' && x.when.name === String(q.signal.name || ''))
      : it.patterns.find((x) => x.id === String(q.id || ''));
  if (!p && (q.start || q.signal)) return { ok: false, none: true, result: '', events: [], stage, decision: null };
  const no = (why) => ({ ok: false, result: `${why} Answer as yourself.`, events: [], stage, decision: null });
  if (!p || !p.on) return no(`There is no pattern "${q.id}".`);
  if (p.stage && p.stage !== stage) return no(`The pattern "${p.id}" is not for now (it belongs to another stage of the conversation).`);
  // kept for some people: Gemini cannot check who speaks (they are not in its prompt either)
  if (p.who && p.who.length) return no(`The pattern "${p.id}" is kept for some people only.`);
  const entries = entriesOf(agent);
  const table = p.when.kind === 'mentions' ? p.when.table : '';
  const entry = table ? entryNamed(entries, q.entry, table) : null;
  if (table && !entry) return no(`"${q.entry || ''}" is not one of the things of "${(agent.tables.find((t) => t.id === table) || { name: table }).name}".`);
  const vars = { said: String(q.said || ''), ...(q.signal ? { value: String(q.signal.value || ''), name: q.signal.name } : {}) };
  const events = [];
  const todo = [];
  let now = stage;
  for (const a of p.then) {
    if (a.do === 'say') { const line = fill(pickLine(a.text, random), entry, vars); if (line) todo.push(`say exactly these words, and nothing more: "${line}"`); }
    else if (a.do === 'answer') {
      const facts = entry ? withLinks(entries, [entry]).map(describe).join('\n') : '';
      todo.push(`answer as yourself, following this instruction: ${fill(a.instruction, entry, vars) || 'answer briefly'}${facts ? `\nWhat you know about it:\n${facts}` : ''}`);
    } else if (a.do === 'choices') {
      const options = a.options.map((x) => fill(x, entry, vars)).filter(Boolean);
      if (options.length) events.push({ type: 'ui.choices', question: fill(a.question, entry, vars), options });
    } else if (a.do === 'mood') events.push({ type: 'ui.mood', mood: a.mood });
    else if (a.do === 'signal') events.push({ type: 'signal', name: a.name, value: fill(a.value, entry, vars) });
    else if (a.do === 'osc' && a.address) {
      const targets = oscTargets(agent.settings.oscTo);
      const address = fill(a.address, entry, vars).replace(/\s+/g, '');
      const args = oscArgs(fill(a.value, entry, vars));
      if (targets.length) sendOsc(targets, address, args);
      events.push({ type: 'osc', address, args: args.map((x) => x.value), to: targets.map((t) => `${t.host}:${t.port}`) });
    } else if (a.do === 'go' && it.stages.some((s) => s.id === a.stage) && a.stage !== now) {
      events.push({ type: 'stage', stage: a.stage, from: now });
      now = a.stage;
    }
    // Change voice and Change language: Gemini sets its voice and language once, at the start
  }
  const stageName = (id) => (it.stages.find((s) => s.id === id) || { name: id }).name;
  const result = [
    todo.length ? `Now ${todo.join('. Then ')}.` : 'Say nothing about this: just carry on the conversation.',
    now !== stage ? `The conversation is now in the stage "${stageName(now)}" (id "${now}"): from now on, only its patterns and those for any stage apply.` : '',
  ].filter(Boolean).join('\n');
  const decision = { text: vars.said, stage: now, kind: p.when.kind === 'otherwise' ? 'otherwise' : 'pattern', pattern: { id: p.id, name: p.name, kind: p.when.kind },
    score: null, example: '', entry: entry ? { table: entry.table, key: entry.key } : null, candidates: [], matcher: 'Gemini', ms: 0 };
  return { ok: true, result, events, stage: now, decision };
}
