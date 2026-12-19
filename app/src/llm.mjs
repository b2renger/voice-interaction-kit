// A language model somewhere else, through the OpenAI-compatible protocol (docs/DESIGN.md, 4): an LLM farm on the
// local network (LlmOnLan), or a service (Ollama, LM Studio, OpenAI, Gemini, Mistral, OpenRouter…).
//   POST <url>/chat/completions   {model, messages, stream: true}  → "data: {choices: [{delta: {content}}]}" lines
//   GET  <url>/models             the models it serves
// Hearing, deciding and speaking stay on this computer: only the text of the replies goes there.

/** Addresses ready to use: [name, url, needs a key]. */
export const SERVICES = [
  ['Ollama (this computer)', 'http://localhost:11434/v1', false],
  ['LM Studio (this computer)', 'http://localhost:1234/v1', false],
  ['OpenAI', 'https://api.openai.com/v1', true],
  ['Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', true],
  ['Mistral', 'https://api.mistral.ai/v1', true],
  ['OpenRouter', 'https://openrouter.ai/api/v1', true],
];

const base = (url) => String(url || '').trim().replace(/\/+$/, '');
/** How to name it in a message: "the LLM farm (…)" or "the language model service at api.openai.com". */
function label(remote) {
  if (remote.kind === 'farm') return 'the LLM farm';
  try { return `the language model service at ${new URL(base(remote.url)).host}`; } catch { return 'the language model service'; }
}
const where = () => 'Settings → Language model';

/**
 * A farm's model is asked not to think (Qwen3 and other thinking models: seconds of silence before each reply), as
 * LlmOnLan's own client does (shell/renderer/chat/net/request.mjs): two keys, because each engine reads one. Through
 * the farm's LiteLLM, `chat_template_kwargs` reaches vLLM and llama-server, and `think` becomes Ollama's own; each
 * engine ignores the other, and a model that never thinks ignores both. Not for a service: OpenAI and others refuse
 * a parameter they don't know.
 */
const NO_THINKING = { chat_template_kwargs: { enable_thinking: false }, think: false };

/**
 * Gemini (Google's OpenAI-compatible address): its models think before they answer, and what they think counts in
 * max_tokens. With VIK's 320 tokens a reply came out cut in the middle of a sentence (gemini-3.6-flash,
 * gemini-3.8-flash) or empty (gemini-helium): measured on 2026-12-19. So they are asked not to think
 * (reasoning_effort "none", which Google documents for this address); a model that refuses it (gemini-3.8-flash,
 * gemini-4-hydrogen: "Thinking level MINIMAL is not supported for this model") thinks as little as it can ("low"),
 * with THINKING_ROOM more tokens for that, and is remembered. Only for Google's address: other services refuse a
 * parameter they don't know. (VIK_GEMINI_HOST: the tests' fake.)
 */
const THINKING_ROOM = 2048;
const thinksLow = new Set();                         // the Gemini models that refused "none"
export function isGemini(url) {
  try { return new URL(base(url)).host === (process.env.VIK_GEMINI_HOST || 'generativelanguage.googleapis.com'); } catch { return false; }
}

/**
 * The reply as it is said: without a reasoning block written INTO it (models with no reasoning field write
 * <think>…</think> first). Only at the very start, as LlmOnLan's client does: anywhere else, the model is talking
 * about the tag. The start is held back while it may still be one; a block never closed is never said.
 */
function sayable(out) {
  let head = ''; let open = true;
  return {
    push(d) {
      if (!open) { out(d); return; }
      head += d;
      const t = head.replace(/^\s+/, '');
      if (!t || '<think>'.startsWith(t)) return;                 // nothing yet, or maybe the tag
      if (t.startsWith('<think>')) {
        const end = t.indexOf('</think>');
        if (end < 0) return;                                      // the model is still thinking
        open = false;
        const rest = t.slice(end + '</think>'.length).replace(/^\s+/, '');
        if (rest) out(rest);
        return;
      }
      open = false;
      out(head);
    },
  };
}

/**
 * A reply, streamed: the same interface as the engines' generate().
 * @param {{remote: {kind: 'farm'|'service', url: string, model: string, key?: string, thinking?: boolean}, system: string,
 *   history: any[], temperature: number, maxTokens: number, onDelta: (d: string) => void}} o
 *   remote.thinking: a farm's model may think first (off by default: NO_THINKING)
 */
