// The studio's state (docs/DESIGN.md, 5):
//   - the agent being edited: its files, read and saved through the API as you type (persona.md, the tables,
//     interactions.json);
//   - its project settings (since 3.8: the language model, OSC, the microphone, the clients): written in the agent, so
//     that a project reopened on another computer behaves the same; the last ones used are the defaults of an agent
//     that has none yet;
//   - this computer's settings (keys, the voice server's address, the microphone muted): kept in this window, never
//     in an agent.
// settings() merges them into what the voice core runs with.
import { api } from './api.js';
import { debounce } from './ui.js';
import { patternsPrompt, withRunPattern, startsWithPattern } from './gemini-prompt.js';

const D = VoiceCore.DEFAULTS;
/** This computer's settings: keys, addresses of this computer. They never travel with an agent. */
export const MACHINE = ['apiKey', 'llmKey', 'tokenUrl', 'geminiEndpoint', 'serverUrl', 'micMuted'];
/**
 * The agent's project settings that were this computer's before 3.8. Always written in the agent (another computer
 * must not fill them with its own), and remembered here as the defaults of an agent that has none yet.
 */
export const PROJECT = ['engine', 'geminiModel', 'localAsr', 'localLlm', 'llm', 'llmUrl', 'llmModel', 'oscTo', 'oscIn', 'volume', 'playVoice',
  'listenWhileSpeaking', 'micGain', 'micGate', 'micAutoGain', 'clientsMayStart'];
/** Written in persona.md even when they have their default value. */
const ALWAYS = ['name', 'title', 'language', 'greeting', ...PROJECT];
const MACHINE_STORE = 'vik.machine';
const AGENT_STORE = 'vik.agent';

export const state = { agentId: '', agent: null, machine: loadMachine() };
const listeners = new Set();
/** fn(what, detail): 'agent' (another agent is open), 'setting' (a key changed), 'saved' ({status, error}). */
export function onChange(fn) { listeners.add(fn); }
function emit(what, detail) { for (const fn of listeners) { try { fn(what, detail); } catch (e) { console.error(e); } } }

