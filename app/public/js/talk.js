// Talk: the conversation as it happens. The agent's presence, the words, the choices, and why it answered
// (the decision model's events). Also the hub: this window is the brain, the clients (cables, p5.js, pages)
// follow it and drive it (CONTRACT.md, "The clients protocol").
import { $, h, seconds, pct } from './ui.js';
import { api } from './api.js';
import { sendSignal } from './gemini-patterns.js';
import { settings, onChange } from './state.js';
import { onPeople } from './people.js';

const STATE_WORDS = { idle: 'ready', connecting: 'connecting', listening: 'listening', hearing: 'hearing you', thinking: 'thinking', speaking: 'speaking', ended: 'ended', error: 'something went wrong' };
const LIVE_WORDS = { idle: 'Ready', connecting: 'Connecting', listening: 'Listening', hearing: 'Hearing you', thinking: 'Thinking', speaking: 'Speaking', ended: 'Ended', error: 'Error' };

/** The banner above the words: a status, a warning, an error; with a progress bar while models load. */
export function banner(kind, text, progress) {
  const b = $('#banner');
  b.hidden = !text;
  b.className = `banner${kind ? ` ${kind}` : ''}`;
  b.textContent = text || '';
  if (text && typeof progress === 'number') {
    const p = Math.round(Math.min(100, Math.max(0, progress)));
    b.append(h('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': p, 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('i', { style: `width:${p}%` })));
  }
}

/**
 * The models loading outside a conversation (the agent opened, a voice chosen, Listen): the top bar says what loads
 * ("Loading", and what: in Talk the banner), then "Ready" and "Loaded" for a moment. A conversation says it in its
 * own banner. Returns the promise; show(text, progress) is told the same every half second (text '' = nothing loads).
 */
let theAgent = null;
let loads = 0;
let readyTimer = 0;
export function followLoading(promise, show = () => {}) {
  const talking = () => !theAgent || theAgent.active || theAgent.state === 'connecting';
  const caption = (t) => { $('#liveCaption').textContent = t; banner('', t); };
  let seen = false;
  let over = false;
  loads++;
  const poll = setInterval(() => api.status().then((st) => {
    if (over) return;
    show(st.text || '', st.progress);
    if (!st.text || talking()) return;
    seen = true;
    clearTimeout(readyTimer);
    $('#live').dataset.state = 'loading';
    $('#liveState').textContent = 'Loading';
    $('#liveCaption').textContent = st.text;
    banner('', st.text, st.progress);
  }, () => {}), 500);
  const end = (failed) => {
    over = true;
    clearInterval(poll);
    loads--;
    if (loads || talking() || !seen) return;           // nothing was loading (or a conversation took over)
    $('#live').dataset.state = theAgent.state;
    $('#liveState').textContent = LIVE_WORDS[theAgent.state] || 'Ready';
    caption(failed ? `Not loaded: ${failed}` : 'Loaded: ready to talk.');
    readyTimer = setTimeout(() => { if (!loads && !talking()) caption(''); }, failed ? 15000 : 5000);
  };
  // POST /api/prepare answers {error} when a model could not load
  promise.then((r) => end(r && r.error ? r.error : ''), (e) => end(e.message));
  return promise;
}

