<div align="center">

<img src="plugin/assets/icon.png" width="88" alt="编辑模式图标">

# 编辑模式（Cindy Edit Mode）

**面向 [Cindy](https://github.com/makecindy/cindy) 的极简出版风右侧边栏文档编辑插件**

[![release](https://img.shields.io/github/v/release/sevenqcx/cindy-edit-mode?color=2563eb&label=Release)](https://github.com/sevenqcx/cindy-edit-mode/releases)
[![Cindy](https://img.shields.io/badge/Cindy-%3E%3D%200.1.157-10b981)](https://github.com/makecindy/cindy)
[![Formats](https://img.shields.io/badge/Formats-DOCX%20%C2%B7%20MD%20%C2%B7%20TXT%20%C2%B7%20SRT%20%C2%B7%20HTML%20%C2%B7%20PDF-64748b)](#核心特性)

[English](README.en.md) · [下载安装包](https://github.com/sevenqcx/cindy-edit-mode/releases) · [反馈问题](https://github.com/sevenqcx/cindy-edit-mode/issues)

<br>

<img src="assets/screenshots/01-hero-overview.png" width="100%" alt="Cindy 编辑模式主界面总览">

<br>

| 📝 无框原地直改 | 🤖 划词静默润色 | 📬 多处暂存批改 | 🗂️ 会话智能归档 | 🔄 双向实时同步 |
| :---: | :---: | :---: | :---: | :---: |
| 双击段落直接落光标 | 不发主对话、不重写全文 | 编号锚点、整体补充一次改 | 同名折叠、拖拽直连原文件 | 侧栏自动落盘、本地 2s 同步 |

</div>

---

## 为什么做这个插件

用 AI 一起写长文或改方案时，最磨人的就两件事。改两句话往往整篇重写，Word 里调好的标题层级、字色和表格瞬间乱套。来回切桌面编辑器复制粘贴，思路很快就被打断。

**编辑模式（Edit Mode）** 直接长在 Cindy 窗口右侧栏里，文档始终摊在手边。小改动双击段落就能原地落光标写完，失焦自动写回 `.docx` 原排版；需要 AI 润色的句子拖选即可局部替换，主对话清清爽爽；关联外部文件夹或直接拖入本地文件后，用电脑里的 Word 或 Markdown 编辑器保存，2 秒内就能同步回侧栏。

---

## 界面预览

### 1. 划词原地静默修改与待改清单

<img src="assets/screenshots/02-inline-ai-and-queue.png" width="100%" alt="划词原地静默 AI 修改与待改清单">

- **浮窗向上生长，绝不遮挡原文**。拖选词句后原文保持黄色高亮，输入框随字数向上平滑增高。按 **`Enter`** 直接原地改，**`Shift + Enter`** 换行，**`Cmd/Ctrl + Enter`** 暂存待改，中文输入法选词不会误提交。
- **编号锚点与多处攒批**。收进右侧 **待改清单** 的片段会在正文自动标出 `#1`、`#2` 蓝色锚点，点卡片就能滚回对应段落。写一句整体风格要求即可一次批量静默改写，也能按需填入主对话输入框。
- **双通道自由切换**。右侧支持随时切换 **`💬 对话上下文`**（静默读取当前对话背景，不向主对话发消息）与 **`⚡ 纯局部`**。

### 2. Word 无框原地直改 × Markdown 双模切换

<img src="assets/screenshots/03-word-markdown-and-themes.png" width="100%" alt="Word 无框直改与 Markdown 深浅色双模式对比">

- **Word 排版无框落光标**。保留标题、加粗、字体颜色、列表与可编辑表格。双击段落直接把光标落在点击位置，既没有弹出蓝框，也不会把长段压窄，粘贴外部文字时自动洗掉杂乱格式。
- **MD 文档一键切换**。点一下就能转成干净的 Markdown 阅读视图，支持切换 **划词润色** 与 **源码直编**，顶部还能直接点 **保存为 .md** 导出副本。
- **深浅色自动适配**。纸面配色随 Cindy 外观自动切换，深色模式下会把原本偏暗的文字智能提亮，夜间改长稿也清楚。

### 3. 会话级智能视图归档 × 外部目录与原文件直连

<img src="assets/screenshots/04-smart-archive-and-local-sync.png" width="100%" alt="会话级智能视图归档与外部目录原文件直连">

- **会话严格隔离**。下拉列表默认只收当前对话新建、修改或关联过的文档，无关历史对话文件统统屏蔽。文件类型标签（`全部`、`DOCX`、`MD`）按实际可读文档动态生成。
- **同名与同源自动折叠**。同一份稿件的多轮修订或内容同源副本自动归成一组，默认只留最新定稿，旧版折叠收进 **`历史 N ▾`**。点开旧版查看时，顶部随时能点 **历史版本 · 看最新** 跳回。
- **外部目录与拖拽直连原文件**。点 **`+ 文件夹`** 可挂载电脑任意目录，直接把 `.docx` 或 `.md` 拖进侧栏会自动绑定电脑原文件路径，不往工作区乱复制副本。
- **本地打开、定位文件夹与双向同步**。右上角配有 **`↗ 本地打开`** 与 **`在文件夹中打开`** 两个独立按钮，鼠标悬停就能看到完整路径。侧栏改完静默落盘，外部应用保存后 2 秒内保持滚动位置静默刷新，同时带并发防覆盖保护与 **`↩︎ 撤销`** 逐字节快照还原。

---

## 核心特性

| 能力模块 | 说明 |
| :--- | :--- |
| **唤起与窗口形态** | 点击 Cindy 右上角标题栏图标，或按快捷键 `Cmd/Ctrl + Alt + Shift + E` 展开；原生支持独立浮窗与全屏；支持通过 `fileOpener` 接管 `.docx` / `.md` / `.txt` / `.srt` 打开动作（不抢占 `.html` 与 `.pdf` 系统默认打开）。 |
| **Word（`.docx`）精修** | 无框双击原地落光标改写、纯文本洗格式粘贴、可编辑表格单元格、保留原 XML 样式与结构自动保存。 |
| **Markdown（`.md`）编辑** | 一键从 Word 切换至 Markdown 阅读/润色视图，支持源码直编与「保存为 .md」。 |
| **TXT / SRT 字幕剧本** | TXT 保持纯文本段落空行并显示字数与口播参考时长；SRT 专享视图默认锁定序号与时间码、超 20 字轻提示、一键复制纯台词、原位写回严守原换行（CRLF/LF），并可切源码应急改时间码。 |
| **HTML 单页预览改字** | 隔离沙箱所见即所得预览 + 一键切源码直编；预览态划词改字仅精准替换可见文本节点，严格保护 `<style>`、`<script>` 与标签属性。 |
| **PDF 只读划词审阅** | 懒加载 PDF 引擎（不拖慢 Word/MD 首屏）、安全分片传输、高清 Canvas + 透明文字层真实划词（追问/摘录/复制）及一键提取存为 `.md` 草稿。 |
| **静默局部 AI 改写** | 5 个快捷指令胶囊 + 自适应多行指令输入框，基于 `patch_document` 与独立快速通道原地局部替换，不重写全文。 |
| **文档组织与外部同步** | 会话隔离、视图归档、按需动态文件类型胶囊、外部目录关联、拖拽绑定原文件、2 秒外部保存感知与逐字节撤销快照。 |

---

## 安装方式

1. 打开 Cindy，进入插件市场搜索 **编辑模式** 直接安装或更新；
2. 或前往本仓库 [Releases](https://github.com/sevenqcx/cindy-edit-mode/releases) 下载最新 `sidecar-studio-*.cindy` 安装包，直接拖入 Cindy 窗口完成安装。

---

## 本地开发与构建

```bash
npm install
npm run build
```

构建产物输出至 `plugin/ui/studio.html` 与 `plugin/node/worker.cjs`，随后可通过 Cindy Forge 打包或原位热更新 `plugin/` 目录。
