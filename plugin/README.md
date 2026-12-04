# Edit Mode

A clean native right-sidebar document editor for Cindy that lets you read, polish, and surgically edit Word (`.docx`) and Markdown (`.md`) documents without leaving your task or cluttering the main chat.

## Key Features

- **Native Right-Sidebar Workflow**: Open directly from the task header, window titlebar, or `Cmd/Ctrl + Alt + Shift + E` with zero bottom-bar clutter. Automatically prioritizes Word (`.docx`) documents in your workspace.
- **Instant Layout Mode Toggle**:
  - **Preserve Word Layout**: Clean paper view keeping headings, inline styles, lists, and editable tables; double-click any paragraph to edit in place and save back to `.docx` without losing formatting.
  - **Convert to Markdown**: One-click conversion to clean Markdown with both highlight-to-polish reading view and raw source editor, plus save-as-`.md`.
- **Silent Surgical In-Place AI Editing**:
  - Highlight any phrase or sentence—an amber highlighter mark keeps your selection visible while you type instructions.
  - Press **`Enter`** or click **`🤖 智能修改`** to surgically replace only the selected text in place without sending messages to the main conversation or rewriting the whole file.
  - Switch between **Context-Aware** (silently reads recent conversation history for consistent tone and terminology) and **Fast Local** mode.
- **Batch Revision Queue**:
  - Press **`Cmd/Ctrl + Enter`** or click **`📬 暂存待改`** to collect multiple passages in the right-rail queue, refine per-item instructions, and apply them together in one silent pass (or insert into the main chat draft when needed).
- **One-Click Undo**: Run-preserving `.docx` XML patching and automatic undo snapshots let you revert edits byte-for-byte from the top bar.
