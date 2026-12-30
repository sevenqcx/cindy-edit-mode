# 协同编辑台

Open **Chancery** in the left navigation to view all active workflows and pending decisions. The right sidebar retains session switching and document editing.

**协同编辑台** (formerly 「编辑模式」) is a persistent global right-sidebar studio for Cindy combining a **live multi-agent workflow canvas** with a **minimalist editorial multi-format document editor**—supporting Word (`.docx`), Markdown (`.md`), TXT scripts (`.txt`), SRT subtitles (`.srt`), HTML reports (`.html`/`.htm`), and read-only PDF review (`.pdf`) without leaving your conversation.

## Key Features

Chancery and All open with the entire tree centered and expanded. Manual folds survive updates. Cards show live activity and roots with running or queued tasks show Coordinating. Unlock to reorder roots and lock to keep that order. Active partners appear first in violet when they or their teams are working, queued, awaiting approval or reporting errors. Scheduled tasks and completed orphan tickets stay out of all three views. Roots and sibling branches follow creation order unless you drag roots into a custom order. Expand each summary to review its workers and tickets. Chancery, All and the switcher show inbox and working tasks. Closing a main conversation checks all ordinary child tickets, then submits one children-first batch of at most 50 sessions. Unsafe or ambiguous trees stay untouched. Partial host receipts report the confirmed count. Only temporary hides remain in Completed in global views. Find handled tasks in the sidebar. Both global views share hidden cards and manual order. Dismissing a failed or stopped task can archive it after verifying its parent was removed or archived and no pending work or live children remain. Eligible completed tickets and chats can also be archived or marked handled.

Click the shared chat chip to see the queue in execution order. Double-click a source row for its activity. Only eligible queued messages can be withdrawn. Review the list before closing completed source chats. Double-click a ticket for a locally generated summary and round count starting at one.

### 1. Persistent Global Right-Sidebar Studio
- **One Entry, Always in Sync**: Open from the titlebar icon or press `Cmd/Ctrl + Alt + Shift + E`. Switching tasks or companion chats automatically updates the panel without closing it, with adaptive light/dark themes plus native floating and fullscreen modes.
- **Workflow + Document Together**: Switch seamlessly between **Workflow** and **Document** at the top, or jump straight from any workflow node to its related document for editing.

### 2. Vertical Live Multi-Agent Workflow Canvas
- **Clear Pipeline Visualization & Corner Approval Seal**: Unifies collaborative teams, independent tickets, subtasks, and cross-session handoffs on a vertical canvas with flowing pipes, rework loops, status grouping, minimalist model badges, always-visible round counters (`Round N`), and a circular top-right corner badge whenever a node needs your approval or answer.
- **Double-Click Live Progress & In-Place Approval**: Double-click any node card to inspect live progress and load earlier messages right inside the panel; single-click a card or tap its corner badge to open the detail drawer. Companion tool approvals, plan reviews, and questions can be reviewed and answered right inside both the drawer and live modal without leaving your main chat.
- **Native Desktop Jump with Safe Fallback**: Uses Cindy's native session navigation to open active tasks directly, while archived tickets and resident team members automatically fall back to the in-panel conversation modal instead of dead ends.
- **Accurate Parent-Child Direction**: Opening the studio from a leaf ticket automatically anchors to its parent session with the current ticket highlighted; middle-tier tickets that spawned their own children stay focused on their tier with an upstream parent bar at the top.
- **In-Panel Team Launch & Order Control**: Add members or apply saved team templates right inside the canvas; unlock the titlebar lock button to drag-reorder cards within the clean layout grid; completed history folds neatly into the wrapped-up drawer.

