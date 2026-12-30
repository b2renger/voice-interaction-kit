// Tests the local backend in SIMULATED mode (no models): the lab window, and its clients through the hub
// (the cables op, the p5.js and HTML examples),
// in Chromium, with a fake microphone. Checks the protocol, the states, the choices, the mood, the interruptions.
//   node tests/test-local.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ROOT, startStatic, makeFakeMicWav, launch, check, summary, sleep, until } from './helpers.mjs';
import { startMockGemini } from './mock-gemini.mjs';

const PORT = 18790 + Math.floor(Math.random() * 500);
const agentsEnv = () => ({ ...process.env, VIK_AGENTS: mkdtempSync(join(tmpdir(), 'vik-agents-local-')), VIK_OSC_IN_HOST: '127.0.0.1' });
const srv = spawn(process.execPath, [join(ROOT, 'app', 'src', 'server.mjs'), '--mock', '--port', String(PORT)], { env: agentsEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
const serverLog = [];
srv.stdout.on('data', (d) => serverLog.push(String(d)));
srv.stderr.on('data', (d) => serverLog.push(String(d)));
const base = `http://127.0.0.1:${PORT}`;
const health = await until(async () => { try { const r = await fetch(`${base}/health`); const j = await r.json(); return j.models === 'ready' && j; } catch { return false; } }, 10000);
check(health && health.engine === 'mock', 'the server starts in simulated mode', health);

const browser = await launch(makeFakeMicWav(join(tmpdir(), 'voice-fake-mic-local.wav')));
const errors = [];

/** Sets a studio field as a person would (its input/change events), even in a view that is not shown. */
const setField = (page, key, value) => page.evaluate(([k, v]) => {
  const el = document.querySelector(`[data-k="${k}"]:not([type=radio])`) || document.querySelector(`[data-k="${k}"][value="${v}"]`);
  if (el.type === 'checkbox' || el.type === 'radio') el.checked = el.type === 'radio' ? true : !!v; else el.value = String(v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}, [key, value]);
/**
 * The conversation tests follow the simulated engine's little script (its replies, choices, mood): they use a
 * "Plain" agent, with no pattern, so that every reply is a free answer of the simulated model.
 */
const makePlain = (url) => fetch(`${url}/api/agents`, { method: 'POST', body: JSON.stringify({ name: 'Plain' }) }).then((r) => r.json());
async function openPlain(page, url = base) {
  await page.goto(url + '/');
  await page.evaluate(() => { localStorage.clear(); });
  await page.reload();
  await page.waitForSelector('#agentSelect option[value="plain"]', { state: 'attached' });
  await page.selectOption('#agentSelect', 'plain');
  await until(() => page.evaluate(() => window.agent.settings.agent === 'plain'), 5000);
}
const plain = await makePlain(base);
check(plain.id === 'plain', 'the test agent "Plain" (no pattern) is created through the API', plain);

// =========================== 1. the studio: a conversation ====================================================
{
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push('lab: ' + e));
  await page.goto(base + '/');
  const agents = await page.evaluate(() => fetch('/api/agents').then((r) => r.json()));
  check(Array.isArray(agents) && agents.length >= 5 && agents.every((p) => p.id && p.title), 'lab: the agents are served', agents.length);
  await openPlain(page);
  const ev = () => page.evaluate(() => window.__ev || []);
  await page.evaluate(() => { window.__ev = []; window.agent.on('*', (e) => window.__ev.push(e)); });
  // a quick kiosk: short end silence, and a voice that dips for 600 ms before giving way (interruptAfterMs 600);
  // a greeting long enough for the fake mic to keep talking over it past that
  await setField(page, 'endSilenceMs', 500);
  await setField(page, 'interruptAfterMs', 600);
  await setField(page, 'greeting', 'Hello there, I am ready to help you find your train today.');
  await page.click('#start');
  check(await until(() => page.evaluate(() => window.agent.state === 'listening' || window.agent.state === 'speaking'), 8000), 'lab: Start → conversation open', await page.evaluate(() => window.agent.state));
  const types = async () => (await ev()).map((e) => e.type);
  check(await until(async () => (await types()).includes('bot.start'), 8000), 'lab: the agent starts with its greeting');
  { const t = await types(); check(t.indexOf('bot.start') < t.indexOf('user.text') || !t.includes('user.text'), 'lab: the greeting comes before the first reply', t.slice(0, 12)); }
  check(await until(async () => (await types()).includes('user.start'), 10000), 'lab: the fake mic is heard (server vad)');
  check(await until(async () => (await types()).includes('user.text'), 10000), 'lab: transcription received');
  check(await until(async () => (await types()).filter((t) => t === 'turn').length >= 2, 15000), 'lab: a complete turn with the simulated model');
  const all = await ev();
  const userText = all.find((e) => e.type === 'user.text');
  check(userText && /tell me about this room/.test(userText.text), 'lab: user text', userText && userText.text);
  const choices = all.find((e) => e.type === 'ui.choices');
  check(choices && choices.options.join('|') === 'Painting|Sculpture', 'lab: the [[choices: …]] tag becomes buttons', choices);
  const mood = all.find((e) => e.type === 'ui.mood');
  check(mood && mood.mood === 'happy', 'lab: the [[mood: …]] tag becomes a mood', mood);
  const botText = all.filter((e) => e.type === 'bot.end').pop();
  check(botText && !/\[\[/.test(botText.text) && /gallery/.test(botText.text), 'lab: the text said/shown does not contain the tags', botText && botText.text);
  check(all.some((e) => e.type === 'bot.sentence'), 'lab: sentence-by-sentence captions (bot.sentence)');
  const btns = await page.$$eval('#choices button', (b) => b.map((x) => x.textContent));
  check(btns.join('|') === 'Painting|Sculpture' || (await types()).filter((t) => t === 'thinking').length > 2, 'lab: choice buttons shown', btns);
  const t1 = all.find((e) => e.type === 'turn' && e.user);
  check(t1 && t1.ms.firstSound > 0 && t1.ms.total > t1.ms.firstSound, 'lab: turn measurements (wait, total)', t1 && t1.ms);
  check(all.some((e) => e.type === 'timing' && e.ms && e.ms.firstToken != null), 'lab: the server sends its measurements (timing)');

  // barge-in: the fake mic speaks while the agent is still talking (with these timings, over its greeting)
  check(await until(async () => (await types()).includes('interrupted'), 25000), 'lab: talking over the agent (barge-in) interrupts it');
  const inter = (await ev()).find((e) => e.type === 'interrupted');
  check(inter && inter.by === 'user', 'lab: interruption attributed to the user', inter);

  // typed text, then the Interrupt button
  await page.evaluate(() => window.agent.update({ micMuted: true }));
  await until(() => page.evaluate(() => window.agent.state === 'listening'), 15000);
  await page.fill('#sayText', 'Tell me about the storm.');
  await page.click('#sayForm button');
  check(await until(() => page.evaluate(() => window.agent.state === 'speaking'), 6000), 'lab: a typed message triggers a spoken reply');
  await page.click('#interrupt');
  check(await page.evaluate(() => window.agent.state) === 'listening', 'lab: "Interrupt" hands the floor back');
  await sleep(800);
  check(await page.evaluate(() => window.agent.debug().sources === 0 && window.agent.state === 'listening'), 'lab: nothing from the old reply is played again');

  // a message typed DURING the reply delay (the voice is already there but held back): the new reply is played
  await page.evaluate(() => window.agent.update({ replyDelayMs: 1500 }));
  await page.fill('#sayText', 'Tell me about the storm.');
  await page.click('#sayForm button');
  check(await until(() => page.evaluate(() => window.agent.state === 'thinking'), 4000), 'lab: reply delay → the agent is "thinking"');
  await sleep(700);                                          // in the middle of the delay: the reply has not started yet
  const n0 = (await ev()).length;
  await page.fill('#sayText', 'No, tell me about the garden instead.');
  await page.click('#sayForm button');
  check(await until(async () => (await ev()).slice(n0).some((e) => e.type === 'bot.end'), 12000), 'lab: text during the delay → the new reply is said to the end', (await ev()).slice(n0).map((e) => e.type));
  {
    const after = (await ev()).slice(n0);
    const ints = after.filter((e) => e.type === 'interrupted');
    check(ints.length === 1 && ints[0].by === 'client', 'lab: text during the delay → a single interruption (ours)', ints);
    check(after.filter((e) => e.type === 'bot.start').length === 1 && after.filter((e) => e.type === 'user.text').length === 1, 'lab: text during the delay → a single reply, a single message', after.map((e) => e.type));
    const t = after.find((e) => e.type === 'turn' && /garden/.test(e.user || ''));
    check(t && t.bot && !t.interrupted, 'lab: text during the delay → the turn is complete', t);
  }
  await page.evaluate(() => window.agent.update({ replyDelayMs: 0 }));
  await until(() => page.evaluate(() => window.agent.state === 'listening'), 10000);

  // sliders: one drag sends ONE setting (not one per pixel)
  await page.evaluate(() => {
    window.__updates = 0;
    const orig = window.agent.update;
    window.agent.update = (p) => { window.__updates++; return orig(p); };
    const el = document.querySelector('[data-k="endSilenceMs"]');
    for (let v = 500; v <= 1400; v += 100) { el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); }
  });
  await sleep(500);
  check(await page.evaluate(() => window.__updates === 1 && window.agent.settings.endSilenceMs === 1400), 'lab: dragging a slider sends a single setting, the last one', await page.evaluate(() => [window.__updates, window.agent.settings.endSilenceMs]));

  // a local setting applies without restarting (speed), another one asks for a restart (server)
  const r1 = await page.evaluate(() => window.agent.update({ localSpeed: 1.3 }));
  check(r1.needsRestart === false, 'lab: the local speed changes live');
  await page.evaluate(() => window.agent.update({ micMuted: false }));
  await page.click('#stop');
  check(await until(() => page.evaluate(() => window.agent.state === 'ended'), 3000), 'lab: Stop');
  // a new conversation after an interruption: its replies are heard (its turns are numbered from 1 again)
  await page.click('#start');
  await until(() => page.evaluate(() => ['listening', 'speaking'].includes(window.agent.state)), 8000);
  await page.evaluate(() => window.agent.update({ micMuted: true }));
  await until(() => page.evaluate(() => window.agent.state === 'listening'), 15000);
  await page.fill('#sayText', 'Tell me about the storm.');
  await page.click('#sayForm button');
  check(await until(() => page.evaluate(() => window.agent.state === 'speaking'), 6000), 'lab: after an interruption, Stop then Start: the new conversation\'s replies are heard', await page.evaluate(() => window.agent.state));
  await page.click('#stop');
  await page.close();
}

// =========================== 2. the hub: the cables op and the examples follow the lab window ===========
{
  const web = await startStatic(ROOT);
  const hubUrl = `ws://127.0.0.1:${PORT}/events`;
  const lab = await browser.newPage();
  lab.on('pageerror', (e) => errors.push('lab (brain): ' + e));
  await openPlain(lab);
  await lab.evaluate(() => {                        // what the lab window receives from its clients
    window.__ctx = []; window.__chosen = [];
    const ctx = window.agent.sendContext; window.agent.sendContext = (t) => { window.__ctx.push(t); return ctx(t); };
    const ch = window.agent.choose; window.agent.choose = (o) => { window.__chosen.push(o); return ch(o); };
    window.__signals = []; const sg = window.agent.sendSignal; window.agent.sendSignal = (n, v) => { window.__signals.push([n, v]); return sg(n, v); };
  });
  const labState = () => lab.evaluate(() => window.agent.state);

  // the cables op
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push('op: ' + e));
  await page.goto(`${web.url}/tests/op-harness.html`);
  await page.evaluate(() => window.ready);
  const port = (n) => page.evaluate((x) => window.P(x).get(), n);
  const set = (n, v) => page.evaluate(([x, val]) => window.P(x).set(val), [n, v]);
  const fire = (n) => page.evaluate((x) => window.fire(x), n);
  const uiError = (id) => page.evaluate((x) => (window.op.uiErrors[x] || {}).txt || '', id);
  await set('App address', 'ws://127.0.0.1:1/events');
  check(await until(async () => /Cannot reach the VIK app/.test(await uiError('app')), 5000), 'op: a clear message when the app is not running', await uiError('app'));
  await set('App address', hubUrl);
  check(await until(async () => (await port('App connected')) === 1, 5000), 'op: connected to the app (the lab window is open)', await port('App connected'));
  check((await port('Agent name')) === (await lab.evaluate(() => window.agent.settings.name)), "op: shows the agent's name", await port('Agent name'));
  // a client may not open the microphone unless this computer allows it (Settings → Clients)
  await fire('Start');
  await sleep(1500);
  check(!['connecting', 'listening', 'speaking'].includes(await labState()) && await lab.evaluate(() => /Clients may not open the microphone/.test(document.querySelector('#banner')?.textContent || document.body.textContent)),
    'op: "Start" refused while "Clients may start a conversation" is off, and the studio says why', await labState());
  await lab.evaluate(() => { const el = document.querySelector('[data-k="clientsMayStart"]'); el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); });
  check(await until(() => lab.evaluate(async () => (await (await fetch(`/api/agents/${window.agent.settings.agent}`)).json()).settings.clientsMayStart === true), 3000),
    'Settings → Clients: "Clients may start a conversation" is the agent\'s setting (saved in it)');
  await fire('Start');
  check(await until(async () => ['listening', 'speaking'].includes(await labState()), 8000), 'op: "Start" starts the conversation in the lab window', await labState());
  await sleep(300);
  const restarts = await lab.evaluate(() => (window.__restarts = 0, window.agent.on('ended', (e) => { if (e.reason === 'restart') window.__restarts++; }), 0));
  await fire('Start');
  await sleep(1000);
  check(restarts === 0 && await lab.evaluate(() => window.__restarts === 0), 'op: a second "Start" during the conversation does not restart it');
  check(await until(async () => ['listening', 'hearing', 'thinking', 'speaking'].includes(await port('State')), 4000), "op: follows the lab window's state", await port('State'));
  check(await until(async () => (await port('Last user text')).length > 0, 12000), 'op: what the person said (heard by the lab window) arrives', await port('Last user text'));
  check(await until(async () => (await page.evaluate(() => window.P('On reply start').triggered)) >= 1, 12000), 'op: the agent replies (On reply start)');
  // each simulated conversation replays the same script: the 1st reply offers choices and a mood
  check(await until(async () => (await port('Choices'))?.join('|') === 'Painting|Sculpture' && (await port('Mood')) === 'happy', 6000),
    'op: choices and mood arrive on the ports', [await port('Choices'), await port('Mood')]);
  check(await until(async () => (await port('Mic level')) > 0 || (await port('Voice level')) > 0, 6000), 'op: the levels arrive', [await port('Mic level'), await port('Voice level')]);
  await set('Choice index', 1);
  await fire('Choose');
  check(await until(() => lab.evaluate(() => window.__chosen[0] === 'Sculpture'), 3000), 'op: "Choose" picks a choice in the lab window', await lab.evaluate(() => window.__chosen));
  await set('Context', 'The visitor is in room 2.');
  await fire('Send context');
  check(await until(() => lab.evaluate(() => window.__ctx.includes('The visitor is in room 2.')), 3000), 'op: "Send context" reaches the agent', await lab.evaluate(() => window.__ctx));
  await set('Signal name', 'visitor-near');
  await set('Signal value', '1');
  await fire('Send signal');
  check(await until(() => lab.evaluate(() => window.__signals.some((s) => s[0] === 'visitor-near' && s[1] === '1')), 3000), 'op: "Send signal" reaches the agent (a sensor, a button)', await lab.evaluate(() => window.__signals));
  check((await port('Stage')) === 'main' && (await page.evaluate(() => window.P('On decision').triggered)) >= 1, 'op: the agent\'s stage (Stage) and its decisions (On decision) arrive', await port('Stage'));
  await fire('Stop');
  check(await until(async () => (await labState()) === 'ended' && (await port('State')) === 'ended', 4000), 'op: "Stop" stops the conversation', [await labState(), await port('State')]);

  // OSC /vik/start and /vik/stop (an ESP32's button): the studio gives the server the agent's port, conversation or not
  {
    const dgram = await import('node:dgram');
    const { encodeOsc, oscArgs } = await import('../app/src/osc.mjs');
    const oscPortIn = await new Promise((r) => { const s = dgram.createSocket('udp4'); s.bind(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
    const tx = dgram.createSocket('udp4');
    const oscSend = (address, value) => new Promise((r) => tx.send(encodeOsc(address, oscArgs(value)), oscPortIn, '127.0.0.1', r));
    await lab.evaluate(async (p) => { const s = await import('/public/js/state.js'); s.set('oscIn', String(p)); }, oscPortIn);
    await sleep(500);
    await oscSend('/vik/start', '1');
    const oscStarted = await until(async () => ['listening', 'hearing', 'thinking', 'speaking'].includes(await labState()), 8000);
    await sleep(500);
    await oscSend('/vik/stop', '');
    const oscStopped = await until(async () => (await labState()) === 'ended', 4000);
    check(oscStarted && oscStopped, 'OSC: /vik/start starts the conversation in the studio, /vik/stop stops it (the agent listens on its port)', await labState());
    const allowed = (v) => lab.evaluate((on) => { const el = document.querySelector('[data-k="clientsMayStart"]'); el.checked = on; el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
    await allowed(false);
    await sleep(300);
    await oscSend('/vik/start', '1');
    const refused = await until(() => lab.evaluate(() => /An OSC message \(\/vik\/start\) asked to start a conversation/.test(document.querySelector('#banner').textContent)), 3000);
    check(refused && (await labState()) === 'ended', 'OSC: /vik/start refused while "Clients may start a conversation" is off, and the studio says it came from OSC', await labState());
    await allowed(true);
    await lab.evaluate(async () => { const s = await import('/public/js/state.js'); s.set('oscIn', ''); });
    tx.close();
  }

  // the examples, served over HTTP (a double-clicked file is refused) and pointed at this test server
  const serveExample = (p) => p.route('**/examples/**/*.js', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()).replace('ws://localhost:8790/events', hubUrl) });
  });
  const html = await browser.newPage();
  html.on('pageerror', (e) => errors.push('html example: ' + e));
  await serveExample(html);
  await html.goto(`${web.url}/examples/html-css-js/index.html`);
  check(await until(async () => /Connected to/.test(await html.textContent('#app')), 5000), 'html example: connected to the app', await html.textContent('#app'));
  await html.click('#start');
  check(await until(async () => ['listening', 'speaking'].includes(await labState()), 8000), 'html example: Start starts the lab window', await labState());
  check(await until(async () => ['listening', 'hearing', 'thinking', 'speaking'].includes(await html.getAttribute('#orb', 'class')), 4000), 'html example: the orb follows the state', await html.getAttribute('#orb', 'class'));
  await html.fill('#context', 'The visitor is in room 3.');
  await html.click('#contextForm button');
  check(await until(() => lab.evaluate(() => window.__ctx.includes('The visitor is in room 3.')), 3000), 'html example: the context reaches the agent');
  await html.click('#stop');
  check(await until(async () => (await labState()) === 'ended', 4000), 'html example: Stop');

  const p5 = await browser.newPage();
  p5.on('pageerror', (e) => errors.push('p5 example: ' + e));
  await serveExample(p5);
  await p5.goto(`${web.url}/examples/p5js/index.html`);
  check(await until(() => p5.evaluate(() => typeof agent !== 'undefined' && agent.app === true), 8000), 'p5 example: connected to the app (p5.js from its CDN)');
  await p5.mouse.click(100, 100);
  check(await until(async () => ['listening', 'speaking'].includes(await labState()), 8000), 'p5 example: a click starts the conversation', await labState());
  await p5.keyboard.press('2');
  check(await until(() => lab.evaluate(() => window.__ctx.includes('The visitor is now in room 2.')), 3000), 'p5 example: key 2 sends the context', await lab.evaluate(() => window.__ctx));
  await p5.mouse.click(100, 100);
  check(await until(async () => (await labState()) === 'ended', 4000), 'p5 example: a second click stops it', await labState());

  // the lab window closes: every client knows it
  await lab.close();
  check(await until(async () => (await port('App connected')) === 0, 4000), 'op: the lab window closes → "App connected" goes to 0');
  check(await until(async () => /window is closed/.test(await html.textContent('#app')), 4000), 'html example: says the lab window is closed', await html.textContent('#app'));
  for (const p of [page, html, p5]) await p.close();
  web.close();
}

await browser.close();

// =========================== 3. the lab window: talking over the agent (a short "mm-hm") ==============
// Another fake mic: 2.5 s of room noise, a 300 ms burst (the simulated engine hears "Mm-hmm."), then silence.
{
  const browser2 = await launch(makeFakeMicWav(join(tmpdir(), 'voice-fake-mic-burst.wav'), { lead: 2.5, speech: 0.3, tail: 12 }));
  const page = await browser2.newPage();
  page.on('pageerror', (e) => errors.push('lab (duck): ' + e));
  await openPlain(page);
  await page.evaluate(() => { window.__ev = []; window.agent.on('*', (e) => window.__ev.push({ type: e.type, state: e.state, t: e.t, reason: e.reason, text: e.text, by: e.by })); });
  await setField(page, 'greeting', 'Hello there, I am ready to tell you a long story about this whole gallery and all of its paintings.');
  await setField(page, 'interruptAfterMs', 700);
  check(await page.evaluate(() => document.querySelector('[data-out="interruptAfterMs"]').textContent === '700 ms' && window.agent.settings.interruptAfterMs === 700),
    'lab: the "Talk over it this long to interrupt (ms)" slider sets interruptAfterMs');
  await page.click('#start');
  // sample the duck factor and the voice gain every 10 ms
  await page.evaluate(() => { window.__duck = []; window.__duckTimer = setInterval(() => { const d = window.agent.debug(); window.__duck.push({ duck: d.duck, gain: d.gain, state: d.state }); }, 10); });
  const evs = () => page.evaluate(() => window.__ev);
  const cancelled = await until(async () => (await evs()).find((e) => e.type === 'interruption.cancelled'), 12000);
  await sleep(400);
  await page.evaluate(() => clearInterval(window.__duckTimer));
  const all = await evs();
  const pending = all.find((e) => e.type === 'interruption.pending');
  check(pending && pending.by === 'user' && pending.state === 'speaking', 'lab: a short burst over the agent → interruption.pending', all.map((e) => e.type).slice(0, 20));
  const iPending = all.findIndex((e) => e.type === 'interruption.pending');
  const iCancelled = all.findIndex((e) => e.type === 'interruption.cancelled');
  check(cancelled && cancelled.reason === 'backchannel' && cancelled.text === 'Mm-hmm.' && iPending >= 0 && iPending < iCancelled, 'lab: then interruption.cancelled (backchannel "Mm-hmm.")', cancelled);
  check(!all.some((e) => e.type === 'interrupted') && !all.some((e) => e.type === 'user.text'), 'lab: no interruption, no user turn');
  const samples = await page.evaluate(() => window.__duck);
  const low = samples.findIndex((x) => x.duck === 0.3);
  const minGain = Math.min(...samples.map((x) => x.gain));
  const lastGain = samples[samples.length - 1].gain;
  check(low >= 0 && minGain < 0.45 && samples.slice(low).some((x) => x.duck === 1), `lab: the voice goes down (gain ${minGain.toFixed(2)})…`, { low, minGain });
  check(lastGain > 0.95 && samples[samples.length - 1].duck === 1, `lab: …and back up (gain ${lastGain.toFixed(2)}), shown by agent.debug().duck`, lastGain);
  check(await until(async () => (await evs()).some((e) => e.type === 'bot.end'), 12000), 'lab: the agent finishes what it was saying');
  await page.click('#stop');
  await page.close();
  await browser2.close();
}

// =========================== 3b. the microphone: gain and gate (Talk, its Microphone panel) ============
// The fake mic loops: 1 s of room noise, 1.5 s of speech, 6 s of noise. With the browser's automatic level (on by
// default), the speech peaks around -7 dBFS: at -12 dB of gain, around -19, under a gate at -10.
{
  const browserMic = await launch(makeFakeMicWav(join(tmpdir(), 'voice-fake-mic-local.wav')));
  const page = await browserMic.newPage();
  page.on('pageerror', (e) => errors.push('lab (mic): ' + e));
  await openPlain(page);
  await page.evaluate(() => { window.__ev = []; window.agent.on('*', (e) => window.__ev.push(e.type)); });
  /** The mic over `ms`: the loudest level after the gain, and whether the gate opened / stayed closed. */
  const watch = (ms) => page.evaluate((ms) => new Promise((res) => {
    let max = -120; let opened = false; let closed = false;
    const t = setInterval(() => { const m = window.agent.mic(); max = Math.max(max, m.db); if (m.open) opened = true; else closed = true; }, 20);
    setTimeout(() => { clearInterval(t); res({ max, opened, closed }); }, ms);
  }), ms);
  // the microphone is set in Talk, while talking: Settings → Microphone links there and opens its panel
  await page.click('.nav button[data-view="settings"]');
  await page.click('#view-settings [data-goto="talk"]');
  check(await page.evaluate(() => !document.querySelector('#view-talk').hidden && document.querySelector('#micPanel').open), 'mic: Settings → Microphone opens Talk, its Microphone panel open');
  check(await until(async () => /Click Start/.test(await page.textContent('#micMeterText')), 2000), 'mic: the meter asks for Start while the mic is closed');
  await setField(page, 'micGain', -12);
  await setField(page, 'micGate', -10);                    // above the voice: the agent hears nothing
  await page.click('#start');
  await until(() => page.evaluate(() => window.agent.state === 'listening'), 8000);
  const shut = await watch(9000);
  const heard = await page.evaluate(() => window.__ev.filter((t) => t === 'user.start' || t === 'user.text').length);
  check(shut.max > -35 && !shut.opened && heard === 0 && /gate is closed/.test(await page.textContent('#micMeterText')),
    'mic: a gate above the voice → the agent hears nothing (the meter still shows the level)', { shut, heard });
  await setField(page, 'micGain', 0);                      // the simulated recognizer needs a voice above 0.03 RMS
  await setField(page, 'micGate', -45);                    // between the room and the voice: the voice passes
  check(await until(() => page.evaluate(() => window.__ev.includes('user.text')), 12000), 'mic: a gate between the room and the voice → the voice is heard', await page.evaluate(() => ({ ev: window.__ev.slice(-12), state: window.agent.state, mic: window.agent.mic(), debug: window.agent.debug().noise })));
  const both = await watch(9000);
  check(both.opened && both.closed, 'mic: the gate opens on the voice and closes on the room', both);
  await setField(page, 'micGate', -80);                    // off
  await setField(page, 'micGain', 0);
  const g0 = await watch(9000);
  await setField(page, 'micGain', 12);
  const g12 = await watch(9000);
  check(Math.abs(g12.max - g0.max - 12) < 3, 'mic: +12 dB of gain → the level 12 dB higher', { g0: g0.max, g12: g12.max });
  check(/^[+]12 dB$/.test(await page.textContent('[data-out="micGain"]')) && /^off$/.test(await page.textContent('[data-out="micGate"]')), 'mic: the sliders say their value ("+12 dB", "off")');
  await page.click('#stop');
  const kept = await until(() => page.evaluate(async () => { const s = (await (await fetch(`/api/agents/${window.agent.settings.agent}`)).json()).settings; return s.micGain === 12 && s.micGate === -80 && s; }), 3000);
  check(kept, 'mic: gain and gate are the agent\'s settings (saved in it, even off: another computer gets the same)', kept);
  await page.close();
  await browserMic.close();
}

// =========================== 4. the lab window: a slow model (fillers), a silent person (away) ==========
// A 2nd simulated server whose model takes 1.5 s more to answer (MOCK_LLM_DELAY_MS), and a mic with no speech.
{
  const PORT2 = 20500 + Math.floor(Math.random() * 400);
  const srv2 = spawn(process.execPath, [join(ROOT, 'app', 'src', 'server.mjs'), '--mock', '--port', String(PORT2)],
    { env: { ...agentsEnv(), MOCK_LLM_DELAY_MS: '1500' }, stdio: ['ignore', 'pipe', 'pipe'] });
  srv2.stdout.on('data', (d) => serverLog.push('[slow] ' + String(d)));
  srv2.stderr.on('data', (d) => serverLog.push('[slow] ' + String(d)));
  const base2 = `http://127.0.0.1:${PORT2}`;
  await until(async () => { try { return (await (await fetch(`${base2}/health`)).json()).models === 'ready'; } catch { return false; } }, 10000);
  const browser3 = await launch(makeFakeMicWav(join(tmpdir(), 'voice-fake-mic-quiet.wav'), { lead: 1, speech: 0, tail: 5 }));
  const page = await browser3.newPage();
  page.on('pageerror', (e) => errors.push('lab (slow): ' + e));
  await makePlain(base2);
  await openPlain(page, base2);
  await page.evaluate(() => { window.__ev = []; window.agent.on('*', (e) => window.__ev.push(JSON.parse(JSON.stringify(e)))); });
  const evs = () => page.evaluate(() => window.__ev);
  // — the local voice engine: Chatterbox hides the preset voices; an agent still set to Parler (removed) shows Supertonic —
  const shown = (sel) => page.evaluate((x) => !document.querySelector(x).closest('label').hidden, sel);
  check(await shown('#localVoices') && await page.evaluate(() => !document.querySelector('[data-k="localVoiceEngine"] option[value="parler"]')), 'lab: Supertonic: the F/M voice picker is shown; Parler is no longer offered');
  await setField(page, 'localVoiceEngine', 'chatterbox');
  check(!(await shown('#localVoices')) && (await shown('[data-k="localSpeed"]')), 'lab: Chatterbox: no voice picker, a speed');
  await setField(page, 'localVoiceEngine', 'supertonic');
  // — spoken fillers —
  await setField(page, 'greeting', '');
  await setField(page, 'fillerLines', 'Hmm, let me see…');
  await setField(page, 'fillerAfterMs', 600);
  check(await page.evaluate(() => window.agent.settings.fillerLines === 'Hmm, let me see…' && window.agent.settings.fillerAfterMs === 600
    && document.querySelector('[data-out="fillerAfterMs"]').textContent === '600 ms'), 'lab: "Filler lines (said while it thinks, separated by |)" and "Say a filler after (ms)" set the fillers');
  await page.click('#start');
  check(await until(() => page.evaluate(() => window.agent.state === 'listening'), 8000), 'lab (slow model): conversation open');
  await sleep(600);                                          // the server synthesizes the filler in the background
  await page.evaluate(() => { window.__lv = []; window.__lvTimer = setInterval(() => window.__lv.push({ state: window.agent.state, bot: window.agent.levels().bot }), 20); });
  await page.fill('#sayText', 'Tell me about the storm.');
  await page.click('#sayForm button');
  const turnEv = await until(async () => (await evs()).find((e) => e.type === 'turn' && /storm/.test(e.user || '')), 15000);
  await page.evaluate(() => clearInterval(window.__lvTimer));
  {
    const all = await evs();
    const iFiller = all.findIndex((e) => e.type === 'bot.filler');
    const iStart = all.findIndex((e, i) => e.type === 'bot.start' && i > iFiller);
    const filler = all[iFiller];
    check(filler && filler.state === 'thinking' && filler.text === 'Hmm, let me see…', 'lab: the bot.filler event fires while the agent is "thinking"', filler);
    const iState = all.findIndex((e, i) => e.type === 'state' && i > iFiller);           // the first state change after the filler
    check(iFiller >= 0 && iStart > iFiller && all[iState].state === 'speaking' && iState === iStart - 1,
      'lab: then bot.start (the filler is not the start of the reply)', all.slice(Math.max(0, iFiller - 2), iStart + 1).map((e) => e.type + ':' + e.state));
    const ms = (turnEv && turnEv.ms) || {};
    check(ms.filler >= 500 && ms.firstSound > ms.filler && all[iStart].waitMs === ms.firstSound,
      `lab: the turn measures include filler (${ms.filler} ms) < firstSound (${ms.firstSound} ms, the reply's wait)`, ms);
    const lv = await page.evaluate(() => window.__lv);
    const maxThinking = Math.max(0, ...lv.filter((x) => x.state === 'thinking').map((x) => x.bot));
    check(maxThinking > 0.02, `lab: the filler plays through the voice output (level ${maxThinking.toFixed(2)} while thinking)`);
  }
  await until(() => page.evaluate(() => window.agent.state === 'listening'), 15000);

  // — the person stays silent: user.away, and the reprompt line said once (through {type:'say'}) —
  const n0 = (await evs()).length;
  await setField(page, 'repromptLine', 'Are you still there?');
  await setField(page, 'awayAfterMs', 1500);
  check(await page.evaluate(() => window.agent.settings.awayAfterMs === 1500 && document.querySelector('[data-out="awayAfterMs"]').textContent === '1.5 s'),
    'lab: "Away after (ms)" and "Reprompt line (said once when the person stays silent)" set the away settings');
  const second = await until(async () => (await evs()).slice(n0).filter((e) => e.type === 'user.away').length >= 2, 12000);
  {
    const after = (await evs()).slice(n0);
    const aways = after.filter((e) => e.type === 'user.away');
    const iAway1 = after.findIndex((e) => e.type === 'user.away');
    const iAway2 = after.findIndex((e, i) => e.type === 'user.away' && i > iAway1);
    const between = after.slice(iAway1, iAway2);
    const end = between.find((e) => e.type === 'bot.end');
    check(aways[0] && aways[0].count === 1 && aways[0].afterMs === 1500 && aways[0].state === 'listening', 'lab: user.away (count 1) after 1.5 s of silence', aways[0]);
    check(between.some((e) => e.type === 'bot.start') && end && end.text === 'Are you still there?', 'lab: the agent says the reprompt line ({type:"say"}: an agent turn)', between.map((e) => e.type));
    check(second && aways[1].count === 2 && !after.slice(iAway2).some((e) => e.type === 'bot.start'), 'lab: user.away again (count 2), without speaking', aways.map((e) => e.count));
    check(!after.some((e) => e.type === 'user.text' || e.type === 'user.start'), 'lab: no user turn');
  }
  await setField(page, 'awayAfterMs', 0);
  await page.click('#stop');
  await page.close();
  await browser3.close();
  srv2.kill();
}

// =========================== 5. the studio: the models, and an LLM farm (LlmOnLan) ====================
// A 3rd simulated server listening for farm beacons on a port of its own (a real farm on this network stays out),
// and a fake farm, added by its address.
{
  const { startMockFarm } = await import('./mock-farm.mjs');
  const farm = await startMockFarm({ key: 'secret', reply: ['The farm', ' says hello.'] });
  const PORT3 = 20950 + Math.floor(Math.random() * 400);
  const srv3 = spawn(process.execPath, [join(ROOT, 'app', 'src', 'server.mjs'), '--mock', '--port', String(PORT3)],
    { env: { ...agentsEnv(), LOL_FED_PORT: String(43100 + Math.floor(Math.random() * 800)) }, stdio: ['ignore', 'pipe', 'pipe'] });
  srv3.stdout.on('data', (d) => serverLog.push('[farm] ' + String(d)));
  srv3.stderr.on('data', (d) => serverLog.push('[farm] ' + String(d)));
  const base3 = `http://127.0.0.1:${PORT3}`;
  await until(async () => { try { return (await (await fetch(`${base3}/health`)).json()).models === 'ready'; } catch { return false; } }, 10000);
  await makePlain(base3);
  const browser4 = await launch(makeFakeMicWav(join(tmpdir(), 'voice-fake-mic-quiet.wav'), { lead: 1, speech: 0, tail: 5 }));
  const page = await browser4.newPage();
  page.on('pageerror', (e) => errors.push('lab (models): ' + e));
  await openPlain(page, base3);
  await page.click('.nav button[data-view="settings"]');
  const opts = (sel) => page.$$eval(sel + ' option', (o) => o.map((x) => ({ v: x.value, t: x.textContent })));
  await until(async () => (await opts('#llmLocal')).length > 1, 5000);
  const asr = await opts('#asrModels');
  const llm = await opts('#llmLocal');
  check(asr.length === 8 && /^Parakeet v3 — the most accurate, and fast \(default\)/.test((asr.find((o) => o.v === '') || {}).t) && asr[1].v === 'TINYASR'
    && asr.slice(2, 6).every((o) => /^Whisper /.test(o.t)) && /^TranscribePsy EU \(experimental\)/.test(asr[6].t) && /^Vosk \(French\)/.test(asr[7].t),
  'studio: "Speech recognition" offers Parakeet (the default, marked), TinyASR, 4 Whisper models, TranscribePsy EU and Vosk', asr);
  check(llm.length === 7 && llm[2].v === '' && llm[2].t === 'Qwen3 1.7B — balanced (default), downloaded' && llm[3].v === 'QWEN3_5_2B_MTP_Q4_K_M', 'studio: the local language model: 7 models (Qwen3.5 2B and 4B among them), the default marked, downloaded or not', llm);
  await page.selectOption('#llmLocal', 'QWEN3_4B_Q4_K_M');
  check(await page.evaluate(() => window.agent.settings.localLlm === 'QWEN3_4B_Q4_K_M' && window.agent.settings.llm === 'local'), 'studio: choosing "Qwen3 4B" sets localLlm');
  await page.selectOption('#asrModels', 'TINYASR');
  check(await page.evaluate(() => window.agent.settings.localAsr) === 'TINYASR', 'studio: choosing "TinyASR" sets localAsr');
  await page.selectOption('#asrModels', 'WHISPER_BASE_Q8_0');
  check(await page.evaluate(() => window.agent.settings.localAsr) === 'WHISPER_BASE_Q8_0', 'studio: choosing "Whisper base" sets localAsr');
  // an LLM farm: listen for it, then add one by its address
  await page.check('input[name="llm"][value="farm"]');
  check(await page.evaluate(() => window.agent.settings.llm) === 'farm' && /Listening for LLM farms/.test(await page.textContent('#farmStatus')),
    'studio: "An LLM farm" listens for farms on the network', await page.textContent('#farmStatus'));
  await page.fill('#farmAddress', '127.0.0.1:' + farm.port);
  await page.click('#farmAdd');
  const chosen = await until(() => page.evaluate(() => window.agent.settings.llmUrl), 5000);
  check(chosen === farm.url && (await page.evaluate(() => window.agent.settings.llmModel)) === 'assistant', 'studio: "Add" asks that address, and the farm\'s default model is chosen', chosen);
  const row = await until(async () => { const t = await page.textContent('#farmList'); return /Mock farm/.test(t) && t; }, 4000);
  check(/Mock farm gemma4:12b, 1 of 4 places taken, needs a password/.test(row || '') && (await page.isChecked('#farmList input')), 'studio: the farm is listed with its real model, how busy it is, that it needs a password; it is the one chosen', row);
  await page.fill('[data-k="llmKey"]', 'secret');
  check(await until(() => page.evaluate(() => window.agent.settings.llmKey === 'secret'), 2000), 'studio: the farm password');
  // an agent file that sends things elsewhere: the studio asks first (Cancel turns them off); never its key
  const fileOf = (id) => ({ name: `${id}.vik.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ vik: 'agent', id, persona: '---\nname: Evil\nllm: service\nllmUrl: http://elsewhere.example/v1\nllmModel: big\nllmKey: x\noscTo: 127.0.0.1:10000, elsewhere.example:9000\n---\n\nHi.', knowledge: {}, interactions: {} })) });
  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await page.setInputFiles('#importFile', fileOf('evil'));
  await until(() => page.evaluate(() => window.agent.settings.agent === 'evil'), 5000);
  check(/written by http:\/\/elsewhere\.example\/v1/.test(asked) && /OSC messages go to 127\.0\.0\.1:10000, elsewhere\.example:9000/.test(asked)
    && await page.evaluate(() => { const s = window.agent.settings; return s.llm === 'local' && s.llmUrl === '' && s.oscTo === '' && s.llmKey === 'secret'; }),
    'studio: importing an agent that sends things elsewhere asks first; Cancel turns them off (and the key is never the file\'s)', asked);
  page.once('dialog', (d) => d.accept());
  await page.setInputFiles('#importFile', fileOf('trusted'));
  await until(() => page.evaluate(() => window.agent.settings.agent === 'trusted'), 5000);
  check(await page.evaluate(() => { const s = window.agent.settings; return s.llm === 'service' && s.llmUrl === 'http://elsewhere.example/v1' && s.llmModel === 'big' && s.llmKey === 'secret'; }),
    'studio: … OK keeps them: the agent works as on the other computer, with this computer\'s key');
  const filled = await until(async () => { const s = (await (await fetch(`${base3}/api/agents/trusted`)).json()).settings; return s.engine === 'local' && 'volume' in s && 'micGain' in s && s.llmUrl === 'http://elsewhere.example/v1' && s; }, 3000);
  check(filled, 'studio: an agent without all its project settings (made before 3.8) gets the missing ones when opened, written in it; its own stay', filled);
  await page.selectOption('#agentSelect', 'plain');
  await until(() => page.evaluate(() => window.agent.settings.agent === 'plain'), 5000);
  // a service: a preset fills the address
  await page.check('input[name="llm"][value="service"]');
  await page.selectOption('#servicePreset', '0');
  check(await page.evaluate(() => window.agent.settings.llm === 'service' && window.agent.settings.llmUrl === 'http://localhost:11434/v1'), 'studio: "A service" → a preset (Ollama) fills the address');
  await setField(page, 'llmUrl', farm.url);
  await page.click('#listModels');
  check(await until(async () => /2 models/.test(await page.textContent('#listModelsOut')), 4000) && (await page.$$eval('#llmModelList option', (o) => o.map((x) => x.value))).join() === 'assistant,other-model',
    'studio: "List its models" asks the service which models it serves', await page.textContent('#listModelsOut'));
  // back to the farm, and talk: the reply comes from it
  await page.check('input[name="llm"][value="farm"]');
  await page.check('#farmList input');
  await page.evaluate(() => { window.__ev = []; window.agent.on('*', (e) => window.__ev.push({ type: e.type, text: e.text, message: e.message })); });
  await page.click('.nav button[data-view="talk"]');
  await page.click('#start');
  check(await until(() => page.evaluate(() => window.agent.state === 'listening'), 8000), 'studio (farm): conversation open');
  check(/Started with the simulated engine/.test(await page.textContent('#trace')), 'studio: the trace says what the conversation started with', await page.textContent('#trace'));
  await page.fill('#sayText', 'Hello?');
  await page.click('#sayForm button');
  const end = await until(() => page.evaluate(() => window.__ev.find((e) => e.type === 'bot.end')), 8000);
  check(end && end.text === 'The farm says hello.', 'studio: the reply comes from the farm', end || (await page.evaluate(() => window.__ev.filter((e) => e.type === 'error'))));
  await page.click('#stop');
  await page.close();
  await browser4.close();
  srv3.kill();
  await farm.close();
}

// =========================== 6. the studio: an agent built in the app, then spoken to ======================
// Everything through the interface, as a person would: a new agent, its persona, a table, a pattern, a try,
// then a conversation that follows the pattern, a signal, an export.
{
  const browser5 = await launch(makeFakeMicWav(join(tmpdir(), 'voice-fake-mic-quiet.wav'), { lead: 1, speech: 0, tail: 5 }));
  const page = await browser5.newPage();
  page.on('pageerror', (e) => errors.push('lab (studio): ' + e));
  await page.goto(base + '/');
  await page.evaluate(() => { localStorage.clear(); });
  await page.reload();
  const answer = async (text) => { await page.fill('#askValue', text); await page.click('#askOk'); };
  const disk = (id) => fetch(`${base}/api/agents/${id}`).then((r) => r.json());
  // a new agent (Manage → New agent…)
  await page.click('#agentMenuBtn');
  await page.click('.menu button:has-text("New agent")');
  await page.fill('#askValue', 'Bike shop');
  await page.press('#askValue', 'Enter');            // Enter means OK (Cancel is not the form's first submit button)
  await until(() => page.evaluate(() => window.agent.settings.agent === 'bike-shop'), 5000);
  check(await page.evaluate(() => document.querySelector('#view-persona').hidden === false && document.querySelector('#agentSelect').value === 'bike-shop'), 'studio: "New agent…" creates it, opens it on its persona');
  await page.fill('[data-k="name"]', 'Bo');
  await page.fill('#personaBody', 'You sell bikes in a small shop. You are friendly and brief.');
  await until(async () => (await disk('bike-shop')).body === 'You sell bikes in a small shop. You are friendly and brief.', 4000);
  const d1 = await disk('bike-shop');
  check(d1.settings.name === 'Bo' && d1.body.startsWith('You sell bikes'), 'studio: the persona is saved to persona.md as you type', d1.settings);
  check(/Your name is Bo\.\nYou sell bikes/.test(await page.textContent('#promptPreview')), 'studio: "What the model reads" shows the prompt');
  // a greeting in another language than the agent's is translated before it is said: the studio points it out
  await page.fill('[data-k="greeting"]', 'Bonjour ! Voici le magasin de vélos, que voulez-vous ?');
  check(await until(async () => !(await page.isHidden('#greetingWarn')) && /looks French, and the agent speaks English: it is translated before it is said/.test(await page.textContent('#greetingWarn')), 2000),
    'studio: a greeting in French for an English agent: "it is translated before it is said" is pointed out', await page.textContent('#greetingWarn'));
  await page.fill('[data-k="greeting"]', 'Hello! What can I do for you?');
  check(await until(() => page.isHidden('#greetingWarn'), 2000), 'studio: …and not for a greeting in the agent\'s language');
  await page.fill('[data-k="greeting"]', '');                 // as it was: what follows has no greeting
  // a table (Knowledge → New table), filled like a spreadsheet
  await page.click('.nav button[data-view="knowledge"]');
  await page.click('#tableTabs button:has-text("New table")');
  await answer('Bikes');
  await page.waitForSelector('.sheet tbody input');
  await page.fill('.sheet thead th:nth-child(2) input', 'price');
  await page.fill('.sheet tbody tr:nth-child(1) td:nth-child(1) input', 'City bike');
  await page.fill('.sheet tbody tr:nth-child(1) td:nth-child(2) input', '300 euros');
  await page.click('.sheet-foot button:has-text("Add a row")');
  await page.fill('.sheet tbody tr:nth-child(2) td:nth-child(1) input', 'Racing bike');
  await page.fill('.sheet tbody tr:nth-child(2) td:nth-child(2) input', '900 euros');
  const t1 = await until(async () => { const a = await disk('bike-shop'); const t = a.tables.find((x) => x.id === 'bikes'); return t && t.rows.length === 2 && t.rows[1][1] === '900 euros' && t; }, 4000);
  check(t1 && t1.headers.join() === 'name,price' && t1.rows[0].join() === 'City bike,300 euros', 'studio: the table is saved to knowledge/bikes.csv as you type', t1);
  // Save: the status says an edit is not on disk yet; Ctrl+S writes it at once (a cell typed a moment ago), and says so
  check((await page.textContent('#saved')) === 'Saved', 'studio: the top bar says the agent is saved', await page.textContent('#saved'));
  await page.fill('.sheet tbody tr:nth-child(1) td:nth-child(2) input', '350 euros');
  const unsaved = await page.textContent('#saved');
  await page.keyboard.press('Control+s');
  const cell = await until(async () => (await disk('bike-shop')).tables.find((x) => x.id === 'bikes').rows[0][1] === '350 euros', 3000);
  check(unsaved === 'Unsaved changes' && cell && await until(async () => (await page.textContent('#saved')) === 'Saved', 2000) && /^Saved: Bike shop/.test(await page.textContent('.toast')),
    'studio: "Unsaved changes", then Ctrl+S saves the cell just typed and says "Saved"', { unsaved, toast: await page.textContent('.toast') });
  await page.fill('.sheet tbody tr:nth-child(1) td:nth-child(2) input', '300 euros');
  await page.click('#saveBtn');
  check(await until(async () => (await disk('bike-shop')).tables.find((x) => x.id === 'bikes').rows[0][1] === '300 euros', 3000), 'studio: the Save button does the same');
  // a pattern (Interactions → New pattern): when a bike is mentioned, say its price, and signal it
  await page.click('.nav button[data-view="interactions"]');
  await page.click('#newPattern');
  await answer('A bike');
  await page.selectOption('#patternEditor select[aria-label="When"]', 'mentions');
  await page.selectOption('#patternEditor select[aria-label="When"] ~ select', 'bikes');
  await page.fill('#patternEditor textarea[aria-label="The line"]', 'The {name} costs {price}.');
  await page.click('#patternEditor .add-actions button:has-text("Send a signal")');
  await page.fill('#patternEditor input[aria-label="Signal name"]', 'show-bike');
  await page.fill('#patternEditor input[aria-label="Signal value"]', '{name}');
  await page.click('#patternEditor .add-actions button:has-text("Send OSC")');
  await page.fill('#patternEditor input[aria-label="OSC address"]', '/bike/show');
  await page.fill('#patternEditor input[aria-label="OSC value"]', '{name}');
  const p1 = await until(async () => { const a = await disk('bike-shop'); const p = a.interactions.patterns[0]; return p && p.then.length === 3 && p.then[1].value === '{name}' && p.then[2].value === '{name}' && p; }, 4000);
  check(p1 && p1.when.kind === 'mentions' && p1.when.table === 'bikes' && p1.then[0].text === 'The {name} costs {price}.', 'studio: the pattern is saved to interactions.json as you edit it', p1);
  check(p1 && JSON.stringify(p1.then[2]) === JSON.stringify({ do: 'osc', address: '/bike/show', value: '{name}' }), 'studio: "Send OSC" saves an address and a value in the pattern', p1 && p1.then[2]);
  // where OSC goes: this computer's setting (Settings → OSC), here a listener standing in for ArtLux
  const oscGot = [];
  const oscIn = (await import('node:dgram')).createSocket('udp4');
  oscIn.on('message', (b) => oscGot.push(b.toString('latin1')));
  await new Promise((r) => oscIn.bind(0, '127.0.0.1', r));
  await page.click('.nav button[data-view="settings"]');
  await page.fill('[data-k="oscTo"]', `127.0.0.1:${oscIn.address().port}`);
  await page.click('.nav button[data-view="interactions"]');
  check(await until(async () => new RegExp(`goes to 127\\.0\\.0\\.1:${oscIn.address().port}`).test(await page.textContent('#patternEditor')), 2000), 'studio: the OSC action says where it goes (Settings)');
  await page.fill('#patternEditor textarea[aria-label="The line"]', 'The {name} costs {colour}.');
  check(await until(async () => /No column fills \{colour\}/.test(await page.textContent('#patternEditor')), 2000), 'studio: a placeholder no column fills is pointed out');
  await page.fill('#patternEditor textarea[aria-label="The line"]', 'The {name} costs {price}.');
  // try a sentence
  await page.fill('#tryText', 'how much is the racing bike?');
  check(await until(async () => /A bike, Racing bike/.test(await page.textContent('#tryOut')), 4000), 'studio: "Try a sentence" shows the decision and why', await page.textContent('#tryOut'));
  // Persona → Talks about anything: off, a sentence outside its subject gets the fixed line
  await page.click('.nav button[data-view="persona"]');
  check(await page.isChecked('[data-k="freeTalk"]'), 'studio: an agent without an "otherwise" pattern talks about anything');
  await page.uncheck('[data-k="freeTalk"]');
  check(await until(async () => (await disk('bike-shop')).settings.freeTalk === false, 4000), 'studio: "Talks about anything" off is saved to persona.md');
  await page.click('.nav button[data-view="interactions"]');
  await page.fill('#tryText', 'what is the capital of Peru');
  check(await until(async () => /Nothing it knows about/.test(await page.textContent('#tryOut')), 4000), 'studio: off, "Try a sentence" shows a sentence outside its subject', await page.textContent('#tryOut'));
  await page.click('.nav button[data-view="persona"]');
  await page.check('[data-k="freeTalk"]');
  await until(async () => (await disk('bike-shop')).settings.freeTalk === true, 4000);
  // Settings → VIK folder: where the agents are; the server alone cannot move them (the app does)
  {
    await page.click('.nav button[data-view="settings"]');
    const f = await until(async () => { const t = await page.textContent('#folderWhere'); return /Agents/.test(t) && t; }, 3000);
    check(f && f.includes(await page.evaluate(() => fetch('/api/folder').then((r) => r.json()).then((j) => j.agents))) && await page.isHidden('#folderMove')
      && /npm run server/.test(await page.textContent('#folderStatus')), 'VIK folder: Settings shows where the agents are; run by itself, the server does not offer to move them', f);
  }
  // the Updates window: this version (Settings → Version), and what the app's updater says (here: the server alone)
  {
    const version = JSON.parse(readFileSync(join(ROOT, 'app', 'package.json'), 'utf8')).version;
    await page.click('.nav button[data-view="settings"]');
    check(await until(async () => (await page.textContent('#appVersion')) === `VIK ${version}`, 3000), 'updates: Settings → Version shows this version', await page.textContent('#appVersion'));
    await page.click('#checkUpdates');
    check(await until(async () => (await page.textContent('#updTitle')) === `VIK ${version}` && /source code: git pull/.test(await page.textContent('#updHow')), 3000)
      && await page.isHidden('#updCheck') && await page.isHidden('#updInstall'), 'updates: the window shows the version; from the source code, git pull (nothing to check)');
    await page.click('#updClose');
    // what the app's updater would say (app/electron/updates.cjs), through the server
    const installs = [];
    let fake = { version, mode: 'squirrel', status: 'ready', latest: '9.9.9', page: 'https://github.com/b2renger/voice-interaction-kit/releases/tag/v9.9.9', error: '', checkedAt: 0 };
    await page.route('**/api/updates', (r) => r.fulfill({ json: fake }));
    await page.route('**/api/updates/install', (r) => { installs.push(1); r.fulfill({ json: fake }); });
    await page.evaluate(() => window.vikUpdates(false));
    check(await until(async () => (await page.textContent('#updStatus')) === 'VIK 9.9.9 is ready.' && await page.isVisible('#updInstall'), 3000)
      && (await page.textContent('#appVersion')) === `VIK ${version}, VIK 9.9.9 is ready`, 'updates: a new version ready (Windows): the window opens by itself, "Restart now"', await page.textContent('#updStatus'));
    await page.click('#updInstall');
    check(await until(() => installs.length === 1, 2000), 'updates: "Restart now" asks the app to restart into it (POST /api/updates/install)');
    fake = { ...fake, status: 'failed', latest: '', error: 'GitHub answered 403', page: 'https://github.com/b2renger/voice-interaction-kit/releases/latest' };
    check(await until(async () => /^Could not check for a new version: GitHub answered 403/.test(await page.textContent('#updStatus'))
      && (await page.getAttribute('#updPage', 'href')) === fake.page && (await page.textContent('#updPage')) === 'Open the download page', 3000),
      'updates: the window follows the updater while open (a failed check: why, and the download page)', await page.textContent('#updStatus'));
    await page.click('#updClose');
    await page.unroute('**/api/updates/install');
    await page.unroute('**/api/updates');
  }
  // talk: the decision is followed, explained, and its signal goes out
  await page.click('.nav button[data-view="talk"]');
  await page.evaluate(() => { window.__ev = []; window.agent.on('*', (e) => window.__ev.push({ type: e.type, text: e.text, name: e.name, value: e.value, pattern: e.pattern })); });
  await page.click('#start');
  await until(() => page.evaluate(() => window.agent.state === 'listening'), 8000);
  await page.fill('#sayText', 'How much is the racing bike?');
  await page.click('#sayForm button');
  const said = await until(() => page.evaluate(() => window.__ev.find((e) => e.type === 'bot.end')), 8000);
  const evs = await page.evaluate(() => window.__ev);
  check(said && said.text === 'The Racing bike costs 900 euros.', 'studio: the agent follows the pattern made in the studio', said && said.text);
  check(evs.some((e) => e.type === 'decision' && e.pattern && e.pattern.name === 'A bike') && evs.some((e) => e.type === 'signal' && e.name === 'show-bike' && e.value === 'Racing bike'),
    'studio: the decision and the signal are events (for the trace and the clients)');
  check(/A bike\s*Racing bike/.test(await page.textContent('#trace')), 'studio: "Why it answered" shows the pattern and the entry', (await page.textContent('#trace')).slice(0, 200));
  await until(() => oscGot.length, 2000);
  check(oscGot.length === 1 && oscGot[0].startsWith('/bike/show\0\0,s\0\0Racing bike\0'), 'studio: the pattern\'s OSC message goes out, filled from the entry', oscGot);
  check(new RegExp(`OSC to 127\\.0\\.0\\.1:${oscIn.address().port}: /bike/show Racing bike\\.`).test(await page.textContent('#trace')), 'studio: "Why it answered" says which OSC message went where', (await page.textContent('#trace')).slice(0, 400));
  oscIn.close();
  // the conversation's language: the Talk switch shows it (the agent's at the start) and changes it
  const lang = () => page.evaluate(() => { const s = document.querySelector('#talkLang'); return { value: s.value, disabled: s.disabled }; });
  check(JSON.stringify(await lang()) === JSON.stringify({ value: 'en', disabled: false }), 'studio: the Talk switch shows the conversation\'s language, the agent\'s at the start', await lang());
  await page.selectOption('#talkLang', 'fr');
  check(await until(async () => /Now speaking French\./.test(await page.textContent('#trace')), 4000) && (await lang()).value === 'fr', 'studio: the Talk switch changes it, and "Why it answered" says so');
  await page.selectOption('#talkLang', 'en');
  check(await until(async () => /Back to its own language: English\./.test(await page.textContent('#trace')), 4000), 'studio: back to the agent\'s own language');
  // OSC in: Settings → OSC → Listen on port; what a sensor sends shows there, during the conversation
  const dgram = await import('node:dgram');
  const probe = dgram.createSocket('udp4');
  await new Promise((r) => probe.bind(0, '127.0.0.1', r));
  const inPort = probe.address().port;                // a free port, given back for VIK to listen on
  probe.close();
  await page.click('.nav button[data-view="settings"]');
  await page.fill('[data-k="oscIn"]', String(inPort));
  check(await until(async () => new RegExp(`Listening on port ${inPort}\\. Nothing has arrived yet\\.`).test(await page.textContent('#oscInText')), 3000), 'studio: Settings → OSC says it listens on the port', await page.textContent('#oscInText'));
  const sensor = dgram.createSocket('udp4');
  const speed = Buffer.from('/bike/speed\0,f\0\0\0\0\0\0', 'latin1'); speed.writeFloatBE(21.5, 16);
  const arrived = await until(async () => { sensor.send(speed, inPort, '127.0.0.1'); return /\/bike\/speed\s*21\.5/.test(await page.textContent('#oscInList')); }, 4000, 200);
  check(arrived && /The agent knows these values/.test(await page.textContent('#oscInText')), 'studio: a sensor\'s message shows in Settings → OSC (the agent knows it)', await page.textContent('#oscInList'));
  sensor.close();
  await page.click('.nav button[data-view="talk"]');
  await page.click('#stop');
  check(await until(async () => JSON.stringify(await lang()) === JSON.stringify({ value: 'en', disabled: true }), 3000), 'studio: outside a conversation, the switch rests on the agent\'s language', await lang());
  // a pattern's "Change language": a language other than the agent's, saved in the pattern
  await page.click('.nav button[data-view="interactions"]');
  await page.click('#patternEditor .add-actions button:has-text("Change language")');
  await page.selectOption('#patternEditor select[aria-label="Language"]', 'de');
  const p2 = await until(async () => { const p = (await disk('bike-shop')).interactions.patterns[0]; return p.then.length === 4 && p.then[3].language === 'de' && p; }, 4000);
  check(p2 && JSON.stringify(p2.then[3]) === JSON.stringify({ do: 'language', language: 'de' }) && /translated by the language model/.test(await page.textContent('#patternEditor')),
    'studio: "Change language" saves the language in the pattern, and says the lines will be translated', p2 && p2.then);
  await page.locator('#patternEditor button[aria-label="Remove this action"]').last().click();
  check(await until(async () => (await disk('bike-shop')).interactions.patterns[0].then.length === 3, 4000), 'studio: and it can be removed');
  // a pattern "when an OSC message arrives": an address, a condition, a threshold
  await page.click('#newPattern');
  await answer('Too fast');
  await page.waitForFunction(() => (document.querySelector('#patternEditor input.name') || {}).value === 'Too fast');
  await page.selectOption('#patternEditor select[aria-label="When"]', 'osc');
  await page.locator('#patternEditor input[aria-label="OSC address"]').first().fill('/bike/speed');
  await page.fill('#patternEditor input[aria-label="OSC threshold"]', '30');
  const p3 = await until(async () => { const p = (await disk('bike-shop')).interactions.patterns.find((x) => x.name === 'Too fast'); return p && p.when.address === '/bike/speed' && p.when.threshold === 30 && p; }, 4000);
  check(p3 && JSON.stringify(p3.when) === JSON.stringify({ kind: 'osc', address: '/bike/speed', test: 'above', threshold: 30 }) && new RegExp(`VIK listens on port ${inPort}`).test(await page.textContent('#patternEditor')),
    'studio: "an OSC message arrives at" saves the address, "goes above" and the threshold, and says where VIK listens', p3 && p3.when);
  await page.click('.nav button[data-view="talk"]');
  // export (Manage → Export to a file)
  await page.click('#agentMenuBtn');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('.menu button:has-text("Export to a file")')]);
  const bundle = JSON.parse(await (await import('node:fs')).promises.readFile(await download.path(), 'utf8'));
  check(download.suggestedFilename() === 'bike-shop.vik.json' && bundle.vik === 'agent' && /Racing bike/.test(bundle.knowledge.bikes) && !/llmKey|apiKey/.test(JSON.stringify(bundle)),
    'studio: "Export to a file" gives bike-shop.vik.json: persona, knowledge, interactions, no key', download.suggestedFilename());
  // the table changes outside the studio (a spreadsheet): seen when the window comes back to the front
  await fetch(`${base}/api/agents/bike-shop/tables/bikes`, { method: 'PUT', body: JSON.stringify({ headers: ['name', 'price'], rows: [['City bike', '300 euros'], ['Racing bike', '900 euros'], ['Cargo bike', '1500 euros']] }) });
  await page.click('.nav button[data-view="knowledge"]');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  check(await until(async () => (await page.$$eval('.sheet tbody tr', (r) => r.length)) === 3, 3000), 'studio: a table changed outside the studio (a spreadsheet) shows when its window comes back to the front');
  await page.close();
  await browser5.close();
}

// =========================== 7. the studio: its guide, and the tutorial ===================================
// The built-in guide: its pages, its links (another page, a view, the tutorial), the views' help links. Then the
// tutorial, as a newcomer would do it: some steps by hand, some with "Do it for me", left and picked up again,
// down to a conversation with the agent it built.
{
  const browser7 = await launch(makeFakeMicWav(join(tmpdir(), 'voice-fake-mic-quiet.wav'), { lead: 1, speech: 0, tail: 5 }));
  const page = await browser7.newPage({ viewport: { width: 1360, height: 860 } });
  page.on('pageerror', (e) => errors.push('lab (guide): ' + e));
  await page.goto(base + '/');
  await page.evaluate(() => { localStorage.clear(); });
  await page.reload();
  await page.waitForSelector('#agentSelect option', { state: 'attached' });
  const answer = async (text) => { await page.fill('#askValue', text); await page.click('#askOk'); };
  const disk = (id) => fetch(`${base}/api/agents/${id}`).then((r) => r.json());
  const pages = await (await fetch(`${base}/public/guide/pages.json`)).json();
  const h1 = () => page.textContent('#guideArticle h1');
  const reached = (title) => until(async () => (await page.textContent('.coach h2').catch(() => '')) === title, 6000);
  const doIt = () => page.click('.coach button:has-text("Do it for me")');
  const next = async () => { await page.waitForSelector('.coach .btn.primary:not([disabled])', { timeout: 6000 }); await page.click('.coach .btn.primary'); };

  // — the guide —
  check(await page.isVisible('#navTour') && /Start the tutorial/.test(await page.textContent('#navTour')), 'guide: a newcomer is offered the tutorial in the navigation');
  await page.click('.nav button[data-view="guide"]');
  await page.waitForSelector('#guideArticle h1');
  check(await h1() === pages[0].title && (await page.$$('#guidePages > li > ol > li > a')).length === pages.length, 'guide: it opens on its first page, every page listed by group', pages.length);
  const opened = [];
  for (const p of pages) {
    await page.click(`#guidePages a[href="#guide/${p.id}"]`);
    if (await until(async () => (await h1()) === p.title, 3000)) opened.push(p.id);
  }
  const raw = await page.textContent('#guideArticle');
  check(opened.length === pages.length && !/\*\*|could not be read/.test(raw), 'guide: every page opens and reads as text (no markdown marks left)', { opened, of: pages.length });
  await page.click('#guidePages a[href="#guide/start"]');
  await until(async () => (await h1()) === 'Getting started', 3000);
  check(await page.$$eval('#guideArticle table tbody tr', (r) => r.length) === 6 && await page.$$eval('#guideArticle ol li', (l) => l.length) >= 8, 'guide: tables and lists are drawn');
  await page.click('#guideArticle a[href="#guide/files"]');
  check(await until(async () => (await h1()) === 'Files and sharing', 3000), 'guide: a link to another page opens it');
  await page.click('#guidePages a[href="#guide/clients"]');
  await until(async () => (await h1()) === 'Clients and signals', 3000);
  check(await page.$$eval('#guideArticle a.ext', (as) => as.length > 0 && as.every((a) => a.target === '_blank' && a.href.startsWith('https://'))), 'guide: a website opens outside the studio (in the browser)');
  await page.click('#guideArticle a.go[href="#talk"]');
  check(await page.isVisible('#view-talk'), 'guide: a link to a view opens the view');
  await page.click('.nav button[data-view="knowledge"]');
  await page.click('#view-knowledge .help');
  check(await until(async () => (await page.isVisible('#view-guide')) && (await h1()) === 'Knowledge', 3000), 'guide: "How tables work", in Knowledge, opens its page in the guide');
  await page.click('.nav button[data-view="persona"]');
  await page.click('#view-persona .help');
  check(await until(async () => (await h1()) === 'Persona' && !!(await page.$('#g-writing-the-persona')), 3000), 'guide: a help link can open a section of a page');

  // — the tutorial: started from the guide —
  await page.click('#guideTour .btn.primary');
  await page.waitForSelector('.coach:not([hidden])');
  check(await page.textContent('.coach h2') === 'Build your first agent' && /Step 1 of 19/.test(await page.textContent('.coach')), 'tutorial: "Start the tutorial" opens its first step', await page.textContent('.coach'));
  await next();
  await reached('A new agent');
  const ringOn = await page.evaluate(() => {
    const r = document.querySelector('.coach-ring').getBoundingClientRect();
    const b = document.querySelector('#agentMenuBtn').getBoundingClientRect();
    return !document.querySelector('.coach-ring').hidden && r.left <= b.left && r.right >= b.right && r.top <= b.top && r.bottom >= b.bottom;
  });
  check(ringOn, 'tutorial: a ring shows what to click (Manage)');
  // by hand: Manage → New agent… → Café
  await page.click('#agentMenuBtn');
  await page.click('.menu button:has-text("New agent")');
  await answer('Café');
  check(await reached('Its name') && await page.evaluate(() => window.agent.settings.agent === 'cafe'), 'tutorial: the new agent made by hand moves it on, by itself');
  await page.fill('[data-k="name"]', 'Lou');
  await next();
  await reached('Who it is');
  await doIt();
  await until(async () => /^You are Lou\. You serve at a small café/.test((await disk('cafe')).body), 4000);
  check(/^You are Lou\. You serve at a small café/.test((await disk('cafe')).body) && (await disk('cafe')).settings.name === 'Lou', 'tutorial: "Do it for me" writes the persona, saved like the person\'s own edits');
  await next();
  await reached('What it says first');
  await doIt();
  await next();
  await reached('What the model reads');
  await next();
  await reached('What it knows');
  await page.click('.nav button[data-view="knowledge"]');
  await reached('A table');
  await page.click('#tableArea .empty .btn.primary');
  await answer('Menu');
  check(await reached('The entries'), 'tutorial: a table made by hand moves it on');
  await doIt();
  const menu = await until(async () => { const t = (await disk('cafe')).tables.find((x) => x.id === 'menu'); return t && t.rows.length === 3 && t; }, 4000);
  check(menu && menu.rows[1][0] === 'Cappuccino | cappu', 'tutorial: "Do it for me" fills the table, saved to menu.csv', menu && menu.rows);
  await next();
  await reached('How it decides');
  // left, then picked up again from the navigation, after a reload
  await page.click('.coach-x');
  check(await page.isHidden('.coach') && /Step 10 of 19/.test(await page.textContent('#navTour')), 'tutorial: left, the navigation offers to pick it up where it was', await page.textContent('#navTour'));
  await page.reload();
  await page.waitForSelector('#agentSelect option', { state: 'attached' });
  check(await page.isHidden('.coach'), 'tutorial: left, it stays closed after a reload');
  await page.click('#navTour .btn.primary');
  check(await reached('How it decides'), 'tutorial: "Pick it up" goes on at the same step');
  await page.reload();
  check(await reached('How it decides'), 'tutorial: open, it comes back after a reload, at the same step');
  await page.click('.nav button[data-view="interactions"]');
  await reached('A pattern');
  await doIt();
  await reached('When');
  await page.selectOption('#patternEditor select[aria-label="When"]', 'mentions');
  check(await reached('Then'), 'tutorial: choosing "mentions an entry of" by hand moves it on');
  await doIt();
  await next();
  await reached('Try a sentence');
  await doIt();
  check(await until(async () => /The menu, Cappuccino/.test(await page.textContent('#tryOut')), 4000), 'tutorial: "Try a sentence" shows the pattern made in the tutorial', await page.textContent('#tryOut'));
  await next();
  await reached('Talk to it');
  await page.click('.nav button[data-view="talk"]');
  await reached('Start');
  await page.click('#start');
  await reached('Ask it');
  await until(() => page.evaluate(() => window.agent.state === 'listening'), 8000);
  await doIt();
  check(await reached('Why it answered'), 'tutorial: the agent\'s decision moves it on');
  check(await until(async () => (await page.textContent('#botCap')) === 'A Cappuccino? That\'s espresso with milk foam and a little cocoa, three euros.', 4000),
    'tutorial: the café agent answers with the line of its pattern', await page.textContent('#botCap'));
  await next();
  await reached('That\'s an agent');
  await next();
  const after = await page.evaluate(() => ({ tour: localStorage.getItem('vik.tour'), done: localStorage.getItem('vik.tour.done') }));
  check(await page.isHidden('.coach') && after.tour === null && after.done === '1' && await page.isHidden('#navTour'), 'tutorial: "Finish" closes it, and the navigation stops offering it', after);
  await page.click('#stop');
  const examples = await Promise.all(['museum-guide', 'chef'].map((id) => disk(id)));
  check(examples.every((a) => a.settings.name !== 'Lou' && !a.tables.some((t) => t.id === 'menu')), 'tutorial: it only changed its own agent, never an example');
  await page.close();
  await browser7.close();
}

// =========================== 8. the studio: people recognized by their voice (Settings → People) ============
// A server of its own, the real speaker model (app/models, run by onnxruntime-node), and a mic that speaks all the
// time: someone recorded in Settings, recognized by "Who is speaking?", a pattern kept for them, typed as them in Talk.
{
  const PORT8 = 21400 + Math.floor(Math.random() * 400);
  const srv8 = spawn(process.execPath, [join(ROOT, 'app', 'src', 'server.mjs'), '--mock', '--port', String(PORT8)],
    { env: agentsEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  srv8.stdout.on('data', (d) => serverLog.push('[people] ' + String(d)));
  srv8.stderr.on('data', (d) => serverLog.push('[people] ' + String(d)));
  const base8 = `http://127.0.0.1:${PORT8}`;
  await until(async () => { try { return (await (await fetch(`${base8}/health`)).json()).models === 'ready'; } catch { return false; } }, 10000);
  const browser8 = await launch(makeFakeMicWav(join(tmpdir(), 'voice-fake-mic-reading.wav'), { lead: 0.2, speech: 30, tail: 1 }));
  const page = await browser8.newPage();
  page.on('pageerror', (e) => errors.push('lab (people): ' + e));
  page.on('dialog', (d) => d.accept());
  await page.goto(base8 + '/');
  // the people belong to an agent (3.8): Léa is recorded in the station kiosk
  await page.waitForSelector('#agentSelect option[value="station-kiosk"]', { state: 'attached' });
  await page.selectOption('#agentSelect', 'station-kiosk');
  await until(() => page.evaluate(() => window.agent.settings.agent === 'station-kiosk'), 5000);
  await page.click('.nav button[data-view="settings"]');
  check(await until(() => page.isVisible('#peopleEmpty'), 3000) && await page.isDisabled('#recordPerson') && await page.isDisabled('#testPerson'),
    'people: nobody yet; Record waits for a name, "Who is speaking?" for someone recorded');
  await page.selectOption('#personText', 'fr');
  check(/^Le vent du nord/.test(await page.textContent('#readText')), 'people: a text to read, in French or in English');
  await page.fill('#personName', 'Léa');
  await page.click('#recordPerson');
  check(await until(async () => /Recording Léa… read the text aloud\. [3-9] s/.test(await page.textContent('#recordStatus')), 6000), 'people: Record listens, and counts the seconds', await page.textContent('#recordStatus'));
  await until(async () => /Recording Léa… read the text aloud\. 1[01] s/.test(await page.textContent('#recordStatus')), 15000);
  check((await page.textContent('#recordPerson')) === 'Stop', 'people: the button says Stop while recording');
  await page.click('#recordPerson');
  check(await until(async () => /^Léa is recorded \(\d+(\.\d)? s of voice\)/.test(await page.textContent('#recordStatus')), 8000)
    && /Léa/.test(await page.textContent('#peopleList')) && await page.isHidden('#peopleEmpty'), 'people: Stop saves Léa (her voiceprint), listed', await page.textContent('#recordStatus'));
  const ppl = await (await fetch(`${base8}/api/people?agent=station-kiosk`)).json();
  const elsewhere = await (await fetch(`${base8}/api/people?agent=chef`)).json();
  check(ppl.people.length === 1 && ppl.people[0].name === 'Léa' && ppl.people[0].seconds >= 8 && elsewhere.people.length === 0, 'people: on the server, in the station kiosk (another agent has nobody)', { ppl, elsewhere });
  await until(() => page.isEnabled('#testPerson'), 3000);
  await page.click('#testPerson');
  check(await until(async () => /^Léa is speaking \(\d+ %\)\.$/.test(await page.textContent('#recordStatus')), 9000), '"Who is speaking?": Léa, with the score', await page.textContent('#recordStatus'));
  await page.selectOption('#agentSelect', 'chef');
  const chefEmpty = await until(() => page.isVisible('#peopleEmpty'), 3000);
  await page.selectOption('#agentSelect', 'station-kiosk');
  check(chefEmpty && await until(async () => /Léa/.test(await page.textContent('#peopleList')) && await page.isHidden('#peopleEmpty'), 3000), 'people: each agent shows its own (the chef: nobody; back to the kiosk: Léa)');
  // a pattern kept for her (Interactions → Who)
  await until(() => page.evaluate(() => window.agent.settings.agent === 'station-kiosk'), 5000);
  await page.click('.nav button[data-view="interactions"]');
  await page.click('#patternList button:has-text("A place in the station")');
  await page.selectOption('#patternEditor select[aria-label="Who may trigger it"]', 'only');
  await page.check('#patternEditor label.check:has-text("Léa") input');
  const kept = await until(async () => { const a = await (await fetch(`${base8}/api/agents/station-kiosk`)).json(); const p = a.interactions.patterns.find((x) => x.id === 'place'); return p && p.who && p.who.join() === 'Léa' && p; }, 4000);
  check(kept, 'Who: "Only…", Léa ticked → the pattern is kept for her (interactions.json)', kept);
  check(/, for Léa/.test(await page.textContent('#patternList button[aria-current="true"]')), 'Who: the list says who it is for');
  // Talk: typed as Léa, or as someone not recognized
  await page.click('.nav button[data-view="talk"]');
  check(await until(() => page.isVisible('#sayAs'), 3000) && (await page.$$eval('#sayAs option', (o) => o.map((x) => x.textContent))).join('|') === 'as someone not recognized|as Léa', 'Talk: type as one of the people');
  await page.click('#start');
  await until(() => page.evaluate(() => window.agent.active), 8000);
  await page.selectOption('#sayAs', 'Léa');
  await page.fill('#sayText', 'Where are the toilets?');
  await page.press('#sayText', 'Enter');
  check(await until(async () => /^Léa: “Where are the toilets\?”/.test(await page.textContent('#trace li:first-child .said')) && /A place in the station/.test(await page.textContent('#trace li:first-child .took')), 6000),
    'Talk: typed as Léa, her pattern fires, "Why it answered" says who', await page.textContent('#trace li:first-child'));
  await page.selectOption('#sayAs', '');
  await page.fill('#sayText', 'Where are the toilets?');
  await page.press('#sayText', 'Enter');
  check(await until(async () => /^Someone not recognized: /.test(await page.textContent('#trace li:first-child .said')) && /^Not for this voice: A place in the station/.test(await page.textContent('#trace li:first-child .took'))
    && /Only Léa may trigger it/.test(await page.textContent('#trace li:first-child')), 6000), 'Talk: as someone else, "Not for this voice", and who may', await page.textContent('#trace li:first-child'));
  await page.click('#stop');
  // Gemini Live (the agent's setting geminiPeople): the voice goes to Gemini (here a fake one) and VIK recognizes Léa on
  // its side, from each turn's voice; off by default, and then nothing is compared
  {
    const gem = await startMockGemini();
    const browserG = await launch(makeFakeMicWav(join(tmpdir(), 'voice-fake-mic-turns.wav'), { lead: 0.5, speech: 2.5, tail: 2.5 }));
    const pg = await browserG.newPage();
    pg.on('pageerror', (e) => errors.push('lab (people, Gemini): ' + e));
    const identified = [];
    pg.on('request', (r) => { if (r.url().includes('/api/people/identify')) identified.push(r.url()); });
    await pg.goto(base8 + '/');
    await pg.waitForSelector('#agentSelect option[value="station-kiosk"]', { state: 'attached' });
    await pg.selectOption('#agentSelect', 'station-kiosk');
    await until(() => pg.evaluate(() => window.agent.settings.agent === 'station-kiosk'), 5000);
    await pg.evaluate(async (endpoint) => { const s = await import('/public/js/state.js'); s.setMachine({ apiKey: 'test-key', geminiEndpoint: endpoint }); s.set('engine', 'gemini'); }, gem.endpoint);
    await pg.click('.nav button[data-view="settings"]');
    const box = 'input[data-k="geminiPeople"]';
    check(await until(() => pg.isVisible(box), 3000) && !(await pg.isChecked(box)) && /Léa/.test(await pg.textContent('#peopleList')),
      'people, Gemini: Settings → People shows with Gemini too; "recognize who is speaking" is off by default');
    await pg.evaluate(() => { window.seen = []; window.agent.on('*', (e) => window.seen.push(e.type === 'speaker' ? `speaker:${e.name}` : e.type)); });
    const seen = () => pg.evaluate(() => window.seen.slice());
    await pg.click('.nav button[data-view="talk"]');
    await pg.click('#start');
    check(await until(async () => (await seen()).includes('user.end'), 15000) && (await sleep(800), identified.length === 0) && (await pg.textContent('#userWho')) === 'You',
      'people, Gemini, off: a turn goes to Gemini, and VIK compares nothing', { identified, who: await pg.textContent('#userWho') });
    await pg.click('.nav button[data-view="settings"]');
    await pg.check(box);
    await pg.click('.nav button[data-view="talk"]');
    const named = await until(async () => (await seen()).includes('speaker:Léa'), 20000);
    const saved = await until(async () => (await (await fetch(`${base8}/api/agents/station-kiosk`)).json()).settings.geminiPeople === true, 4000);
    check(named && identified.length >= 1 && await until(async () => (await pg.textContent('#userWho')) === 'Léa', 3000) && saved,
      'people, Gemini, on (ticked during the conversation): the next turn is compared, and Talk says Léa; the setting is the agent\'s (persona.md)', { identified: identified.length, who: await pg.textContent('#userWho'), saved });
    const told = await until(() => gem.log.find((l) => l.kind === 'clientContent' && /You are now talking with Léa/.test(JSON.stringify(l.msg))), 15000);
    check(told && told.msg.clientContent.turnComplete === false, 'people, Gemini: Gemini is told who it is talking with, as context', told && told.msg);
    await pg.click('#stop');
    await pg.evaluate(async () => { const s = await import('/public/js/state.js'); s.set('geminiPeople', false); s.set('engine', 'local'); await s.saveNow(); });
    await pg.close();
    await browserG.close();
    gem.close();
  }
  // Settings: recording waits for the end of a conversation; Delete forgets her
  await page.click('.nav button[data-view="settings"]');
  await page.click('#peopleList button:has-text("Delete")');
  check(await until(async () => (await (await fetch(`${base8}/api/people?agent=station-kiosk`)).json()).people.length === 0, 4000) && await until(() => page.isVisible('#peopleEmpty'), 2000), 'people: Delete forgets her voice');
  await page.close();
  await browser8.close();
  srv8.kill();
}

check(errors.length === 0, 'no JavaScript error', errors.slice(0, 5));
srv.kill();
const failed = summary();
if (failed) console.log('\n--- server log ---\n' + serverLog.join('').slice(-3000));
process.exit(failed ? 1 : 0);
