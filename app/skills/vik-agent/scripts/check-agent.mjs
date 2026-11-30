#!/usr/bin/env node
// Checks a VIK agent file (.vik.json) before it is imported into VIK: what VIK would drop, misread or never fire.
//
//   node check-agent.mjs my-agent.vik.json
//
// Node 18 or later, no dependency. Prints the problems (errors: VIK would lose or misread something; warnings:
// it imports, but probably not as meant), then a summary of the agent. Exit code 1 when there is an error.
// The rules mirror VIK's own reading of the file (app/src/agent/*.mjs in VIK's repository).
import { readFileSync } from 'node:fs';

const LANGUAGES = ['en', 'fr', 'es', 'de', 'it', 'pt'];
const WHEN = ['says', 'mentions', 'start', 'signal', 'osc', 'otherwise'];
const THEN = ['say', 'answer', 'choices', 'mood', 'voice', 'language', 'signal', 'osc', 'go'];
const MOODS = ['neutral', 'happy', 'curious', 'focused', 'sorry', 'surprised', 'excited'];
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
// the model and the keys: the person's VIK sets them (an agent that carries none runs on whatever model VIK uses)
const LEAVE_TO_VIK = ['engine', 'llm', 'llmUrl', 'llmModel', 'llmKey', 'localLlm', 'localAsr', 'geminiModel', 'apiKey', 'tokenUrl',
  'geminiEndpoint', 'serverUrl', 'micMuted', 'llmFarm', 'llmFarmModel', 'llmFarmKey', 'agent', 'persona', 'knowledge', 'id'];
const KNOWN = ['name', 'title', 'language', 'greeting', 'shortAnswers', 'creativity', 'freeTalk', 'speakingStyle', 'geminiVoice',
  'localVoiceEngine', 'localVoice', 'localSpeed', 'zonosVoice', 'voiceDesign', 'referenceAudio', 'endSilenceMs', 'startSensitivity',
  'endSensitivity', 'turnDetection', 'prefixPaddingMs', 'interruptible', 'interruptAfterMs', 'listenWhileSpeaking', 'micGain',
  'micGate', 'micAutoGain', 'awayAfterMs', 'repromptLine', 'replyDelayMs', 'earcons', 'repairLine', 'fillerLines', 'fillerAfterMs',
  'volume', 'playVoice', 'uiTools', 'extraTools', 'oscTo', 'oscIn', 'clientsMayStart', 'llmThinking', 'geminiPeople'];

const errors = [];
const warnings = [];
const err = (where, m) => errors.push(`${where}: ${m}`);
const warn = (where, m) => warnings.push(`${where}: ${m}`);

/** As VIK makes ids: "Opening hours" → "opening-hours". */
function slug(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
}
const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[’'`´]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** persona.md: the settings block between --- lines, then the text. */
function parsePersona(text) {
  const t = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const m = /^---[ \t]*\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/.exec(t);
  if (!m) return null;
  const settings = {};
  for (const line of String(m[1] || '').split('\n')) {
    const l = line.trim();
    if (!l || l.startsWith('#')) continue;
    const colon = l.indexOf(':');
    if (colon <= 0) { warn('persona', `the settings line "${l}" has no "key: value": VIK ignores it`); continue; }
    const key = l.slice(0, colon).trim();
    const v = l.slice(colon + 1).trim();
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key)) { warn('persona', `"${key}" is not a setting name: VIK ignores it`); continue; }
    settings[key] = v === 'true' ? true : v === 'false' ? false : /^-?\d+(?:\.\d+)?$/.test(v) ? Number(v)
      : /^"(?:[^"\\]|\\.)*"$/.test(v) ? JSON.parse(v) : v;
  }
  return { settings, body: t.slice(m[0].length).trim() };
}

/** CSV as VIK reads it (comma, semicolon or tab, guessed from the first line), keeping each row's own cell count. */
function parseCsv(text) {
  const t = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  // the separator: the most frequent of , ; and tab on the first line, outside quotes (a tie: the comma)
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (const c of t) {
    if (c === '"') inQuotes = !inQuotes;
    else if (!inQuotes && c === '\n') break;
    else if (!inQuotes && c in counts) counts[c]++;
  }
  const sep = Object.keys(counts).reduce((a, k) => (counts[k] > counts[a] ? k : a), ',');
  const lines = []; let row = []; let field = ''; let quoted = false; let started = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c !== '"') field += c; else if (t[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      continue;
    }
    if (c === '"' && field.trim() === '') { quoted = true; field = ''; started = true; } else if (c === sep) { row.push(field); field = ''; started = true; } else if (c === '\n') {
      row.push(field); lines.push(row); row = []; field = ''; started = false;
    } else { field += c; started = true; }
  }
  if (started || field) { row.push(field); lines.push(row); }
  const kept = lines.map((r) => r.map((x) => x.trim())).filter((r) => r.some((x) => x !== ''));   // VIK skips empty lines
  return { quoted, headers: kept[0] || [], rows: kept.slice(1) };
}

