// Tests the agent's patterns with Gemini Live: Gemini gets them in its prompt and calls run_pattern
// (app/public/js/gemini-prompt.js), the server runs the pattern (app/src/gemini.mjs), the studio shows what it did and
// tells Gemini what to say (app/public/js/gemini-patterns.js). Then the studio itself, against a fake Gemini Live
// (tests/mock-gemini.mjs): the setup, the start pattern, a pattern Gemini calls, a stage, OSC, a client's signal.
// Temporary folders only: never the user's.
//   node tests/test-gemini-patterns.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import dgram from 'node:dgram';
import { pathToFileURL } from 'node:url';
import { ROOT, check, skip, summary, until, sleep, launch, makeFakeMicWav, loadPlaywright } from './helpers.mjs';
import { startMockGemini } from './mock-gemini.mjs';
import { createAgentStore } from '../app/src/agent/agents.mjs';
import { runPattern } from '../app/src/gemini.mjs';
import { decodeOsc } from '../app/src/osc.mjs';

const { patternsPrompt, withRunPattern, startsWithPattern, RUN_PATTERN } = await import(pathToFileURL(join(ROOT, 'app', 'public', 'js', 'gemini-prompt.js')).href);
const json = (x) => JSON.stringify(x);

// the skill's example agent (a botanical garden), with what the example lacks: a start, a signal, OSC, a pattern kept
// for someone, and where its OSC goes
const udp = dgram.createSocket('udp4');
const oscGot = [];
udp.on('message', (b) => { try { oscGot.push(...decodeOsc(b)); } catch { /* not OSC */ } });
await new Promise((r) => udp.bind(0, '127.0.0.1', r));
const bundle = JSON.parse(readFileSync(join(ROOT, 'app', 'skills', 'vik-agent', 'references', 'example.vik.json'), 'utf8'));
bundle.id = 'garden';
bundle.persona = bundle.persona.replace('freeTalk: false\n', `freeTalk: false\noscTo: 127.0.0.1:${udp.address().port}\n`);
bundle.interactions.patterns.push(
  { id: 'start', name: 'Start', stage: '', on: true, when: { kind: 'start' }, then: [{ do: 'say', text: 'Welcome to the garden! Ask me about a plant.' }] },
  { id: 'visitor', name: 'Visitor near', stage: '', on: true, when: { kind: 'signal', name: 'visitor-near' }, then: [{ do: 'say', text: 'Hello there, come closer!' }, { do: 'mood', mood: 'excited' }] },
  { id: 'lights', name: 'Lights', stage: '', on: true, when: { kind: 'says', examples: ['turn on the lights', 'it is too dark in here', 'can you light the greenhouse'] }, then: [{ do: 'osc', address: '/garden/lights', value: '1' }, { do: 'say', text: 'There you go, the lights are on.' }] },
  { id: 'secret', name: 'Secret', stage: '', on: true, who: ['Léa'], when: { kind: 'says', examples: ['open the secret garden', 'show me the hidden door'] }, then: [{ do: 'say', text: 'This way.' }] },
);
const store = createAgentStore({ dir: mkdtempSync(join(tmpdir(), 'vik-gp-')), examples: '' });
const agent = store.get(store.importBundle(bundle));