export function initTalk(agent) {
  theAgent = agent;
  let mood = 'neutral';
  let lastDecision = null;        // the turn being written in the trace: its stage and signals go under it
  const stateWord = () => { const st = agent.state; $('#stateWord').textContent = `${STATE_WORDS[st] || st}${mood !== 'neutral' && ['listening', 'hearing', 'thinking', 'speaking'].includes(st) ? `, ${mood}` : ''}`; };

  // — the state: everywhere (the top bar too, so you can talk from any view) —
  agent.on('state', (ev) => {
    const st = ev.state;
    stateWord();
    $('#liveState').textContent = LIVE_WORDS[st] || st;
    $('#live').dataset.state = st;
    const live = ['listening', 'hearing', 'thinking', 'speaking'].includes(st);
    $('#start').hidden = live || st === 'connecting';
    $('#stop').hidden = !(live || st === 'connecting');
    $('#start').disabled = st === 'connecting';
    $('#interrupt').disabled = !(st === 'thinking' || st === 'speaking');
    if (!live) $('#liveCaption').textContent = '';
    langPick.disabled = !live;
    if (!live) showLanguage('');
  });
  agent.on('start', () => { banner('', ''); });
  // (in the top bar too: a voice changed from Voice & timing reloads while you are there)
  agent.on('status', (ev) => { if (ev.text) banner('', ev.text, ev.progress); else banner('', ''); $('#liveCaption').textContent = ev.text || ''; });
  agent.on('error', (ev) => banner(ev.fatal ? 'err' : 'warn', ev.message));

  // — the words —
  // — who is speaking (Settings → People): their name instead of "You" —
  let heard = null;               // the last {name, closest, score, short} the server recognized
  const whoWord = (name) => (name == null ? 'You' : name || 'Someone');
  agent.on('speaker', (ev) => { heard = ev; $('#userWho').textContent = whoWord(ev.name); });
  agent.on('user.text', (ev) => { if (ev.typed) $('#userWho').textContent = whoWord(ev.speaker); });
  agent.on('state', (ev) => { if (ev.state === 'connecting') { heard = null; $('#userWho').textContent = 'You'; } });
  onPeople((list) => {
    const as = $('#sayAs'); const was = as.value;
    as.replaceChildren(h('option', { value: '' }, 'as someone not recognized'), ...list.map((p) => h('option', { value: p.name }, `as ${p.name}`)));
    as.value = list.some((p) => p.name === was) ? was : '';
    as.hidden = !list.length;
  });
  agent.on('user.start', () => { $('#userCap').textContent = '…'; });
  agent.on('user.partial', (ev) => { $('#userCap').textContent = ev.text; $('#liveCaption').textContent = `You: ${ev.text}`; });
  agent.on('user.text', (ev) => { $('#userCap').textContent = ev.text; });
  agent.on('not.understood', () => { $('#userCap').textContent = '(not understood)'; });
  agent.on('thinking', () => { $('#botCap').textContent = '…'; clearChoices(); });
  agent.on('bot.text', (ev) => { $('#botCap').textContent = ev.text; $('#liveCaption').textContent = `${settings().name || 'Agent'}: ${ev.text}`; });
  agent.on('bot.start', (ev) => { if (ev.waitMs != null) $('#mWait').textContent = seconds(ev.waitMs); });
  agent.on('ui.choices', (ev) => showChoices(ev.question, ev.options));
  agent.on('ui.mood', (ev) => { mood = ev.mood; stateWord(); });
  agent.on('ended', () => { mood = 'neutral'; lastDecision = null; });
  agent.on('turn', (ev) => {
    $('#mTurns').textContent = agent.conversation().length;
    if (ev.ms.speech != null) $('#mSpeech').textContent = seconds(ev.ms.speech);
    if (lastDecision && ev.ms.firstSound != null) {
      lastDecision.append(h('p', { class: 'note' }, `Felt wait ${seconds(ev.ms.firstSound)}, whole reply ${seconds(ev.ms.total)}${ev.interrupted ? ', cut off' : ''}.`));
      lastDecision = null;
    }
  });

  // — the conversation's language: the agent's at the start; this switch, a pattern or a client changes it —
  const LANGUAGES = VoiceCore.LANGUAGES;
  const langPick = $('#talkLang');
  langPick.replaceChildren(...Object.entries(LANGUAGES).map(([code, name]) => h('option', { value: code }, name)));
  let language = '';              // the conversation's, as the server last said ('' outside a conversation)
  function showLanguage(code) { language = code; langPick.value = code || settings().language || 'en'; }
  showLanguage('');
  onChange(() => { if (!language) showLanguage(''); });                    // the agent's language, until a conversation
  langPick.addEventListener('change', () => { if (!agent.setLanguage(langPick.value)) showLanguage(language); });
  agent.on('language', (ev) => {
    if (language && ev.language !== language) note(ev.own ? `Back to its own language: ${LANGUAGES[ev.language] || ev.language}.` : `Now speaking ${LANGUAGES[ev.language] || ev.language}.`);
    showLanguage(ev.language);
  });

  function clearChoices() { $('#choices').replaceChildren(); }
  function showChoices(question, options) {
    $('#choices').replaceChildren(
      question ? h('div', { class: 'q' }, question) : '',
      ...options.map((o) => h('button', { type: 'button', onclick: () => { clearChoices(); agent.choose(o); } }, o)),
    );
  }

  // — why it answered: the decision model's choices, the stages, the signals —
  const trace = $('#trace');
  const add = (li) => { trace.prepend(li); while (trace.children.length > 60) trace.lastChild.remove(); $('#traceHint').hidden = true; return li; };
  agent.on('decision', (d) => {
    const took = d.pattern
      ? [d.kind === 'otherwise' ? `Otherwise: ${d.pattern.name}` : d.kind === 'denied' ? `Not for ${d.speaker || 'this voice'}: ${d.pattern.name}` : d.pattern.name,
        d.entry ? h('span', {}, d.entry.key) : '', d.score != null ? h('span', { class: 'score' }, pct(d.score)) : '']
      : [d.kind === 'outside' ? 'Nothing it knows about' : 'A free answer'];
    // who said it: the name and how sure (the voice), or typed as someone
    const by = d.speaker == null || !d.text ? ''
      : heard && heard.name === d.speaker && !heard.short ? `${d.speaker || 'Someone not recognized'} (${pct(heard.score)}${!heard.name && heard.closest ? `, closest ${heard.closest}` : ''}): `
        : heard && heard.short && !d.speaker ? 'Someone not recognized (too short to tell): '
          : `${d.speaker || 'Someone not recognized'}: `;
    heard = null;
    const others = d.candidates.filter((c) => !d.pattern || c.id !== d.pattern.id || (c.entry && d.entry && c.entry.key !== d.entry.key)).slice(0, 3);
    lastDecision = add(h('li', {},
      d.pattern && d.pattern.kind === 'osc' ? h('p', { class: 'said' }, `OSC ${d.text}`)
        : d.text ? h('p', { class: 'said' }, `${by}“${d.text}”`) : h('p', { class: 'said' }, d.pattern && d.pattern.kind === 'signal' ? 'A signal' : 'The conversation starts'),
      h('p', { class: 'took' }, took),
      d.kind === 'denied' ? h('p', { class: 'note' }, `Only ${(d.who || []).join(', ')} may trigger it: the agent says it won't.`) : '',
      d.kind === 'free' ? h('p', { class: 'note' }, 'No pattern was close enough: the language model answers, with what it knows.') : '',
      d.kind === 'outside' ? h('p', { class: 'note' }, "No pattern was close enough and nothing in the knowledge fits: the agent says it can't help (Persona → Talks about anything is off).") : '',
      others.length ? h('p', { class: 'others' }, `Next: ${others.map((c) => `${c.name}${c.entry ? ` (${c.entry.key})` : ''} ${pct(c.score)}`).join(', ')}`) : '',
      d.matcher ? h('p', { class: 'note' }, `Stage ${d.stage}, decided by ${d.matcher} in ${d.ms} ms${agent.engine === 'gemini' && d.pattern ? ': VIK does its actions, Gemini answers in its own words' : ''}.`) : ''));
  });
  // under the turn that caused them; on their own otherwise
  const note = (text) => { if (lastDecision) lastDecision.append(h('p', { class: 'note' }, text)); else add(h('li', { class: 'event' }, text)); };
  agent.on('stage', (ev) => { if (ev.from) note(`Now in the stage ${ev.stage}.`); });
  agent.on('signal', (ev) => note(`Signal to the clients: ${ev.name}${ev.value ? ` = ${ev.value}` : ''}.`));
  agent.on('osc', (ev) => note(ev.to && ev.to.length ? `OSC to ${ev.to.join(', ')}: ${ev.address}${ev.args.length ? ` ${ev.args.join(' ')}` : ''}.`
    : `OSC ${ev.address} not sent: no address in Settings → OSC.`));
  agent.on('voice', (ev) => note(ev.voice ? `Now speaking with the voice “${ev.name}”.` : 'Back to its own voice.'));

  // — every event, for the curious —
  agent.on('*', (ev) => {
    if (ev.type === 'state' || ev.type === 'osc.in') return;     // a sensor's stream would hide the rest (Settings → OSC shows it)
    const detail = ev.text || ev.message || (ev.options ? ev.options.join(' | ') : '') || ev.mood || ev.stage || ev.name
      || (ev.type === 'turn.prediction' ? `p ${Number(ev.probability).toFixed(2)}, ${ev.complete ? 'complete' : 'not finished'}` : '')
      || (ev.type === 'user.away' ? `silent ${seconds(ev.afterMs)}, ${ev.count} times` : '') || '';
    const box = $('#events');
    box.prepend(h('div', {}, h('span', {}, (ev.t / 1000).toFixed(1)), h('span', {}, ev.type + (detail ? `: ${String(detail).slice(0, 90)}` : ''))));
    while (box.children.length > 150) box.lastChild.remove();
  });

  drawPresence(agent);
  return { hub: connectHub(agent) };
}

