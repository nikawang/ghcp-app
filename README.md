# Copilot App

基于 GitHub Copilot CLI SDK 的跨平台桌面 AI 编程助手。

## 项目背景

客户反馈 OpenAI 的 Codex 桌面应用对非技术人员更加友好——不需要终端，不需要 VS Code，只需一个聊天界面就能加载本地文件、执行任务。相当于一个高级版的 ChatGPT，但具备本地文件读写、Agent、Skill、MCP 工具调用等能力。

客户询问 GitHub Copilot 是否会发布类似的应用，产品组回复暂无计划。

于是我们基于 `@github/copilot-sdk` 开发了这个桌面应用。它保留了 Claude Code 的核心交互习惯（`/` 命令、`@` 文件引用、`#` 工具选择），同时提供了独立的 GUI 体验，支持 macOS 和 Windows 双平台。

<img width="2790" height="2112" alt="image" src="https://github.com/user-attachments/assets/a459d300-49d4-4426-8c49-8d352aea8b48" />


## 为什么选择 Copilot SDK

### 按请求计费，Agentic 场景下成本优势显著

在当前的 Agentic 编程场景下，一次任务的 Token 消耗动辄几十 K，复杂任务甚至达到成百上千 K。按 Token 计费的模型（如 Claude API、OpenAI API）成本会快速攀升。

GitHub Copilot **按请求次数计费**（Premium Requests），而非按 Token 量。这意味着无论单次请求消耗了 50K 还是 500K Token，费用是一样的。对于频繁使用 Agent 模式（多轮工具调用、大量代码上下文）的团队来说，成本差异巨大。

### 企业级 SSO 认证与用量管理

GitHub Copilot 原生支持企业 SSO（SAML/OIDC），与企业现有的 Identity Provider 无缝集成。管理员可以：

- 通过 GitHub Organization 统一管理用户的 Copilot 席位分配
- 在 GitHub 管理后台查看每个用户的使用情况和请求消耗
- 设置策略控制（如限制模型选择、启用/禁用特定功能）
- 审计日志追踪所有 API 调用

相比让每个开发者自行管理 API Key 和额度，企业级的统一管控在安全性、合规性和成本可见性上都更有优势。

## 功能特性

### 对话与 AI 交互
- 实时流式响应，带思考状态指示器和耗时计时
- 模型选择（从可用的 Copilot 模型列表中选取）
- 多轮对话，每个步骤之间有进度分隔线和耗时统计
- 支持取消正在进行的响应，或直接发送新消息中断当前任务
- 输入历史导航（上/下箭头，类似 Shell 行为）

### `/` 斜杠命令 — Agents、Skills 与 Commands
- 输入 `/` 打开统一的自动补全菜单，浏览已配置的 Agents、Skills 和 Commands
- 选中后以标签形式显示在输入栏
- 支持键盘导航和模糊搜索过滤
<img width="2768" height="448" alt="image" src="https://github.com/user-attachments/assets/afc3ebd9-9526-453f-9f45-d86448e9cd82" />


### `@` 文件引用
- 输入 `@` 搜索项目文件，支持模糊匹配
- 可同时附加多个文件作为上下文
- 文件内容作为参考材料发送给 AI
<img width="2758" height="618" alt="image" src="https://github.com/user-attachments/assets/6e22df22-9dd6-453b-a52a-c3ac74146db4" />
  

### `#` MCP 工具选择
- 输入 `#` 浏览已配置的 MCP Server 工具
- 引导 AI 使用指定的 MCP 工具完成任务
- 支持单个工具选择或服务器级别的通配符
<img width="2900" height="820" alt="image" src="https://github.com/user-attachments/assets/d5dfc7b4-fa5a-4067-b54b-28dbc39641cd" />


### 文件变更追踪与回滚
- 所有文件修改（创建/修改/删除）在侧边栏实时追踪
- 内联 Diff 查看器，带颜色区分的增删行
- 一键 **Undo** 撤回某次任务的所有文件修改

### 剪贴板图片粘贴
- 从剪贴板直接粘贴图片（Ctrl/Cmd+V）
- 发送前显示缩略图预览，可移除
- 图片作为文件附件发送给 Copilot SDK

### 可点击的文件路径
- AI 回复中的文件路径可直接点击，在编辑器中打开
- 适用于行内代码路径和文件变更块

### 会话线程管理
- 支持多个独立的对话线程，各自保存消息历史
- 从侧边栏创建、切换、删除线程
- 基于 localStorage 的线程级持久化

### 插件市场
- 添加基于 Git 仓库的插件市场源，浏览社区 Agents、Skills 和 MCP Servers
- 在设置面板中安装和卸载插件
<img width="2774" height="1082" alt="image" src="https://github.com/user-attachments/assets/0a2e11f5-c254-4956-b13d-813182f163e3" />


### 设置与配置
- 每个线程可独立配置项目目录
- 自定义 Agent 和 Skill 扫描目录
- MCP Server 配置（本地命令或远程 URL，工具过滤，超时设置）

## Claude Code 生态兼容

