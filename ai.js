'use strict';
/* ------------------------------------------------------------------ *
 *  The optional assistant.
 *
 *  Runs entirely in the main process: the renderer never sees an API
 *  key and makes no network requests. Keys are encrypted with Windows
 *  DPAPI (Electron safeStorage) and stored under the app's user data.
 *
 *  Services: Claude (official SDK), ChatGPT (OpenAI chat completions),
 *  Gemini (generateContent), and any OpenAI-compatible server.
 *
 *  The assistant can look at notes, create notes and add to notes.
 *  It has no tool that deletes, renames or overwrites anything.
 * ------------------------------------------------------------------ */
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

const PROVIDERS = {
  anthropic: {
    label: 'Claude',
    company: 'Anthropic',
    base: '',
    keyUrl: 'https://platform.claude.com/settings/keys',
    defaultModel: 'claude-opus-5-5',
    suggested: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'],
  },
  openai: {
    label: 'ChatGPT',
    company: 'OpenAI',
    base: 'https://api.openai.com/v1',
    keyUrl: 'https://platform.openai.com/api-keys',
    defaultModel: '',
    suggested: [],
  },
  gemini: {
    label: 'Gemini',
    company: 'Google',
    base: 'https://generativelanguage.googleapis.com/v1beta',
    keyUrl: 'https://aistudio.google.com/apikey',
    defaultModel: '',
    suggested: [],
  },
  custom: {
    label: 'Other',
    company: 'your server',
    base: '',
    keyUrl: '',
    defaultModel: '',
    suggested: [],
  },
};
const IDS = Object.keys(PROVIDERS);

// Test hook: point a service at a local mock, e.g. {"openai":"http://127.0.0.1:4010/v1"}.
let OVERRIDE = {};
try { OVERRIDE = JSON.parse(process.env.NOTES_AI_ENDPOINTS || '{}') || {}; } catch { OVERRIDE = {}; }

const MAX_STEPS = 10;

class AiError extends Error {
  constructor(message, code) { super(message); this.name = 'AiError'; this.code = code || 'error'; }
}

/* ------------------------------------------------------------------ *
 *  Settings + keys
 * ------------------------------------------------------------------ */
const file = () => path.join(app.getPath('userData'), 'assistant.json');
let cfg = null;
const sessionKeys = {}; // used only when the OS can't encrypt

function load() {
  if (cfg) return cfg;
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { raw = {}; }
  cfg = {
    enabled: raw.enabled === true,
    provider: IDS.includes(raw.provider) ? raw.provider : 'anthropic',
    models: Object.assign({}, raw.models),
    baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl : '',
    keys: Object.assign({}, raw.keys),
  };
  return cfg;
}

function persist() {
  try { fs.writeFileSync(file(), JSON.stringify(cfg, null, 2), 'utf8'); } catch { /* settings are a nicety */ }
}

const canEncrypt = () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } };

function getKey(provider) {
  const c = load();
  if (sessionKeys[provider]) return sessionKeys[provider];
  const enc = c.keys[provider];
  if (!enc) return '';
  try { return safeStorage.decryptString(Buffer.from(enc, 'base64')); } catch { return ''; }
}

function setKey(provider, key) {
  if (!IDS.includes(provider)) throw new AiError('Unknown service');
  const c = load();
  const k = String(key || '').trim();
  delete sessionKeys[provider];
  if (!k) delete c.keys[provider];
  else if (canEncrypt()) c.keys[provider] = safeStorage.encryptString(k).toString('base64');
  else { delete c.keys[provider]; sessionKeys[provider] = k; } // never write a key to disk unencrypted
  persist();
  return publicConfig();
}

const modelFor = (provider) => {
  const c = load();
  return (c.models[provider] || PROVIDERS[provider].defaultModel || '').trim();
};

function baseFor(provider) {
  if (OVERRIDE[provider]) return String(OVERRIDE[provider]).replace(/\/+$/, '');
  if (provider === 'custom') return load().baseUrl.trim().replace(/\/+$/, '');
  return PROVIDERS[provider].base;
}

