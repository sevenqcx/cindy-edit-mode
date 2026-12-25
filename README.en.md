<div align="center">

<img src="plugin/assets/icon.png" width="88" alt="Edit Mode Icon">

# Cindy Edit Mode

**A minimalist editorial right-sidebar document editor plugin for [Cindy](https://github.com/makecindy/cindy)**

[![release](https://img.shields.io/github/v/release/sevenqcx/cindy-edit-mode?color=2563eb&label=Release)](https://github.com/sevenqcx/cindy-edit-mode/releases)
[![Cindy](https://img.shields.io/badge/Cindy-%3E%3D%200.1.157-10b981)](https://github.com/makecindy/cindy)
[![Formats](https://img.shields.io/badge/Formats-DOCX%20%C2%B7%20MD%20%C2%B7%20TXT%20%C2%B7%20SRT%20%C2%B7%20HTML%20%C2%B7%20PDF-64748b)](#highlights)

[中文说明](README.md) · [Releases](https://github.com/sevenqcx/cindy-edit-mode/releases) · [Issues](https://github.com/sevenqcx/cindy-edit-mode/issues)

<br>

<img src="assets/screenshots/01-hero-overview.png" width="100%" alt="Cindy Edit Mode Overview">

<br>

| 📝 Frameless In-Place Edit | 🤖 Silent Surgical AI | 📬 Batch Revision Queue | 🗂️ Session Smart Archive | 🔄 Live Two-Way Sync |
| :---: | :---: | :---: | :---: | :---: |
| Double-click directly in paragraph | Zero main-chat clutter | Numbered anchors & batch pass | Auto-collapse drafts & bind local paths | Auto-save & 2s external refresh |

</div>

---

## Why Edit Mode

Editing long Word or Markdown drafts alongside an AI assistant usually hits two friction points: regenerating the whole document just to tweak two sentences breaks your Word styling and tables, and bouncing back and forth between chat and desktop editors wastes focus.

**Cindy Edit Mode** lives natively in Cindy's right sidebar so your document stays right beside your conversation:

- Double-click any Word paragraph to place the caret directly in place—no modal popup, no layout jump, and automatic `.docx` saving;
- Highlight any phrase for silent, surgical AI rewriting in place without posting messages to the main chat;
- Link external folders or drag local files directly onto the canvas to bind their original disk paths with real-time 2-second bidirectional sync.

---

## Visual Walkthrough

### 1. Silent Surgical In-Place AI Editing & Batch Queue

<img src="assets/screenshots/02-inline-ai-and-queue.png" width="100%" alt="Silent Surgical AI Editing and Revision Queue">

- **Auto-Growing Popover That Never Covers Your Selection**: Highlight any phrase to keep a persistent yellow mark while the instruction box grows upwards smoothly. Press **`Enter`** to apply in place, **`Shift + Enter`** for a newline, or **`Cmd/Ctrl + Enter`** to stash for later (with IME composition protection).
- **Numbered Anchors & Batch Revision**: Stashed snippets show `#1`, `#2` blue anchors directly in the document; clicking any queue card jumps smoothly back to the passage. Add a global tone instruction and apply all revisions together in one silent pass (or insert into the main chat draft).
- **Dual Rewrite Modes**: Toggle anytime between **Conversation Context** (reads current chat context silently) and **Fast Local** (instant isolated rewrite).

### 2. Frameless Word Editing × Markdown Mode (Light & Dark Adaptive)

<img src="assets/screenshots/03-word-markdown-and-themes.png" width="100%" alt="Frameless Word Editing and Markdown Dark Mode Comparison">

- **Word Layout (Frameless In-Place Caret)**: Preserves headings, inline colors/bold, lists, and editable tables. Double-click a paragraph to start typing right where you clicked, with plain-text paste sanitization and format-preserving `.docx` auto-save.
- **Markdown Mode**: One click turns the view into clean Markdown with **Highlight & Polish** and **Raw Source** sub-modes, plus a topbar **Save as .md** export action.
- **Adaptive Light & Dark Canvas**: Automatically follows Cindy's appearance and lifts dark run colors in dark mode for comfortable long-form reading.

### 3. Session-Scoped Smart Archive & Direct Local File Binding

<img src="assets/screenshots/04-smart-archive-and-local-sync.png" width="100%" alt="Session Smart Archive and Local Sync">

- **Strict Session Isolation**: The document picker scopes cleanly to files created, edited, or linked in the current conversation, with dynamic format filter pills (`All`, `DOCX`, `MD`).
- **Auto-Collapsed Iterative Drafts**: Same-series or content-similar revisions fold neatly under the latest version inside **`历史 N ▾`**, while older documents tuck into a collapsible archive section. When viewing an older draft, jump straight back with **`历史版本 · 看最新`**.
- **External Folders & Drag-to-Bind Original Path**: Use **`+ 文件夹`** to mount local directories, or drag `.docx` / `.md` files directly into Edit Mode to bind their real original disk paths without duplicating files into Cindy's workspace.
- **Local Open, Reveal in Folder & Live Sync**: Dedicated **`↗ 本地打开`** and **`在文件夹中打开`** buttons (with full-path hover tooltips) open your default desktop app or highlight the file in Finder / Explorer. External saves sync back within 2 seconds while preserving scroll position, backed by conflict protection and byte-for-byte **`↩︎ 撤销`** undo.

---

## Highlights

| Area | Details |
| :--- | :--- |
| **Quick Launch & `fileOpener`** | Click the top-right titlebar icon in Cindy or press `Cmd/Ctrl + Alt + Shift + E`; registers Cindy `fileOpener` for `.docx`, `.md`, `.txt`, and `.srt` without hijacking `.html` or `.pdf` OS defaults. |
| **Word (`.docx`)** | Frameless double-click inline editing, plain-text paste cleanup, editable table cells, and XML style/structure preservation. |
| **Markdown (`.md`)** | Instant Word-to-Markdown preview toggle, highlight-to-polish and raw source editing, plus one-click `.md` export. |
| **TXT & SRT Subtitles** | Pure-text editing with word count & spoken duration estimate; dedicated SRT cue view with locked indices/timecodes, >20-char gentle alerts, one-click plain dialogue copy, and CRLF/LF preservation. |
| **HTML Preview & Patch** | Isolated sandboxed preview + raw source toggle; highlight visible copy to safely patch only visible HTML text nodes while protecting `<style>`, `<script>`, and attributes. |
| **Read-Only PDF Review** | Lazy-loaded PDF.js engine, safe chunked streaming (<920 KB/frame), Canvas + selectable transparent TextLayer, quick Ask/Excerpt/Copy actions, and one-click extract to `.md`. |
| **Silent AI Edits** | 5 quick rewrite chips + multi-line auto-growing popover powered by `patch_document` and Cindy's fast oneshot text channel. |
| **Sync & Safety** | Session isolation, smart revision grouping, dynamic format pills, original-path drag binding, 2s live bidirectional sync, and byte-level undo snapshots. |

---

## Installation

1. Open Cindy's Plugin Marketplace and search for **Edit Mode** (`编辑模式`) to install or update;
2. Or download the latest `sidecar-studio-*.cindy` package from [Releases](https://github.com/sevenqcx/cindy-edit-mode/releases) and drag it straight into Cindy.

---

## Build from Source

```bash
npm install
npm run build
```

Builds into `plugin/ui/studio.html` and `plugin/node/worker.cjs`, ready for Cindy Forge packaging or hot-reloading the `plugin/` directory.
