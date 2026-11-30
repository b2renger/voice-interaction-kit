// Tests the skill that makes VIK agents with any AI assistant (app/skills/vik-agent): its checker
// (scripts/check-agent.mjs) and its example (references/example.vik.json) must agree with how VIK itself reads an
// agent file, so that the skill never drifts from the app.
//   - the example passes the checker, imports whole, and decides as it should;
//   - every example agent shipped with VIK passes the checker (no false error);
//   - the usual mistakes are caught, and VIK really does mishandle them.
// Temporary folders only: never the user's.
//   node tests/test-skill.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { inflateRawSync, crc32 } from 'node:zlib';
import { ROOT, check, skip, summary, until, loadPlaywright } from './helpers.mjs';
import { skillText, skillZip } from '../app/src/skill.mjs';
import { createAgentStore } from '../app/src/agent/agents.mjs';
import { createDecider } from '../app/src/agent/decide.mjs';
import { wordsMatcher } from '../app/src/agent/matcher.mjs';
import { entriesOf } from '../app/src/agent/knowledge.mjs';

const SKILL = join(ROOT, 'app', 'skills', 'vik-agent');
const tmp = mkdtempSync(join(tmpdir(), 'vik-skill-'));
const checker = (file) => {
  const r = spawnSync(process.execPath, [join(SKILL, 'scripts', 'check-agent.mjs'), file], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout };
};
const write = (name, bundle) => { const f = join(tmp, name); writeFileSync(f, typeof bundle === 'string' ? bundle : JSON.stringify(bundle)); return f; };
const newStore = () => createAgentStore({ dir: mkdtempSync(join(tmp, 'agents-')), examples: '' });

// — the example —
const examplePath = join(SKILL, 'references', 'example.vik.json');
const example = JSON.parse(readFileSync(examplePath, 'utf8'));
const ex = checker(examplePath);
check(ex.code === 0 && /0 error\(s\), 0 warning\(s\)/.test(ex.out), 'the skill\'s example passes its checker, with no warning', ex.out);
const store = newStore();
const id = store.importBundle(example);
const a = store.get(id);
const links = entriesOf(a).filter((e) => e.table === 'plants' && e.links.some((l) => l.table === 'zones')).length;
check(a.settings.name === 'Iris' && a.settings.freeTalk === false && a.tables.length === 2 && a.interactions.patterns.length === example.interactions.patterns.length && links === 5,
  'it imports whole into VIK: its settings, both tables, every pattern, each plant linked to its zone', { tables: a.tables.length, patterns: a.interactions.patterns.length, links });
const decider = createDecider({ store, matcher: () => wordsMatcher(), log: () => {} });
const got = [];
for (const [text, stage] of [['when do you open', 'welcome'], ['tell me about the lavender', 'welcome'], ['where is the greenhouse', 'welcome'], ['flowers please', 'walk'], ['what is the weather tomorrow', 'welcome']]) {
  const d = await decider.decide(id, text, { stage });
  got.push(`${d.pattern ? d.pattern.id : d.kind}${d.entry ? `:${d.entry.key}` : ''}`);
}
check(JSON.stringify(got) === JSON.stringify(['opening-hours', 'a-plant:Lavender', 'a-zone:Greenhouse', 'walk-chosen', 'off-topic']),
  'it decides as the skill says (a fact, a plant, a part of the garden, the walk in its stage, off topic)', got);

// — VIK's own example agents: no false error —
const own = createAgentStore({ dir: mkdtempSync(join(tmp, 'own-')), examples: join(ROOT, 'app', 'agents') });
const verdicts = own.list().map((x) => [x.id, checker(write(`${x.id}.vik.json`, own.exportBundle(x.id))).code]);
check(verdicts.length >= 4 && verdicts.every(([, c]) => c === 0), 'every example agent shipped with VIK passes the checker', verdicts);
check(checker(join(ROOT, 'examples', 'arduino-osc', 'room-climate.vik.json')).code === 0, 'so does the OSC example agent (examples/arduino-osc)');

