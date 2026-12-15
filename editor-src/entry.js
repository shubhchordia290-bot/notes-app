// Live-markdown editor (ProseMirror via Tiptap), bundled into renderer/vendor/editor.bundle.js
// Build with:  npm run build:editor
import { Editor, Extension, InputRule } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import BulletList from '@tiptap/extension-bullet-list';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';
import Suggestion from '@tiptap/suggestion';
import { Markdown } from 'tiptap-markdown';
import { Plugin, PluginKey, Selection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ------------------------------------------------------------------ *
 *  A bullet list right next to a to-do list would merge when re-read
 *  from markdown, so the second one gets a different marker ("*").
 * ------------------------------------------------------------------ */
const listMarker = (parent, index, self) => {
  const prev = parent && index > 0 ? parent.child(index - 1) : null;
  return prev && (prev.type.name === 'bulletList' || prev.type.name === 'taskList') && prev.type.name !== self ? '*' : '-';
};
const withMarker = (self) => ({
  serialize(state, node, parent, index) {
    const m = listMarker(parent, index, self);
    state.renderList(node, '  ', () => m + ' ');
  },
});
const BulletListMd = BulletList.extend({ addStorage: () => ({ markdown: withMarker('bulletList') }) });
const TaskListMd = TaskList.extend({
  addAttributes: () => ({ tight: { default: true, rendered: false } }),
  addStorage: () => ({ markdown: withMarker('taskList') }),
});

/* ------------------------------------------------------------------ *
 *  Block menu ( / ) — every row shows the markdown shortcut it stands for
 * ------------------------------------------------------------------ */
const BLOCKS = [
  { title: 'Heading 1', hint: '#', glyph: 'H1', keys: 'h1 heading title large', run: (c) => c.setNode('heading', { level: 1 }) },
  { title: 'Heading 2', hint: '##', glyph: 'H2', keys: 'h2 heading subtitle medium', run: (c) => c.setNode('heading', { level: 2 }) },
  { title: 'Heading 3', hint: '###', glyph: 'H3', keys: 'h3 heading small', run: (c) => c.setNode('heading', { level: 3 }) },
  { title: 'Bulleted list', hint: '-', glyph: '•', keys: 'bullet list ul unordered', run: (c) => c.toggleBulletList() },
  { title: 'Numbered list', hint: '1.', glyph: '1.', keys: 'number ordered list ol', run: (c) => c.toggleOrderedList() },
  { title: 'To-do list', hint: '[ ]', glyph: '☐', keys: 'todo task check checkbox', run: (c) => c.toggleTaskList() },
  { title: 'Quote', hint: '>', glyph: '“', keys: 'quote blockquote citation', run: (c) => c.toggleBlockquote() },
  { title: 'Code block', hint: '```', glyph: '</>', keys: 'code snippet pre', run: (c) => c.toggleCodeBlock() },
  { title: 'Divider', hint: '---', glyph: '—', keys: 'divider rule line hr separator', run: (c) => c.setHorizontalRule() },
  { title: 'Table', hint: '3 × 3', glyph: '▦', keys: 'table grid', run: (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
];

const slashKey = new PluginKey('slashMenu');
let menuEscAt = 0;
let dismissedFrom = null; // Esc pressed on the block menu at this document position
export const menuEscapedAt = () => menuEscAt;

function slashRender() {
  let el = null, items = [], sel = 0, pick = null, rectFn = null;

  const place = () => {
    const r = rectFn && rectFn();
    if (!el || !r) return;
    const h = el.offsetHeight, w = el.offsetWidth;
    let top = r.bottom + 8;
    if (top + h > window.innerHeight - 12) top = Math.max(12, r.top - h - 8);
    const left = Math.max(12, Math.min(r.left, window.innerWidth - w - 12));
    el.style.top = top + 'px';
    el.style.left = left + 'px';
  };

  const draw = () => {
    el.innerHTML = items.length
      ? items.map((b, i) => `<button class="slash-item${i === sel ? ' sel' : ''}" data-i="${i}" type="button">
          <span class="slash-glyph">${esc(b.glyph)}</span><span class="slash-title">${esc(b.title)}</span><kbd>${esc(b.hint)}</kbd></button>`).join('')
      : '<div class="slash-none">No matching blocks</div>';
    const s = el.querySelector('.sel');
    if (s) s.scrollIntoView({ block: 'nearest' });
    place();
  };

  const sync = (props) => { items = props.items; pick = props.command; rectFn = props.clientRect; if (sel >= items.length) sel = 0; draw(); };

  return {
    onStart(props) {
      sel = 0;
      el = document.createElement('div');
      el.className = 'slash';
      el.addEventListener('mousedown', (e) => e.preventDefault());
      el.addEventListener('click', (e) => {
        const b = e.target.closest('.slash-item');
        if (b && pick) pick(items[Number(b.dataset.i)]);
      });
      el.addEventListener('mousemove', (e) => {
        const b = e.target.closest('.slash-item');
        if (b && Number(b.dataset.i) !== sel) { sel = Number(b.dataset.i); el.querySelectorAll('.slash-item').forEach((x, i) => x.classList.toggle('sel', i === sel)); }
      });
      document.body.appendChild(el);
      sync(props);
    },
    onUpdate(props) { sel = 0; sync(props); },
    onKeyDown({ view, event, range }) {
      if (event.key === 'ArrowDown') { sel = (sel + 1) % Math.max(1, items.length); draw(); return true; }
      if (event.key === 'ArrowUp') { sel = (sel - 1 + items.length) % Math.max(1, items.length); draw(); return true; }
      if (event.key === 'Enter' || event.key === 'Tab') { if (items[sel] && pick) { pick(items[sel]); return true; } return false; }
      if (event.key === 'Escape') { menuEscAt = Date.now(); dismissedFrom = range.from; view.dispatch(view.state.tr.setMeta('slashDismiss', true)); return true; }
      return false;
    },
    onExit() { if (el) el.remove(); el = null; },
  };
}

const SlashMenu = Extension.create({
  name: 'slashMenu',
  addProseMirrorPlugins() {
    return [
      Suggestion({
        editor: this.editor,
        pluginKey: slashKey,
        char: '/',
        startOfLine: false,
        allow: ({ state, range }) => {
          if (dismissedFrom === null) return true;
          if (range.from === dismissedFrom) return false;
          dismissedFrom = null;
          return true;
        },
        items: ({ query }) => {
          const q = query.trim().toLowerCase();
          if (!q) return BLOCKS;
          return BLOCKS.filter((b) => (b.title + ' ' + b.keys).toLowerCase().includes(q));
        },
        command: ({ editor, range, props }) => props.run(editor.chain().focus().deleteRange(range)).run(),
        render: slashRender,
      }),
      // forget a dismissal once its "/" is gone, so typing "/" there again reopens the menu
      new Plugin({
        view: () => ({
          update: (view) => {
            if (dismissedFrom === null) return;
            const { doc } = view.state;
            try { if (dismissedFrom + 1 > doc.content.size || doc.textBetween(dismissedFrom, dismissedFrom + 1) !== '/') dismissedFrom = null; } catch { dismissedFrom = null; }
          },
        }),
      }),
    ];
  },
});

/* ------------------------------------------------------------------ *
 *  "- [ ] " typed inside a bullet turns that bullet into a to-do
 * ------------------------------------------------------------------ */
const TodoFromBullet = Extension.create({
  name: 'todoFromBullet',
  priority: 1000,
  addInputRules() {
    return [
      new InputRule({
        find: /^\[([ xX])?\]\s$/,
        handler: ({ state, range, chain }) => {
          const $from = state.doc.resolve(range.from);
          let inBullet = false;
          for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'bulletList') { inBullet = true; break; }
          if (!inBullet) return null; // the stock to-do rule handles plain paragraphs
          const checked = /[xX]/.test(state.doc.textBetween(range.from, range.to));
          chain().deleteRange(range).liftListItem('listItem').toggleTaskList().updateAttributes('taskItem', { checked }).run();
        },
      }),
    ];
  },
});

/* ------------------------------------------------------------------ *
 *  Find in note (decorations)
 * ------------------------------------------------------------------ */
const findKey = new PluginKey('noteFind');
const findPlugin = () =>
  new Plugin({
    key: findKey,
    state: {
      init: () => ({ term: '', cur: 0, matches: [], deco: DecorationSet.empty }),
      apply(tr, prev, _old, next) {
        const meta = tr.getMeta(findKey);
        let { term, cur } = prev;
        if (meta) { if (meta.term !== undefined) term = meta.term; if (meta.cur !== undefined) cur = meta.cur; }
        else if (!tr.docChanged) return prev;
        const matches = [];
        if (term) {
          const t = term.toLowerCase();
          next.doc.descendants((node, pos) => {
            if (!node.isText) return;
            const low = node.text.toLowerCase();
            let i = low.indexOf(t);
            while (i >= 0) { matches.push({ from: pos + i, to: pos + i + t.length }); i = low.indexOf(t, i + t.length); }
          });
        }
        if (cur >= matches.length || cur < 0) cur = 0;
        const deco = DecorationSet.create(next.doc, matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === cur ? 'find cur' : 'find' })));
        return { term, cur, matches, deco };
      },
    },
    props: { decorations: (state) => findKey.getState(state).deco },
  });