function publicConfig() {
  const c = load();
  const hasKey = {};
  for (const id of IDS) hasKey[id] = !!getKey(id);
  const p = c.provider;
  const keyOk = p === 'custom' ? !!baseFor('custom') : hasKey[p];
  return {
    enabled: c.enabled,
    provider: p,
    model: modelFor(p),
    models: Object.fromEntries(IDS.map((id) => [id, modelFor(id)])),
    baseUrl: c.baseUrl,
    hasKey,
    encrypted: canEncrypt(),
    ready: c.enabled && keyOk && !!modelFor(p),
    providers: Object.fromEntries(
      IDS.map((id) => [id, { label: PROVIDERS[id].label, company: PROVIDERS[id].company, keyUrl: PROVIDERS[id].keyUrl, suggested: PROVIDERS[id].suggested }])
    ),
  };
}

function setConfig(patch = {}) {
  const c = load();
  if (typeof patch.enabled === 'boolean') c.enabled = patch.enabled;
  if (IDS.includes(patch.provider)) c.provider = patch.provider;
  if (typeof patch.baseUrl === 'string') c.baseUrl = patch.baseUrl.trim();
  if (typeof patch.model === 'string') c.models[IDS.includes(patch.forProvider) ? patch.forProvider : c.provider] = patch.model.trim();
  persist();
  return publicConfig();
}

/* ------------------------------------------------------------------ *
 *  HTTP for the non-SDK services
 * ------------------------------------------------------------------ */
function friendly(status, detail, who) {
  // The service's own words help with quota and bad-request problems; for a bad key they are just noise.
  const d = detail ? ` It said: “${String(detail).replace(/\s+/g, ' ').trim().slice(0, 220)}”` : '';
  if (status === 401 || status === 403) return new AiError(`${who} rejected the API key. Check it in Settings.`, 'auth');
  if (status === 404) return new AiError(`${who} doesn't know that model. Pick another one in Settings.`, 'model');
  if (status === 429) return new AiError(`${who} says the rate limit or quota is used up. Wait a little, or check your plan.${d}`, 'rate');
  if (status >= 500) return new AiError(`${who} is having trouble right now. Try again in a moment.`, 'server');
  return new AiError(`${who} couldn't handle the request.${d}`, 'request');
}

async function http(url, { method = 'GET', headers = {}, body, signal, who }) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: Object.assign({ 'content-type': 'application/json' }, headers),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err && (err.name === 'AbortError' || (signal && signal.aborted))) throw new AiError('Stopped', 'aborted');
    throw new AiError(`Couldn't reach ${who}. Check your internet connection${who === 'your server' ? ' and the server address' : ''}.`, 'network');
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok) {
    const e = json && json.error;
    throw friendly(res.status, (e && (e.message || e.status)) || (typeof e === 'string' ? e : '') || text, who);
  }
  if (!json) throw new AiError(`${who} sent back something unreadable.`, 'server');
  return json;
}

/* ------------------------------------------------------------------ *
 *  Tools the assistant can use on notes
 * ------------------------------------------------------------------ */
const TOOLS = [
  {
    name: 'list_notes',
    description:
      'List the user\'s notes: id, title, folder, whether pinned, word count and when last edited. ' +
      'Call this to find a note before reading or adding to it.',
    params: {
      type: 'object',
      properties: { folder: { type: 'string', description: 'Only list notes in this folder. Leave out to list every note.' } },
      required: [],
    },
  },
  {
    name: 'search_notes',
    description: 'Find notes whose title or text contains the given words (case-insensitive). Returns matching notes with a short snippet around each match.',
    params: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Words to look for, exactly as they would appear in the note.' } },
      required: ['query'],
    },
  },
  {
    name: 'read_note',
    description: 'Read the full Markdown text of one note.',
    params: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The note id, as returned by list_notes or search_notes.' } },
      required: ['id'],
    },
  },
  {
    name: 'create_note',
    description: 'Create a new note. Use this whenever the user asks you to make, write, save or draft a note.',
    params: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'A short, specific title.' },
        content: { type: 'string', description: 'The note body in Markdown. Do not repeat the title as a heading.' },
        folder: { type: 'string', description: 'Optional folder name. Created if it does not exist. Leave out for no folder.' },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'append_to_note',
    description: 'Add Markdown text to the end of an existing note. The existing text is kept as it is.',
    params: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The id of the note to add to.' },
        content: { type: 'string', description: 'The Markdown text to add.' },
      },
      required: ['id', 'content'],
    },
  },
];