// — the usual mistakes: caught, and VIK does mishandle them —
const broken = (patch) => {
  const b = structuredClone(example);
  patch(b);
  return b;
};
const caught = (name, b, pattern) => { const r = checker(write(name, b)); return r.code === 1 && pattern.test(r.out) ? true : r.out; };
const badKind = broken((b) => { b.interactions.patterns[2].when = { kind: 'mention', table: 'plants' }; });   // "mentions", mistyped
const s1 = newStore();
const p1 = s1.get(s1.importBundle(badKind)).interactions.patterns[2];
check(caught('kind.vik.json', badKind, /when\.kind must be one of/) === true && p1.when.kind === 'says' && p1.when.examples.length === 0,
  'an unknown "when" is an error, and VIK indeed reads it as a "says" pattern with no examples, that never fires', p1.when);
const badCsv = broken((b) => { b.knowledge.zones = 'name,what you find there,how to get there\nPond,water lilies, frogs and dragonflies,straight ahead\n'; });
const s2 = newStore();
const z = s2.get(s2.importBundle(badCsv)).tables.find((t) => t.id === 'zones');
check(caught('csv.vik.json', badCsv, /line 2 has 4 cells for 3 columns/) === true && z.headers.length === 4,
  'a cell with an unquoted comma is an error, and VIK indeed shifts the row into extra columns', z.headers);
check(caught('table.vik.json', broken((b) => { b.interactions.patterns[2].when.table = 'flowers'; }), /its table "flowers" is not in the knowledge/) === true,
  'a "mentions" pattern on a table that does not exist: an error');
check(caught('go.vik.json', broken((b) => { b.interactions.patterns[4].then[2].stage = 'stroll'; }), /go names no stage \("stroll"\)/) === true,
  'a "go" to a stage that does not exist: an error');
check(caught('persona.vik.json', broken((b) => { b.persona = 'You are Iris.'; }), /no settings block/) === true,
  'a persona without its settings block: an error');
check(caught('json.vik.json', '{"vik": "agent", "persona": "---\nname: Iris\n---"}', /not valid JSON/) === true,
  'a raw line break inside a JSON string: the file is not valid JSON');