function loadMachine() {
  let m = {};
  try { m = JSON.parse(localStorage.getItem(MACHINE_STORE) || '{}'); } catch { /* no storage */ }
  const out = {};
  for (const k of [...MACHINE, ...PROJECT]) if (m[k] !== undefined) out[k] = m[k];
  if (!out.engine) out.engine = 'local';
  // the voice server is the one that served this page (its port can change from one launch to the next)
  out.serverUrl = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/voice`;
  return out;
}
function saveMachine() {
  try {
    const copy = { ...state.machine };
    delete copy.serverUrl;
    localStorage.setItem(MACHINE_STORE, JSON.stringify(copy));
  } catch { /* no storage */ }
}

/**
 * What the voice core runs with: the defaults, the project settings last used here (for an agent that has none), the
 * agent's own settings, this computer's (keys…), the persona, the agent.
 */
export function settings() {
  const a = state.agent;
  // an agent never sets this computer's own settings (keys, addresses of this computer)
  const own = a ? Object.fromEntries(Object.entries(a.settings).filter(([k]) => !MACHINE.includes(k))) : {};
  const pick = (keys) => Object.fromEntries(keys.filter((k) => state.machine[k] !== undefined).map((k) => [k, state.machine[k]]));
  const s = { ...D, ...pick(PROJECT), ...own, ...pick(MACHINE) };
  if (s.localVoiceEngine === 'parler') s.localVoiceEngine = 'supertonic';   // Parler, removed in 3.8.0: the default voice
  s.persona = a ? a.body : '';
  // Gemini decides by itself: it gets the knowledge in its prompt (the local engine looks it up per sentence)
  if (s.engine === 'gemini' && a) s.persona = withKnowledge(a.body, a.tables);
  s.agent = state.agentId;
  return s;
}

/**
 * The settings the conversation runs with: settings(), and with Gemini, the agent's patterns in its prompt and the
 * tool it calls (gemini-prompt.js, gemini-patterns.js). The fields show settings(), never these.
 */
export function engineSettings() {
  const s = settings();
  const a = state.agent;
  if (s.engine !== 'gemini' || !a) return s;
  const patterns = patternsPrompt(a);
  const tools = patterns ? withRunPattern(s.extraTools) : null;
  if (patterns) s.persona = `${s.persona}\n\n${patterns}`;
  if (tools) s.extraTools = tools;
  if (startsWithPattern(a)) s.greeting = '';                 // the start pattern replaces the greeting, as with the local engine
  return s;
}

/** The value a field shows. */
export function valueOf(k) {
  if (k === 'persona') return state.agent ? state.agent.body : '';
  if (k === 'title') return state.agent ? (state.agent.settings.title ?? '') : '';
  if (k === 'freeTalk') return state.agent ? freeTalk(state.agent) : true;
  return settings()[k];
}

/**
 * Does the agent talk about anything (Persona)? Not set (an agent saved before the switch): yes, unless it has an
 * "otherwise" pattern. The same rule as the decision model's (app/src/agent/decide.mjs, freeTalkOf). Not in
 * VoiceCore.DEFAULTS on purpose: a value equal to a default is not written, and this one must be once chosen.
 */
export function freeTalk(agent) {
  const v = agent.settings.freeTalk;
  return typeof v === 'boolean' ? v : !agent.interactions.patterns.some((p) => p.on && p.when.kind === 'otherwise');
}

/** A field changed: this computer's, or the agent's (a project setting is also remembered as the next default). */
function put(k, v) {
  if (MACHINE.includes(k)) { state.machine[k] = v; saveMachine(); return; }
  if (PROJECT.includes(k)) { state.machine[k] = v; saveMachine(); }
  if (state.agent) {
    if (k === 'persona') state.agent.body = String(v);
    else state.agent.settings[k] = v;
    savePersonaSoon();
  }
}
export function set(k, v) { put(k, v); emit('setting', k); }

/** Several settings at once (choosing a farm: the address and the model), all set before anyone is told. */
export function setMachine(o) {
  for (const [k, v] of Object.entries(o)) put(k, v);
  for (const k of Object.keys(o)) emit('setting', k);
}

// — saving: a moment after you type, and at once with Save (Ctrl+S) —
let saving = 0;
let failed = '';               // the last save that failed, until one succeeds
function status(s, error) { emit('saved', { status: s, error }); }
async function guard(fn) {
  saving++;
  status('saving');
  try { await fn(); saving--; failed = ''; if (!busy()) status('saved'); } catch (e) { saving--; failed = e.message; status('error', e.message); }
}
/** A save a moment later, that says at once there are edits not on disk yet. */
function soon(fn, ms) {
  const d = debounce(fn, ms);
  const run = (...a) => { status('pending'); d(...a); };
  run.flush = d.flush;
  run.pending = d.pending;
  return run;
}

/** persona.md: the settings that differ from the defaults (and name, title, language, greeting), and the text. */
function personaFile() {
  const out = {};
  for (const [k, v] of Object.entries(state.agent.settings)) {
    if (MACHINE.includes(k) || k === 'persona' || k === 'agent' || v === undefined || v === null) continue;
    if (!ALWAYS.includes(k) && Object.prototype.hasOwnProperty.call(D, k) && D[k] === v) continue;
    if (ALWAYS.includes(k) && v === '' && k !== 'name' && !PROJECT.includes(k)) continue;   // a project's '' is a value too
    out[k] = v;
  }
  return { settings: out, body: state.agent.body };
}
const savePersonaNow = () => { const id = state.agentId; const data = personaFile(); return guard(() => api.savePersona(id, data)); };
export const savePersonaSoon = soon(savePersonaNow, 500);

const tableSavers = new Map();
/** A table changed: saved a moment later. */
export function saveTableSoon(t) {
  const key = `${state.agentId}/${t.id}`;
  if (!tableSavers.has(key)) {
    const id = state.agentId;
    tableSavers.set(key, soon((table) => guard(() => api.saveTable(id, table.id, { headers: table.headers, rows: table.rows })), 600));
  }
  tableSavers.get(key)(t);
}
const saveInteractionsNow = () => { const id = state.agentId; const data = state.agent.interactions; return guard(() => api.saveInteractions(id, data)); };
export const saveInteractionsSoon = soon(saveInteractionsNow, 500);

/** The agent's saved voices, saved now (the whole list). Returns the list as kept, or null if it failed. */
export async function saveVoices(list) {
  const id = state.agentId;
  let kept = null;
  await guard(async () => { kept = await api.saveVoices(id, list); });
  if (kept && id === state.agentId) { state.agent.voices = kept; emit('setting', 'voices'); }
  return kept;
}

/** Edits not yet on disk (waiting, or being sent). */
export function busy() {
  return saving > 0 || savePersonaSoon.pending() || saveInteractionsSoon.pending() || [...tableSavers.values()].some((s) => s.pending());
}

/**
 * An agent as the server keeps it: cells trimmed, empty rows left out. A row just added (still empty) or a cell
 * ending with a space is not a change made outside the studio.
 */
function asSaved(a) {
  const clean = (r) => r.map((c) => String(c == null ? '' : c).trim());
  return JSON.stringify({ ...a, tables: (a.tables || []).map((t) => ({ ...t, headers: clean(t.headers || []), rows: (t.rows || []).map(clean).filter((r) => r.some((c) => c !== '')) })) });
}

/**
 * The agent's files again, from disk: they may have been edited by hand (a table in a spreadsheet) while the
 * studio was in the background. Never over edits of the studio not yet saved. Tells the views if anything changed.
 */
export async function reloadAgent() {
  if (!state.agentId || busy()) return false;
  const a = await api.agent(state.agentId);
  if (busy() || a.id !== state.agentId || asSaved(a) === asSaved(state.agent)) return false;
  state.agent = a;
  emit('agent', a);
  return true;
}

/** Everything still waiting to be saved, now (before opening another agent). */
export function flush() {
  savePersonaSoon.flush();
  saveInteractionsSoon.flush();
  for (const s of tableSavers.values()) s.flush();
}

/** Save (the button, Ctrl+S, Files → Save): every edit on disk now. Resolves '' when all is saved, else why not. */
export async function saveNow() {
  flush();
  for (let i = 0; i < 300 && busy(); i++) await new Promise((r) => setTimeout(r, 50));
  if (busy()) return 'the server does not answer';
  if (!failed) status('saved');
  return failed;
}

/** Opens an agent: its files from the server. */
export async function openAgent(id) {
  flush();
  const a = await api.agent(id);
  state.agentId = id;
  state.agent = a;
  tableSavers.clear();
  // an agent of an earlier version, or a new one: its project settings, filled from those last used here, are written
  // in it, so that it behaves the same on another computer
  const missing = PROJECT.filter((k) => a.settings[k] === undefined);
  if (missing.length) { const s = settings(); for (const k of missing) a.settings[k] = s[k]; savePersonaSoon(); savePersonaSoon.flush(); }
  try { localStorage.setItem(AGENT_STORE, id); } catch { /* no storage */ }
  emit('agent', a);
  return a;
}
export function lastAgent() { try { return localStorage.getItem(AGENT_STORE) || ''; } catch { return ''; } }

/** Something changed outside the fields (a table, a pattern): tell the views. */
export function touched(what) { emit('setting', what); }

/** The tables as text for a prompt (Gemini): "Artworks — name: Water Lilies; artist: Claude Monet…", at most `max` characters. */
export function withKnowledge(body, tables = [], max = 12000) {
  const lines = [];
  for (const t of tables) {
    if (!t.rows.length) continue;
    lines.push(`${t.name}:`);
    for (const r of t.rows) lines.push(`- ${t.headers.map((h, i) => (r[i] ? `${h}: ${r[i]}` : '')).filter(Boolean).join('; ')}`);
  }
  if (!lines.length) return body;
  let text = lines.join('\n');
  if (text.length > max) text = `${text.slice(0, max)}\n(…)`;
  return `${body}\n\nWhat you know:\n${text}`;
}