const file = process.argv[2];
if (!file) { console.log('Usage: node check-agent.mjs <agent.vik.json>'); process.exit(2); }
let b;
try { b = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch (e) {
  console.log(`✖ ${file} is not valid JSON: ${e.message}`);
  process.exit(1);
}

// — the bundle —
if (!b || typeof b !== 'object' || b.vik !== 'agent') err('file', 'it must start with "vik": "agent" (VIK refuses it otherwise)');
if (b.id != null && !ID.test(slug(b.id))) err('id', `"${b.id}" makes no agent id (letters, digits, dashes)`);

// — the persona —
let settings = {}; let body = '';
if (typeof b.persona !== 'string') err('persona', 'missing: it is ONE string, the whole persona.md (settings between --- lines, then the text)');
else {
  const p = parsePersona(b.persona);
  if (!p) err('persona', 'no settings block: it must start with "---", one "key: value" per line, then "---"');
  else {
    ({ settings, body } = p);
    if (!settings.name) err('persona', 'no "name:" (the name the agent gives itself)');
    if (!settings.language) warn('persona', 'no "language:": VIK takes English');
    else if (!LANGUAGES.includes(settings.language)) err('persona', `language "${settings.language}" is not one of ${LANGUAGES.join(', ')}`);
    if (!body) err('persona', 'no text after the settings block: the character sheet the language model reads');
    if (body.length > 6000) warn('persona', `the text is long (${body.length} characters): a small local model reads it before every reply, and slows down. Facts go in tables`);
    for (const k of Object.keys(settings)) {
      if (LEAVE_TO_VIK.includes(k)) warn('persona', `"${k}" is left to the person's VIK (the model, keys, addresses): remove it`);
      else if (!KNOWN.includes(k)) warn('persona', `"${k}" is not a VIK setting (a typo?): VIK keeps it but nothing reads it`);
    }
    if (settings.creativity != null && !(typeof settings.creativity === 'number' && settings.creativity >= 0 && settings.creativity <= 2)) warn('persona', 'creativity is a number from 0 to 2');
  }
}

// — the knowledge —
const tables = new Map();          // id → {headers, rows}
const knowledge = b.knowledge == null ? {} : b.knowledge;
if (typeof knowledge !== 'object' || Array.isArray(knowledge)) err('knowledge', 'it is an object: {"table-id": "csv text", …}');
else {
  for (const [name, csv] of Object.entries(knowledge)) {
    const id = slug(name);
    const at = `knowledge "${name}"`;
    if (!ID.test(id)) { err(at, 'not a table id (lower case, digits, dashes): VIK drops it'); continue; }
    if (id !== name) warn(at, `VIK names this table "${id}": use that id in "mentions" patterns`);
    if (typeof csv !== 'string') { err(at, 'the table is ONE string of CSV text (a header line, then one line per entry)'); continue; }
    const t = parseCsv(csv);
    if (t.quoted) err(at, 'a double quote is never closed: a cell holding a comma goes in "…", and a quote inside a cell is written ""');
    if (!t.headers.length || t.headers.every((h) => !h)) { err(at, 'no header line (the column names)'); continue; }
    if (t.headers.some((h) => !h)) warn(at, 'a column has no name: VIK calls it "column N"');
    const dup = t.headers.filter((h, i) => h && t.headers.findIndex((x) => x.toLowerCase() === h.toLowerCase()) !== i);
    if (dup.length) warn(at, `two columns are named "${dup[0]}": VIK renames the second "${dup[0]} 2"`);
    if (!t.rows.length) warn(at, 'no entries: only the header line');
    const seen = new Map();
    t.rows.forEach((r, i) => {
      const line = i + 2;
      if (r.length !== t.headers.length) err(at, `line ${line} has ${r.length} cells for ${t.headers.length} columns ("${r.join(' | ').slice(0, 80)}"): a cell with a comma must be in double quotes`);
      const names = String(r[0] || '').split('|').map((x) => x.trim()).filter(Boolean);
      if (!names.length) { if (r.some((x) => x.trim())) warn(at, `line ${line} has no name in its first cell: VIK ignores this entry`); return; }
      for (const n of names) { if (seen.has(norm(n))) warn(at, `"${n}" names two entries (lines ${seen.get(norm(n))} and ${line})`); else seen.set(norm(n), line); }
    });
    tables.set(id, t);
  }
}

// — the interactions —
const it = b.interactions == null ? {} : b.interactions;
const stages = new Map();          // as written (id or name) → id
const stageIds = new Set();
if (typeof it !== 'object' || Array.isArray(it)) err('interactions', 'it is an object: {stages, start, confidence, patterns}');
for (const s of Array.isArray(it.stages) ? it.stages : []) {
  if (!s || !(s.id || s.name)) { err('stages', 'a stage needs an id or a name'); continue; }
  const id = slug(s.id || s.name);
  if (stageIds.has(id)) err('stages', `two stages have the id "${id}"`);
  stageIds.add(id); stages.set(String(s.id || s.name), id); stages.set(id, id);
}
if (it.stages != null && !Array.isArray(it.stages)) err('interactions', '"stages" is a list');
const stageOf = (x) => (x == null || x === '' ? '' : stages.get(String(x)) || (stageIds.has(slug(x)) ? slug(x) : null));
if (it.start != null && it.start !== '' && stageOf(it.start) === null) err('interactions', `"start" names no stage ("${it.start}")`);
if (it.confidence != null && !(Number(it.confidence) >= 0 && Number(it.confidence) <= 1)) warn('interactions', 'confidence is a number from 0 to 1 (0.5 is a good start)');

const voiceIds = new Set((Array.isArray(b.voices) ? b.voices : []).map((v) => slug(v && v.name)));
const freeTalk = settings.freeTalk;
const patterns = Array.isArray(it.patterns) ? it.patterns : [];
if (it.patterns != null && !Array.isArray(it.patterns)) err('interactions', '"patterns" is a list');
const kinds = {};
const exampleOwner = new Map();
const patternIds = new Set();
let hasStart = false; let hasOtherwise = false;
patterns.forEach((p, i) => {
  const at = `pattern ${p && p.name ? `"${p.name}"` : `#${i + 1}`}`;
  if (!p || typeof p !== 'object') { err(at, 'not an object'); return; }
  if (!p.name) warn(at, 'no name: VIK calls it "Pattern"');
  const pid = slug(p.id || p.name);
  if (patternIds.has(pid)) warn(at, `another pattern has the id "${pid}": VIK renames this one`);
  patternIds.add(pid);
  if (p.stage != null && p.stage !== '' && stageOf(p.stage) === null) err(at, `its stage "${p.stage}" does not exist: VIK would make it apply in EVERY stage`);
  const w = p.when && typeof p.when === 'object' ? p.when : null;
  if (!w || !WHEN.includes(w.kind)) { err(at, `when.kind must be one of ${WHEN.join(', ')} (VIK reads anything else as a "says" pattern: without examples, it never fires)`); return; }
  kinds[w.kind] = (kinds[w.kind] || 0) + 1;
  let columns = ['said', 'speaker'];
  if (w.kind === 'says') {
    const ex = Array.isArray(w.examples) ? w.examples.map((x) => String(x).trim()).filter(Boolean) : [];
    if (!ex.length) err(at, 'a "says" pattern needs examples: whole sentences people would say');
    else if (ex.length < 3) warn(at, `only ${ex.length} example(s): 4 to 8 different wordings fire more reliably`);
    if (ex.length && ex.every((x) => !/\s/.test(x))) warn(at, 'every example is a single word: they match too many sentences. Add whole sentences, as people say them');
    // the same example in two patterns that can fire in the same stage (one in every stage, or both in one)
    const stage = stageOf(p.stage) || '';
    for (const x of ex) {
      const k = norm(x);
      const other = (exampleOwner.get(k) || []).find((o) => o.at !== at && (!o.stage || !stage || o.stage === stage));
      if (other) warn(at, `the example "${x}" is also in ${other.at}, in the same stage: they compete`);
      exampleOwner.set(k, [...(exampleOwner.get(k) || []), { at, stage }]);
    }
  }
  if (w.kind === 'mentions') {
    const t = tables.get(slug(w.table));
    if (!t) err(at, `its table "${w.table}" is not in the knowledge (${[...tables.keys()].join(', ') || 'no table'})`);
    else columns = [...columns, ...t.headers];
  }
  if (w.kind === 'signal' && !String(w.name || '').trim()) err(at, 'a "signal" pattern needs the signal\'s name');
  if (w.kind === 'osc') {
    if (!String(w.address || '').trim()) err(at, 'an "osc" pattern needs an address, like /button');
    if (w.test != null && !['any', 'above', 'below'].includes(w.test)) err(at, 'test is "any", "above" or "below"');
    if ((w.test === 'above' || w.test === 'below') && !Number.isFinite(Number(w.threshold))) err(at, 'a threshold (a number) goes with "above" and "below"');
    columns = [...columns, 'value', 'address'];
  }
  if (w.kind === 'start') { if (hasStart) warn(at, 'a second "start" pattern: only one fires'); hasStart = true; }
  if (w.kind === 'otherwise') {
    hasOtherwise = true;
    if (freeTalk === true) warn(at, 'freeTalk is true: "otherwise" never fires (the model answers instead). Set freeTalk: false to keep the agent on its subject');
  }
  if (p.who != null && !['says', 'mentions', 'otherwise'].includes(w.kind)) warn(at, '"who" only applies to spoken patterns');
  const then = Array.isArray(p.then) ? p.then : [];
  if (!then.length) warn(at, 'it does nothing (no "then")');
  const known = new Set(columns.map(norm));
  const placeholders = (s, field) => {
    for (const m of String(s || '').matchAll(/\{([^{}]{1,60})\}/g)) if (!known.has(norm(m[1]))) warn(at, `{${m[1]}} in ${field} is filled by nothing here (${[...new Set(columns)].map((c) => `{${c}}`).join(' ')}): it stays empty`);
  };
  then.forEach((a, j) => {
    const where = `${at}, then #${j + 1}`;
    if (!a || !THEN.includes(a.do)) { err(where, `"do" must be one of ${THEN.join(', ')}: VIK drops this action`); return; }
    if (a.do === 'say') {
      if (!String(a.text || '').trim()) err(where, 'say needs a text');
      for (const line of String(a.text || '').split('|')) if (line.trim().length > 400) warn(where, 'a line over 400 characters: long to listen to; split it, or use "answer"');
      placeholders(a.text, 'say');
    }
    if (a.do === 'answer') placeholders(a.instruction, 'the instruction');
    if (a.do === 'choices') {
      const opts = Array.isArray(a.options) ? a.options.filter((x) => String(x).trim()) : [];
      if (opts.length < 2) err(where, 'choices needs 2 to 6 options');
      if (opts.length > 6) warn(where, 'more than 6 options: VIK keeps the first 6');
    }
    if (a.do === 'mood' && !MOODS.includes(a.mood)) err(where, `mood is one of ${MOODS.join(', ')}`);
    if (a.do === 'go' && (!a.stage || stageOf(a.stage) === null)) err(where, `go names no stage ("${a.stage || ''}")`);
    if (a.do === 'language' && a.language !== '' && !LANGUAGES.includes(a.language)) err(where, `language is one of ${LANGUAGES.join(', ')} ('' = back to the agent's own)`);
    if (a.do === 'voice' && a.voice && !voiceIds.has(slug(a.voice))) err(where, `no saved voice "${a.voice}" in "voices"`);
    if (a.do === 'signal') { if (!String(a.name || '').trim()) err(where, 'signal needs a name'); placeholders(a.value, 'the signal value'); }
    if (a.do === 'osc') { if (!String(a.address || '').trim()) err(where, 'osc needs an address, like /lights'); placeholders(`${a.address || ''} ${a.value || ''}`, 'the OSC message'); }
  });
});
if (hasStart && settings.greeting) warn('persona', 'a greeting and a "start" pattern: the start pattern replaces the greeting');
if (freeTalk === false && !hasOtherwise) warn('interactions', 'freeTalk is false and no "otherwise" pattern: off-topic sentences get VIK\'s "Sorry, I can\'t help you with that."');
if (!patterns.length) warn('interactions', 'no pattern: the language model answers everything, with the knowledge it finds');

// — the report —
for (const e of errors) console.log(`✖ ${e}`);
for (const w of warnings) console.log(`⚠ ${w}`);
const rows = [...tables].map(([id, t]) => `${id} (${t.rows.length})`).join(', ') || 'none';
console.log(`${errors.length ? '✖' : '✔'} ${settings.name || '?'}${settings.title ? ` (${settings.title})` : ''}, ${settings.language || 'en'}: `
  + `tables ${rows}; stages ${[...stageIds].join(', ') || 'none'}; patterns ${patterns.length}`
  + `${Object.keys(kinds).length ? ` (${Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(', ')})` : ''}. `
  + `${errors.length} error(s), ${warnings.length} warning(s).`);
process.exit(errors.length ? 1 : 0);
