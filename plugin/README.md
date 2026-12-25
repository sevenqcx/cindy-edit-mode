# Edit Mode

A minimalist editorial right-sidebar multi-format document editor for Cindy supporting Word (`.docx`), Markdown (`.md`), TXT scripts (`.txt`), SRT subtitles (`.srt`), HTML reports (`.html`/`.htm`), and read-only PDF review (`.pdf`) without leaving your conversation.

## Key Features

- **Minimalist Right-Sidebar Workflow & `fileOpener`**: Open from the titlebar icon or `Cmd/Ctrl + Alt + Shift + E` with adaptive light/dark styling and native floating/fullscreen support. Registers Cindy `fileOpener` for `.docx`, `.md`, `.txt`, and `.srt` without hijacking `.html` or `.pdf` OS defaults.
- **Session-Scoped Smart Archiving & Dynamic Type Pills**:
  - Strictly scoped to the active conversation, keeping latest versions up front while folding older iterations into collapsible history;
  - Dynamic file-type filter tabs (`Word` / `MD` / `TXT` / `SRT` / `HTML` / `PDF`) appear only when matching files exist in the current session.
- **Six Dedicated Format Experiences**:
  - **Word & Markdown**: Frameless in-place paragraph editing, editable tables, one-click Word-to-Markdown conversion, and save-as-`.md`.
  - **TXT Scripts**: Pure-text frameless editing preserving paragraphs and empty lines without Markdown distortion, plus live character count and spoken-duration estimate (220 / 240 / 280 chars/min).
  - **SRT Subtitles**: Dedicated cue cards with **locked indices and timecodes**, inline dialogue editing, gentle >20-char length alerts, one-click copy of plain dialogue, CRLF/LF preservation, and source-mode escape hatch.
  - **HTML Reports**: Isolated sandboxed preview + raw source toggle; highlight visible copy to surgically patch only visible HTML text nodes (skipping `<style>`, `<script>`, and attributes with context disambiguation and safety guards).
  - **Read-Only PDF Review**: Lazy-loaded PDF.js engine (zero cold-start penalty for Word/MD), safe chunked streaming (<920 KB per RPC frame), crisp Canvas + transparent selectable TextLayer, floating review actions (Ask in Chat / Collect Excerpt / Copy), and one-click extract-to-`.md` draft.
- **Silent Surgical AI Edits, Batch Stash, Live Sync & One-Click Undo**: Highlight to revise in-place (`Enter`), batch-stash (`Cmd/Ctrl + Enter`), open/reveal locally, auto-sync within 2 seconds, and undo with one click.