export function remoteGenerate({ remote, system, history, temperature, maxTokens, onDelta }) {
  const t0 = Date.now();
  const ac = new AbortController();
  let cancelled = false;
  const done = (async () => {
    let text = '';
    let firstTokenMs = null;
    const said = sayable((d) => {
      if (firstTokenMs === null) firstTokenMs = Date.now() - t0;
      text += d;
      onDelta(d);
    });
    if (!/^https?:\/\//i.test(base(remote.url))) throw new Error(`no address is set for ${label(remote)}: set it in ${where(remote)}.`);
    if (!remote.model) throw new Error(`no model is chosen for ${label(remote)}: choose it in ${where(remote)}.`);
    let res;
    const gemini = remote.kind === 'service' && isGemini(remote.url);
    /** effort: Gemini's reasoning_effort ('' for any other service, and for a farm) */
    const post = (effort) => fetch(`${base(remote.url)}/chat/completions`, {
      method: 'POST',
      signal: ac.signal,
      // a farm without a password takes any key (LlmOnLan's client sends this one); local servers take none
      headers: { 'content-type': 'application/json', authorization: `Bearer ${remote.key || 'sk-lol-lan'}` },
      body: JSON.stringify({ model: remote.model, stream: true, temperature, max_tokens: maxTokens + (effort === 'low' ? THINKING_ROOM : 0), messages: [{ role: 'system', content: system }, ...history],
        ...(remote.kind === 'farm' && !remote.thinking ? NO_THINKING : {}), ...(effort ? { reasoning_effort: effort } : {}) }),
    });
    try {
      res = await post(gemini ? (thinksLow.has(remote.model) ? 'low' : 'none') : '');
      if (gemini && res.status === 400 && !thinksLow.has(remote.model) && /thinking/i.test(await res.clone().text().catch(() => ''))) {
        thinksLow.add(remote.model);                  // this model cannot stop thinking: as little as it can
        res = await post('low');
      }
    } catch (e) {
      if (cancelled) return { text, firstTokenMs, cancelled };
      const why = (e.cause && (e.cause.code || e.cause.message)) || e.message;
      throw new Error(remote.kind === 'farm'
        ? `the LLM farm (${remote.url}) does not answer: is it on, and on this network? (${why})`
        : `${label(remote)} does not answer: is the address right${/localhost|127\.0\.0\.1/.test(remote.url) ? ', and is it running' : ', and is this computer online'}? (${why})`);
    }
    if (!res.ok) throw new Error(await refusal(res, remote));
    const decoder = new TextDecoder();
    let buf = '';
    try {
      for await (const chunk of res.body) {
        buf += decoder.decode(chunk, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') return { text, firstTokenMs, cancelled };
          let ev;
          try { ev = JSON.parse(data); } catch { continue; }
          if (ev.error) throw new Error(`${label(remote)} stopped: ${ev.error.message || JSON.stringify(ev.error)}`);
          // (a reasoning field, delta.reasoning_content or delta.reasoning, is never said)
          const d = ev.choices && ev.choices[0] && ev.choices[0].delta && ev.choices[0].delta.content;
          if (d) said.push(d);
        }
      }
    } catch (e) { if (!cancelled) throw e; }
    return { text, firstTokenMs, cancelled };
  })();
  return {
    done,
    cancel() { if (cancelled) return; cancelled = true; ac.abort(); },
  };
}

/** The models a farm or a service serves (GET <url>/models): their ids. */
export async function remoteModels({ url, key }) {
  const u = base(url);
  if (!/^https?:\/\//i.test(u)) throw new Error('The address must start with http:// or https://');
  let res;
  try {
    res = await fetch(`${u}/models`, { headers: { authorization: `Bearer ${key || 'sk-lol-lan'}` }, signal: AbortSignal.timeout(8000) });
  } catch (e) { throw new Error(`Nothing answers at ${u} (${(e.cause && (e.cause.code || e.cause.message)) || e.message}).`); }
  if (res.status === 401 || res.status === 403) throw new Error(key ? 'The key was refused.' : 'This service needs a key.');
  if (!res.ok) throw new Error(`${u} answered ${res.status}.`);
  const j = await res.json().catch(() => ({}));
  const list = Array.isArray(j.data) ? j.data : Array.isArray(j.models) ? j.models : [];
  return list.map((m) => String((m && (m.id || m.name)) || '').replace(/^models\//, '')).filter(Boolean).sort();
}

/** Why it refused, in words. */
async function refusal(res, remote) {
  const body = await res.text().catch(() => '');
  let msg = body;
  try { const j = JSON.parse(body); msg = (j.error && (j.error.message || j.error)) || j.message || body; } catch { /* not JSON */ }
  msg = String(typeof msg === 'object' ? JSON.stringify(msg) : msg).slice(0, 300);
  const it = label(remote);
  if (res.status === 401 || res.status === 403) {
    if (remote.kind === 'farm') return remote.key ? `${it} refused the password (${where(remote)}).` : `this LLM farm needs a password: type it in ${where(remote)}.`;
    return remote.key ? `${it} refused the key (${where(remote)}).` : `${it} needs a key: type it in ${where(remote)}.`;
  }
  if (res.status === 429) {
    if (remote.kind === 'farm') {
      const wait = Number(res.headers.get('retry-after'));
      return `the LLM farm is full: all its places are taken${wait > 0 ? ` (one frees in about ${Math.ceil(wait / 60)} min)` : ''}. Try again later, or ask the person running it to raise "People served at once".`;
    }
    return `${it} says there are too many requests (or the account has no credit left): wait a moment. (${msg})`;
  }
  // a farm whose model is starting, stopped or being changed by the person running it (LlmOnLan's seat gate: 503,
  // with its own sentence, which says when to try again)
  if (res.status === 503 && remote.kind === 'farm') return `the LLM farm cannot answer right now. ${msg}`;
  if ((res.status === 400 || res.status === 404) && /model/i.test(msg)) {
    return `${it} does not serve the model "${remote.model}": choose the language model again (${where(remote)}). (${msg})`;
  }
  return `${it} answered ${res.status}: ${msg}`;
}