const STEP_LABEL = {
  list_notes: 'Looking through your notes',
  search_notes: 'Searching your notes',
  read_note: 'Reading a note',
  create_note: 'Writing a new note',
  append_to_note: 'Adding to a note',
};

const words = (s) => (String(s).trim() ? String(s).trim().split(/\s+/).length : 0);
const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));

// Returns { data, error? } — data is a plain object handed back to the model.
async function runTool(name, input, ctx) {
  const a = input && typeof input === 'object' ? input : {};
  const { ops, open, emit } = ctx;
  const fail = (message) => ({ data: { error: message }, error: true });
  const live = (n) => (open && n.id === open.id ? Object.assign({}, n, { title: open.title, content: open.content }) : n);

  try {
    if (name === 'list_notes') {
      let notes = (await ops.listNotes()).map(live);
      const folder = str(a.folder).trim();
      if (folder) notes = notes.filter((n) => n.folder.toLowerCase() === folder.toLowerCase());
      notes.sort((x, y) => y.modified - x.modified);
      return {
        data: {
          count: notes.length,
          notes: notes.map((n) => ({
            id: n.id, title: n.title || 'Untitled', folder: n.folder || null, pinned: n.pinned,
            words: words(n.content), edited: new Date(n.modified).toISOString(),
          })),
        },
      };
    }

    if (name === 'search_notes') {
      const q = str(a.query).trim().toLowerCase();
      if (!q) return fail('query is empty');
      const hits = [];
      for (const n of (await ops.listNotes()).map(live)) {
        const inTitle = (n.title || '').toLowerCase().includes(q);
        const i = n.content.toLowerCase().indexOf(q);
        if (!inTitle && i < 0) continue;
        const from = Math.max(0, i - 80);
        hits.push({
          id: n.id, title: n.title || 'Untitled', folder: n.folder || null,
          snippet: i >= 0 ? (from > 0 ? '…' : '') + n.content.slice(from, i + q.length + 160).replace(/\s+/g, ' ') : n.content.slice(0, 160).replace(/\s+/g, ' '),
        });
      }
      return { data: { count: hits.length, matches: hits.slice(0, 25), more: Math.max(0, hits.length - 25) } };
    }

    if (name === 'read_note') {
      const id = str(a.id).trim();
      if (open && id === open.id) return { data: { id, title: open.title, content: open.content } };
      const n = await ops.readNote(id).catch(() => null);
      if (!n) return fail('There is no note with that id. Call list_notes to see the ids that exist.');
      return { data: { id: n.id, title: n.title, folder: n.folder || null, content: n.content } };
    }

    if (name === 'create_note') {
      const title = str(a.title).trim().slice(0, 140);
      const content = str(a.content);
      if (!title && !content.trim()) return fail('Give the note a title or some content.');
      const folder = ops.sanitizeName(str(a.folder).replace(/[\\/]+/g, ' '));
      const n = await ops.createNote({ title, content: content.replace(/\s+$/, '') + '\n', folder });
      emit({ kind: 'action', action: { type: 'created', id: n.id, title: n.title || 'Untitled', folder: n.folder } });
      return { data: { ok: true, id: n.id, title: n.title, folder: n.folder || null } };
    }

    if (name === 'append_to_note') {
      const id = str(a.id).trim();
      const content = str(a.content).trim();
      if (!content) return fail('content is empty');
      const n = await ops.appendNote(id, content).catch(() => null);
      if (!n) return fail('There is no note with that id. Call list_notes to see the ids that exist.');
      emit({ kind: 'action', action: { type: 'appended', id: n.id, title: n.title || 'Untitled', content } });
      if (open && open.id === id) open.content = open.content.replace(/\s+$/, '') + '\n\n' + content + '\n';
      return { data: { ok: true, id: n.id, title: n.title } };
    }

    return fail(`Unknown tool: ${name}`);
  } catch (err) {
    return fail(`That didn't work: ${err && err.message ? err.message : 'unknown error'}`);
  }
}