// — 1. a pattern, run for Gemini (src/gemini.mjs) —
{
  const sent = [];
  const go = (q, random = () => 0) => runPattern(agent, q, { sendOsc: (t, a, args) => sent.push({ t, a, args }), random });
  const hours = go({ id: 'opening-hours', stage: 'welcome', said: 'when do you open' });
  check(hours.ok && /^Now say exactly these words, and nothing more: "We are open every day from nine to six, and until eight in summer\."\.$/.test(hours.result)
    && hours.decision.pattern.id === 'opening-hours' && hours.decision.matcher === 'Gemini' && hours.decision.text === 'when do you open', 'run: a "say" is said exactly, and the decision is Gemini\'s', hours);
  const zone = go({ id: 'a-zone', entry: 'the greenhouse', stage: 'welcome' });
  check(/"The Greenhouse: tropical and carnivorous plants, warm all year\. It is on the left of the pond, in the glass building\."/.test(zone.result) && json(zone.decision.entry) === json({ table: 'zones', key: 'Greenhouse' }),
    'run: the entry Gemini names ("the greenhouse") fills the line\'s {columns}', zone.result);
  const plant = go({ id: 'a-plant', entry: 'Lavandula', stage: 'welcome' });
  check(/^Now answer as yourself, following this instruction: Tell this plant/.test(plant.result) && /Lavender \(also: Lavandula\)/.test(plant.result) && /Mediterranean garden \(zones\)/.test(plant.result)
    && json(plant.events) === json([{ type: 'signal', name: 'show-plant', value: 'Lavender' }]), 'run: an "answer" gets the instruction and what is known (the entry and its links); the signal goes out', plant);
  const walk = go({ id: 'suggest-a-walk', stage: 'welcome' });
  check(walk.stage === 'walk' && walk.events.some((e) => e.type === 'ui.choices' && e.options.length === 3) && walk.events.some((e) => e.type === 'stage' && e.stage === 'walk' && e.from === 'welcome')
    && /now in the stage "Choosing a walk"/.test(walk.result), 'run: choices shown, and the stage changes (Gemini is told)', walk);
  const early = go({ id: 'walk-chosen', stage: 'welcome' });
  const unknown = go({ id: 'a-plant', entry: 'cactus', stage: 'welcome' });
  const kept = go({ id: 'secret', stage: 'welcome' });
  check(!early.ok && /another stage/.test(early.result) && !unknown.ok && /"cactus" is not one of the things of "Plants"/.test(unknown.result) && !kept.ok && /kept for some people/.test(kept.result) && !early.events.length,
    'run: a pattern of another stage, a thing the table does not have, a pattern kept for someone: refused, nothing done', [early.result, unknown.result, kept.result]);
  const lights = go({ id: 'lights', stage: 'welcome' });
  check(sent.length === 1 && sent[0].a === '/garden/lights' && sent[0].args[0].value === 1 && sent[0].t[0].port === udp.address().port && lights.events[0].type === 'osc',
    'run: OSC goes where the agent says (oscTo)', sent);
  const bye = go({ id: 'goodbye', stage: 'walk' }, () => 0.9);
  check(/"Have a lovely time in the garden!"/.test(bye.result), 'run: lines separated by | are picked at random', bye.result);
  const start = go({ start: true, stage: 'welcome' });
  const signal = go({ signal: { name: 'visitor-near', value: '' }, stage: 'walk' });
  const none = go({ signal: { name: 'nobody', value: '' }, stage: 'welcome' });
  check(start.ok && /Welcome to the garden!/.test(start.result) && signal.ok && /Hello there, come closer!/.test(signal.result) && signal.events[0].mood === 'excited' && none.none,
    'run: the start pattern, and a signal\'s (none for an unknown signal)', [start.result, signal.result, none]);
}

// — 2. what Gemini reads, and its tool (app/public/js/gemini-prompt.js) —
{
  const text = patternsPrompt(agent);
  check(/^## Your patterns/.test(text) && /- "opening-hours", any stage: the person says something like "when do you open"/.test(text)
    && /- "a-plant", any stage: the person names or asks about one of the things of "Plants"/.test(text) && /- "walk-chosen", stage "Choosing a walk" \(id "walk"\)/.test(text)
    && /starts in the stage "Welcome" \(id "welcome"\)/.test(text) && /- "off-topic", any stage: nothing else fits/.test(text),
    'prompt: each spoken pattern with its id, its stage, its examples or its table; where the conversation starts', text);
  check(!/"start"|"visitor"|"secret"/.test(text) && startsWithPattern(agent), 'prompt: not the start, the signals, nor a pattern kept for someone (the studio runs the first two; the last stays local)');
  check(patternsPrompt({ interactions: { stages: [], patterns: [] }, tables: [] }) === '', 'prompt: no pattern, nothing added');
  const mine = { name: 'open_door', parameters: { type: 'OBJECT' } };
  check(json(withRunPattern('')) === json([RUN_PATTERN]) && json(withRunPattern(JSON.stringify([mine]))) === json([mine, RUN_PATTERN]) && json(withRunPattern({ functionDeclarations: [mine] })) === json([mine, RUN_PATTERN])
    && withRunPattern('{not json') === null, 'tools: run_pattern added to the agent\'s own Gemini tools (unreadable ones are left for the studio to report)');
}

