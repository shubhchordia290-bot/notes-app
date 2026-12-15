(function () {
  'use strict';
  // The optional assistant: a column beside your notes. All requests are made by the
  // main process; this file only draws the conversation and keeps the note views in step.
  const N = (window.N = window.N || {});
  const api = window.api;
  const $ = (s) => document.querySelector(s);

  const root = $('#assistant'), logEl = $('#ai-log'), input = $('#ai-input'), sendBtn = $('#ai-send');
  const ctxEl = $('#ai-context'), fine = $('#ai-fine');
  const WIDTH = 376;

  const A = (N.ai = {});
  let cfg = null;
  let open = false;
  let busy = false;
  let turns = [];   // { role: 'user' | 'assistant' | 'error', text, actions?, setup? }
  let done = [];    // every note the assistant created or added to in this conversation
  let step = '';
  let restore = null;

  /* ---------------- availability ---------------- */
  A.inset = () => (open && window.innerWidth > 820 ? WIDTH : 0);
  A.isOpen = () => open;
  A.ownsFocus = (el) => open && !!(el && el.closest && el.closest('#assistant'));

  A.configChanged = (next) => {
    cfg = next;
    const on = !!(cfg && cfg.enabled);
    $('#btn-ai').hidden = !on;
    $('#ql-ai').hidden = !on;
    if (!on && open) A.close();
    paintFine();
    if (open) draw();
  };

  function paintFine() {
    if (!cfg || !cfg.enabled) { fine.textContent = ''; return; }
    const p = cfg.providers[cfg.provider];
    fine.textContent = cfg.ready ? `Using ${cfg.model}` : 'Not set up yet';
    fine.title = cfg.ready ? `Your messages and the notes it reads are sent to ${cfg.provider === 'custom' ? 'your server' : p.company}.` : '';
  }

  /* ---------------- open / close ---------------- */
  function reflow() {
    document.body.classList.toggle('ai-open', open);
    $('#btn-ai').classList.toggle('on', open);
    $('#ql-ai').classList.toggle('on', open);
    if (N.ql) N.ql.relayout();
  }

  A.open = () => {
    if (open || !cfg || !cfg.enabled) return;
    restore = document.activeElement;
    open = true;
    root.hidden = false;
    void root.offsetWidth;
    root.classList.add('on');
    reflow();
    A.noteChanged();
    draw();
    input.focus({ preventScroll: true });
  };

  A.close = () => {
    if (!open) return;
    open = false;
    root.classList.remove('on');
    reflow();
    setTimeout(() => { if (!open) root.hidden = true; }, 340);
    if (N.ql && N.ql.isOpen()) N.editor.focus(false);
    else if (restore && document.contains(restore) && restore !== document.body) restore.focus({ preventScroll: true });
  };

  A.toggle = () => {
    if (!cfg || !cfg.enabled) { N.settings.open(); return; }
    if (open) A.close(); else A.open();
  };

  // The open note is what "this" means; show which one it is.
  A.noteChanged = () => {
    if (!open) return;
    const snap = N.ql && N.ql.isOpen() ? N.ql.snapshot() : null;
    ctxEl.hidden = !snap;
    if (snap) ctxEl.innerHTML = `${N.icon('note', 14)}<span>Reading</span><b>${N.esc(snap.title.trim() || 'Untitled')}</b>`;
    if (!turns.length) draw();
  };

  /* ---------------- drawing ---------------- */
  const STARTERS_NOTE = [
    'Summarise this note in three lines',
    'Turn this into a to-do list and add it to the note',
    'What is missing or unclear here?',
  ];
  const STARTERS_HOME = [
    'Write a note with a packing list for a weekend trip',
    'What did I write about most recently?',
    'Find my notes that mention a deadline',
  ];

  function hello() {
    if (!cfg.ready) {
      const p = cfg.providers[cfg.provider];
      const need = cfg.provider !== 'custom' && !cfg.hasKey[cfg.provider]
        ? `Add your ${N.esc(p.label)} API key to start.`
        : cfg.provider === 'custom' && !cfg.baseUrl ? 'Add your server address to start.' : 'Choose a model to start.';
      return `<div class="ai-hello"><h3>Almost ready</h3><p>${need}</p><button class="btn" data-go="settings">Open Settings</button></div>`;
    }
    const inNote = N.ql && N.ql.isOpen();
    const list = inNote ? STARTERS_NOTE : STARTERS_HOME;
    return `<div class="ai-hello">
      <h3>${inNote ? 'Ask about this note' : 'Ask about your notes'}</h3>
      <p>${inNote
        ? 'It can read the note you have open, answer questions about it and add to it.'
        : 'It can search and read your notes, write new ones and add to the ones you have.'}</p>
      <div class="ai-try">${list.map((t) => `<button data-try="${N.esc(t)}"><span>${N.icon('chevron', 12)}</span>${N.esc(t)}</button>`).join('')}</div>
    </div>`;
  }

  function chip(a) {
    return `<button class="ai-chip" data-note="${N.esc(a.id)}" title="Open this note">
      <span class="ai-chip-ico">${N.icon(a.type === 'created' ? 'note' : 'edit', 18)}</span>
      <span class="ai-chip-text"><span class="ai-chip-verb">${a.type === 'created' ? 'New note' + (a.folder ? ' in ' + N.esc(a.folder) : '') : 'Added to'}</span><span class="ai-chip-title">${N.esc(a.title)}</span></span>
      <span class="ai-chip-go">${N.icon('chevron', 15)}</span>
    </button>`;
  }

  // one chip per note, newest verb wins
  function chips(actions) {
    const seen = new Map();
    for (const a of actions || []) if (!seen.has(a.id) || a.type === 'created') seen.set(a.id, a);
    return seen.size ? `<div class="ai-chips">${Array.from(seen.values()).map(chip).join('')}</div>` : '';
  }

  function draw() {
    if (!cfg) return;
    if (!turns.length && !busy) { logEl.innerHTML = hello(); return; }
    let html = '';
    for (const t of turns) {
      if (t.role === 'user') html += `<div class="ai-msg me">${N.esc(t.text)}</div>`;
      else if (t.role === 'error') {
        html += `<div class="ai-msg err${t.quiet ? ' quiet' : ''}">${N.esc(t.text)}${t.setup ? '<button data-go="settings">Open Settings</button>' : ''}</div>${chips(t.actions)}`;
      } else html += `<div class="ai-msg"><div class="prose">${N.render(t.text)}</div>${chips(t.actions)}</div>`;
    }
    if (busy) html += `<div class="ai-pending"><span class="ai-dots"><i></i><i></i><i></i></span><span id="ai-step">${N.esc(step || 'Thinking')}</span></div>`;
    logEl.innerHTML = html;
    logEl.scrollTop = logEl.scrollHeight;
  }

  function paintSend() {
    sendBtn.dataset.icon = busy ? 'stop' : 'send';
    sendBtn.dataset.painted = '';
    N.paintIcons(sendBtn.parentElement);
    sendBtn.title = busy ? 'Stop' : 'Send (Enter)';
    sendBtn.setAttribute('aria-label', busy ? 'Stop' : 'Send');
    sendBtn.disabled = !busy && !input.value.trim();
  }

  function fit() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 168) + 'px';
  }

  /* ---------------- talking ---------------- */
  async function send(text) {
    const msg = String(text == null ? input.value : text).trim();
    if (!msg || busy || !cfg) return;
    if (!cfg.ready) { N.settings.open(); return; }

    input.value = ''; fit();
    turns.push({ role: 'user', text: msg });
    busy = true; step = '';
    paintSend(); draw();

    // Save the open note first so its id and text are current when the assistant looks.
    if (N.ql && N.ql.isOpen()) { try { await N.ql.flush(); } catch { /* it will read the live text anyway */ } }
    const openNote = N.ql && N.ql.isOpen() ? N.ql.snapshot() : null;
    const history = turns.filter((t) => t.role !== 'error').map((t) => ({ role: t.role, text: t.text }));

    let r;
    try { r = await api.ai.send({ history, openNote, log: done.map((a) => ({ type: a.type, id: a.id, title: a.title })) }); }
    catch (err) { r = { ok: false, error: 'Something went wrong inside Notes. Try again.', actions: [] }; }

    busy = false; step = '';
    const actions = r.actions || [];
    done = done.concat(actions);
    if (r.ok) turns.push({ role: 'assistant', text: r.text, actions });
    else if (r.code === 'aborted') turns.push({ role: 'error', text: 'Stopped.', quiet: true, actions }); // you asked for this; not a failure
    else turns.push({ role: 'error', text: r.error, setup: r.code === 'auth' || r.code === 'model' || r.code === 'setup', actions });
    paintSend(); draw();
    if (actions.length) { try { await N.refresh(); } catch { /* the folder watcher will catch up */ } }
    if (open) input.focus({ preventScroll: true });
  }

  api.ai.onEvent((e) => {
    if (!e) return;
    if (e.kind === 'step') {
      step = e.label;
      const el = $('#ai-step');
      if (el) el.textContent = step;
    } else if (e.kind === 'action' && e.action) {
      // Text added to the note that is open goes straight into the editor too.
      if (e.action.type === 'appended' && N.ql && N.ql.isOpen()) N.ql.appendExternal(e.action.id, e.action.content);
    }
  });

  /* ---------------- events ---------------- */
  input.addEventListener('input', () => { fit(); paintSend(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });
  sendBtn.addEventListener('click', () => { if (busy) api.ai.cancel(); else send(); });

  $('#ai-close').addEventListener('click', () => A.close());
  $('#ai-new').addEventListener('click', () => {
    if (busy) api.ai.cancel();
    turns = []; done = [];
    draw();
    input.focus({ preventScroll: true });
  });

  logEl.addEventListener('click', async (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { N.settings.open(); return; }
    const t = e.target.closest('[data-try]');
    if (t) { send(t.dataset.try); return; }
    const a = e.target.closest('a[href]');
    if (a) { e.preventDefault(); api.openExternal(a.getAttribute('href')); return; }
    const c = e.target.closest('[data-note]');
    if (c) {
      const id = c.dataset.note;
      if (N.ql.isOpen() && N.ql.currentId() === id) return;
      if (!N.state.notes.some((n) => n.id === id)) await N.refresh();
      if (!N.state.notes.some((n) => n.id === id)) { N.toast('That note has been moved or deleted'); return; }
      N.openNoteById(id);
    }
  });

  /* ---------------- boot ---------------- */
  N.paintIcons(root);
  paintSend();
  api.ai.getConfig().then(A.configChanged);
})();