/* ------------------------------------------------------------------ *
 *  Prompt
 * ------------------------------------------------------------------ */
const SYSTEM = `You are the assistant inside Notes, a private Markdown notes app that runs on the user's own computer. You help the user think, write and keep their notes in order.

What you can do with their notes:
- list_notes, search_notes and read_note let you look at notes.
- create_note makes a new note. append_to_note adds text to the end of an existing note.
You have no way to delete, rename or rewrite a note. If the user asks for one of those, tell them briefly that they can do it themselves in the app.

How to work:
- When the user asks you to make, save, write down, draft or add something, do it with the tools instead of only showing the text in your reply. Afterwards say in one short sentence what you created or changed; do not paste the whole note back.
- Before adding to an existing note, find its id with list_notes or search_notes, unless it is the open note described below.
- "This note", "this" or "here" means the open note, when there is one.
- Write note content in Markdown: headings (## Like this), lists (- item), to-dos (- [ ] item), tables, **bold**, *italic*. Do not put the title inside the content as a heading; the app shows the title separately.
- Give new notes short, specific titles.
- Answer questions about notes from their actual text. Read a note before describing or summarising it.
- Keep chat replies brief and plain. Reply in the language the user writes in.`;

function contextBlock({ open, folders, log }) {
  const lines = [`Today is ${new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}.`];
  lines.push(folders && folders.length ? `Folders: ${folders.join(', ')}.` : 'There are no folders yet.');
  if (log && log.length) {
    lines.push('Earlier in this conversation you:');
    for (const a of log.slice(-20)) lines.push(`- ${a.type === 'created' ? 'created' : 'added to'} the note "${a.title}" (id: ${a.id})`);
  }
  if (open) {
    lines.push('', `The user has this note open right now (id: ${open.id}).`, `Title: ${open.title || 'Untitled'}`, 'Content:', '"""', open.content || '(empty)', '"""');
  } else {
    lines.push('', 'No note is open right now; the user is looking at their list of notes.');
  }
  return lines.join('\n');
}

