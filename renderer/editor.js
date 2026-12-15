(function () {
  'use strict';
  // Adapter between Quick Look and the live-markdown editor bundle (vendor/editor.bundle.js).
  const N = (window.N = window.N || {});
  const $ = (s) => document.querySelector(s);

  const host = $('#ed-host'), ta = $('#ed'), body = $('#ql-body'), qlEl = $('#ql');
  const stats = $('#ql-stats');
  const findBar = $('#ql-findbar'), findInput = $('#find-input'), findCount = $('#find-count');

  const E = (N.editor = { onInput: () => {} });
  let mode = 'write';       // 'write' (live) | 'source' (raw markdown)
  let ctl = null;           // live editor controller
  let srcDirty = false;     // raw textarea edited since it was filled

  /* ---------------- lifecycle ---------------- */
  function mount(md) {
    if (ctl) { ctl.destroy(); ctl = null; }
    host.innerHTML = '';
    ctl = window.NotesEditor.createEditor({
      element: host,
      markdown: md,
      onUpdate: () => { updateStats(); E.onInput(); },
      onOpenLink: (u) => window.api.openExternal(u),
    });
  }

  function updateStats() {
    const text = mode === 'source' ? ta.value : ctl ? ctl.getText() : '';
    const w = N.words(text);
    stats.textContent = `${w} ${w === 1 ? 'word' : 'words'} · ${text.length} characters`;
  }

  E.load = (md) => {
    closeFind();
    mode = 'write';
    body.dataset.mode = 'write';
    qlEl.dataset.mode = 'write';
    paintSeg();
    srcDirty = false;
    ta.value = '';
    mount(md || '');
    updateStats();
    body.scrollTop = 0;
    qlEl.classList.remove('scrolled');
  };

  E.value = () => (mode === 'source' ? ta.value : ctl ? ctl.getMarkdown() : '');

  // Add markdown to the end of the note (used when the assistant adds to the open note).
  E.append = (md) => {
    const add = String(md || '').trim();
    if (!add || !ctl) return;
    const cur = E.value().replace(/\s+$/, '');
    const next = (cur ? cur + '\n\n' : '') + add + '\n';
    if (mode === 'source') { ta.value = next; srcDirty = true; fit(); }
    else ctl.setMarkdown(next);
    updateStats();
    requestAnimationFrame(() => body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' }));
  };
  E.mode = () => mode;

  E.focus = (atStart) => {
    if (mode === 'source') {
      ta.focus({ preventScroll: true });
      if (atStart) ta.setSelectionRange(0, 0);
    } else if (ctl) ctl.focus(atStart ? 'start' : 'end');
  };

  function paintSeg() {
    document.querySelectorAll('#seg-mode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  }

  E.setMode = (m, focus) => {
    if (m === mode || !ctl) return;
    if (mode === 'source' && m === 'write') {
      if (srcDirty) ctl.setMarkdown(ta.value);
    } else if (mode === 'write' && m === 'source') {
      ta.value = ctl.getMarkdown();
      srcDirty = false;
    }
    mode = m;
    body.dataset.mode = m;
    qlEl.dataset.mode = m;
    paintSeg();
    updateStats();
    fit();
    if (!findBar.hidden) runFind(false);
    if (focus !== false) E.focus(false);
  };

  // hairline under the header once the page has scrolled
  body.addEventListener('scroll', () => qlEl.classList.toggle('scrolled', body.scrollTop > 4), { passive: true });

  document.querySelectorAll('#seg-mode button').forEach((b) => b.addEventListener('click', () => E.setMode(b.dataset.mode)));

  ta.addEventListener('input', () => { srcDirty = true; fit(); updateStats(); E.onInput(); });

  // Click anywhere in the blank space below the text to keep writing.
  body.addEventListener('mousedown', (e) => {
    if (mode === 'write' && ctl && (e.target === body || e.target === $('#pane-write') || e.target === host)) {
      e.preventDefault();
      ctl.focus('end');
    }
  });

  // The raw view grows with its text so the whole page (title + body) scrolls as one.
  function fit() {
    if (mode !== 'source') return;
    ta.style.height = 'auto';
    ta.style.height = Math.max(ta.scrollHeight, 240) + 'px';
  }
  window.addEventListener('resize', fit);

  /* ---------------- find in note ---------------- */
  let srcMatches = [], srcCur = -1;

  function setCount(index, count) {
    findCount.textContent = count ? `${index + 1} of ${count}` : findInput.value ? 'No results' : '';
  }

  function runFind(jump) {
    const term = findInput.value;
    if (mode === 'write') {
      if (!ctl) return;
      const r = term ? ctl.find.set(term) : (ctl.find.clear(), { count: 0, index: 0 });
      setCount(r.index, r.count);
      return;
    }
    const hs = ta.value.toLowerCase(), t = term.toLowerCase();
    srcMatches = [];
    if (t) { let i = hs.indexOf(t); while (i >= 0) { srcMatches.push(i); i = hs.indexOf(t, i + t.length); } }
    if (srcCur < 0 || srcCur >= srcMatches.length) srcCur = srcMatches.length ? 0 : -1;
    setCount(Math.max(0, srcCur), srcMatches.length);
    if (jump) showSource();
  }

  function showSource() {
    if (srcCur < 0) return;
    const at = srcMatches[srcCur];
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(at, at + findInput.value.length);
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 30;
    const cols = Math.max(20, Math.floor(ta.clientWidth / 9));
    const lines = ta.value.slice(0, at).split('\n').reduce((a, l) => a + Math.max(1, Math.ceil(l.length / cols)), 0);
    const y = ta.offsetTop + lines * lh;
    if (y < body.scrollTop + 60 || y > body.scrollTop + body.clientHeight - 90) body.scrollTop = Math.max(0, y - body.clientHeight / 2);
    findInput.focus();
  }

  function step(dir) {
    if (mode === 'write') {
      if (!ctl || !findInput.value) return;
      const r = ctl.find.step(dir);
      setCount(r.index, r.count);
      return;
    }
    if (!srcMatches.length) return runFind(true);
    srcCur = (srcCur + dir + srcMatches.length) % srcMatches.length;
    setCount(srcCur, srcMatches.length);
    showSource();
  }

  function openFind(prefill) {
    findBar.hidden = false;
    let sel = '';
    try { sel = mode === 'source' ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : String(window.getSelection()); } catch { /* ignore */ }
    if (prefill != null) findInput.value = prefill;
    else if (sel && !sel.includes('\n') && sel.length < 80) findInput.value = sel;
    findInput.focus();
    findInput.select();
    runFind(false);
  }

  function closeFind() {
    if (findBar.hidden) return;
    findBar.hidden = true;
    findInput.value = '';
    srcMatches = []; srcCur = -1;
    if (ctl) ctl.find.clear();
    findCount.textContent = '';
  }

  E.openFind = openFind;
  E.closeFind = closeFind;
  E.findOpen = () => !findBar.hidden;

  findInput.addEventListener('input', () => { srcCur = -1; runFind(true); });
  findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
  });
  $('#find-next').addEventListener('click', () => step(1));
  $('#find-prev').addEventListener('click', () => step(-1));
  $('#find-close').addEventListener('click', () => { closeFind(); E.focus(false); });
})();
