(function () {
  'use strict';
  const N = (window.N = window.N || {});
  const $ = (s) => document.querySelector(s);

  const ql = $('#ql'), scrim = $('#ql-scrim');
  const titleEl = $('#ql-title'), statusEl = $('#ql-status');
  const btnPin = $('#ql-pin'), btnFull = $('#ql-full');
  const E = N.editor;

  const Q = (N.ql = {});
  let cur = null;          // { id, pinned, isNew }
  let full = false;
  let dirty = false;
  let chain = Promise.resolve();
  let saveTimer = null;
  let busy = false;        // opening/closing animation in flight
  let idleTimer = null;

  Q.isOpen = () => !!cur;
  Q.isFull = () => full;
  Q.currentId = () => (cur ? cur.id : null);

  /* ---------------- geometry ---------------- */
  function targetRect() {
    // The assistant, when open, keeps its own column; the note centres in what is left.
    const W = window.innerWidth - (N.ai ? N.ai.inset() : 0), H = window.innerHeight;
    if (full) return { left: 0, top: 0, width: W, height: H };
    const width = Math.min(880, W - 80);
    const height = Math.min(H - 64, 900);
    return { left: Math.round((W - width) / 2), top: Math.round((H - height) / 2), width, height };
  }
  function applyGeometry() {
    const t = targetRect();
    ql.style.left = t.left + 'px';
    ql.style.top = t.top + 'px';
    ql.style.width = t.width + 'px';
    ql.style.height = t.height + 'px';
  }
  window.addEventListener('resize', () => { if (cur) applyGeometry(); });

  // Glide to a new size/position (the assistant opened or closed beside the note).
  Q.relayout = () => {
    if (!cur || busy) return;
    ql.classList.add('geo-anim');
    applyGeometry();
    setTimeout(() => ql.classList.remove('geo-anim'), 440);
  };

  // What the assistant is told about the open note: the live text, saved or not.
  Q.snapshot = () => (cur ? { id: cur.id, title: titleEl.value, content: E.value() } : null);

  // The assistant added text to the open note's file; mirror it in the editor and save the merged result.
  Q.appendExternal = (id, md) => {
    if (!cur || cur.id !== id) return false;
    E.append(md);
    dirty = true;
    Q.flush();
    return true;
  };

  /* ---------------- saving ---------------- */
  function setStatus(s) { statusEl.textContent = s; }

  function scheduleSave() {
    dirty = true;
    setStatus('Editing…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => Q.flush(), 500);
  }
  E.onInput = scheduleSave;
  titleEl.addEventListener('input', scheduleSave);

  Q.flush = (extra) => {
    clearTimeout(saveTimer);
    if (!cur || (!dirty && !extra)) return chain;
    dirty = false;
    chain = chain.then(async () => {
      if (!cur) return;
      const oldId = cur.id;
      try {
        N.ownWrite();
        const note = await window.api.save({ id: oldId, title: titleEl.value, content: E.value(), ...(extra || {}) });
        if (cur && cur.id === oldId) { cur.id = note.id; cur.pinned = note.pinned; }
        N.state.openId = cur ? cur.id : null;
        N.upsert(oldId, note);
        setStatus('Saved');
        paintPin();
      } catch (err) {
        dirty = true;
        setStatus('Couldn’t save');
        console.error(err);
      }
    });
    return chain;
  };

  function paintPin() {
    btnPin.classList.toggle('on', !!(cur && cur.pinned));
    btnPin.dataset.icon = cur && cur.pinned ? 'pinfill' : 'pin';
    btnPin.dataset.painted = '';
    N.paintIcons(btnPin);
    btnPin.title = cur && cur.pinned ? 'Unpin (Ctrl+Shift+P)' : 'Pin (Ctrl+Shift+P)';
  }

  Q.togglePin = async () => {
    if (!cur) return;
    dirty = true;
    cur.pinned = !cur.pinned;
    paintPin();
    await Q.flush({ pinned: cur.pinned });
  };

  /* ---------------- open / close (Quick Look animation) ---------------- */
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  Q.open = async (note, opts = {}) => {
    if (busy) return;
    if (cur) await Q.close({ instant: true });
    busy = true;
    cur = { id: note.id, pinned: note.pinned, isNew: !!opts.isNew };
    dirty = false;
    N.state.openId = note.id;
    N.markOpen();
    document.body.classList.add('ql-open');

    titleEl.value = note.title || '';
    E.load(note.content);
    if (N.ai) N.ai.noteChanged();
    setStatus(opts.isNew ? '' : 'Saved');
    paintPin();

    full = false;
    ql.classList.remove('is-full', 'idle', 'geo-anim');
    btnFull.dataset.icon = 'expand'; btnFull.dataset.painted = ''; N.paintIcons(btnFull);

    applyGeometry();
    scrim.hidden = false;
    ql.hidden = false;
    ql.classList.remove('is-open');
    ql.style.transition = 'none';
    scrim.classList.remove('on');

    const t = targetRect();
    const r = opts.rect;
    if (r && !reduced()) {
      ql.style.transformOrigin = '0 0';
      ql.style.transform = `translate(${r.left - t.left}px, ${r.top - t.top}px) scale(${r.width / t.width}, ${r.height / t.height})`;
      ql.style.opacity = '1';
    } else {
      ql.style.transformOrigin = '50% 50%';
      ql.style.transform = 'scale(.94)';
      ql.style.opacity = '0';
    }
    void ql.offsetWidth; // commit the starting frame

    ql.style.transition = reduced() ? 'opacity .15s' : 'transform .42s cubic-bezier(.2,.9,.22,1), opacity .22s ease';
    scrim.classList.add('on');
    ql.classList.add('is-open');
    ql.style.transform = 'none';
    ql.style.opacity = '1';

    // focus straight away so typing can begin during the animation
    if (opts.focus === 'title') titleEl.focus({ preventScroll: true });
    else E.focus(false);

    await wait(reduced() ? 160 : 430);
    ql.style.transition = '';
    busy = false;
  };

  Q.close = async (opts = {}) => {
    if (!cur || busy) return;
    busy = true;
    const closing = cur;
    clearTimeout(saveTimer);
    if (opts.skipSave) dirty = false; // otherwise flush only if something actually changed
    await Q.flush();
    E.closeFind();

    const id = cur.id;
    if (full) {
      full = false;
      window.api.setFullscreen(false);
    }

    if (opts.instant) {
      finish(id, closing);
      return;
    }

    const rect = opts.noTarget ? null : N.cardRect(id);
    ql.classList.remove('idle');
    const base = ql.getBoundingClientRect();
    ql.style.transition = reduced() ? 'opacity .15s' : 'transform .36s cubic-bezier(.3,.7,.2,1), opacity .24s ease .1s';
    scrim.classList.remove('on');
    ql.classList.remove('is-open');
    if (rect && !reduced()) {
      ql.style.transformOrigin = '0 0';
      ql.style.transform = `translate(${rect.left - base.left}px, ${rect.top - base.top}px) scale(${rect.width / base.width}, ${rect.height / base.height})`;
      ql.style.opacity = '0.0';
    } else {
      ql.style.transformOrigin = '50% 50%';
      ql.style.transform = 'scale(.96)';
      ql.style.opacity = '0';
    }
    await wait(reduced() ? 170 : 380);
    finish(id, closing);
  };

  async function finish(id, closing) {
    ql.hidden = true;
    scrim.hidden = true;
    scrim.classList.remove('on');
    ql.style.transition = '';
    ql.style.transform = '';
    ql.style.opacity = '';
    ql.classList.remove('is-full', 'idle', 'geo-anim');
    cur = null;
    busy = false;
    N.state.openId = null;
    document.body.classList.remove('ql-open');
    if (N.ai) N.ai.noteChanged();
    let discarded = false;
    try { discarded = await window.api.discardIfEmpty(id); } catch { /* ignore */ }
    await N.afterClose(id, discarded);
  }

  // Delete the open note (to the Recycle Bin) and fold the panel away.
  Q.deleteCurrent = async () => {
    if (!cur) return;
    clearTimeout(saveTimer);
    dirty = false;
    await chain;
    const id = cur.id;
    N.ownWrite();
    await window.api.trash(id);
    N.toast('Moved to Recycle Bin');
    cur.deleted = true;
    await N.removeLocal(id);
    await Q.close({ noTarget: true, skipSave: true });
  };

  /* ---------------- full screen ---------------- */
  Q.setFull = (on, fromEvent) => {
    if (!cur || full === on) return;
    full = on;
    ql.classList.add('geo-anim');
    applyGeometry();
    ql.classList.toggle('is-full', on);
    ql.classList.remove('idle');
    btnFull.dataset.icon = on ? 'shrink' : 'expand';
    btnFull.dataset.painted = '';
    N.paintIcons(btnFull);
    btnFull.title = on ? 'Exit full screen (F11 / Esc)' : 'Full screen (F11)';
    if (!fromEvent) window.api.setFullscreen(on);
    setTimeout(() => ql.classList.remove('geo-anim'), 420);
    if (on) armIdle(); else clearTimeout(idleTimer);
  };
  Q.toggleFull = () => Q.setFull(!full);

  // Zen: in full screen the chrome melts away while you write.
  function armIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (full && cur) ql.classList.add('idle'); }, 2600);
  }
  let lx = 0, ly = 0;
  ql.addEventListener('mousemove', (e) => {
    if (!full) return;
    if (Math.abs(e.clientX - lx) + Math.abs(e.clientY - ly) < 4) return;
    lx = e.clientX; ly = e.clientY;
    ql.classList.remove('idle');
    armIdle();
  });
  $('#ql-body').addEventListener('input', () => { if (full) { clearTimeout(idleTimer); ql.classList.add('idle'); } }, true);

  window.api.onFullscreen((v) => { if (cur) Q.setFull(v, true); });

  /* ---------------- header controls ---------------- */
  $('#ql-close').addEventListener('click', () => Q.close());
  scrim.addEventListener('mousedown', () => Q.close());
  btnFull.addEventListener('click', () => Q.toggleFull());
  btnPin.addEventListener('click', () => Q.togglePin());
  $('#ql-del').addEventListener('click', () => Q.deleteCurrent());
  $('#ql-find').addEventListener('click', () => (E.findOpen() ? E.closeFind() : E.openFind()));
  $('#ql-ai').addEventListener('click', () => N.ai.toggle());
  titleEl.addEventListener('input', () => { if (N.ai) N.ai.noteChanged(); });
  $('#ql-export').addEventListener('click', (e) => {
    if (!cur) return;
    const r = e.currentTarget.getBoundingClientRect();
    N.menu(r.left, r.bottom + 6, [
      { label: 'Export as Markdown…', run: async () => { await Q.flush(); window.api.exportMd(cur.id); } },
      { label: 'Export as PDF…', run: () => window.api.exportPdf({ title: titleEl.value || 'Untitled', html: N.render(E.value()) }) },
      { sep: true },
      { label: 'Show in Explorer', run: () => window.api.reveal(cur.id) },
    ], { align: 'right' });
  });

  titleEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      E.focus(e.key === 'Enter');
    }
  });
})();