// user/assistant text turns only, merged so roles alternate and nothing is empty
function cleanHistory(history) {
  const out = [];
  for (const m of Array.isArray(history) ? history : []) {
    const role = m && m.role === 'assistant' ? 'assistant' : 'user';
    const text = str(m && m.text).trim();
    if (!text) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.text += '\n\n' + text;
    else out.push({ role, text });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

/* ------------------------------------------------------------------ *
 *  Claude — official SDK
 * ------------------------------------------------------------------ */
// Models whose safety classifiers can decline a request; these get Anthropic's server-side fallback.
const CLAUDE_FALLBACK = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);

function claudeClient() {
  const mod = require('@anthropic-ai/sdk');
  const Anthropic = mod.default || mod;
  // Address and credential are stated outright so stray ANTHROPIC_* environment
  // variables on this PC can never redirect the request or swap the key.
  const client = new Anthropic({
    apiKey: getKey('anthropic'),
    authToken: null,
    baseURL: OVERRIDE.anthropic || 'https://api.anthropic.com',
    maxRetries: 2,
  });
  return { Anthropic, client };
}

function claudeError(Anthropic, err) {
  if (err instanceof AiError) return err;
  if (err instanceof Anthropic.APIUserAbortError) return new AiError('Stopped', 'aborted');
  // the API's own sentence, without the status code and JSON wrapper the SDK puts around it
  const said = (err && err.error && err.error.error && err.error.error.message) || '';
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return friendly(401, said, 'Claude');
  if (err instanceof Anthropic.NotFoundError) return friendly(404, said, 'Claude');
  if (err instanceof Anthropic.RateLimitError) return friendly(429, said, 'Claude');
  if (err instanceof Anthropic.APIConnectionError) return new AiError("Couldn't reach Claude. Check your internet connection.", 'network');
  if (err instanceof Anthropic.APIError) return friendly(err.status || 400, said, 'Claude');
  return new AiError(err && err.message ? err.message : 'Something went wrong.');
}

async function chatClaude({ model, history, context, signal, exec }) {
  const { Anthropic, client } = claudeClient();
  const tools = TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.params }));
  const messages = history.map((m) => ({ role: m.role, content: m.text }));
  // Stable instructions first, the changing context last.
  const system = [{ type: 'text', text: SYSTEM }, { type: 'text', text: context }];
  const withFallback = CLAUDE_FALLBACK.has(model);
  const textOf = (res) => res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      // No `thinking` / effort settings: each model then runs with its own defaults,
      // which keeps every model in the picker working.
      const params = { model, max_tokens: 16000, system, tools, messages };
      const res = withFallback
        ? await client.beta.messages.create(
            Object.assign({}, params, { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
            { signal }
          )
        : await client.messages.create(params, { signal });

      if (res.stop_reason === 'refusal') {
        return textOf(res) || 'Claude declined to answer that. Try asking in a different way.';
      }
      if (res.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: res.content });
        continue;
      }
      const uses = res.content.filter((b) => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !uses.length) {
        const text = textOf(res);
        return res.stop_reason === 'max_tokens' ? `${text}\n\n*(The reply was cut off because it got too long.)*` : text;
      }
      // Hand the whole turn back unchanged (thinking and fallback blocks included).
      messages.push({ role: 'assistant', content: res.content });
      const results = [];
      for (const u of uses) {
        const r = await exec(u.name, u.input);
        results.push(Object.assign({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(r.data) }, r.error ? { is_error: true } : {}));
      }
      messages.push({ role: 'user', content: results });
    }
    return '';
  } catch (err) {
    throw claudeError(Anthropic, err);
  }
}

async function modelsClaude() {
  const { Anthropic, client } = claudeClient();
  try {
    const out = [];
    for await (const m of client.models.list()) out.push({ id: m.id, label: m.display_name || m.id });
    return out;
  } catch (err) {
    throw claudeError(Anthropic, err);
  }
}

/* ------------------------------------------------------------------ *
 *  ChatGPT and OpenAI-compatible servers — chat completions
 * ------------------------------------------------------------------ */
function openaiHeaders(provider) {
  const key = getKey(provider);
  return key ? { authorization: `Bearer ${key}` } : {};
}

async function chatOpenAI({ provider, model, history, context, signal, exec }) {
  const who = provider === 'custom' ? 'your server' : 'ChatGPT';
  const base = baseFor(provider);
  if (!base) throw new AiError('Add the server address in Settings first.', 'setup');
  const tools = TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.params } }));
  const messages = [{ role: 'system', content: `${SYSTEM}\n\n${context}` }].concat(history.map((m) => ({ role: m.role, content: m.text })));

  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await http(`${base}/chat/completions`, {
      method: 'POST', headers: openaiHeaders(provider), body: { model, messages, tools }, signal, who,
    });
    const msg = res.choices && res.choices[0] && res.choices[0].message;
    if (!msg) throw new AiError(`${who} sent back an empty reply.`, 'server');
    const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls.filter((c) => c && c.function) : [];
    if (!calls.length) return str(msg.content).trim() || str(msg.refusal).trim();
    messages.push(msg);
    for (const c of calls) {
      let args = {};
      try { args = JSON.parse(c.function.arguments || '{}'); } catch { args = {}; }
      const r = await exec(c.function.name, args);
      messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(r.data) });
    }
  }
  return '';
}

