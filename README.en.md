# Cindy Edit Mode

> [中文说明](./README.md)

A minimalist editorial right-sidebar document editor plugin for [Cindy](https://github.com/makecindy/cindy). Switch effortlessly between **Word (`.docx`) layout** and **Markdown (`.md`)** mode, browse **session-first categorized documents sorted newest-first**, apply **silent surgical in-place AI edits** without cluttering the main chat, batch-stash multiple passages, open locally in your default desktop app, and undo byte-for-byte in one click.

## Highlights

- **Minimalist Editorial Right-Sidebar**: Open from the top-right titlebar icon or `Cmd/Ctrl + Alt + Shift + E` with a calm paper stage, hairline right rail, and zero bottom-bar clutter.
- **Session-First Categorized Document Picker (Newest-First)**:
  - Defaults to documents referenced or edited in the current conversation, neatly grouped into **Word** and **Markdown** and strictly ordered newest-first;
  - Includes instant keyword search, one-click switch to all workspace documents, and automatic collapsing of nested code-repo docs (`README.md`, `CHANGELOG.md`, etc.).
- **Word Layout & Markdown Toggle**:
  - **Word Layout**: Render headings, inline formatting, lists, and editable tables cleanly; double-click paragraphs or edit table cells and save back to `.docx` without losing formatting.
  - **Markdown Mode**: One-click Markdown reading/editing view with highlight-to-polish and raw source sub-modes, plus save-as-`.md`.
- **Silent Surgical In-Place AI Editing**:
  - Persistent amber highlight mark and popover preview keep your selected words unmistakably visible while typing instructions.
  - Press **`Enter`** or click **`🤖 智能修改`** to replace only the selected text in place—zero messages posted to the main chat, zero whole-file rewrites.
  - Toggle between **Conversation Context** (silently reads recent chat history for consistent terminology and tone) and **Fast Local** mode.
- **Right-Rail Revision Queue**:
  - Press **`Cmd/Ctrl + Enter`** or click **`📬 暂存待改`** to stash multiple selections into the right-rail queue and apply them together in one silent batch.
- **Local Open, Auto-Sync & One-Click Undo**:
  - Click **`↗ 本地打开`** in the top-right bar to open the current document in your OS default app (`Option / Alt + click` reveals it in Finder / Explorer).
  - Automatically syncs changes when opening the picker or returning focus after external edits, with automatic byte-for-byte undo snapshots.

## Build from Source

```bash
npm install
npm run build
```
