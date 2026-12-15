'use strict';
const { app, BrowserWindow, ipcMain, shell, dialog, nativeTheme, Menu } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const ai = require('./ai');

// Tests point the app at a throw-away profile so they never touch real settings.
if (process.env.NOTES_USERDATA) app.setPath('userData', path.resolve(process.env.NOTES_USERDATA));

// Where the notes live. One .md file per note; sub-folders are folders.
// Packaged builds run from read-only app.asar, so they use Documents instead.
const NOTES_ROOT = path.resolve(
  process.env.NOTES_DIR ||
    (app.isPackaged
      ? path.join(app.getPath('documents'), 'Notes')
      : path.join(__dirname, 'notes_storeage'))
);

nativeTheme.themeSource = 'light'; // light mode only
let win = null;

/* ------------------------------------------------------------------ *
 *  Helpers
 * ------------------------------------------------------------------ */
function safeResolve(rel) {
  const full = path.resolve(NOTES_ROOT, rel);
  if (full !== NOTES_ROOT && !full.startsWith(NOTES_ROOT + path.sep)) {
    throw new Error('Path escapes the notes folder');
  }
  return full;
}

function sanitizeName(s) {
  let n = String(s || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .trim()
    .slice(0, 100)
    .trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) n += '_';
  return n;
}

const toId = (full) => path.relative(NOTES_ROOT, full).split(path.sep).join('/');

async function exists(p) {
  try { await fsp.access(p); return true; } catch { return false; }
}

// Find a free "<base>.md" in dir ("base 2.md", ...). `self` is the current file (allowed to match).
async function uniqueFile(dir, base, self) {
  const same = (a, b) => b && a.toLowerCase() === b.toLowerCase();
  for (let i = 1; i < 1000; i++) {
    const name = i === 1 ? `${base}.md` : `${base} ${i}.md`;
    const full = path.join(dir, name);
    if (same(full, self) || !(await exists(full))) return full;
  }
  return path.join(dir, `${base} ${Date.now()}.md`);
}

function parse(raw, fileName) {
  let body = raw.replace(/^\uFEFF/, '');
  const meta = {};
  const m = body.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (m) {
    for (const line of m[1].split(/\r?\n/)) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    body = body.slice(m[0].length);
  }
  let title = fileName.replace(/\.md$/i, '');
  if ('title' in meta) {
    try { title = JSON.parse(meta.title); } catch { title = meta.title; }
  }
  return {
    title: String(title),
    pinned: meta.pinned === 'true',
    created: meta.created ? Date.parse(meta.created) || null : null,
    content: body,
  };
}

function serialize({ title, pinned, created }, body) {
  return (
    `---\ntitle: ${JSON.stringify(title || '')}\npinned: ${!!pinned}\n` +
    `created: ${new Date(created || Date.now()).toISOString()}\n---\n${body || ''}`
  );
}

async function readNote(full) {
  const [raw, st] = await Promise.all([fsp.readFile(full, 'utf8'), fsp.stat(full)]);
  const p = parse(raw, path.basename(full));
  const rel = toId(full);
  return {
    id: rel,
    folder: rel.includes('/') ? rel.split('/')[0] : '',
    title: p.title,
    pinned: p.pinned,
    created: p.created || st.birthtimeMs || st.mtimeMs,
    modified: st.mtimeMs,
    content: p.content,
  };
}

async function atomicWrite(full, text) {
  const tmp = path.join(path.dirname(full), `.${path.basename(full)}.tmp`);
  await fsp.writeFile(tmp, text, 'utf8');
  // Windows refuses to replace a file that something else (a reader, the indexer,
  // antivirus) has open for an instant. Wait a moment and try again.
  for (let attempt = 0; ; attempt++) {
    try { await fsp.rename(tmp, full); return; } catch (err) {
      if (attempt >= 7 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) {
        await fsp.unlink(tmp).catch(() => {});
        throw err;
      }
      await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
    }
  }
}

// One change to the notes folder at a time (your typing and the assistant can both write).
let writeChain = Promise.resolve();
const oneAtATime = (fn) => (...args) => {
  const run = writeChain.then(() => fn(...args));
  writeChain = run.catch(() => {});
  return run;
};

/* ------------------------------------------------------------------ *
 *  Notes operations
 * ------------------------------------------------------------------ */
async function listNotes() {
  const out = [];
  const scan = async (dir) => {
    let entries = [];
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isFile() && /\.md$/i.test(e.name)) {
        try { out.push(await readNote(full)); } catch { /* skip unreadable */ }
      } else if (e.isDirectory() && dir === NOTES_ROOT) {
        await scan(full);
      }
    }
  };
  await scan(NOTES_ROOT);
  return out;
}

