(function () {
  'use strict';
  const N = (window.N = window.N || {});
  const $ = (s) => document.querySelector(s);

  const root = $('#palette'), input = $('#pal-q'), list = $('#pal-list');
  const P = (N.palette = {});
  let items = [], sel = 0, restore = null;

  P.isOpen = () => !root.hidden;

  function score(title, q) {
    const t = title.toLowerCase();
    if (!q) return 1;
    if (t === q) return 1000;
    if (t.startsWith(q)) return 800 - t.length;
    const w = t.indexOf(' ' + q);
    if (w >= 0) return 600 - w;
    const i = t.indexOf(q);
    if (i >= 0) return 400 - i;
    // subsequence ("wlc" -> "Welcome")
    let k = 0;
    for (const ch of t) if (ch === q[k]) k++;
    return k === q.length ? 100 - t.length : 0;
  }

  function highlight(title, q) {
    const i = q ? title.toLowerCase().indexOf(q) : -1;
    if (i < 0) return N.esc(title || 'Untitled');
    return N.esc(title.slice(0, i)) + '<mark>' + N.esc(title.slice(i, i + q.length)) + '</mark>' + N.esc(title.slice(i + q.length));
  }

  function build() {
    const q = input.value.trim().toLowerCase();
    let pool = N.state.notes.map((n) => ({ n, s: score(n.title || 'Untitled', q) }));
    if (q) pool = pool.filter((x) => x.s > 0).sort((a, b) => b.s - a.s || b.n.modified - a.n.modified);
    else pool = pool.sort((a, b) => b.n.modified - a.n.modified);
    items = pool.slice(0, 9).map((x) => x.n);
    if (sel >= items.length) sel = Math.max(0, items.length - 1);
    list.innerHTML = items.length
      ? items.map((n, i) => `
          <li data-i="${i}" class="${i === sel ? 'sel' : ''}" role="option">
            <span class="pal-ico">${N.icon(n.pinned ? 'pinfill' : 'note', 17)}</span>
            <span class="pal-title">${highlight(n.title || 'Untitled', q)}</span>
            <span class="pal-meta">${n.folder ? N.esc(n.folder) + ' · ' : ''}${N.fmtDate(n.modified)}</span>
          </li>`).join('')
      : `<li class="pal-none">No notes match “${N.esc(input.value)}”</li>`;
  }

  P.open = () => {
    restore = document.activeElement;
    root.hidden = false;
    input.value = '';
    sel = 0;
    build();
    requestAnimationFrame(() => root.classList.add('on'));
    input.focus();
  };

  P.close = (refocus) => {
    root.classList.remove('on');
    root.hidden = true;
    if (refocus !== false && restore && document.contains(restore) && restore !== document.body) restore.focus({ preventScroll: true });
  };

  function choose(i) {
    const n = items[i];
    if (!n) return;
    P.close(false);
    N.openNoteById(n.id, { fromPalette: true });
  }

  input.addEventListener('input', () => { sel = 0; build(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); build(); scrollSel(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); build(); scrollSel(); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(sel); }
  });
  function scrollSel() { const el = list.querySelector('.sel'); if (el) el.scrollIntoView({ block: 'nearest' }); }

  list.addEventListener('mousemove', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li && Number(li.dataset.i) !== sel) { sel = Number(li.dataset.i); build(); }
  });
  list.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li) choose(Number(li.dataset.i));
  });
  root.querySelector('.pal-scrim').addEventListener('mousedown', () => P.close());
})();
