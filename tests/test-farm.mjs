// LLM farms (LlmOnLan) against a fake farm (tests/mock-farm.mjs): found by their UDP beacon or by their address,
// the replies streamed from the farm, its refusals said in words, and a conversation of the simulated engine
// whose replies come from the farm.
//   node tests/test-farm.mjs
import dgram from 'node:dgram';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { ROOT, check, summary, sleep, until } from './helpers.mjs';
import { startMockFarm } from './mock-farm.mjs';

// a beacon port of our own (LlmOnLan's override), set before the module is imported
const BEACON_PORT = 42100 + Math.floor(Math.random() * 800);
process.env.LOL_FED_PORT = String(BEACON_PORT);
const src = (f) => pathToFileURL(join(ROOT, 'app', 'src', f)).href;
const { createFarmFinder } = await import(src('farm.mjs'));
const { remoteGenerate, remoteModels } = await import(src('llm.mjs'));

const farm = await startMockFarm({ key: 'secret' });
const rejects = async (p) => { try { await p; return null; } catch (e) { return e.message; } };

// — 1. the beacon —
{
  const logs = [];
  const finder = createFarmFinder((m) => logs.push(m));
  check(finder.list().length === 0, 'beacon: no farm before any beacon (the first list() starts listening)');
  await until(() => logs.some((l) => /listening for LLM farms/.test(l)), 3000);
  const udp = dgram.createSocket('udp4');
  const send = (o) => new Promise((r) => udp.send(Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)), BEACON_PORT, '127.0.0.1', r));
  await send('not json');
  await send({ name: 'no version field' });
  await send(farm.snapshot());
  const one = await until(() => finder.list().find((f) => f.id === 'mock-farm'), 3000);
  check(one && one.url === `${farm.url}` && one.name === 'Mock farm' && one.requiresKey && one.healthy && one.slots === 4 && one.clients === 1,
    'beacon: a farm is heard, its OpenAI address built from its endpoint and proxyPort', one);
  check(one && one.models.length === 1 && one.models[0].id === 'assistant' && one.models[0].underlying === 'gemma4:12b' && one.models[0].default,
    'beacon: its models (the served name, the real model behind it)', one && one.models);
  check(finder.list().length === 1, 'beacon: a packet that is not a farm snapshot is ignored', finder.list().map((f) => f.id));
  // another farm, sending from 127.0.0.1 but advertising its LAN address: the advertised one wins
  await send({ ...farm.snapshot(), id: 'far-farm', name: 'Far farm', endpoint: 'http://10.1.2.3:4000', proxyPort: 4000, requiresKey: false, capacity: { slots: 8, clients: 0, seatsUsed: 3 } });
  const far = await until(() => finder.list().find((f) => f.id === 'far-farm'), 3000);
  check(far && far.url === 'http://10.1.2.3:4000/v1' && !far.requiresKey, 'beacon: the address the farm advertises beats the packet\'s', far);
  check(far && far.slots === 8 && far.clients === 3, 'beacon: the places taken are the farm\'s seats in use (seatsUsed), not only the LlmOnLan apps connected', far);
  udp.close();
  finder.close();
}

