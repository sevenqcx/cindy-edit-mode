# Cindy Edit Mode

> [中文说明](./README.md)

A minimalist editorial right-sidebar document editor plugin for [Cindy](https://github.com/makecindy/cindy). Switch effortlessly between **frameless in-place Word (`.docx`) editing** and **Markdown (`.md`)** mode, keep documents cleanly grouped with **session-scoped smart archiving**, bind **external folders or dragged local files directly in place**, apply **silent surgical in-place AI edits**, and enjoy **real-time bidirectional sync** with local desktop editors.

## Highlights

- **Minimalist Editorial Right-Sidebar**: Open from the top-right titlebar icon or `Cmd/Ctrl + Alt + Shift + E` with light/dark theme adaptation and native Cindy floating/fullscreen window support.
- **Session-Scoped Smart Archive & External Folder Binding**:
  - Strictly scoped to the active conversation, automatically grouping iterative revisions under the latest version while tucking older copies into collapsible history;
  - Dynamic file-type filter pills based on available documents;
  - Bind any local folder with **`+ 文件夹`**, or drag & drop `.docx` / `.md` files directly to bind their real original disk paths without duplicating copies into Cindy's workspace.
- **Frameless In-Place Word Editing & Markdown Mode**:
  - **Word Layout**: Render headings, inline styles, lists, and editable tables cleanly; **double-click any paragraph to place the caret directly in place** with zero popup box or layout jump, plain-text paste sanitization, and format-preserving `.docx` auto-save.
  - **Markdown Mode**: One-click Markdown reading/editing view with highlight-to-polish and raw source sub-modes, plus save-as-`.md`.
- **Silent Surgical In-Place AI Editing**:
  - Persistent highlight mark with an **auto-growing multi-line instruction popover** that expands upwards cleanly without covering selected text.
  - Press **`Enter`** to apply surgical edits in place, **`Shift + Enter`** for newline, or **`Cmd/Ctrl + Enter`** to stash into the batch queue—zero messages posted to the main chat.
  - Toggle between **Conversation Context** and **Fast Local** mode.
- **Right-Rail Revision Queue**:
  - Collect multiple passages with multi-line per-item and global instructions and apply them together in one silent pass.
- **Local Open, Reveal in Folder, Live Bidirectional Sync & One-Click Undo**:
  - Dedicated **`↗ 本地打开`** and **`在文件夹中打开`** buttons in the top-right bar to launch the default app or highlight the file in Finder / Explorer.
  - Auto-saves sidebar edits immediately and live-syncs external desktop editor changes within 2 seconds while preserving scroll position, with conflict protection and byte-for-byte **`↩︎ 撤销`** undo.

## Build from Source

```bash
npm install
npm run build
```
