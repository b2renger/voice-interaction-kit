// Tests the skill that makes VIK agents with any AI assistant (skills/vik-agent): its checker
// (scripts/check-agent.mjs) and its example (references/example.vik.json) must agree with how VIK itself reads an
// agent file, so that the skill never drifts from the app.
//   - the example passes the checker, imports whole, and decides as it should;
//   - every example agent shipped with VIK passes the checker (no false error);
//   - the usual mistakes are caught, and VIK really does mishandle them.
// Temporary folders only: never the user's.
//   node tests/test-skill.mjs
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ROOT, check, summary } from './helpers.mjs';
import { createAgentStore } from '../app/src/agent/agents.mjs';
import { createDecider } from '../app/src/agent/decide.mjs';
import { wordsMatcher } from '../app/src/agent/matcher.mjs';
import { entriesOf } from '../app/src/agent/knowledge.mjs';

const SKILL = join(ROOT, 'skills', 'vik-agent');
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

process.exit(summary() ? 1 : 0);
