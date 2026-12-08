// Tests the hub through the real server (simulated engine), Node 22+ only, no browser:
// a fake lab window (the brain, /brain) publishes, two clients (/events) follow it and send commands.
//   node tests/test-hub.mjs
import { request } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, check, summary, until } from './helpers.mjs';

process.env.VIK_OSC_IN_HOST ||= '127.0.0.1';         // OSC in: this computer only (the tests)
const src = (f) => pathToFileURL(join(ROOT, 'app', 'src', f)).href;
const { startServer } = await import(src('app-server.mjs'));
const { loadConfig } = await import(src('config.mjs'));
const srv = await startServer({ config: loadConfig(join(ROOT, 'app', 'config.json')), mock: true, port: 19900 + Math.floor(Math.random() * 90), log: () => {} });

function open(path) {
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}${path}`);
  const msgs = [];
  ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
  const ready = new Promise((ok, fail) => { ws.onopen = () => ok(); ws.onerror = () => fail(new Error(`cannot open ${path}`)); });
  return { ws, msgs, ready, send: (m) => ws.send(JSON.stringify(m)), last: (type) => msgs.filter((m) => m.type === type).at(-1), count: (type) => msgs.filter((m) => m.type === type).length };
}
/** The HTTP status of a WebSocket upgrade from a given page (101 = accepted). */
function upgrade(path, origin) {
  return new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port: srv.port, path, headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', Origin: origin } });
    req.on('upgrade', (res, socket) => { socket.destroy(); resolve(101); });
    req.on('response', (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', () => resolve(0));
    req.end();
  });
}

const a = open('/events');
await a.ready;
await until(() => a.last('hello'), 2000);
check(a.last('hello') && a.last('hello').app === false && a.last('hello').state === 'idle', 'a client gets a snapshot at once ("hello"), with no lab window open', a.last('hello'));
a.send({ type: 'context', text: 'room 2' });
await until(() => a.last('error'), 2000);
check(a.last('error') && a.last('error').code === 'no-app', 'a command with no lab window open: error "no-app"', a.last('error'));

const brain = open('/brain');
await brain.ready;
await until(() => a.count('hello') >= 2, 2000);
check(a.last('hello').app === true, 'the lab window connects: the clients get a new hello (app: true)', a.last('hello'));
brain.send({ type: 'info', name: 'Ada', engine: 'gemini' });
brain.send({ type: 'event', event: { type: 'state', state: 'listening', prev: 'connecting', t: 5 } });
brain.send({ type: 'event', event: { type: 'ui.choices', state: 'listening', t: 6, question: 'Which room?', options: ['Room 1', 'Room 2'] } });
brain.send({ type: 'levels', user: 0.4, bot: 0 });
await until(() => a.last('levels'), 2000);
check(a.last('state') && a.last('state').state === 'listening' && a.last('state').prev === 'connecting', 'events reach the clients as they are (state)', a.last('state'));
check(a.last('ui.choices') && a.last('ui.choices').options.length === 2, '... choices too', a.last('ui.choices'));
check(a.last('levels') && a.last('levels').user === 0.4, 'the levels reach the clients', a.last('levels'));

const b = open('/events');
await b.ready;
await until(() => b.last('hello'), 2000);
const h = b.last('hello') || {};
check(h.app && h.name === 'Ada' && h.engine === 'gemini' && h.state === 'listening' && h.choices.join() === 'Room 1,Room 2' && h.question === 'Which room?' && h.levels.user === 0.4,
  'a client that arrives late gets the conversation as it is (name, engine, state, choices, levels)', h);

b.send({ type: 'context', text: 'the visitor is in room 2' });
b.send({ type: 'choose', option: 'Room 2' });
b.send({ type: 'signal', name: 'visitor-near', value: '1' });
b.send({ type: 'language', language: 'fr' });
await until(() => brain.count('command') >= 4, 2000);
const cmds = brain.msgs.filter((m) => m.type === 'command').map((m) => m.command);
check(cmds[0] && cmds[0].type === 'context' && cmds[0].text === 'the visitor is in room 2' && cmds[1] && cmds[1].type === 'choose' && cmds[1].option === 'Room 2',
  'the clients\' commands reach the lab window', cmds);
check(cmds[2] && cmds[2].type === 'signal' && cmds[2].name === 'visitor-near' && cmds[2].value === '1', 'a client\'s signal (a sensor, a button) reaches the lab window', cmds[2]);
check(cmds[3] && cmds[3].type === 'language' && cmds[3].language === 'fr', 'a client can change the conversation\'s language (a language button)', cmds[3]);

// the agent's decisions, stage and signals reach the clients; the stage is in the snapshot
brain.send({ type: 'event', event: { type: 'stage', stage: 'tour', from: 'welcome', state: 'speaking', t: 7 } });
brain.send({ type: 'event', event: { type: 'signal', name: 'show-artwork', value: 'Water Lilies', state: 'speaking', t: 8 } });
brain.send({ type: 'event', event: { type: 'language', language: 'fr', own: false, state: 'speaking', t: 9 } });
await until(() => b.last('signal'), 2000);
check(b.last('stage') && b.last('stage').stage === 'tour' && b.last('signal').value === 'Water Lilies', 'the agent\'s stage and signals reach the clients');
const late = open('/events');
await late.ready;
await until(() => late.last('hello'), 2000);
check(late.last('hello').stage === 'tour' && late.last('hello').language === 'fr', 'a client that arrives late knows the stage and the language', late.last('hello'));
late.ws.close();

b.send({ type: 'shutdown' });
b.send({ type: 'text', text: 42 });
b.send({ type: 'signal', value: 'no name' });
b.send({ type: 'language', language: 7 });
await until(() => b.count('error') >= 4, 2000);
check(b.msgs.filter((m) => m.code === 'bad-command').length === 4 && brain.count('command') === 4, 'unknown or malformed commands (a signal without a name) are refused and never forwarded', b.msgs.filter((m) => m.type === 'error'));

const brain2 = open('/brain');
await brain2.ready;
await until(() => brain.ws.readyState === WebSocket.CLOSED, 2000);
check(brain.ws.readyState === WebSocket.CLOSED, 'a second lab window replaces the first');
brain2.ws.close();
await until(() => a.last('hello').app === false, 2000);
check(a.last('hello').app === false && a.last('hello').state === 'idle', 'the lab window closes: the clients get a hello (app: false, idle)', a.last('hello'));

// who may connect
check(await upgrade('/events', 'https://editor.p5js.org') === 101, 'the p5.js web editor may connect to /events');
check(await upgrade('/events', 'https://preview.p5js.org') === 101, '... and its preview frame, where sketches run');
check(await upgrade('/events', 'https://cables.gl') === 101, '... and cables.gl');
check(await upgrade('/events', 'https://evil.example') === 403, 'an unknown website may not');
check(await upgrade('/brain', 'https://cables.gl') === 403, 'only the lab window page may be the brain, not another page');
check(await upgrade('/brain', `http://127.0.0.1:${srv.port}`) === 101, 'the lab window page may');
check(await upgrade('/voice', 'https://cables.gl') === 403, '/voice (the lab window\'s audio): not another page, which could take over the conversation');
check(await upgrade('/voice', `http://127.0.0.1:${srv.port}`) === 101, '/voice: the lab window page may');