// — the presence: rings that breathe with the voices, in the colour of the state —
function drawPresence(agent) {
  const cv = $('#presence');
  const g = cv.getContext('2d');
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const colorOf = (st) => css({ listening: '--listen', hearing: '--hear', thinking: '--think', speaking: '--speak', error: '--fail' }[st] || '--idle');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const sm = { user: 0, bot: 0, r: 0 };
  const ripples = [];
  let lastRipple = 0;
  function frame(t) {
    const W = cv.width; const H = cv.height; const cx = W / 2; const cy = H / 2;
    const s = t / 1000;
    const st = agent.state;
    const lv = agent.levels();
    sm.user += (lv.user - sm.user) * 0.25;
    sm.bot += (lv.bot - sm.bot) * 0.3;
    const live = ['listening', 'hearing', 'thinking', 'speaking'].includes(st);
    let r = W * 0.16;
    if (!still.matches) {
      if (st === 'listening') r *= 1 + 0.03 * Math.sin(s * 1.4) + 0.18 * sm.user;
      if (st === 'hearing') r *= 1.04 + 0.4 * sm.user;
      if (st === 'thinking') r *= 0.92;
      if (st === 'speaking') r *= 1 + 0.45 * sm.bot;
    }
    sm.r += (r - sm.r) * 0.2;
    const level = st === 'speaking' ? sm.bot : sm.user;
    if (live && !still.matches && t - lastRipple > (st === 'thinking' ? 900 : 520 - 300 * level)) { ripples.push({ born: t, strength: 0.25 + level }); lastRipple = t; }
    g.clearRect(0, 0, W, H);
    g.save();
    const col = colorOf(st);
    // ripples: they leave the body and fade, faster when the voice is louder
    for (let i = ripples.length - 1; i >= 0; i--) {
      const age = (t - ripples[i].born) / 2600;
      if (age > 1) { ripples.splice(i, 1); continue; }
      g.strokeStyle = col;
      g.globalAlpha = (1 - age) * 0.5 * Math.min(1, ripples[i].strength);
      g.lineWidth = 2.5;
      g.beginPath(); g.arc(cx, cy, sm.r + age * W * 0.3, 0, Math.PI * 2); g.stroke();
    }
    g.globalAlpha = 1;
    // the body
    g.fillStyle = col;
    g.beginPath(); g.arc(cx, cy, sm.r, 0, Math.PI * 2); g.fill();
    // thinking: an arc that turns around the body
    if (st === 'thinking') {
      g.strokeStyle = col; g.lineWidth = 5; g.lineCap = 'round';
      const a = still.matches ? 0 : s * 3.2;
      g.beginPath(); g.arc(cx, cy, sm.r * 1.32, a, a + 1.1); g.stroke();
    }
    // a still ring when nothing happens
    if (!live) {
      g.strokeStyle = col; g.globalAlpha = 0.45; g.lineWidth = 2;
      g.beginPath(); g.arc(cx, cy, sm.r * 1.35, 0, Math.PI * 2); g.stroke();
    }
    g.restore();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// — the hub: this window publishes the conversation; the clients' commands drive it —
function connectHub(agent) {
  let ws = null;
  let levels = '';
  const send = (m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
  // oscIn: the server listens on the agent's OSC port for /vik/start and /vik/stop, conversation or not
  const info = () => { const s = settings(); send({ type: 'info', name: s.name || '', engine: s.engine, oscIn: s.oscIn || '' }); };
  const command = (c) => {
    if (c.type === 'start') {
      if (agent.active || agent.state === 'connecting') return;   // already on: a second Start must not cut it off
      // a client opens the microphone only if the agent allows it (Settings → Clients)
      if (!settings().clientsMayStart) {
        const who = c.via === 'osc' ? 'An OSC message (/vik/start)' : 'A client (a cables.gl patch, a p5.js sketch, a page)';
        const message = `${c.via === 'osc' ? 'An OSC message' : 'A client'} asked to start a conversation: this agent does not let clients open the microphone (Settings → Clients).`;
        banner('warn', `${who} asked to start a conversation. Clients may not open the microphone: allow it in Settings → Clients.`);
        send({ type: 'event', event: { type: 'error', code: 'start-refused', message, fatal: false } });
        return;
      }
      $('#start').click();
    }
    else if (c.type === 'stop') $('#stop').click();
    else if (c.type === 'interrupt') agent.interrupt();
    else if (c.type === 'text') agent.sendText(c.text);
    else if (c.type === 'context') agent.sendContext(c.text);
    else if (c.type === 'choose') { $('#choices').replaceChildren(); agent.choose(c.option); }
    else if (c.type === 'tool.result') agent.sendToolResult(c.id, c.result);
    else if (c.type === 'signal') sendSignal(agent, c.name, c.value);
    else if (c.type === 'language') agent.setLanguage(c.language);
  };
  (function open() {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/brain`);
    ws.onopen = info;
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'command' && m.command) command(m.command);
    };
    ws.onclose = (e) => { if (e.reason !== 'another lab window took over') setTimeout(open, 1000); };
  })();
  agent.on('*', (ev) => send({ type: 'event', event: ev }));
  setInterval(() => {                                   // the levels, about 30 times a second while they move
    const l = agent.levels();
    const u = Math.round(l.user * 1000) / 1000; const b = Math.round(l.bot * 1000) / 1000;
    if (`${u}/${b}` !== levels) { levels = `${u}/${b}`; send({ type: 'levels', user: u, bot: b }); }
  }, 33);
  return { info };
}
