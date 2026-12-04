# Cindy Edit Mode

> [中文说明](./README.md)

A clean native right-sidebar document editor plugin for [Cindy](https://github.com/makecindy/cindy). Switch effortlessly between **Word (`.docx`) layout** and **Markdown (`.md`)** mode, apply **silent surgical in-place AI edits** without cluttering the main chat, batch-stash multiple passages, and undo byte-for-byte in one click.

## Highlights

- **Native Right-Sidebar Workflow**: Open from the task header, window titlebar, or `Cmd/Ctrl + Alt + Shift + E` with zero bottom-bar clutter. Automatically prioritizes Word (`.docx`) files in your workspace.
- **Word Layout & Markdown Toggle**:
  - **Preserve Word Layout**: Render headings, inline formatting, lists, and editable tables cleanly; double-click paragraphs or edit table cells and save back to `.docx` without losing formatting.
  - **Convert to Markdown**: One-click Markdown reading/editing view with highlight-to-polish and raw source sub-modes, plus save-as-`.md`.
- **Silent Surgical In-Place AI Editing**:
  - Persistent amber highlight mark and popover preview keep your selected words unmistakably visible while typing instructions.
  - Press **`Enter`** or click **`🤖 智能修改`** to replace only the selected text in place—zero messages posted to the main chat, zero whole-file rewrites.
  - Toggle between **Context-Aware** (silently reads recent chat history for consistent terminology and tone) and **Fast Local** mode.
- **Right-Rail Revision Queue**:
  - Press **`Cmd/Ctrl + Enter`** or click **`📬 暂存待改`** to stash multiple selections into the right-rail queue and apply them together in one silent batch.
- **One-Click Undo**: Automatic undo snapshots for both `.docx` and `.md` edits.

## Build from Source

```bash
npm install
npm run build
```