// — OSC /vik/start and /vik/stop: the server listens on the agent's port (the studio says which), conversation or not —
{
  const { createOscIn, encodeOsc, oscArgs } = await import(src('osc.mjs'));
  const dgram = await import('node:dgram');
  const freePort = () => new Promise((r) => { const s = dgram.createSocket('udp4'); s.bind(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const tx = dgram.createSocket('udp4');
  const osc = (port, address, value) => new Promise((r) => tx.send(encodeOsc(address, oscArgs(value)), port, '127.0.0.1', r));
  const bindable = (port) => new Promise((r) => { const s = dgram.createSocket('udp4'); s.once('error', () => r(false)); s.bind(port, '127.0.0.1', () => s.close(() => r(true))); });

  // one socket per port, shared
  const shared = createOscIn();
  const p1 = await freePort();
  const got1 = []; const got2 = [];
  const s1 = shared.listen(p1, (m) => got1.push(m.address), () => {});
  const s2 = shared.listen(p1, (m) => got2.push(m.address), () => {});
  await new Promise((r) => setTimeout(r, 100));
  await osc(p1, '/x', '1');
  await until(() => got1.length && got2.length, 2000);
  s1.close();
  await osc(p1, '/y', '1');
  await until(() => got2.length === 2, 2000);
  const stillBusy = await bindable(p1);
  s2.close();
  await new Promise((r) => setTimeout(r, 100));
  check(got1.join() === '/x' && got2.join() === '/x,/y' && !stillBusy && await bindable(p1), 'OSC in: two listeners share one port; it is free again when the last one leaves', { got1, got2, stillBusy });
  const holder = dgram.createSocket('udp4');
  await new Promise((r) => holder.bind(0, '127.0.0.1', r));
  const held = await new Promise((r) => { shared.listen(holder.address().port, () => {}, (e) => r(e.code)); setTimeout(() => r('no error'), 1500); });
  holder.close();
  check(held === 'EADDRINUSE', 'OSC in: a port another program holds is said (EADDRINUSE)', held);

  // the studio says the agent's port: /vik/start and /vik/stop become its commands
  const brain3 = open('/brain');
  await brain3.ready;
  const port = await freePort();
  brain3.send({ type: 'info', name: 'Ada', engine: 'local', oscIn: String(port) });
  await new Promise((r) => setTimeout(r, 300));
  const commands = () => brain3.msgs.filter((m) => m.type === 'command').map((m) => m.command);
  await osc(port, '/vik/start', '');
  await until(() => commands().length >= 1, 2000);
  await osc(port, '/vik/start', '0');                         // a button released
  await osc(port, '/somewhere/else', '1');
  await osc(port, '/vik/stop', '1');
  await until(() => commands().length >= 2, 2000);
  await new Promise((r) => setTimeout(r, 200));
  check(JSON.stringify(commands()) === JSON.stringify([{ type: 'start', via: 'osc' }, { type: 'stop', via: 'osc' }]),
    'OSC: /vik/start and /vik/stop reach the studio as its Start and Stop (with the agent\'s port, no conversation needed); a 0, another address: nothing', commands());

  // a conversation listening on the same port: it gets the values, and /vik/stop still works
  const voice = open('/voice');
  await voice.ready;
  voice.send({ type: 'start', settings: { name: 'Ada', persona: 'A test.', oscIn: String(port), agent: '' } });
  await until(() => voice.last('ready'), 5000);
  await new Promise((r) => setTimeout(r, 200));
  await osc(port, '/arduino/temp', '21.5');
  const heard = await until(() => voice.msgs.find((m) => m.type === 'osc.in' && m.address === '/arduino/temp'), 3000);
  const n = commands().length;
  await osc(port, '/vik/stop', '');
  await until(() => commands().length > n, 2000);
  check(heard && !voice.msgs.some((m) => m.type === 'error' && m.code === 'osc') && commands().length === n + 1,
    'OSC: a conversation listens on the same port (no "port used"): it gets the values, and /vik/stop still reaches the studio', { heard, errors: voice.msgs.filter((m) => m.type === 'error') });
  voice.ws.close();
  await new Promise((r) => setTimeout(r, 200));

  // the agent stops listening (or the studio closes): the port is free
  brain3.send({ type: 'info', name: 'Ada', engine: 'local', oscIn: '' });
  await new Promise((r) => setTimeout(r, 200));
  check(await bindable(port), 'OSC: no port in the agent\'s settings: the server listens no more', port);
  brain3.ws.close();
  tx.close();
}

for (const c of [a, b]) c.ws.close();
await srv.close();
process.exit(summary() ? 1 : 0);
