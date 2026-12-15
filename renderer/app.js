(function () {
  'use strict';
  const N = (window.N = window.N || {});
  const api = window.api;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  const ls = {
    get: (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  };

  const state = (N.state = {
    notes: [], folders: [], root: '',
    view: ls.get('view', 'all'),
    sort: ls.get('sort', 'edited'),
    layout: ls.get('layout', 'grid'),
    query: '',
    selectedId: null,
    openId: null,
    fs: false,
  });

  const content = $('#content'), emptyEl = $('#empty'), searchEl = $('#search');
  let lastOwn = 0;
  N.ownWrite = () => { lastOwn = Date.now(); };

  const byId = (id) => state.notes.find((n) => n.id === id);
  const cssId = (id) => CSS.escape(id);
  const cardEl = (id) => content.querySelector(`.card[data-id="${cssId(id)}"]`);

  /* ================================================================ *
   *  Toast + context menu
   * ================================================================ */
  let toastTimer = null;
  N.toast = (msg) => {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    requestAnimationFrame(() => t.classList.add('on'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.classList.remove('on'); setTimeout(() => (t.hidden = true), 250); }, 2200);
  };

  const menuEl = $('#menu');
  function closeMenu() { menuEl.hidden = true; menuEl.innerHTML = ''; }
  N.menuOpen = () => !menuEl.hidden;
  N.closeMenu = closeMenu;
  N.menu = (x, y, items, opts = {}) => {
    menuEl.innerHTML = '';
    items.forEach((it) => {
      if (it.sep) { menuEl.appendChild(Object.assign(document.createElement('div'), { className: 'm-sep' })); return; }
      if (it.header) { menuEl.appendChild(Object.assign(document.createElement('div'), { className: 'm-head', textContent: it.header })); return; }
      const b = document.createElement('button');
      b.className = 'm-item' + (it.danger ? ' danger' : '');
      b.innerHTML = `<span class="m-check">${it.checked ? '✓' : ''}</span><span class="m-label"></span>` + (it.hint ? `<span class="m-hint">${N.esc(it.hint)}</span>` : '');
      b.querySelector('.m-label').textContent = it.label;
      b.addEventListener('click', () => { closeMenu(); it.run && it.run(); });
      menuEl.appendChild(b);
    });
    menuEl.hidden = false;
    const w = menuEl.offsetWidth, h = menuEl.offsetHeight;
    let left = opts.align === 'right' ? x - w : x;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - h - 8));
    menuEl.style.left = left + 'px';
    menuEl.style.top = top + 'px';
  };
  document.addEventListener('mousedown', (e) => { if (!menuEl.hidden && !menuEl.contains(e.target)) closeMenu(); }, true);
  window.addEventListener('blur', closeMenu);

  /* ================================================================ *
   *  Data
   * ================================================================ */
  N.refresh = async () => {
    const r = await api.list();
    state.notes = r.notes; state.folders = r.folders; state.root = r.root;
    if (state.view.startsWith('folder:') && !state.folders.includes(state.view.slice(7))) state.view = 'all';
    N.draw();
  };

  N.upsert = (oldId, note) => {
    const i = state.notes.findIndex((n) => n.id === oldId);
    if (i >= 0) state.notes[i] = note; else state.notes.push(note);
    if (state.selectedId === oldId) state.selectedId = note.id;
    if (state.openId === oldId) state.openId = note.id;
    schedDraw();
  };
  N.removeLocal = async (id) => {
    state.notes = state.notes.filter((n) => n.id !== id);
    if (state.selectedId === id) state.selectedId = null;
    N.draw();
  };

  let drawQueued = false;
  function schedDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => { drawQueued = false; N.draw(); });
  }

  api.onChanged(() => {
    if (Date.now() - lastOwn < 900) return;
    N.refresh();
  });
  api.onFullscreen((v) => { state.fs = v; document.body.classList.toggle('is-fullscreen', v); });

  /* ================================================================ *
   *  Filtering / sorting
   * ================================================================ */
  function visibleNotes() {
    const q = state.query.trim().toLowerCase();
    let list = state.notes;
    if (q) {
      list = list.filter((n) => (n.title || '').toLowerCase().includes(q) || n.content.toLowerCase().includes(q));
    } else if (state.view === 'pinned') list = list.filter((n) => n.pinned);
    else if (state.view.startsWith('folder:')) list = list.filter((n) => n.folder === state.view.slice(7));
    const cmp = {
      edited: (a, b) => b.modified - a.modified,
      created: (a, b) => b.created - a.created,
      title: (a, b) => (a.title || 'Untitled').localeCompare(b.title || 'Untitled', undefined, { sensitivity: 'base' }),
    }[state.sort];
    return list.slice().sort(cmp);
  }

  /* ================================================================ *
   *  Rendering
   * ================================================================ */
  function hl(text, q) {
    if (!q) return N.esc(text);
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return N.esc(text);
    return N.esc(text.slice(0, i)) + '<mark>' + N.esc(text.slice(i, i + q.length)) + '</mark>' + hl(text.slice(i + q.length), q);
  }

  function excerpt(n, q) {
    const plain = N.plain(n.content);
    if (!q) return N.esc(plain.slice(0, 420));
    const i = plain.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return N.esc(plain.slice(0, 260));
    const start = Math.max(0, i - 50);
    return (start > 0 ? '…' : '') + hl(plain.slice(start, start + 300), q);
  }

  // The page in miniature: the note's own markdown, rendered small. Cached per saved version.
  const miniCache = new Map();
  function miniHTML(n) {
    const key = n.id + '|' + n.modified;
    let html = miniCache.get(key);
    if (html === undefined) {
      html = n.content.trim() ? N.render(n.content.slice(0, 2400)) : '';
      if (miniCache.size > 600) miniCache.clear();
      miniCache.set(key, html);
    }
    return html;
  }

  function cardHTML(n, q) {
    const date = N.fmtDate(state.sort === 'created' ? n.created : n.modified);
    const meta = N.esc(date) + (n.folder ? ' in ' + N.esc(n.folder) : '');
    const title = n.title && n.title.trim() ? hl(n.title, q) : '<span class="ph">Untitled</span>';
    const cls = ['card', n.id === state.selectedId ? 'is-selected' : '', n.id === state.openId ? 'is-open' : ''].join(' ');
    const btn = (act, ico, label) => `<button class="ca" data-act="${act}" title="${label}" aria-label="${label}">${N.icon(ico, 16)}</button>`;
    const actions = `<span class="card-actions">
          ${btn('open', 'open', 'Open (Enter)')}
          ${btn('rename', 'edit', 'Rename (F2)')}
          ${btn('pin', n.pinned ? 'pinfill' : 'pin', n.pinned ? 'Unpin' : 'Pin')}
          ${btn('dup', 'copy', 'Duplicate (Ctrl+D)')}
          ${btn('del', 'trash', 'Delete (Del)')}
        </span>`;
    const open = `<article class="${cls}" data-id="${N.esc(n.id)}" tabindex="${n.id === state.selectedId ? 0 : -1}" draggable="true" role="button" aria-label="${N.esc(n.title || 'Untitled')}">`;

    if (state.layout === 'list') {
      const line = excerpt(n, q).replace(/\n+/g, ' ');
      return `${open}
        <h3 class="row-title">${n.pinned ? `<span class="row-pin" title="Pinned">${N.icon('pinfill', 12)}</span>` : ''}${title}</h3>
        <span class="row-text">${line}</span>
        <span class="card-meta">${meta}</span>
        ${actions}
      </article>`;
    }

    // While searching, show the matching passage; otherwise the page itself.
    const body = q
      ? `<div class="sheet-snip">${excerpt(n, q)}</div>`
      : miniHTML(n) ? `<div class="mini">${miniHTML(n)}</div>` : '<div class="sheet-none">Nothing written yet</div>';
    return `${open}
      <div class="sheet${n.pinned ? ' is-pinned' : ''}">
        <div class="sheet-page"><h3 class="sheet-title">${title}</h3>${body}</div>
        ${n.pinned ? `<span class="sheet-pin" title="Pinned">${N.icon('pinfill', 13)}</span>` : ''}
        ${actions}
      </div>
      <div class="card-meta">${meta}</div>
    </article>`;
  }

  function viewTitle() {
    if (state.query.trim()) return 'Search';
    if (state.view === 'pinned') return 'Pinned';
    if (state.view.startsWith('folder:')) return state.view.slice(7);
    return 'All Notes';
  }

  N.draw = () => {
    const q = state.query.trim();
    const list = visibleNotes();

    // header
    $('#view-title').textContent = viewTitle();
    $('#view-sub').textContent = q
      ? `${list.length} ${list.length === 1 ? 'result' : 'results'} for “${q}”`
      : `${list.length} ${list.length === 1 ? 'note' : 'notes'}`;
    document.body.classList.toggle('layout-list', state.layout === 'list');
    const lb = $('#btn-layout');
    lb.dataset.icon = state.layout === 'grid' ? 'list' : 'grid'; lb.dataset.painted = '';
    lb.title = state.layout === 'grid' ? 'Show as a list' : 'Show as pages';
    N.paintIcons(lb);

    // body
    if (!list.length) {
      content.innerHTML = '';
      emptyEl.hidden = false;
      emptyEl.innerHTML = q
        ? `<div class="empty-art">${N.icon('search', 28)}</div><h2>No results</h2><p>Nothing matches “${N.esc(q)}”.</p>`
        : `<div class="empty-art">${N.icon('edit', 28)}</div><h2>${state.view === 'pinned' ? 'No pinned notes' : 'No notes yet'}</h2>
           <p>${state.view === 'pinned' ? 'Pin a note to keep it close.' : 'Press Ctrl+N to start a blank page.'}</p>
           ${state.view === 'pinned' ? '' : '<button class="pill" id="empty-new">New note</button>'}`;
      const en = $('#empty-new'); if (en) en.onclick = () => N.newNote();
    } else {
      emptyEl.hidden = true;
      const pinned = !q && state.view !== 'pinned' ? list.filter((n) => n.pinned) : [];
      const rest = pinned.length ? list.filter((n) => !n.pinned) : list;
      let html = '';
      if (pinned.length) {
        html += `<h2 class="sec-title">Pinned</h2><div class="grid">${pinned.map((n) => cardHTML(n, q)).join('')}</div>`;
        if (rest.length) html += `<h2 class="sec-title">${state.view.startsWith('folder:') ? 'Notes' : 'Notes'}</h2>`;
      }
      if (rest.length) html += `<div class="grid">${rest.map((n) => cardHTML(n, q)).join('')}</div>`;
      content.innerHTML = html;
      if (!state.selectedId || !list.some((n) => n.id === state.selectedId)) {
        state.selectedId = list[0].id;
        const c = cardEl(state.selectedId);
        if (c) { c.classList.add('is-selected'); c.tabIndex = 0; }
      }
    }
    drawSidebar();
  };

  function drawSidebar() {
    $('#count-all').textContent = state.notes.length || '';
    $('#count-pinned').textContent = state.notes.filter((n) => n.pinned).length || '';
    $$('.sb-item[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === state.view && !state.query.trim()));
    const fl = $('#folder-list');
    if (fl.querySelector('input')) return; // don't clobber an inline edit
    fl.innerHTML = state.folders.map((f) => {
      const v = 'folder:' + f;
      const c = state.notes.filter((n) => n.folder === f).length;
      return `<button class="sb-item${state.view === v && !state.query.trim() ? ' on' : ''}" data-view="${N.esc(v)}" data-folder="${N.esc(f)}">
        <span class="sb-ico">${N.icon('folder', 18)}</span><span class="sb-label">${N.esc(f)}</span><span class="sb-count">${c || ''}</span></button>`;
    }).join('') || '<div class="sb-hint">No folders yet</div>';
  }

  /* ================================================================ *
   *  Selection / navigation
   * ================================================================ */
  function select(id, opts = {}) {
    if (state.selectedId && state.selectedId !== id) {
      const old = cardEl(state.selectedId);
      if (old) { old.classList.remove('is-selected'); old.tabIndex = -1; }
    }
    state.selectedId = id;
    const el = id && cardEl(id);
    if (!el) return;
    el.classList.add('is-selected');
    el.tabIndex = 0;
    if (opts.focus) el.focus({ preventScroll: true });
    if (opts.scroll) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function move(dir) {
    const cards = $$('.card', content);
    if (!cards.length) return;
    let i = cards.findIndex((c) => c.dataset.id === state.selectedId);
    if (i < 0) return select(cards[0].dataset.id, { focus: true, scroll: true });
    if (dir === 'left') i = Math.max(0, i - 1);
    else if (dir === 'right') i = Math.min(cards.length - 1, i + 1);
    else {
      const r = cards[i].getBoundingClientRect(), cx = r.left + r.width / 2;
      const cands = cards.filter((c) => {
        const b = c.getBoundingClientRect();
        return dir === 'down' ? b.top > r.top + r.height / 2 : b.bottom < r.top + r.height / 2;
      });
      if (!cands.length) return;
      const rowTop = dir === 'down' ? Math.min(...cands.map((c) => c.getBoundingClientRect().top)) : Math.max(...cands.map((c) => c.getBoundingClientRect().top));
      const row = cands.filter((c) => Math.abs(c.getBoundingClientRect().top - rowTop) < 8);
      const best = row.reduce((a, b) => {
        const da = Math.abs(a.getBoundingClientRect().left + a.offsetWidth / 2 - cx);
        const db = Math.abs(b.getBoundingClientRect().left + b.offsetWidth / 2 - cx);
        return db < da ? b : a;
      });
      i = cards.indexOf(best);
    }
    select(cards[i].dataset.id, { focus: true, scroll: true });
  }

  N.cardRect = (id) => {
    const card = cardEl(id);
    if (!card) return null;
    const r = (card.querySelector('.sheet') || card).getBoundingClientRect(); // the page itself grows into Quick Look
    const top = $('#toolbar').getBoundingClientRect().bottom;
    if (r.bottom < top || r.top > window.innerHeight || r.width < 4) return null;
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  };
  N.markOpen = () => {
    $$('.card.is-open', content).forEach((c) => c.classList.remove('is-open'));
    const c = state.openId && cardEl(state.openId);
    if (c) c.classList.add('is-open');
  };

  N.afterClose = async (id, discarded) => {
    state.openId = null;
    await N.refresh();
    const target = discarded ? null : byId(id) ? id : null;
    if (target) {
      select(target, { focus: true, scroll: true });
    } else if (state.selectedId) select(state.selectedId, { focus: true });
  };

  /* ================================================================ *
   *  Actions
   * ================================================================ */
  N.openNoteById = async (id, opts = {}) => {
    const n = byId(id);
    if (!n) return;
    select(id);
    const rect = N.cardRect(id);
    N.ql.open(n, { rect, focus: opts.focus });
  };

  N.newNote = async () => {
    const folder = !state.query.trim() && state.view.startsWith('folder:') ? state.view.slice(7) : '';
    N.ownWrite();
    const note = await api.create({ folder, title: '', content: '' });
    state.notes.unshift(note);
    state.selectedId = note.id;
    if (state.query) { state.query = ''; searchEl.value = ''; }
    N.draw();
    const b = $('#btn-new').getBoundingClientRect();
    const rect = N.cardRect(note.id) || { left: b.left, top: b.top, width: b.width, height: b.height };
    N.ql.open(note, { rect, isNew: true, focus: 'title' });
  };

  async function trashNote(id) {
    const n = byId(id);
    if (!n) return;
    const list = $$('.card', content).map((c) => c.dataset.id);
    const i = list.indexOf(id);
    const next = list[i + 1] || list[i - 1] || null;
    N.ownWrite();
    await api.trash(id);
    state.notes = state.notes.filter((x) => x.id !== id);
    state.selectedId = next;
    N.draw();
    if (next) select(next, { focus: true });
    N.toast('Moved to Recycle Bin');
  }

  async function duplicate(id) {
    N.ownWrite();
    const copy = await api.duplicate(id);
    state.notes.push(copy);
    state.selectedId = copy.id;
    N.draw();
    select(copy.id, { focus: true, scroll: true });
    N.toast('Duplicated');
  }

  async function togglePin(id) {
    const n = byId(id);
    if (!n) return;
    N.ownWrite();
    const upd = await api.save({ id, pinned: !n.pinned });
    N.upsert(id, upd);
    N.toast(upd.pinned ? 'Pinned' : 'Unpinned');
  }

  async function moveTo(id, folder) {
    N.ownWrite();
    const upd = await api.move(id, folder);
    N.upsert(id, upd);
    N.toast(folder ? `Moved to “${folder}”` : 'Moved to All Notes');
  }

  function renameInline(id) {
    // Rename = open Quick Look with the title selected.
    const n = byId(id);
    if (!n) return;
    select(id);
    N.ql.open(n, { rect: N.cardRect(id), focus: 'title' }).then(() => {});
    setTimeout(() => $('#ql-title').select(), 60);
  }

  function act(name, id, el) {
    switch (name) {
      case 'open': return N.openNoteById(id);
      case 'rename': return renameInline(id);
      case 'pin': return togglePin(id);
      case 'dup': return duplicate(id);
      case 'del': return trashNote(id);
      case 'more': { const r = el.getBoundingClientRect(); return noteMenu(id, r.left, r.bottom + 4); }
    }
  }

  function noteMenu(id, x, y) {
    const n = byId(id);
    if (!n) return;
    const items = [
      { label: 'Open', hint: 'Enter', run: () => N.openNoteById(id) },
      { label: 'Rename', run: () => renameInline(id) },
      { label: n.pinned ? 'Unpin' : 'Pin', hint: 'Ctrl+Shift+P', run: () => togglePin(id) },
      { label: 'Duplicate', hint: 'Ctrl+D', run: () => duplicate(id) },
    ];
    const targets = state.folders.filter((f) => f !== n.folder);
    if (targets.length || n.folder) {
      items.push({ sep: true }, { header: 'Move to' });
      if (n.folder) items.push({ label: 'All Notes (no folder)', run: () => moveTo(id, '') });
      targets.forEach((f) => items.push({ label: f, run: () => moveTo(id, f) }));
    }
    items.push(
      { sep: true },
      { label: 'Export as Markdown…', run: () => api.exportMd(id) },
      { label: 'Export as PDF…', run: () => api.exportPdf({ title: n.title || 'Untitled', html: N.render(n.content) }) },
      { label: 'Show in Explorer', run: () => api.reveal(id) },
      { sep: true },
      { label: 'Delete', hint: 'Del', danger: true, run: () => trashNote(id) }
    );
    N.menu(x, y, items);
  }

  /* ================================================================ *
   *  Grid events
   * ================================================================ */
  content.addEventListener('click', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    const btn = e.target.closest('[data-act]');
    if (btn) { e.stopPropagation(); act(btn.dataset.act, card.dataset.id, btn); return; }
    select(card.dataset.id, { focus: true });
  });
  content.addEventListener('dblclick', (e) => {
    const card = e.target.closest('.card');
    if (card && !e.target.closest('[data-act]')) N.openNoteById(card.dataset.id);
  });
  content.addEventListener('contextmenu', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    e.preventDefault();
    select(card.dataset.id, { focus: true });
    noteMenu(card.dataset.id, e.clientX, e.clientY);
  });
  content.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    e.dataTransfer.setData('text/x-note', card.dataset.id);
    e.dataTransfer.effectAllowed = 'move';
    card.classList.add('dragging');
  });
  content.addEventListener('dragend', (e) => { const c = e.target.closest('.card'); if (c) c.classList.remove('dragging'); });

  /* ================================================================ *
   *  Sidebar
   * ================================================================ */
  function setView(v) {
    state.view = v;
    ls.set('view', v);
    if (state.query) { state.query = ''; searchEl.value = ''; }
    state.selectedId = null;
    N.draw();
    $('#scroll').scrollTop = 0;
  }

  $('#sidebar').addEventListener('click', (e) => {
    const it = e.target.closest('.sb-item[data-view]');
    if (it && !e.target.closest('input')) setView(it.dataset.view);
  });
  $('#sidebar').addEventListener('contextmenu', (e) => {
    const it = e.target.closest('.sb-item[data-folder]');
    if (!it) return;
    e.preventDefault();
    const f = it.dataset.folder;
    N.menu(e.clientX, e.clientY, [
      { label: 'Rename folder', run: () => inlineFolder(it, f) },
      { label: 'Show in Explorer', run: () => api.openRoot() },
      { sep: true },
      { label: 'Delete folder…', danger: true, run: () => deleteFolder(f) },
    ]);
  });
  // drag notes onto folders
  $('#sidebar').addEventListener('dragover', (e) => {
    const it = e.target.closest('.sb-item[data-view]');
    if (!it || !e.dataTransfer.types.includes('text/x-note')) return;
    e.preventDefault();
    $$('.sb-item.drop').forEach((x) => x.classList.remove('drop'));
    it.classList.add('drop');
  });
  $('#sidebar').addEventListener('dragleave', (e) => { const it = e.target.closest('.sb-item'); if (it) it.classList.remove('drop'); });
  $('#sidebar').addEventListener('drop', async (e) => {
    const it = e.target.closest('.sb-item[data-view]');
    $$('.sb-item.drop').forEach((x) => x.classList.remove('drop'));
    if (!it) return;
    const id = e.dataTransfer.getData('text/x-note');
    if (!id) return;
    e.preventDefault();
    const v = it.dataset.view;
    if (v === 'pinned') { const n = byId(id); if (n && !n.pinned) togglePin(id); }
    else if (v === 'all') { const n = byId(id); if (n && n.folder) moveTo(id, ''); }
    else moveTo(id, v.slice(7));
  });

  function inlineFolder(item, current) {
    const label = item ? item.querySelector('.sb-label') : null;
    const input = document.createElement('input');
    input.className = 'sb-edit';
    input.value = current || '';
    input.placeholder = 'Folder name';
    input.spellcheck = false;
    let row = item;
    if (!item) {
      row = document.createElement('div');
      row.className = 'sb-item editing';
      row.innerHTML = `<span class="sb-ico">${N.icon('folder', 18)}</span>`;
      row.appendChild(input);
      $('#folder-list').querySelector('.sb-hint')?.remove();
      $('#folder-list').appendChild(row);
    } else {
      label.replaceWith(input);
    }
    input.focus(); input.select();
    let done = false;
    const finish = async (commit) => {
      if (done) return; done = true;
      const name = input.value.trim();
      if (commit && name && name !== current) {
        N.ownWrite();
        const r = current ? await api.renameFolder(current, name) : await api.createFolder(name);
        if (r && current && state.view === 'folder:' + current) { state.view = 'folder:' + r; ls.set('view', state.view); }
      }
      input.remove();
      await N.refresh();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (e) => e.stopPropagation());
  }
  $('#add-folder').addEventListener('click', () => inlineFolder(null, ''));
  $('#open-root').addEventListener('click', () => api.openRoot());
  $('#open-settings').addEventListener('click', () => N.settings.open());

  function setSidebar(show) {
    document.body.classList.toggle('no-sidebar', !show);
    ls.set('sidebar', show ? 'on' : 'off');
    const b = $('#btn-sidebar');
    b.title = (show ? 'Hide' : 'Show') + ' sidebar (Ctrl+B)';
    b.classList.toggle('on', !show);
  }
  N.toggleSidebar = () => setSidebar(document.body.classList.contains('no-sidebar'));
  $('#btn-sidebar').addEventListener('click', N.toggleSidebar);
  setSidebar(ls.get('sidebar', 'on') !== 'off');

  async function deleteFolder(f) {
    const c = state.notes.filter((n) => n.folder === f).length;
    if (!window.confirm(`Move the folder “${f}” and its ${c} note${c === 1 ? '' : 's'} to the Recycle Bin?`)) return;
    N.ownWrite();
    await api.deleteFolder(f);
    if (state.view === 'folder:' + f) setView('all');
    await N.refresh();
    N.toast('Folder moved to Recycle Bin');
  }

  /* ================================================================ *
   *  Toolbar
   * ================================================================ */
  $('#btn-new').addEventListener('click', () => N.newNote());
  $('#btn-palette').addEventListener('click', () => N.palette.open());
  $('#btn-ai').addEventListener('click', () => N.ai.toggle());
  $('#btn-layout').addEventListener('click', () => {
    state.layout = state.layout === 'grid' ? 'list' : 'grid';
    ls.set('layout', state.layout);
    N.draw();
  });
  $('#btn-sort').addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const mk = (label, key) => ({ label, checked: state.sort === key, run: () => { state.sort = key; ls.set('sort', key); N.draw(); } });
    N.menu(r.right, r.bottom + 6, [{ header: 'Sort by' }, mk('Date edited', 'edited'), mk('Date created', 'created'), mk('Title', 'title')], { align: 'right' });
  });

  searchEl.addEventListener('input', () => {
    state.query = searchEl.value;
    state.selectedId = null;
    N.draw();
  });
  searchEl.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { searchEl.value = ''; state.query = ''; searchEl.blur(); N.draw(); }
    else if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      const first = $('.card', content);
      if (first) select(first.dataset.id, { focus: true });
    }
  });

  /* ================================================================ *
   *  Global keyboard
   * ================================================================ */
  const typingIn = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);

  document.addEventListener('keydown', (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const P = N.palette, Q = N.ql, E = N.editor;

    // Ctrl+K — jump to a note by title
    if (ctrl && !e.shiftKey && k === 'k') {
      e.preventDefault();
      P.isOpen() ? P.close() : P.open();
      return;
    }
    if (P.isOpen()) { if (e.key === 'Escape') { e.preventDefault(); P.close(); } return; }

    // Settings is modal: it keeps every key until it closes
    if (N.settings.isOpen()) {
      if (e.key === 'Escape') { e.preventDefault(); if (N.menuOpen()) closeMenu(); else N.settings.close(); }
      return;
    }
    if (ctrl && !e.shiftKey && e.key === ',') { e.preventDefault(); N.settings.open(); return; }
    if (ctrl && !e.shiftKey && k === 'j') { e.preventDefault(); N.ai.toggle(); return; }

    if (e.key === 'Escape' && window.NotesEditor && Date.now() - window.NotesEditor.menuEscapedAt() < 80) return; // the block menu just took this Esc
    if (e.key === 'Escape' && N.menuOpen()) { e.preventDefault(); closeMenu(); return; }

    // Ctrl+Shift+F / F11 — full screen
    if ((ctrl && e.shiftKey && k === 'f') || e.key === 'F11') {
      e.preventDefault();
      if (Q.isOpen()) Q.toggleFull(); else api.setFullscreen(!state.fs);
      return;
    }

    // Ctrl+F — content search (home) / find in note (Quick Look)
    if (ctrl && !e.shiftKey && k === 'f') {
      e.preventDefault();
      if (Q.isOpen()) E.openFind();
      else { searchEl.focus(); searchEl.select(); }
      return;
    }

    if (ctrl && !e.shiftKey && k === 'n') { e.preventDefault(); if (!Q.isOpen()) N.newNote(); return; }

    if (ctrl && e.shiftKey && k === 'p') {
      e.preventDefault();
      if (Q.isOpen()) Q.togglePin(); else if (state.selectedId) togglePin(state.selectedId);
      return;
    }

    if (e.key === 'Escape') {
      if (N.ai.ownsFocus(e.target)) { e.preventDefault(); N.ai.close(); return; }
      if (Q.isOpen()) {
        e.preventDefault();
        if (E.findOpen()) { E.closeFind(); E.focus(); }
        else if (Q.isFull()) Q.setFull(false);
        else Q.close();
      } else if (state.query) { searchEl.value = ''; state.query = ''; N.draw(); }
      return;
    }

    if (Q.isOpen()) return;
    if (typingIn(e.target)) return;
    if (N.ai.ownsFocus(e.target)) return; // keys in the assistant belong to the conversation
    if (ctrl && !e.shiftKey && k === 'b') { e.preventDefault(); N.toggleSidebar(); return; }
    const id = state.selectedId;
    if (ctrl && k === 'd' && id) { e.preventDefault(); duplicate(id); return; }
    if (e.key === 'Delete' && id) { e.preventDefault(); trashNote(id); return; }
    if (e.target.tagName === 'BUTTON') return; // let Enter/arrows act on the focused button
    switch (e.key) {
      case 'ArrowLeft': e.preventDefault(); return move('left');
      case 'ArrowRight': e.preventDefault(); return move('right');
      case 'ArrowUp': e.preventDefault(); return move('up');
      case 'ArrowDown': e.preventDefault(); return move('down');
      case 'Enter': if (id) { e.preventDefault(); N.openNoteById(id); } return;
      case 'F2': if (id) { e.preventDefault(); renameInline(id); } return;
    }
  });

  /* ================================================================ *
   *  Boot
   * ================================================================ */
  N.paintIcons();
  (async () => {
    await N.refresh();
    const first = $('.card.is-selected', content);
    if (first) first.focus({ preventScroll: true });
  })();
})();
