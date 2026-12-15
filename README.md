# Notes

A lightweight, Apple-style notes app for Windows. Light mode only, minimal, and built for writing without distractions.

## Features

- **Card view** of your notes, with create, edit and delete actions.
- **Quick Look** — press Enter on a note to open it in an editable, Quick Look-style panel. Full screen is available too.
- **Live Markdown** — formatting transforms as you type, Notion-style.
- **Times New Roman** by default.
- **Search** — Ctrl+K to find notes by title, Ctrl+F to search inside note content.
- **Safe deletes** — deleted notes go to the Recycle Bin.
- **Plain files** — every note is a `.md` file in your notes folder, so you can open, back up or sync it with any tool.
- **Optional AI assistant** — connect Claude, ChatGPT or Gemini (or a custom endpoint) in Settings. It can create and add to notes, but it never deletes, renames or overwrites them. Off by default.

## Run it

Requires Node.js and Windows.

```powershell
npm install
npm start
```

## Build an installer

```powershell
npm run dist
```

The installer is written to `dist/`.

## Where notes are stored

When you run from source, notes are saved in a `notes_storeage` folder inside the project. The installed app saves them in `Documents\Notes`. Set the `NOTES_DIR` environment variable to use a different folder.

## Privacy

AI API keys are encrypted with Windows' `safeStorage` and kept on your machine. They are never written to the notes folder or sent to the interface.