async function listFolders() {
  const entries = await fsp.readdir(NOTES_ROOT, { withFileTypes: true });
  return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort();
}

const createNote = oneAtATime(async function createNote({ folder = '', title = '', content = '', pinned = false } = {}) {
  const dir = folder ? safeResolve(folder) : NOTES_ROOT;
  await fsp.mkdir(dir, { recursive: true });
  const full = await uniqueFile(dir, sanitizeName(title) || 'Untitled');
  await atomicWrite(full, serialize({ title, pinned, created: Date.now() }, content));
  return readNote(full);
});

const saveNote = oneAtATime(async function saveNote({ id, title, content, pinned }) {
  const full = safeResolve(id);
  const cur = await readNote(full);
  const nextTitle = title ?? cur.title;
  await atomicWrite(
    full,
    serialize(
      { title: nextTitle, pinned: pinned ?? cur.pinned, created: cur.created },
      content ?? cur.content
    )
  );
  // keep the file name in step with the title
  const clean = sanitizeName(nextTitle);
  let finalFull = full;
  if (clean && clean !== path.basename(full, path.extname(full)).replace(/ \d+$/, '')) {
    const target = await uniqueFile(path.dirname(full), clean, full);
    if (target !== full) {
      await fsp.rename(full, target);
      finalFull = target;
    }
  }
  return readNote(finalFull);
});

// Add text to the end of a note, keeping what is already there.
const appendNote = oneAtATime(async function appendNote(id, text) {
  const full = safeResolve(id);
  const cur = await readNote(full);
  const body = cur.content.replace(/\s+$/, '');
  const next = (body ? body + '\n\n' : '') + String(text).trim() + '\n';
  await atomicWrite(full, serialize({ title: cur.title, pinned: cur.pinned, created: cur.created }, next));
  return readNote(full);
});

async function trashNote(id) {
  await shell.trashItem(safeResolve(id)); // straight to the Windows Recycle Bin
  return true;
}

async function discardIfEmpty(id) {
  try {
    const full = safeResolve(id);
    const n = await readNote(full);
    if (!n.title.trim() && !n.content.trim()) { await fsp.unlink(full); return true; }
  } catch { /* already gone */ }
  return false;
}

async function duplicateNote(id) {
  const n = await readNote(safeResolve(id));
  const title = `${n.title || 'Untitled'} copy`;
  return createNote({ folder: n.folder, title, content: n.content });
}

async function moveNote(id, folder) {
  const full = safeResolve(id);
  const dir = folder ? safeResolve(folder) : NOTES_ROOT;
  await fsp.mkdir(dir, { recursive: true });
  const target = await uniqueFile(dir, path.basename(full, '.md'), null);
  await fsp.rename(full, target);
  return readNote(target);
}

/* ------------------------------------------------------------------ *
 *  First run: a few welcome notes
 * ------------------------------------------------------------------ */
const WELCOME = [
  {
    title: 'Welcome to Notes',
    pinned: true,
    content: `A quiet place to think. Everything you write here is plain **Markdown**, saved as ordinary files you own.

## The basics

- Press **Enter** on any card to open it in *Quick Look*, and start typing right away
- Use the expand button (or **F11**) for a distraction-free full screen
- **Ctrl+K** jumps to a note by title, **Ctrl+F** searches inside every note
- Type **/** on an empty line for headings, lists, to-dos and tables
- Deleting a note sends it to the Windows Recycle Bin
- Want an assistant? Turn it on in **Settings** and bring your own Claude, ChatGPT or Gemini key

> "Simplicity is the ultimate sophistication."

Happy writing.
`,
  },
  {
    title: 'Markdown cheat sheet',
    content: `# Heading one
## Heading two
### Heading three

Text can be **bold**, *italic*, ~~struck through~~ or \`inline code\`.

1. A numbered list
2. Another item

- [ ] A task to do
- [x] A task that is done

| Shortcut | Action |
| --- | --- |
| Ctrl+B | Bold |
| Ctrl+I | Italic |

\`\`\`js
console.log('Hello, notes');
\`\`\`

---

[A link](https://www.markdownguide.org)
`,
  },
  {
    title: 'Things to remember',
    content: `- [ ] Call the bank
- [ ] Buy a good pen
- [x] Install Notes

Click a circle to check it off.
`,
  },
];

async function ensureRoot() {
  const first = !(await exists(NOTES_ROOT));
  await fsp.mkdir(NOTES_ROOT, { recursive: true });
  if (first) for (const n of WELCOME.slice().reverse()) await createNote(n);
}

/* ------------------------------------------------------------------ *
 *  Export
 * ------------------------------------------------------------------ */