async function modelsOpenAI(provider) {
  const who = provider === 'custom' ? 'your server' : 'ChatGPT';
  const base = baseFor(provider);
  if (!base) throw new AiError('Add the server address first.', 'setup');
  const res = await http(`${base}/models`, { headers: openaiHeaders(provider), who });
  let list = Array.isArray(res.data) ? res.data : [];
  if (provider === 'openai') {
    list = list.filter((m) => /^(gpt-|o\d|chatgpt-)/.test(m.id) && !/(audio|realtime|tts|transcribe|image|embedding|search|instruct|moderation|whisper|dall-e)/.test(m.id));
  }
  list.sort((a, b) => (b.created || 0) - (a.created || 0) || String(a.id).localeCompare(String(b.id)));
  return list.map((m) => ({ id: m.id, label: m.id }));
}

/* ------------------------------------------------------------------ *
 *  Gemini — generateContent
 * ------------------------------------------------------------------ */
function geminiSchema(s) {
  const out = { type: String(s.type).toUpperCase() };
  if (s.description) out.description = s.description;
  if (s.properties) {
    out.properties = {};
    for (const [k, v] of Object.entries(s.properties)) out.properties[k] = geminiSchema(v);
  }
  if (s.required && s.required.length) out.required = s.required;
  return out;
}

async function chatGemini({ model, history, context, signal, exec }) {
  const base = baseFor('gemini');
  const headers = { 'x-goog-api-key': getKey('gemini') };
  const tools = [{ functionDeclarations: TOOLS.map((t) => ({ name: t.name, description: t.description, parameters: geminiSchema(t.params) })) }];
  const contents = history.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] }));
  const id = model.replace(/^models\//, '');

  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await http(`${base}/models/${encodeURIComponent(id)}:generateContent`, {
      method: 'POST', headers, signal, who: 'Gemini',
      body: { systemInstruction: { parts: [{ text: `${SYSTEM}\n\n${context}` }] }, contents, tools },
    });
    const cand = res.candidates && res.candidates[0];
    if (!cand || !cand.content) {
      const why = (res.promptFeedback && res.promptFeedback.blockReason) || (cand && cand.finishReason) || '';
      return `Gemini didn't answer that${why ? ` (${String(why).toLowerCase().replace(/_/g, ' ')})` : ''}. Try asking in a different way.`;
    }
    const parts = Array.isArray(cand.content.parts) ? cand.content.parts : [];
    const calls = parts.filter((p) => p && p.functionCall);
    if (!calls.length) return parts.filter((p) => p && typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim();
    // Echo the model's turn back exactly as it came (it can carry thought signatures).
    contents.push(cand.content);
    const replies = [];
    for (const p of calls) {
      const r = await exec(p.functionCall.name, p.functionCall.args || {});
      const fr = { name: p.functionCall.name, response: r.data };
      if (p.functionCall.id) fr.id = p.functionCall.id;
      replies.push({ functionResponse: fr });
    }
    contents.push({ role: 'user', parts: replies });
  }
  return '';
}

