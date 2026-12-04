# Edit Mode

A minimalist editorial right-sidebar document editor for Cindy that lets you read, polish, and surgically edit Word (`.docx`) and Markdown (`.md`) documents without leaving your task or cluttering the main chat.

## Key Features

- **Minimalist Right-Sidebar Workflow**: Open directly from the top-right titlebar icon or `Cmd/Ctrl + Alt + Shift + E` with a calm paper reading stage and zero bottom-bar clutter.
- **Session-First Categorized Picker (Newest-First)**:
  - Defaults to documents referenced or edited in the current conversation, grouped into **Word** and **Markdown** and sorted newest-first;
  - Includes instant search, one-click switch to all workspace documents, and collapsed code-repo documentation.
- **Instant Layout Mode Toggle**:
  - **Word Layout**: Clean paper view keeping headings, inline styles, lists, and editable tables; double-click any paragraph to edit in place and save back to `.docx` without losing formatting.
  - **Markdown Mode**: One-click conversion to clean Markdown with both highlight-to-polish reading view and raw source editor, plus save-as-`.md`.
- **Silent Surgical In-Place AI Editing**:
  - Highlight any phrase or sentence—an amber highlighter mark keeps your selection visible while you type instructions.
  - Press **`Enter`** or click **`🤖 智能修改`** to surgically replace only the selected text in place without sending messages to the main conversation or rewriting the whole file.
  - Switch between **Conversation Context** (silently reads recent conversation history for consistent tone and terminology) and **Fast Local** mode.
- **Batch Revision Queue**:
  - Press **`Cmd/Ctrl + Enter`** or click **`📬 暂存待改`** to collect multiple passages in the right-rail queue, refine per-item instructions, and apply them together in one silent pass (or insert into the main chat draft when needed).
- **Local Open, Auto-Sync & One-Click Undo**:
  - Click **`↗ 本地打开`** in the top-right bar to launch the current document in your default desktop app (`Option / Alt + click` reveals it in Finder / Explorer).
  - Auto-syncs when opening the picker or returning focus after external edits, with automatic byte-for-byte undo snapshots.
