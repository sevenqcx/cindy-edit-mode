<div align="center">

<img src="plugin/assets/icon.png" width="88" alt="Edit Mode Icon">

# Cindy Edit Mode

**A persistent global right-sidebar Workflow + Multi-Format Document Studio for [Cindy](https://github.com/makecindy/cindy)**

[![release](https://img.shields.io/github/v/release/sevenqcx/cindy-edit-mode?color=2563eb&label=Release)](https://github.com/sevenqcx/cindy-edit-mode/releases)
[![Cindy](https://img.shields.io/badge/Cindy-%3E%3D%200.1.168-10b981)](https://github.com/makecindy/cindy)
[![Formats](https://img.shields.io/badge/Formats-DOCX%20%C2%B7%20MD%20%C2%B7%20TXT%20%C2%B7%20SRT%20%C2%B7%20HTML%20%C2%B7%20PDF-64748b)](#highlights)

[中文说明](README.md) · [Releases](https://github.com/sevenqcx/cindy-edit-mode/releases) · [Issues](https://github.com/sevenqcx/cindy-edit-mode/issues)

<br>

<img src="assets/screenshots/01-hero-overview.png" width="100%" alt="Cindy Edit Mode Overview">

<br>

| 🌊 Live Workflow Canvas | 💬 In-Panel Progress Modal | 📝 Frameless In-Place Edit | 🤖 Silent Surgical AI | 🔄 Live Two-Way Sync |
| :---: | :---: | :---: | :---: | :---: |
| Flowing pipes, always-on rounds & auto-follow | Inspect live & earlier logs without leaving chat | Double-click directly in paragraph | Zero main-chat clutter & batch stash | Auto-save & 2s external refresh |

</div>

---

## Why Edit Mode

Working on complex projects and long drafts with multiple agents usually hits two friction points: jumping between windows to check who is running or blocked breaks focus, and regenerating a whole Word file just to refine two sentences ruins your layout and tables.

**Cindy Edit Mode v3.9.2** upgrades Cindy's right sidebar into a persistent global **Workflow + Document Studio**:
- Stay in one panel as you switch tasks or companion chats—the sidebar stays open and follows automatically;
- Monitor teams, independent tickets, subtasks, and cross-session handoffs on a vertical pipeline canvas, double-click any node for live progress right in place, or launch members directly from the canvas;
- Switch to the **Document** tab anytime for frameless Word/Markdown/TXT/SRT/HTML/PDF editing, silent inline AI rewrites, and 2-second bidirectional local sync.

---

## New in v3.9.2: Vertical Live Multi-Agent Workflow Canvas

- **Global Persistent Sidebar**: Single titlebar entry combining **Workflow** and **Document**, following foreground task and companion switches without closing.
- **Pipeline Visualization & Always-On Rounds**: Renders flowing pipes, rework loops, status groups, minimalist model badges, and always-visible round badges (`Round N`) across all states.
- **Double-Click Live Progress Modal**: Double-click any node card to view live updates and load older messages without leaving your main conversation; single-click opens the compact detail drawer with document links and session navigation.
- **Native Desktop Jump with Safe Fallback**: Uses Cindy's native navigation to jump straight into active sessions, while archived tickets and resident team members safely open in the in-panel conversation modal.
- **Accurate Parent-Child Direction**: Opening the studio from a leaf ticket automatically anchors to its parent session with the current ticket highlighted; nested tickets with their own children keep their tier view with an upstream parent shortcut at the top.
- **In-Panel Team Launch, Drag Reorder & Wrapped-Up Drawer**: Add members or apply saved team templates right on the canvas; toggle the lock icon next to Refresh to drag-reorder cards while keeping the clean grid layout; completed history tucks neatly into the wrapped-up drawer.

---

## Document Editor Walkthrough

### 1. Silent Surgical In-Place AI Editing & Batch Queue

<img src="assets/screenshots/02-inline-ai-and-queue.png" width="100%" alt="Silent Surgical AI Editing and Revision Queue">

- **Auto-Growing Popover That Never Covers Your Selection**: Highlight any phrase to keep a persistent yellow mark while the instruction box grows upwards smoothly. Press **`Enter`** to apply in place, **`Shift + Enter`** for a newline, or **`Cmd/Ctrl + Enter`** to stash for later (with IME composition protection).
- **Numbered Anchors & Batch Revision**: Stashed snippets show `#1`, `#2` blue anchors directly in the document; clicking any queue card jumps smoothly back to the passage. Add a global tone instruction and apply all revisions together in one silent pass.
- **Dual Rewrite Modes**: Toggle anytime between **Conversation Context** (reads current chat context silently) and **Fast Local**.

### 2. Frameless Word Editing × Markdown Mode (Light & Dark Adaptive)

<img src="assets/screenshots/03-word-markdown-and-themes.png" width="100%" alt="Frameless Word Editing and Markdown Dark Mode Comparison">

- **Word Layout (Frameless In-Place Caret)**: Preserves headings, inline colors/bold, lists, and editable tables. Double-click a paragraph to start typing right where you clicked, with plain-text paste sanitization and format-preserving `.docx` auto-save.
- **Markdown Mode**: One click turns the view into clean Markdown with **Highlight & Polish** and **Raw Source** sub-modes, plus a topbar **Save as .md** export action.
- **Adaptive Light & Dark Canvas**: Automatically follows Cindy's appearance and lifts dark run colors in dark mode for comfortable long-form reading.

### 3. Session-Scoped Smart Archive & Direct Local File Binding

<img src="assets/screenshots/04-smart-archive-and-local-sync.png" width="100%" alt="Session Smart Archive and Local Sync">

- **Strict Session Isolation & Smart Grouping**: Scopes cleanly to files linked to the active conversation, folding same-series revisions under the latest draft inside collapsible history.
- **External Folders & Drag-to-Bind Original Path**: Mount local directories with **`+ 文件夹`**, or drag files directly into Edit Mode to bind their real original disk paths without duplicating files.
- **Local Open & 2-Second Bidirectional Sync**: Open in your default desktop app or reveal in Finder / Explorer; external saves sync back within 2 seconds while preserving scroll position, backed by conflict protection and byte-level undo.

---

## Highlights

| Area | Details |
| :--- | :--- |
| **Persistent Studio & `fileOpener`** | Click the top-right titlebar icon or press `Cmd/Ctrl + Alt + Shift + E`; stays open across task/companion switches; registers Cindy `fileOpener` for `.docx`, `.md`, `.txt`, and `.srt` without overriding OS defaults for `.html` or `.pdf`. |
| **Live Workflow Canvas** | Flowing pipes, rework loops, status grouping, always-on `Round N` badges, double-click live progress modal with earlier history, native desktop navigation with archived/worker fallback, accurate parent direction, in-panel team templates, drag-to-reorder lock, and wrapped-up drawer. |
| **Word (`.docx`)** | Frameless double-click inline editing, plain-text paste cleanup, editable table cells, and XML style/structure preservation. |
| **Markdown (`.md`)** | Instant Word-to-Markdown preview toggle, highlight-to-polish and raw source editing, plus one-click `.md` export. |
| **TXT & SRT Subtitles** | Pure-text editing with word count & spoken duration estimate; dedicated SRT cue view with locked indices/timecodes, >20-char gentle alerts, one-click plain dialogue copy, and CRLF/LF preservation. |
| **HTML Preview & Patch** | Isolated sandboxed preview + raw source toggle; highlight visible copy to safely patch only visible HTML text nodes while protecting `<style>`, `<script>`, and attributes. |
| **Read-Only PDF Review** | Lazy-loaded PDF viewer, safe chunked streaming, Canvas + selectable transparent TextLayer, quick Ask/Excerpt/Copy actions, and one-click extract to `.md`. |
| **Silent AI Edits & Sync** | Quick rewrite chips + auto-growing popover for surgical in-place edits, batch revision queue, original-path drag binding, 2s bidirectional sync, and byte-level undo snapshots. |

---

## Permissions

- Edit Mode runs locally and never sends your files or conversations to third-party servers.
- Upgrading from v2.8.0 to v3.9.2 prompts a one-time permission confirmation in Cindy for workflow event observation, task collaboration, and viewing/opening related tasks. File access remains scoped to the active workspace and paths you explicitly authorize.

---

## Installation

1. Open Cindy's Plugin Marketplace and search for **Edit Mode** (`编辑模式`) to install or update;
2. Or download the latest `sidecar-studio-*.cindy` package from [Releases](https://github.com/sevenqcx/cindy-edit-mode/releases) and drag it straight into Cindy.

---

## Build from Source

```bash
npm install
npm run build
npm test
```

Outputs build artifacts to `plugin/main.js`, `plugin/node/worker.cjs`, `plugin/ui/studio.html`, `plugin/ui/md-engine.mjs`, and `plugin/ui/pdf-engine.mjs`, ready for Cindy Forge packaging.