const FindExt = Extension.create({ name: 'noteFind', addProseMirrorPlugins: () => [findPlugin()] });

/* ------------------------------------------------------------------ *
 *  Floating format bar on text selection
 * ------------------------------------------------------------------ */
function makeBubble(editor) {
  const el = document.createElement('div');
  el.className = 'bubble';
  el.hidden = true;
  const B = [
    ['bold', '<b>B</b>', 'Bold (Ctrl+B)', (c) => c.toggleBold(), () => editor.isActive('bold')],
    ['italic', '<i>I</i>', 'Italic (Ctrl+I)', (c) => c.toggleItalic(), () => editor.isActive('italic')],
    ['strike', '<s>S</s>', 'Strikethrough', (c) => c.toggleStrike(), () => editor.isActive('strike')],
    ['code', '<span class="mono">&lt;/&gt;</span>', 'Inline code (Ctrl+E)', (c) => c.toggleCode(), () => editor.isActive('code')],
    ['link', '<span class="lnk">Link</span>', 'Link (Ctrl+L)', null, () => editor.isActive('link')],
    ['|'],
    ['h1', '<b>H1</b>', 'Heading 1', (c) => c.toggleHeading({ level: 1 }), () => editor.isActive('heading', { level: 1 })],
    ['h2', '<b>H2</b>', 'Heading 2', (c) => c.toggleHeading({ level: 2 }), () => editor.isActive('heading', { level: 2 })],
  ];
  el.innerHTML =
    `<div class="bubble-row">${B.map((b) => (b[0] === '|' ? '<span class="bubble-sep"></span>' : `<button type="button" data-k="${b[0]}" title="${esc(b[2])}">${b[1]}</button>`)).join('')}</div>` +
    '<form class="bubble-link" hidden><input type="text" placeholder="Paste or type a link" spellcheck="false" /><button type="submit" title="Apply">Apply</button></form>';
  document.body.appendChild(el);

  const row = el.querySelector('.bubble-row');
  const form = el.querySelector('.bubble-link');
  const input = form.querySelector('input');
  let linkMode = false;

  const hide = () => { el.hidden = true; linkMode = false; row.hidden = false; form.hidden = true; };

  const place = () => {
    const { view, state } = editor;
    const { from, to } = state.selection;
    const a = view.coordsAtPos(from), b = view.coordsAtPos(to);
    const w = el.offsetWidth, h = el.offsetHeight;
    let top = Math.min(a.top, b.top) - h - 10;
    if (top < 8) top = Math.max(a.bottom, b.bottom) + 10;
    let left = (Math.min(a.left, b.left) + Math.max(a.right, b.right)) / 2 - w / 2;
    left = Math.max(10, Math.min(left, window.innerWidth - w - 10));
    el.style.top = top + 'px';
    el.style.left = left + 'px';
  };

  const refresh = () => {
    if (linkMode) return;
    const { state, view } = editor;
    const { empty } = state.selection;
    if (empty || !view.hasFocus() || editor.isActive('codeBlock') || state.selection.node) return hide();
    el.hidden = false;
    row.querySelectorAll('button').forEach((btn) => {
      const spec = B.find((x) => x[0] === btn.dataset.k);
      btn.classList.toggle('on', !!(spec && spec[4]()));
    });
    place();
  };

  const openLink = () => {
    if (editor.state.selection.empty) return;
    linkMode = true;
    row.hidden = true; form.hidden = false; el.hidden = false;
    input.value = editor.getAttributes('link').href || '';
    place();
    input.focus(); input.select();
  };
  const closeLink = (refocus) => { linkMode = false; row.hidden = false; form.hidden = true; if (refocus) editor.commands.focus(); refresh(); };

  el.addEventListener('mousedown', (e) => { if (e.target !== input) e.preventDefault(); });
  row.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const spec = B.find((x) => x[0] === btn.dataset.k);
    if (btn.dataset.k === 'link') {
      if (editor.isActive('link')) editor.chain().focus().extendMarkRange('link').unsetLink().run();
      else openLink();
    } else spec[3](editor.chain().focus()).run();
    if (!linkMode) refresh();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    let v = input.value.trim();
    if (!v) editor.chain().focus().extendMarkRange('link').unsetLink().run();
    else {
      if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) v = 'https://' + v;
      editor.chain().focus().extendMarkRange('link').setLink({ href: v }).run();
    }
    closeLink(false);
    hide();
  });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); closeLink(true); }
  });

  editor.on('selectionUpdate', refresh);
  editor.on('update', refresh);
  editor.on('blur', () => setTimeout(() => { if (!linkMode) hide(); }, 120));
  editor.on('focus', refresh);

  return { openLink, destroy: () => el.remove() };
}