### 3. Six Dedicated Document Experiences
- **Session-Scoped Smart Archive**: Keeps focus on files linked to the active conversation, folds iterative drafts into collapsible history, displays dynamic file-type pills, and supports mounting external folders or dragging local files to bind their original disk paths.
- **Word (`.docx`) & Markdown (`.md`)**: Frameless in-place paragraph editing preserving Word styles and tables, plus one-click Markdown view, raw source editing, and save-as-`.md`.
- **TXT Scripts**: Pure-text editing preserving paragraphs and blank lines, with live character count and spoken-duration estimates (220 / 240 / 280 chars/min).
- **SRT Subtitles**: Dedicated cue cards with **locked indices and timecodes**, inline dialogue editing, gentle >20-char alerts, one-click plain dialogue copy, CRLF/LF preservation, and source-mode editing when needed.
- **HTML Reports**: Isolated sandboxed preview + raw source toggle; highlighting visible copy surgically patches only visible HTML text nodes (skipping `<style>`, `<script>`, and attributes).
- **Read-Only PDF Review**: Lazy-loaded PDF viewer with chunked large-file streaming, selectable text layer (Ask in Chat / Collect Excerpt / Copy), and one-click extract-to-`.md`.
- **Controlled Inline AI Edits & Two-Way Sync**: Highlight text to submit an in-place rewrite (`Enter`) or batch-stash (`Cmd/Ctrl + Enter`) with clear pre-send scope disclosure and an opt-in "Include recent chat context" checkbox (OFF by default); open or reveal locally, auto-sync external saves within 2 seconds, and revert with one-click undo.

## How to Use

1. Click the 协同编辑台 icon in Cindy's top-right titlebar or press `Cmd/Ctrl + Alt + Shift + E` (it also registers Cindy `fileOpener` for `.docx`, `.md`, `.txt`, and `.srt` without overriding OS defaults for `.html` or `.pdf`).
2. Toggle between **Workflow** and **Document** at the top:
   - In **Workflow**, **click** a node for its summary and linked doc, **double-click** for the live progress modal and earlier history, or toggle the lock button next to Refresh to reorder cards.
   - In **Document**, double-click any paragraph for local manual editing, or highlight text to review the pre-send notice, optionally check "Include recent chat context", and trigger an AI rewrite.

## Permissions & Data Handling

- **Local Operation & No Plugin Backend**: Routine document viewing, manual editing, local disk sync, and workflow canvas rendering run locally. 协同编辑台 operates no developer-hosted or independent third-party servers and never silently uploads files in the background.
- **What `studio_ai_edit` (in `main.js`) Sends & Who Receives It**:
  - Only when you explicitly trigger an inline AI rewrite or batch-stash AI rewrite does `studio_ai_edit` send your **selected text, nearby surrounding context, and revision instruction** to **Cindy's built-in fast text channel (`cindy.text.oneshot`)**.
  - **Recipient & Remote Models**: Requests are received by the **Cindy host and routed to the text model service configured on your Cindy account**, which may use a remote cloud model provider.
  - **Optional Recent Chat Context (Default OFF)**: Recent messages from the active conversation are included **only** when you explicitly check/enable **"Include recent chat context"** (`includeSessionContext`). When unchecked (the default), chat history is not sent.
- **Companion Status & Pending Requests (`agent.companions`)**:
  - Used strictly to read pending approval, plan review, and question requests for companions and their delegated tasks, and to submit your explicit decision from within 协同编辑台.
  - Allowing sensitive tool or plan execution always invokes Cindy's own native confirmation dialog; sanitized request previews are held in memory only while viewing and are **never persisted or sent externally** by this plugin.
- **User Consent & Controls**:
  - Both the inline selection popover and the batch stash footer display a clear pre-send notice and an independent opt-in checkbox for recent chat context directly above the submit button; nothing is sent until you explicitly submit.
  - Version 3.12 adds task control (`control`). Hiding a finished independent ticket also marks it complete in the inbox. Pinned, worktree, IM-linked and active automation tasks stay unarchived. Workers with a live lead are hidden on the canvas only. Restore returns the card to the canvas without reopening the task.
  - Version 3.17.1 uses the existing permissions. The first installation prompts for Cindy host approval for workflow observation, task collaboration, viewing/opening related tasks, viewing companions and pending requests (`agent.companions`), and one-shot text channel access. Local file read/write remains strictly scoped to the active workspace and files or folders you explicitly link.