本应用兼容 Claude Code 的 Agent、Skill、Command 和 MCP 配置规范，可以直接复用已有的 Claude Code 生态资源。
<img width="2780" height="418" alt="image" src="https://github.com/user-attachments/assets/2e7419ed-a2d6-4bac-8e25-a8f67ec8eba8" />


### Agent

Agent 是一个 Markdown 文件（`.md`），包含系统提示词和可选的 YAML frontmatter 元数据。

**默认扫描目录：**
- `<项目目录>/.claude/agents/`
- `<项目目录>/agents/`
- 设置面板中自定义的额外目录

**文件格式：**

```markdown
---
name: code-reviewer
description: 代码审查专家
model: claude-sonnet-4-20250514
tools:
  - Read
  - Grep
  - Glob
---

你是一个代码审查专家。请仔细审查用户提供的代码...
```

也可以不写 frontmatter，直接写 Markdown 内容，文件名即为 Agent 名称。

**使用方式：** 在输入框输入 `/`，从菜单中选择 Agent，或通过输入栏左侧的 `@` 按钮切换。

### Skill

Skill 是一个**目录**，其中包含一个 `SKILL.md` 描述文件和任意辅助文件（模板、示例、配置等）。

**默认扫描目录：**
- `<项目目录>/.claude/skills/`
- `<项目目录>/skills/`
- 设置面板中自定义的额外目录

**目录结构：**

```
skills/
+-- generate-api-docs/
|   +-- SKILL.md          # Skill 描述（第一行非标题文本作为简介）
|   +-- template.hbs      # 辅助文件
|   +-- schema.json
+-- refactor-component/
    +-- SKILL.md
    +-- examples/
```

**使用方式：** 在输入框输入 `/`，从菜单中选择 Skill。

### Command

Command 是一个 Markdown 文件（`.md`），通常用于定义特定的操作指令，支持参数提示和工具限制。

**默认扫描目录：**
- `<项目目录>/.claude/commands/`
- `<项目目录>/commands/`

**文件格式：**

```markdown
---
description: 提交代码并生成 changelog
argument-hint: <commit message>
allowed-tools:
  - Bash
  - Write
---

请按照以下步骤提交代码...
```

**使用方式：** 在输入框输入 `/`，从菜单中选择 Command。

### MCP Server

MCP (Model Context Protocol) Server 为 AI 提供外部工具能力。在应用的**设置面板**中配置。

**本地 MCP Server：**

| 配置项 | 说明 | 示例 |
|--------|------|------|
| `command` | 启动命令 | `npx`、`python` |
| `args` | 命令参数 | `["-y", "@modelcontextprotocol/server-filesystem", "/path"]` |
| `env` | 环境变量 | `{"API_KEY": "xxx"}` |
| `cwd` | 工作目录 | `/home/user/project` |
| `tools` | 工具过滤 | `["*"]` 启用全部，或指定工具名列表 |
| `timeout` | 超时（ms） | `30000` |

**远程 MCP Server：**

| 配置项 | 说明 | 示例 |
|--------|------|------|
| `url` | SSE 端点 | `https://mcp.example.com/sse` |
| `headers` | 请求头 | `{"Authorization": "Bearer xxx"}` |
| `tools` | 工具过滤 | `["*"]` |

配置完成后，在输入框输入 `#` 即可浏览并选择可用的 MCP 工具。

### 插件市场

通过 Git 仓库形式的插件市场可以批量安装社区贡献的 Agent、Skill 和 Command：

1. 在设置面板的 **Plugin Marketplaces** 中添加市场源 Git URL
2. 点击 **Refresh All Registries** 拉取插件目录
3. 在侧边栏的 **Discover** 页面浏览和安装插件
4. 安装的插件自动加入扫描路径，立即可用

## 架构

```
app/
+-- src/               # React 前端 (TypeScript)
|   +-- components/    # ChatView, Sidebar, SettingsView
|   +-- store/         # Zustand 状态管理
|   +-- utils/         # Tauri IPC 封装
|   +-- types/         # 共享类型定义
+-- src-tauri/         # Rust 后端 (Tauri v2)
|   +-- src/           # 命令、IPC 桥接、Sidecar 管理
+-- src-node/          # Node.js Sidecar
    +-- copilot-service.ts   # Copilot SDK 封装
    +-- index.ts             # IPC 桥接 (stdin/stdout JSON 协议)
```

**IPC 调用链:** React 前端 -> Tauri (Rust) -> Node.js Sidecar -> `@github/copilot-sdk`

Rust 层负责管理 Node.js Sidecar 进程的生命周期，在 WebView 前端和 SDK 之间代理消息。Sidecar 负责会话管理、工具执行追踪、文件快照（用于回滚）和事件流推送。

## 快速开始

平台构建环境的详细配置请参考 [QUICKSTART.md](QUICKSTART.md)（Windows / macOS）。

```bash
cd app
npm install

cd src-node
npm install
cd ..

# 预编译 Sidecar TypeScript（显著加快启动速度）
npm run build:sidecar

# 以开发模式启动
npm run tauri dev
```

## 支持平台

| 平台 | 状态 |
|------|------|
| macOS (Intel & Apple Silicon) | 已支持 |
| Windows (x64 & ARM64) | 已支持 |
| Linux | 未测试（Tauri v2 支持，欢迎贡献） |

## License

MIT