/* ------------------------------------------------------------------ *
 *  Public API
 * ------------------------------------------------------------------ */
export function createEditor({ element, markdown, onUpdate, onOpenLink }) {
  let bubble = null;

  const ExtraKeys = Extension.create({
    name: 'extraKeys',
    addKeyboardShortcuts: () => ({ 'Mod-l': () => { if (bubble) bubble.openLink(); return true; } }),
  });

  const editor = new Editor({
    element,
    content: markdown || '',
    autofocus: false,
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, bulletList: false }),
      BulletListMd,
      TaskListMd,
      TaskItem.configure({ nested: true }),
      Link.configure({ openOnClick: false, autolink: true, linkOnPaste: true, HTMLAttributes: { rel: 'noopener noreferrer' } }),
      Placeholder.configure({
        showOnlyCurrent: true,
        placeholder: ({ node, pos, editor: ed }) => {
          if (node.type.name === 'heading') return 'Heading';
          if (ed.state.doc.resolve(pos).depth > 0) return '';
          return 'Write, or press / for blocks';
        },
      }),
      Table.configure({ resizable: false }),
      TableRow, TableHeader, TableCell,
      Markdown.configure({ html: false, tightLists: true, bulletListMarker: '-', linkify: true, breaks: true, transformPastedText: true, transformCopiedText: false }),
      SlashMenu, TodoFromBullet, FindExt, ExtraKeys,
    ],
    editorProps: {
      attributes: { spellcheck: 'true', 'aria-label': 'Note' },
      handleClick(view, pos, event) {
        const a = event.target && event.target.closest && event.target.closest('a[href]');
        if (a && (event.ctrlKey || event.metaKey)) { onOpenLink && onOpenLink(a.getAttribute('href')); return true; }
        return false;
      },
    },
    onUpdate: () => onUpdate && onUpdate(),
  });

  bubble = makeBubble(editor);

  const fstate = () => findKey.getState(editor.state);
  const scrollToCurrent = () => {
    const s = fstate();
    const m = s.matches[s.cur];
    if (!m) return;
    try {
      const { node } = editor.view.domAtPos(m.from);
      const target = node.nodeType === 3 ? node.parentElement : node;
      target && target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch { /* ignore */ }
  };

  return {
    getMarkdown: () => editor.storage.markdown.getMarkdown(),
    setMarkdown: (md) => editor.commands.setContent(md || '', false),
    getText: () => editor.getText({ blockSeparator: ' ' }),
    focus: (where) => {
      // synchronous (Tiptap's own focus command defers a frame, which can swallow fast typing)
      const { state, view } = editor;
      const sel = where === 'start' ? Selection.atStart(state.doc) : Selection.atEnd(state.doc);
      view.dispatch(state.tr.setSelection(sel));
      view.focus();
    },
    hasFocus: () => editor.view.hasFocus(),
    destroy: () => {
      bubble.destroy();
      document.querySelectorAll('.slash').forEach((n) => n.remove());
      editor.destroy();
    },
    find: {
      set(term) {
        editor.view.dispatch(editor.state.tr.setMeta(findKey, { term, cur: 0 }));
        const s = fstate();
        if (s.matches.length) scrollToCurrent();
        return { count: s.matches.length, index: s.cur };
      },
      step(dir) {
        const s = fstate();
        if (!s.matches.length) return { count: 0, index: 0 };
        const cur = (s.cur + dir + s.matches.length) % s.matches.length;
        editor.view.dispatch(editor.state.tr.setMeta(findKey, { cur }));
        scrollToCurrent();
        return { count: s.matches.length, index: cur };
      },
      clear() { editor.view.dispatch(editor.state.tr.setMeta(findKey, { term: '', cur: 0 })); },
    },
  };
}