const model = checker(write('model.vik.json', broken((b) => { b.persona = b.persona.replace('freeTalk: false\n', 'freeTalk: false\nllmUrl: http://10.0.0.5:4000/v1\n'); })));
check(model.code === 0 && /"llmUrl" is left to the person's VIK/.test(model.out), 'a model address in the persona: a warning (the agent must run on any model)', model.out);

// — what the studio gives to download (app/src/skill.mjs, Guide → "Draft with an AI assistant") —
const text = skillText(SKILL);
const block = /```json\n([\s\S]*?)\n```\s*$/.exec(text.slice(text.lastIndexOf('```json\n')));   // the last block: the example
check(text.startsWith('---\nname: vik-agent\n') && text.includes(readFileSync(join(SKILL, 'SKILL.md'), 'utf8').split('\n---\n')[1].trim().split('\n')[0])
  && text.includes('# The VIK agent file (.vik.json): the exact format') && block && JSON.stringify(JSON.parse(block[1])) === JSON.stringify(example),
  'vik-agent-skill.md: one file for a chat, the skill first (its settings block on top), then the format, then the example agent, whole', text.slice(0, 120));
/** The files of a zip: {name: content}, read back with its central directory (and each CRC checked). */
function unzip(buf) {
  const files = {};
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
    const n = buf.readUInt16LE(at + 28); const name = buf.toString('utf8', at + 46, at + 46 + n);
    const local = buf.readUInt32LE(at + 42); const size = buf.readUInt32LE(at + 20); const crc = buf.readUInt32LE(at + 16);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.readUInt16LE(at + 10) === 8 ? inflateRawSync(buf.subarray(start, start + size)) : buf.subarray(start, start + size);
    files[name] = crc32(data) === crc ? data : null;
    at += 46 + n + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return files;
}
const zipped = unzip(skillZip(SKILL));
const want = ['README.md', 'SKILL.md', 'references/example.vik.json', 'references/format.md', 'scripts/check-agent.mjs'];
check(JSON.stringify(Object.keys(zipped).sort()) === JSON.stringify(want.map((f) => `vik-agent/${f}`))
  && want.every((f) => zipped[`vik-agent/${f}`] && zipped[`vik-agent/${f}`].equals(readFileSync(join(SKILL, f)))),
  'vik-agent.zip: the skill\'s folder (vik-agent/…), every file intact, without its tests (evals/)', Object.keys(zipped));

// — in the studio: Manage → "Draft one with an AI assistant…" opens the Guide's page, whose buttons download both —
let playwright = null;
try { playwright = loadPlaywright(); } catch { /* not installed */ }
if (!playwright) skip('the studio: the Guide\'s page downloads the skill', 'Playwright not installed');
else {
  const port = 20700 + Math.floor(Math.random() * 200);
  const url = `http://127.0.0.1:${port}`;
  const cwd = mkdtempSync(join(tmp, 'server-'));
  writeFileSync(join(cwd, 'config.json'), JSON.stringify({ modelMirror: '' }));
  const server = spawn(process.execPath, [join(ROOT, 'app', 'src', 'server.mjs'), '--port', String(port), '--config', 'config.json', '--mock'],
    { env: { ...process.env, VIK_AGENTS: mkdtempSync(join(tmp, 'studio-')) }, cwd, stdio: 'ignore' });
  try {
    await until(async () => { try { return (await (await fetch(`${url}/health`)).json()).models === 'ready'; } catch { return false; } }, 15000);
    const none = await fetch(`${url}/skill/secrets.txt`);
    check(none.status === 404, 'the studio gives only the skill\'s files (/skill/<anything else>: 404)', none.status);
    const browser = await playwright.chromium.launch();
    const page = await browser.newPage({ acceptDownloads: true });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${url}/`);
    await page.waitForSelector('#agentMenuBtn');
    await page.click('#agentMenuBtn');
    await page.click('.menu button:has-text("Draft one with an AI assistant")');
    await page.waitForSelector('#view-guide:not([hidden]) h1:has-text("Draft with an AI assistant")');
    const links = await page.$$eval('#view-guide a.download', (as) => as.map((a) => ({ href: a.getAttribute('href'), download: a.getAttribute('download'), text: a.textContent })));
    check(JSON.stringify(links.map((l) => [l.href, l.download])) === JSON.stringify([['/skill/vik-agent-skill.md', 'vik-agent-skill.md'], ['/skill/vik-agent.zip', 'vik-agent.zip']]),
      'Manage → "Draft one with an AI assistant…" opens the Guide\'s page, with its two download buttons', links);
    const got = {};
    for (const name of ['vik-agent-skill.md', 'vik-agent.zip']) {
      const [d] = await Promise.all([page.waitForEvent('download'), page.click(`#view-guide a.download[download="${name}"]`)]);
      const file = join(tmp, `dl-${name}`);
      await d.saveAs(file);
      got[name] = { suggested: d.suggestedFilename(), data: readFileSync(file) };
    }
    const md = got['vik-agent-skill.md']; const zip = got['vik-agent.zip'];
    check(md.suggested === 'vik-agent-skill.md' && md.data.toString('utf8') === text && zip.suggested === 'vik-agent.zip' && Object.keys(unzip(zip.data)).length === want.length,
      'clicking them downloads vik-agent-skill.md (the one file for a chat) and vik-agent.zip (the folder)', { md: md.suggested, zip: zip.suggested, bytes: zip.data.length });
    check(!errors.length, '[studio] no page error', errors);
    await browser.close();
  } finally { server.kill(); }
}

process.exit(summary() ? 1 : 0);