// — 2. a farm by its address (another subnet: no beacon) —
{
  const finder = createFarmFinder();
  const id = await finder.add(`127.0.0.1:${farm.port}`);
  const f = finder.list().find((x) => x.id === id);
  check(id === 'mock-farm' && f && f.url === farm.url, 'address: "127.0.0.1:<port>" asks /lol/self and adds the farm', f);
  check(/No LLM farm answers at 127\.0\.0\.1:1 /.test(await rejects(finder.add('127.0.0.1:1')) || ''), 'address: nothing there → "No LLM farm answers at …"');
  check(/is not a computer's address/.test(await rejects(finder.add('rm -rf /')) || ''), 'address: not an address → said so, nothing asked');
  finder.close();
}

// — 3. the replies —
const ask = (o = {}, onDelta = () => {}) => remoteGenerate({
  remote: { kind: 'farm', url: farm.url, model: 'assistant', key: 'secret', ...o },
  system: 'You are Ada.', history: [{ role: 'user', content: 'Hello?' }], temperature: 0.7, maxTokens: 320, onDelta,
});
{
  const deltas = [];
  const r = await ask({}, (d) => deltas.push(d)).done;
  check(r.text === 'Hello from the farm.' && deltas.join('|') === 'Hello| from| the farm.' && r.firstTokenMs >= 0 && !r.cancelled, 'reply: streamed word by word (onDelta), with the first word\'s time', r);
  const q = farm.requests[farm.requests.length - 1];
  check(q.authorization === 'Bearer secret' && q.body.model === 'assistant' && q.body.stream === true && q.body.max_tokens === 320 && q.body.temperature === 0.7,
    'reply: the farm password as the key, the model, stream, max_tokens', { ...q.body, messages: undefined, authorization: q.authorization });
  check(q.body.messages[0].role === 'system' && q.body.messages[0].content === 'You are Ada.' && q.body.messages[1].content === 'Hello?', 'reply: the system prompt first, then the history', q.body.messages);
  check(/needs a password: type it in Settings → Language model/.test(await rejects(ask({ key: '' }).done) || ''), 'refusal: no password → "this LLM farm needs a password"');
  check(farm.requests[farm.requests.length - 1].authorization === 'Bearer sk-lol-lan', 'refusal: … (without a password, the key LlmOnLan\'s client sends)');
  check(/refused the password/.test(await rejects(ask({ key: 'wrong' }).done) || ''), 'refusal: a wrong password → "refused the password"');
  check(/does not serve the model "gone"/.test(await rejects(ask({ model: 'gone' }).done) || ''), 'refusal: a model it does not serve → "does not serve the model"');
  check(/no model is chosen/.test(await rejects(ask({ model: '' }).done) || ''), 'refusal: no model → said so, nothing sent');
  farm.state.full = true;
  check(/is full: all its places are taken \(one frees in about 2 min\)/.test(await rejects(ask().done) || ''), 'refusal: a full farm (429 lol_seats_full) → "is full", and when a place frees');
  farm.state.full = false;
  farm.state.starting = true;
  const starting = await rejects(ask().done) || '';
  check(starting === 'the LLM farm cannot answer right now. This farm\'s model is starting: about 2 minutes. Try again then.', 'refusal: a farm whose model is starting (503) → its own sentence, and when to try again', starting);
  farm.state.starting = false;
  check(/does not answer: is it on, and on this network\?/.test(await rejects(ask({ url: 'http://127.0.0.1:1/v1' }).done) || ''), 'refusal: a farm that is off → "does not answer"');
  // any OpenAI-compatible service (Ollama, OpenAI, Gemini…): the same client, its own words
  const svc = (o = {}) => remoteGenerate({ remote: { kind: 'service', url: farm.url, model: 'assistant', key: 'secret', ...o }, system: 'S', history: [], temperature: 0.7, maxTokens: 50, onDelta: () => {} });
  check((await svc().done).text === 'Hello from the farm.', 'service: a reply from an OpenAI-compatible address');
  check(new RegExp(`the language model service at 127\\.0\\.0\\.1:${farm.port} needs a key: type it in Settings → Language model`).test(await rejects(svc({ key: '' }).done) || ''), 'service: no key → "… needs a key", naming the service by its address');
  check(/refused the key/.test(await rejects(svc({ key: 'nope' }).done) || ''), 'service: a wrong key → "refused the key"');
  farm.state.full = true;
  check(/too many requests \(or the account has no credit left\)/.test(await rejects(svc().done) || ''), 'service: 429 → "too many requests (or no credit)", not the farm\'s "full"');
  farm.state.full = false;
  check(/no address is set/.test(await rejects(svc({ url: '' }).done) || '') && /does not answer: is the address right, and is it running\?/.test(await rejects(svc({ url: 'http://localhost:1/v1' }).done) || ''),
    'service: no address, or nothing there (on this computer: "is it running?")');
  const ids = await remoteModels({ url: farm.url, key: 'secret' });
  check(ids.join() === 'assistant,other-model', 'service: GET /models lists what it serves', ids);
  check(/key was refused/.test(await rejects(remoteModels({ url: farm.url, key: 'nope' })) || '') && /must start with http/.test(await rejects(remoteModels({ url: 'ftp://x' })) || ''), 'service: the list says when the key is refused, or the address is wrong');
  // Gemini as a service: its models think, and that counts in max_tokens (a reply came out cut, or empty): asked not to
  {
    const last = () => farm.requests[farm.requests.length - 1].body;
    await svc().done;
    const other = last();
    process.env.VIK_GEMINI_HOST = `127.0.0.1:${farm.port}`;       // this fake is Google's address, for these checks
    await svc().done;
    const g = last();
    check(!('reasoning_effort' in other) && g.reasoning_effort === 'none' && g.max_tokens === 50,
      'Gemini (service): asked not to think (reasoning_effort "none"); any other service gets no such parameter', { other: other.reasoning_effort, gemini: g.reasoning_effort });
    farm.state.mustThink = true;                                  // as gemini-3.8-flash: "Thinking level MINIMAL is not supported"
    let n = farm.requests.length;
    const r = await svc().done;
    const tried = farm.requests.slice(n).map((x) => [x.body.reasoning_effort, x.body.max_tokens]);
    check(r.text === 'Hello from the farm.' && tried.join(' ') === 'none,50 low,2098',
      'Gemini (service): a model that cannot stop thinking thinks as little as it can ("low"), with room for it, and the reply comes', tried);
    n = farm.requests.length;
    await svc().done;
    check(farm.requests.length === n + 1 && last().reasoning_effort === 'low', 'Gemini (service): … and that is remembered for its next replies (one request, not two)', farm.requests.slice(n).map((x) => x.body.reasoning_effort));
    farm.state.mustThink = false;
    delete process.env.VIK_GEMINI_HOST;
  }
  // thinking (Qwen3…): a farm's model is asked not to think, unless the agent lets it; a service never gets the keys
  await ask().done;
  const off = farm.requests[farm.requests.length - 1].body;
  await ask({ thinking: true }).done;
  const on = farm.requests[farm.requests.length - 1].body;
  await svc().done;
  const service = farm.requests[farm.requests.length - 1].body;
  check(JSON.stringify(off.chat_template_kwargs) === '{"enable_thinking":false}' && off.think === false && !('chat_template_kwargs' in on) && !('think' in on)
    && !('chat_template_kwargs' in service) && !('think' in service),
    'thinking: a farm is asked not to think (chat_template_kwargs for llama.cpp and vLLM, think for Ollama); thinking on: neither; a service: neither', { off: [off.chat_template_kwargs, off.think], on: [on.chat_template_kwargs, on.think], service: [service.chat_template_kwargs, service.think] });
  // a reasoning block written into the reply is never said (tags split across chunks), nor one never closed
  const sayOf = async (words) => { farm.state.reply = words; const ds = []; const r = await ask({}, (d) => ds.push(d)).done; farm.state.reply = null; return { text: r.text, said: ds.join('') }; };
  const split = await sayOf(['<th', 'ink>Let me', ' reason about it.</thi', 'nk>\n\nHello', ' there.']);
  const unclosed = await sayOf(['<think>I am still', ' reasoning when the tokens run out']);
  const talked = await sayOf(['The ', '<think>', ' tag opens a reasoning block.']);
  const notTag = await sayOf(['<', 'b>Bold', ' move.']);
  check(split.text === 'Hello there.' && split.said === 'Hello there.' && unclosed.text === '' && unclosed.said === ''
    && talked.text === 'The <think> tag opens a reasoning block.' && notTag.text === '<b>Bold move.',
    'thinking: a <think> block at the start of the reply is never said (even split across chunks), nor an unclosed one; a tag in the middle, or another one, is the model talking', { split, unclosed, talked, notTag });
  // cancelled while it writes (the person interrupts): no error, the words so far
  farm.state.wordMs = 400;
  const words = [];
  const g = ask({}, (d) => words.push(d));
  await until(() => words.length >= 1, 3000);
  g.cancel();
  const c = await g.done.catch((e) => ({ error: e.message }));
  check(c.cancelled === true && c.text === 'Hello' && !c.error, 'cancel: the reply stops, without an error', c);
  farm.state.wordMs = 20;
}

// — 4. the server: /farms, /models, and a conversation whose replies come from the farm —
{
  const { loadConfig } = await import(src('config.mjs'));
  const { startServer } = await import(src('app-server.mjs'));
  const config = loadConfig(join(tmpdir(), 'vik-no-config.json'));
  const logs = [];
  const srv = await startServer({ config, mock: true, port: 19700 + Math.floor(Math.random() * 90), log: (m) => logs.push(m) });
  await srv.ready;
  const base = `http://127.0.0.1:${srv.port}`;
  const models = await (await fetch(`${base}/models`)).json();
  check(models.llm.length === 7 && models.asr.length === 8 && models.llm.filter((m) => m.default).map((m) => m.src).join() === 'QWEN3_1_7B_INST_Q4'
    && models.asr.filter((m) => m.default).map((m) => m.src).join() === 'PARAKEET_TDT_0_6B_V3_Q8_0',
  'server: /models offers config.json\'s choices (7 language models, 8 speech recognitions), the defaults marked', models.asr.map((m) => m.src));
  const added = await (await fetch(`${base}/farms?add=${encodeURIComponent(`127.0.0.1:${farm.port}`)}`)).json();
  check(added.added === 'mock-farm' && added.farms.some((f) => f.id === 'mock-farm' && f.url === farm.url), 'server: /farms?add=<address> adds a farm', added);
  const bad = await (await fetch(`${base}/farms?add=127.0.0.1:1`)).json();
  check(/No LLM farm answers/.test(bad.error || '') && Array.isArray(bad.farms), 'server: … and says when nothing answers there', bad);
  const listed = await (await fetch(`${base}/api/llm/models`, { method: 'POST', body: JSON.stringify({ url: farm.url, key: 'secret' }) })).json();
  check(listed.models && listed.models.includes('assistant'), 'server: /api/llm/models lists a service\'s models (the key in the body, not the address)', listed);
  const cross = await fetch(`${base}/farms?add=10.0.0.1`, { headers: { 'sec-fetch-site': 'cross-site' } });
  check(cross.status === 403, 'server: another website cannot use /farms (no probing from a web page)', cross.status);

  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/voice`);
  const msgs = [];
  ws.onmessage = (e) => { if (typeof e.data === 'string') msgs.push(JSON.parse(e.data)); };
  await new Promise((r) => { ws.onopen = r; });
  const n0 = farm.requests.length;
  ws.send(JSON.stringify({ type: 'start', settings: { name: 'Ada', persona: 'A test.', llm: 'farm', llmUrl: farm.url, llmModel: 'assistant', llmKey: 'secret' } }));
  check(await until(() => msgs.some((m) => m.type === 'ready'), 5000), 'conversation: opens with an LLM farm chosen');
  ws.send(JSON.stringify({ type: 'text', text: 'Hello?' }));
  const done = await until(() => msgs.find((m) => m.type === 'bot.done'), 8000);
  check(done && done.text === 'Hello from the farm.', 'conversation: the reply comes from the farm (and is spoken by the local voice)', done || msgs.map((m) => m.type));
  check(farm.requests.length === n0 + 1 && /Ada/.test(farm.requests[n0].body.messages[0].content), 'conversation: the farm gets the persona\'s system prompt', farm.requests.length - n0);
  check(logs.some((l) => /conversation opened .*LLM farm http:\/\/127\.0\.0\.1/.test(l)), 'conversation: the log names the farm', logs.filter((l) => /opened/.test(l)));
  // the agent's setting llmThinking, changed during the conversation: the next reply follows it
  const doneCount = () => msgs.filter((m) => m.type === 'bot.done').length;
  const d0 = doneCount();
  ws.send(JSON.stringify({ type: 'settings', settings: { llmThinking: true } }));
  await sleep(100);
  ws.send(JSON.stringify({ type: 'text', text: 'Think about it?' }));
  await until(() => doneCount() > d0, 8000);
  const thinkOn = farm.requests[farm.requests.length - 1].body;
  const d1 = doneCount();
  ws.send(JSON.stringify({ type: 'settings', settings: { llmThinking: false } }));
  await sleep(100);
  ws.send(JSON.stringify({ type: 'text', text: 'And now?' }));
  await until(() => doneCount() > d1, 8000);
  const thinkOff = farm.requests[farm.requests.length - 1].body;
  check(farm.requests[n0].body.think === false && !('think' in thinkOn) && thinkOff.think === false && thinkOff.chat_template_kwargs.enable_thinking === false,
    'conversation: the farm is asked not to think by default; "Let the model think" on, the next reply may; off again, it may not', { first: farm.requests[n0].body.think, on: thinkOn.think, off: thinkOff.think });
  // the password changes: no reload, the next reply uses it (and the farm's refusal is said)
  ws.send(JSON.stringify({ type: 'settings', settings: { llmKey: 'wrong' } }));
  await sleep(100);
  ws.send(JSON.stringify({ type: 'text', text: 'Again?' }));
  const err = await until(() => msgs.find((m) => m.type === 'error' && m.code === 'llm'), 8000);
  check(err && /^Language model: the LLM farm refused the password/.test(err.message) && !err.fatal, 'conversation: a refusal is an error the window shows, not the end', err);
  // back to the local model: the simulated one answers again
  const before = msgs.filter((m) => m.type === 'bot.done').length;
  const asked = farm.requests.length;
  ws.send(JSON.stringify({ type: 'settings', settings: { llm: 'local' } }));
  await sleep(200);
  ws.send(JSON.stringify({ type: 'text', text: 'Hello again.' }));
  const local = await until(() => msgs.filter((m) => m.type === 'bot.done')[before], 8000);
  check(local && local.text && local.text !== 'Hello from the farm.' && farm.requests.length === asked, 'conversation: llm "local" → the local model answers again', local);
  ws.close();
  await srv.close();
}

await farm.close();
process.exit(summary() ? 1 : 0);