// — 3. the studio, against a fake Gemini Live —
let playwright = null;
try { playwright = loadPlaywright(); } catch { /* not installed */ }
if (!playwright) skip('the studio: the patterns with Gemini', 'Playwright not installed');
else {
  const gem = await startMockGemini();
  gem.opts.vad = false;                                   // typed sentences only: the fake mic makes no turn
  const agents = mkdtempSync(join(tmpdir(), 'vik-gp-studio-'));
  const port = 21600 + Math.floor(Math.random() * 300);
  const srv = spawn(process.execPath, [join(ROOT, 'app', 'src', 'server.mjs'), '--mock', '--port', String(port)], { env: { ...process.env, VIK_AGENTS: agents }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  const browser = await launch(makeFakeMicWav(join(tmpdir(), 'voice-fake-mic-gp.wav'), { lead: 5, speech: 0.1, tail: 5 }));
  try {
    await until(async () => { try { return (await (await fetch(`${base}/health`)).json()).models === 'ready'; } catch { return false; } }, 15000);
    const made = await (await fetch(`${base}/api/agents`, { method: 'POST', body: JSON.stringify({ bundle }) })).json();
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${base}/`);
    await page.waitForSelector(`#agentSelect option[value="${made.id}"]`, { state: 'attached' });
    await page.selectOption('#agentSelect', made.id);
    await until(() => page.evaluate((x) => window.agent.settings.agent === x, made.id), 5000);
    await page.evaluate(async (endpoint) => { const s = await import('/public/js/state.js'); s.setMachine({ apiKey: 'test-key', geminiEndpoint: endpoint }); s.set('engine', 'gemini'); }, gem.endpoint);
    await page.click('.nav button[data-view="persona"]');
    const greetingShown = await page.inputValue('[data-k="greeting"]');
    await page.click('.nav button[data-view="talk"]');
    await page.click('#start');
    await until(() => page.evaluate(() => window.agent.state === 'listening'), 10000);
    const setup = await until(() => gem.setups[gem.setups.length - 1], 5000);
    const prompt = setup.systemInstruction.parts[0].text;
    const tools = setup.tools[0].functionDeclarations.map((d) => d.name);
    check(/## Your patterns/.test(prompt) && /"opening-hours"/.test(prompt) && tools.includes('run_pattern') && tools.includes('show_choices') && /What you know:/.test(prompt),
      'studio: Gemini\'s setup has the patterns (after the persona and the knowledge) and the tool run_pattern', tools);
    const clientTexts = () => gem.log.filter((l) => l.kind === 'clientContent').map((l) => l.msg.clientContent.turns.map((t) => t.parts.map((p) => p.text).join('')).join(' '));
    const opened = await until(() => clientTexts().find((t) => /^\(The conversation is starting\. Now say exactly these words, and nothing more: "Welcome to the garden! Ask me about a plant\."/.test(t)), 5000);
    check(opened && !clientTexts().some((t) => /Are you looking for a plant/.test(t)) && /Are you looking for a plant/.test(greetingShown),
      'studio: the start pattern opens the conversation, instead of the greeting (the Persona still shows the greeting)', clientTexts());
    await page.click('.nav button[data-view="talk"]');
    // Gemini calls a pattern: the studio answers with what to say, "Why it answered" shows it
    const responses = () => gem.log.filter((l) => l.kind === 'toolResponse').map((l) => l.msg.toolResponse.functionResponses[0]);
    const ask = async (text, call) => {
      const n = responses().length;
      gem.opts.callPattern = call;
      await until(() => page.evaluate(() => window.agent.state === 'listening'), 8000);
      await page.fill('#sayText', text);
      await page.press('#sayText', 'Enter');
      return until(() => responses()[n], 6000);
    };
    const r1 = await ask('when do you open?', { id: 'opening-hours' });
    check(r1 && r1.name === 'run_pattern' && /^Now say exactly these words, and nothing more: "We are open every day from nine to six/.test(r1.response.result),
      'studio: Gemini calls run_pattern, and is told the line to say', r1);
    const traced = await until(async () => /Opening hours/.test(await page.textContent('#trace li:first-child .took')) && page.textContent('#trace li:first-child'), 3000);
    check(traced && /when do you open\?/.test(traced) && /decided by Gemini\./.test(traced), '"Why it answered": the sentence, the pattern, decided by Gemini', traced);
    const r2 = await ask('can you suggest a walk?', { id: 'suggest-a-walk' });
    const choices = await until(async () => { const b = await page.$$eval('#choices button', (x) => x.map((y) => y.textContent)); return b.length === 3 && b; }, 3000);
    const staged = await until(async () => /Now in the stage walk/.test(await page.textContent('#trace li:first-child')), 3000);
    const r3 = await ask('flowers please', { id: 'walk-chosen' });
    check(/With pleasure!/.test(r2.response.result) && choices && staged && /^Now answer as yourself, following this instruction: Suggest/.test(r3.response.result),
      'studio: a pattern\'s choices show, the stage changes, and the next stage\'s pattern runs', { choices, r3: r3.response.result });
    const r4 = await ask('turn on the lights', { id: 'lights' });
    const osc = await until(() => oscGot.find((m) => m.address === '/garden/lights'), 3000);
    check(/the lights are on/.test(r4.response.result) && osc && osc.args[0] === 1, 'studio: OSC goes out from this computer (to oscTo)', osc);
    // a client's signal: its pattern, run here, and Gemini says its line
    const before = clientTexts().length;
    await page.evaluate(async () => { const m = await import('/public/js/gemini-patterns.js'); await m.sendSignal(window.agent, 'visitor-near', ''); });
    const said = await until(() => clientTexts().slice(before).find((t) => /^\(The signal "visitor-near" arrived\. Now say exactly these words, and nothing more: "Hello there, come closer!"/.test(t)), 4000);
    check(said, 'studio: a client\'s signal runs its pattern, and Gemini says its line', clientTexts().slice(before));
    check(gem.errors.length === 0 && errors.length === 0, 'no Gemini protocol violation, no page error', { gemini: gem.errors, page: errors });
    await page.click('#stop');
  } finally {
    await browser.close();
    srv.kill();
    gem.close();
  }
}
udp.close();
process.exit(summary() ? 1 : 0);
