// The agent's patterns, for Gemini Live: Gemini hears and decides by itself, so it gets them in its prompt, with a
// tool to call (run_pattern) when what the person says matches one. The studio then runs the pattern
// (gemini-patterns.js, the server's gemini.mjs) and tells Gemini what to say. PURE (state.js builds the settings with it).
//
// Gemini decides on the spoken patterns (says, mentions, nothing else fits). The studio runs the others itself: the
// one the conversation starts with, the one a client's signal fires. Not with Gemini: the patterns kept for some people
// (Gemini cannot tell who speaks), those an OSC message fires (VIK listens for OSC with the local engine).

export const RUN_PATTERN = {
  name: 'run_pattern',
  description: 'Runs one of your patterns, when what the person says matches it. Then do exactly what the result says.',
  parameters: {
    type: 'OBJECT',
    properties: {
      id: { type: 'STRING', description: 'The id of the pattern.' },
      entry: { type: 'STRING', description: 'For a pattern about one of the things you know: the name of the thing the person talks about.' },
    },
    required: ['id'],
  },
};

const SPOKEN = ['says', 'mentions', 'otherwise'];
/** The patterns Gemini decides on. */
export function geminiPatterns(agent) {
  return ((agent && agent.interactions && agent.interactions.patterns) || []).filter((p) => p.on && SPOKEN.includes(p.when.kind) && !(p.who && p.who.length));
}
/** Does the conversation start with a pattern (it replaces the greeting)? */
export function startsWithPattern(agent) {
  return ((agent && agent.interactions && agent.interactions.patterns) || []).some((p) => p.on && p.when.kind === 'start' && !(p.who && p.who.length));
}

/** The patterns, as Gemini reads them in its prompt ('' when there are none). */
export function patternsPrompt(agent) {
  const list = geminiPatterns(agent);
  if (!list.length) return '';
  const it = agent.interactions;
  const staged = it.stages.length > 1;
  const stageOf = (id) => { const s = it.stages.find((x) => x.id === id); return s ? `"${s.name}" (id "${s.id}")` : `"${id}"`; };
  const table = (id) => (agent.tables.find((t) => t.id === id) || { name: id }).name;
  const lines = [
    '## Your patterns',
    '',
    'The person who designed you wrote patterns: what you do when the person says certain things. They come before anything else.',
    'When what the person says matches one of the patterns below, call run_pattern with its id (for a pattern about one of the things you know, also give the name of that thing as "entry"), then do exactly what its result says. When none matches, answer as yourself.',
  ];
  if (staged) lines.push(`Each pattern applies in one stage of the conversation, or in any stage. The conversation starts in the stage ${stageOf(it.start)}; run_pattern's result says when the stage changes.`);
  lines.push('');
  for (const p of list) {
    const where = staged ? (p.stage ? `, stage ${stageOf(p.stage)}` : ', any stage') : '';
    const when = p.when.kind === 'says' ? `the person says something like ${p.when.examples.slice(0, 6).map((x) => `"${x}"`).join(', ')}`
      : p.when.kind === 'mentions' ? `the person names or asks about one of the things of "${table(p.when.table)}" (give its name as entry)`
        : 'nothing else fits: the person talks about something outside your subject';
    lines.push(`- "${p.id}"${where}: ${when}`);
  }
  return lines.join('\n');
}

/** extraTools (JSON text, an array, or {functionDeclarations}) with run_pattern added; null: unreadable, left as it is. */
export function withRunPattern(extraTools) {
  let v = extraTools;
  if (typeof v === 'string') { if (!v.trim()) return [RUN_PATTERN]; try { v = JSON.parse(v); } catch { return null; } }
  const list = Array.isArray(v) ? v : v && Array.isArray(v.functionDeclarations) ? v.functionDeclarations : v == null ? [] : null;
  return list ? [...list.filter((d) => d && d.name !== RUN_PATTERN.name), RUN_PATTERN] : null;
}
