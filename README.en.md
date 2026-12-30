<div align="center">

<img src="plugin/assets/icon.png" width="88" alt="协同编辑台 Icon">

# 协同编辑台

**A persistent global right-sidebar Workflow + Multi-Format Document Studio for [Cindy](https://github.com/makecindy/cindy)** (formerly 「编辑模式」)

[![release](https://img.shields.io/github/v/release/sevenqcx/cindy-edit-mode?color=2563eb&label=Release)](https://github.com/sevenqcx/cindy-edit-mode/releases)
[![Cindy](https://img.shields.io/badge/Cindy-%3E%3D%200.1.168-10b981)](https://github.com/makecindy/cindy)
[![Formats](https://img.shields.io/badge/Formats-DOCX%20%C2%B7%20MD%20%C2%B7%20TXT%20%C2%B7%20SRT%20%C2%B7%20HTML%20%C2%B7%20PDF-64748b)](#highlights)

[中文说明](README.md) · [Releases](https://github.com/sevenqcx/cindy-edit-mode/releases) · [Issues](https://github.com/sevenqcx/cindy-edit-mode/issues)

<br>

<img src="assets/screenshots/01-hero-overview.png" width="100%" alt="Cindy 协同编辑台 Overview">

<br>

| 🌊 Live Workflow Canvas | 💬 In-Panel Progress Modal | 📝 Frameless In-Place Edit | 🤖 Controlled AI Rewrite | 🔄 Live Two-Way Sync |
| :---: | :---: | :---: | :---: | :---: |
| Flowing pipes, always-on rounds & auto-follow | Inspect live & earlier logs without leaving chat | Double-click directly in paragraph | Pre-send notice & opt-in chat context | Auto-save & 2s external refresh |

</div>

---

## Why 协同编辑台

Working on complex projects and long drafts with multiple agents usually hits two friction points: jumping between windows to check who is running or blocked breaks focus, and regenerating a whole Word file just to refine two sentences ruins your layout and tables.

Open **Chancery** in the left navigation to view all active workflows and pending decisions. The right sidebar retains session switching and document editing.

**协同编辑台 v3.17.1** (formerly 「编辑模式」) upgrades Cindy's right sidebar into a persistent global **Workflow + Document Studio**:
- Stay in one panel as you switch tasks or companion chats—the sidebar stays open and follows automatically;
- Monitor teams, independent tickets, subtasks, and cross-session handoffs on a vertical pipeline canvas with circular corner approval seals, review and answer companion approvals/questions right inside the drawer or live progress modal, or launch members directly from the canvas;
- Switch to the **Document** tab anytime for frameless Word/Markdown/TXT/SRT/HTML/PDF editing, controlled inline AI rewrites with clear pre-send disclosure, and 2-second bidirectional local sync.

---

## Highlights in v3.17.1: Vertical Live Workflow Canvas & In-Place Approval

Chancery and All open with the entire tree centered and expanded. Manual folds survive updates. Cards show live activity and roots with running or queued tasks show Coordinating. Unlock to reorder roots and lock to keep that order. Active partners appear first in violet when they or their teams are working, queued, awaiting approval or reporting errors. Scheduled tasks and completed orphan tickets stay out of all three views. Roots and sibling branches follow creation order unless you drag roots into a custom order. Expand each summary to review its workers and tickets. Chancery, All and the switcher show inbox and working tasks. Closing a main conversation checks all ordinary child tickets, then submits one children-first batch of at most 50 sessions. Unsafe or ambiguous trees stay untouched. Partial host receipts report the confirmed count. Only temporary hides remain in Completed in global views. Find handled tasks in the sidebar. Both global views share hidden cards and manual order. Dismissing a failed or stopped task can archive it after verifying its parent was removed or archived and no pending work or live children remain. Eligible completed tickets and chats can also be archived or marked handled.

Click the shared chat chip to see the queue in execution order. Double-click a source row for its activity. Only eligible queued messages can be withdrawn. Review the list before closing completed source chats. Double-click a ticket for a locally generated summary and round count starting at one.

- **Global Persistent Sidebar**: Single titlebar entry combining **Workflow** and **Document**, following foreground task and companion switches without closing.
- **Pipeline Visualization & Corner Approval Seals**: Renders flowing pipes, rework loops, status groups, minimalist model badges, always-visible round badges (`Round N`), and a circular top-right corner seal on cards awaiting approval or answers.
- **In-Place Approval & Q&A in Drawer & Live Modal**: Double-click any node card for live progress and earlier history, or click a card / corner seal for the bottom detail drawer—companion tool permissions, plan reviews, and questions can be answered directly in place (allowing sensitive actions still invokes Cindy's native confirmation dialog).
- **Native Desktop Jump with Safe Fallback**: Uses Cindy's native navigation to jump straight into active sessions, while archived tickets and resident team members safely open in the in-panel conversation modal.
- **Accurate Parent-Child Direction**: Opening the studio from a leaf ticket automatically anchors to its parent session with the current ticket highlighted; nested tickets with their own children keep their tier view with an upstream parent shortcut at the top.
- **In-Panel Team Launch, Drag Reorder & Wrapped-Up Drawer**: Add members or apply saved team templates right on the canvas; toggle the lock icon next to Refresh to drag-reorder cards while keeping the clean grid layout; completed history tucks neatly into the wrapped-up drawer.

---

## Document Editor Walkthrough

### 1. Controlled Inline AI Editing & Batch Queue

<img src="assets/screenshots/02-inline-ai-and-queue.png" width="100%" alt="Controlled Inline AI Editing and Revision Queue">

- **Auto-Growing Popover with Pre-Send Notice**: Highlight any phrase to keep a persistent yellow mark while the instruction box grows upwards smoothly. A clear notice above the submit button explains what will be sent. Press **`Enter`** to apply in place, **`Shift + Enter`** for a newline, or **`Cmd/Ctrl + Enter`** to stash for later (with IME composition protection).
- **Numbered Anchors & Batch Revision**: Stashed snippets show `#1`, `#2` blue anchors directly in the document; clicking any queue card jumps smoothly back to the passage. Add a global tone instruction and apply all revisions together in one pass.
- **Opt-In Recent Chat Context (Default OFF)**: By default, only the selected text and nearby context are sent via Cindy's fast text channel; recent conversation messages are included only if you explicitly check **"Include recent chat context"**.

### 2. Frameless Word Editing × Markdown Mode (Light & Dark Adaptive)

<img src="assets/screenshots/03-word-markdown-and-themes.png" width="100%" alt="Frameless Word Editing and Markdown Dark Mode Comparison">

- **Word Layout (Frameless In-Place Caret)**: Preserves headings, inline colors/bold, lists, and editable tables. Double-click a paragraph to start typing right where you clicked, with plain-text paste sanitization and format-preserving `.docx` auto-save.
- **Markdown Mode**: One click turns the view into clean Markdown with **Highlight & Polish** and **Raw Source** sub-modes, plus a topbar **Save as .md** export action.
- **Adaptive Light & Dark Canvas**: Automatically follows Cindy's appearance and lifts dark run colors in dark mode for comfortable long-form reading.

### 3. Session-Scoped Smart Archive & Direct Local File Binding

<img src="assets/screenshots/04-smart-archive-and-local-sync.png" width="100%" alt="Session Smart Archive and Local Sync">

- **Strict Session Isolation & Smart Grouping**: Scopes cleanly to files linked to the active conversation, folding same-series revisions under the latest draft inside collapsible history.
- **External Folders & Drag-to-Bind Original Path**: Mount local directories with **`+ 文件夹`**, or drag files directly into 协同编辑台 to bind their real original disk paths without duplicating files.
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
| **Controlled AI Edits & Sync** | Quick rewrite chips + auto-growing popover with pre-send disclosure and opt-in chat context toggle (default OFF), batch revision queue, original-path drag binding, 2s bidirectional sync, and byte-level undo snapshots. |

---

## Permissions & Data Handling

- **Local Operation & No Plugin Backend**: Routine document viewing, manual editing, local sync, and workflow canvas rendering run locally. 协同编辑台 runs no developer-hosted or independent third-party servers and never silently uploads files in the background.
- **What `studio_ai_edit` (in `main.js`) Sends & Who Receives It**:
  - Only when you explicitly trigger an inline AI rewrite or batch-stash AI rewrite does `studio_ai_edit` send your **selected text, nearby context, and revision instruction** to **Cindy's built-in fast text channel (`cindy.text.oneshot`)**.
  - **Recipient & Remote Models**: Requests go to the **Cindy host and the text model service configured on your Cindy account**, which may use a remote cloud model provider.
  - **Optional Recent Chat Context (Default OFF)**: Recent conversation messages are included **only** when you explicitly check **"Include recent chat context"** (`includeSessionContext`). When unchecked (the default), chat history is not sent.
- **Companion Status & Pending Requests (`agent.companions`)**:
  - Used strictly to read pending approvals, plan reviews, and questions for companions and their delegated tasks, and to submit your explicit decision right inside 协同编辑台.
  - Allowing sensitive tool or plan execution always opens Cindy's own native confirmation dialog; sanitized previews are kept only in memory while open and are never persisted or transmitted externally.
- **User Consent & Controls**:
  - Both the inline selection popover and the batch stash footer display a clear pre-send scope notice and an independent opt-in checkbox right above the submit button; nothing is sent until you explicitly submit.
  - Version 3.12 adds task control (`control`). Hiding a finished independent ticket also marks it complete in the inbox. Pinned, worktree, IM-linked and active automation tasks stay unarchived. Workers with a live lead are hidden on the canvas only. Restore returns the card to the canvas without reopening the task.
  - Version 3.17.1 uses the existing permissions. The first installation prompts for Cindy host approval for workflow observation, task collaboration, viewing/opening related tasks, viewing companions and pending requests (`agent.companions`), and one-shot text channel access. Local file access remains scoped to the active workspace and paths you explicitly authorize.

---

## Installation

1. Open Cindy's Plugin Marketplace and search for **协同编辑台** to install or update;
2. Or download the latest `sidecar-studio-*.cindy` package from [Releases](https://github.com/sevenqcx/cindy-edit-mode/releases) and drag it straight into Cindy.

---

## Build from Source

```bash
npm install
npm run build
npm test
```

Outputs build artifacts to `plugin/main.js`, `plugin/node/worker.cjs`, `plugin/ui/studio.html`, `plugin/ui/md-engine.mjs`, and `plugin/ui/pdf-engine.mjs`, ready for Cindy Forge packaging.