async function modelsGemini() {
  const res = await http(`${baseFor('gemini')}/models?pageSize=200`, { headers: { 'x-goog-api-key': getKey('gemini') }, who: 'Gemini' });
  const list = (Array.isArray(res.models) ? res.models : []).filter(
    (m) =>
      /^models\/gemini/.test(m.name || '') &&
      (m.supportedGenerationMethods || []).includes('generateContent') &&
      !/(embedding|tts|image|audio|live|robotics|computer-use)/.test(m.name)
  );
  return list.map((m) => ({ id: m.name.replace(/^models\//, ''), label: m.displayName || m.name.replace(/^models\//, '') })).reverse();
}

/* ------------------------------------------------------------------ *
 *  Entry points
 * ------------------------------------------------------------------ */
async function listModels(provider) {
  const p = IDS.includes(provider) ? provider : load().provider;
  if (p !== 'custom' && !getKey(p)) throw new AiError('Save an API key first.', 'setup');
  if (p === 'anthropic') return modelsClaude();
  if (p === 'gemini') return modelsGemini();
  return modelsOpenAI(p);
}

// A sensible first pick from a freshly loaded list.
function recommend(provider, models) {
  const ids = models.map((m) => m.id);
  if (!ids.length) return '';
  if (provider === 'anthropic') return ids.includes('claude-opus-5-5') ? 'claude-opus-5-5' : ids[0];
  const version = (id) => { const m = id.match(/(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };
  const best = (re) => ids.filter((id) => re.test(id)).sort((a, b) => version(b) - version(a))[0];
  if (provider === 'openai') return best(/^gpt-\d+(\.\d+)?$/) || best(/^gpt-[\d.]+(-mini)?$/) || ids[0];
  if (provider === 'gemini') return best(/^gemini-[\d.]+-flash$/) || best(/^gemini-[\d.]+-pro$/) || ids[0];
  return ids[0];
}

let inflight = null;

async function send(payload, ops, emit) {
  const c = load();
  if (!c.enabled) throw new AiError('The assistant is turned off. Turn it on in Settings.', 'setup');
  const provider = c.provider;
  const model = modelFor(provider);
  if (provider !== 'custom' && !getKey(provider)) throw new AiError(`Add your ${PROVIDERS[provider].label} API key in Settings first.`, 'setup');
  if (!model) throw new AiError('Choose a model in Settings first.', 'setup');

  const history = cleanHistory(payload && payload.history);
  if (!history.length || history[history.length - 1].role !== 'user') throw new AiError('There is nothing to send.');

  const o = payload && payload.openNote;
  const open = o && typeof o.id === 'string' ? { id: o.id, title: str(o.title), content: str(o.content) } : null;
  const folders = await ops.listFolders().catch(() => []);
  const context = contextBlock({ open, folders, log: Array.isArray(payload.log) ? payload.log : [] });

  if (inflight) inflight.abort();
  const ctl = new AbortController();
  inflight = ctl;

  const actions = [];
  const toolCtx = {
    ops, open,
    emit: (e) => { if (e.kind === 'action') actions.push(e.action); emit(e); },
  };
  const exec = async (name, input) => {
    if (ctl.signal.aborted) throw new AiError('Stopped', 'aborted');
    emit({ kind: 'step', name, label: STEP_LABEL[name] || 'Working' });
    return runTool(name, input, toolCtx);
  };

  try {
    const args = { provider, model, history, context, signal: ctl.signal, exec };
    let text;
    if (provider === 'anthropic') text = await chatClaude(args);
    else if (provider === 'gemini') text = await chatGemini(args);
    else text = await chatOpenAI(args);
    if (!text) text = actions.length ? 'Done.' : 'I have nothing to add.';
    return { ok: true, text, actions };
  } catch (err) {
    const e = err instanceof AiError ? err : new AiError(err && err.message ? err.message : 'Something went wrong.');
    return { ok: false, error: e.message, code: e.code, actions };
  } finally {
    if (inflight === ctl) inflight = null;
  }
}

function cancel() { if (inflight) inflight.abort(); return true; }

function wire(ipcMain, ops, emit) {
  const h = (ch, fn) => ipcMain.handle(ch, async (_e, ...args) => fn(...args));
  h('ai:getConfig', () => publicConfig());
  h('ai:setConfig', (patch) => setConfig(patch));
  h('ai:setKey', (provider, key) => setKey(provider, key));
  h('ai:models', async (provider) => {
    try {
      const models = await listModels(provider);
      return { ok: true, models, recommended: recommend(provider, models) };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Could not load the list.' };
    }
  });
  h('ai:send', (payload) => send(payload || {}, ops, emit));
  h('ai:cancel', () => cancel());
}

module.exports = { wire };