async function exportMd(id) {
  const n = await readNote(safeResolve(id));
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: `${sanitizeName(n.title) || 'Untitled'}.md`,
    filters: [{ name: 'Markdown', extensions: ['md'] }],
  });
  if (canceled || !filePath) return false;
  await fsp.writeFile(filePath, `# ${n.title}\n\n${n.content}`, 'utf8');
  return true;
}

async function exportPdf({ title, html }) {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: `${sanitizeName(title) || 'Untitled'}.pdf`,
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (canceled || !filePath) return false;
  const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  const doc = `<!doctype html><meta charset="utf-8"><style>
    body{font-family:"Times New Roman",Times,serif;color:#1d1d1f;line-height:1.55;font-size:13pt;margin:0}
    h1,h2,h3{line-height:1.2} blockquote{border-left:3px solid #ccc;margin:1em 0;padding-left:1em;color:#555}
    code,pre{font-family:Consolas,monospace;background:#f3f3f5;border-radius:4px} code{padding:1px 4px} pre{padding:10px}
    table{border-collapse:collapse} td,th{border:1px solid #ccc;padding:4px 10px} img{max-width:100%}
  </style><h1>${String(title).replace(/</g, '&lt;')}</h1>${html}`;
  await pw.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(doc));
  const pdf = await pw.webContents.printToPDF({ pageSize: 'A4', margins: { marginType: 'default' } });
  pw.destroy();
  await fsp.writeFile(filePath, pdf);
  return true;
}

/* ------------------------------------------------------------------ *
 *  IPC
 * ------------------------------------------------------------------ */
function wireIpc() {
  const h = (ch, fn) => ipcMain.handle(ch, async (_e, ...args) => fn(...args));
  h('notes:list', async () => ({ notes: await listNotes(), folders: await listFolders(), root: NOTES_ROOT }));
  h('notes:create', createNote);
  h('notes:save', saveNote);
  h('notes:trash', trashNote);
  h('notes:discardIfEmpty', discardIfEmpty);
  h('notes:duplicate', duplicateNote);
  h('notes:move', moveNote);
  h('notes:reveal', (id) => { shell.showItemInFolder(safeResolve(id)); return true; });
  h('notes:openRoot', () => shell.openPath(NOTES_ROOT));
  h('folders:create', async (name) => {
    const clean = sanitizeName(name);
    if (!clean) return null;
    await fsp.mkdir(safeResolve(clean), { recursive: true });
    return clean;
  });
  h('folders:rename', async (from, to) => {
    const clean = sanitizeName(to);
    if (!clean) return null;
    await fsp.rename(safeResolve(from), safeResolve(clean));
    return clean;
  });
  h('folders:delete', async (name) => { await shell.trashItem(safeResolve(name)); return true; });
  h('export:md', exportMd);
  h('export:pdf', exportPdf);
  h('win:setFullscreen', (v) => { win.setFullScreen(!!v); return win.isFullScreen(); });
  h('win:isFullscreen', () => win.isFullScreen());
  ai.wire(
    ipcMain,
    {
      listNotes,
      listFolders,
      createNote,
      appendNote,
      sanitizeName,
      readNote: (id) => readNote(safeResolve(id)),
    },
    (event) => { if (win) win.webContents.send('ai:event', event); }
  );
  h('shell:openExternal', (url) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return true;
  });
}

/* ------------------------------------------------------------------ *
 *  Window
 * ------------------------------------------------------------------ */
const stateFile = () => path.join(app.getPath('userData'), 'window.json');
function loadBounds() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return {}; }
}

function createWindow() {
  const b = loadBounds();
  win = new BrowserWindow({
    width: b.width || 1180,
    height: b.height || 780,
    x: b.x,
    y: b.y,
    minWidth: 720,
    minHeight: 520,
    backgroundColor: '#f4f4f6',
    title: 'Notes',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#f4f4f6', symbolColor: '#1d1d1f', height: 48 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  if (b.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); }
  });

  win.on('enter-full-screen', () => win.webContents.send('win:fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('win:fullscreen', false));
  win.on('close', () => {
    try {
      const m = win.isMaximized();
      const r = m ? b : win.getBounds();
      fs.writeFileSync(stateFile(), JSON.stringify({ ...r, maximized: m }));
    } catch { /* ignore */ }
  });
  win.on('closed', () => { win = null; });
}

function watchNotes() {
  let t = null;
  try {
    fs.watch(NOTES_ROOT, { recursive: true }, (_evt, f) => {
      if (f && /\.tmp$/i.test(f)) return;
      clearTimeout(t);
      t = setTimeout(() => win && win.webContents.send('notes:changed'), 150);
    });
  } catch { /* watching is a nicety */ }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    await ensureRoot();
    wireIpc();
    createWindow();
    watchNotes();
  });
  app.on('window-all-closed', () => app.quit());
}
