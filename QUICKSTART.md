# Copilot App - 快速开始

本项目基于 **Tauri 2 + React + TypeScript + Vite** 构建桌面应用。

---

## 通用前置要求

- [Node.js](https://nodejs.org/) >= 18
- [npm](https://www.npmjs.com/) (随 Node.js 一起安装)

---

## Windows 构建环境安装

### 1. 安装 Rust 工具链

```powershell
winget install Rustlang.Rustup
```

或从 [https://rustup.rs](https://rustup.rs) 下载安装。

安装完成后**重启终端**，验证：

```powershell
cargo --version
rustc --version
```

> 如果提示找不到 `cargo`，手动将其加入 PATH：
>
> ```powershell
> $env:Path = "$env:USERPROFILE\.cargo\bin;" + $env:Path
> ```

### 2. 安装 Visual Studio Build Tools

Tauri 在 Windows 上需要 MSVC 链接器和 Windows SDK。

```powershell
winget install Microsoft.VisualStudio.2022.BuildTools --override "--passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

或手动安装：

1. 下载 [Visual Studio 2022 Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)
2. 在安装器中勾选 **"使用 C++ 的桌面开发"** 工作负载
3. 确保右侧已包含 **MSVC v143 生成工具** 和 **Windows 11 SDK**

### 3. ARM64 设备额外步骤（Surface Pro / Windows on ARM）

如果你的电脑是 ARM64 架构（如 Surface Pro X、Snapdragon 笔记本等），默认安装的 Build Tools 只包含 x64/x86 编译工具，还需要额外安装 ARM64 组件：

1. 打开 **Visual Studio Installer**
2. 点击 Build Tools 2022 旁的 **"修改"**
3. 切换到 **"单个组件"** 选项卡
4. 搜索 **ARM64**，勾选 **"MSVC v143 - VS 2022 C++ ARM64/ARM64EC 生成工具（最新）"**
5. 点击 **"修改"** 完成安装

验证 ARM64 链接器是否就绪：

```powershell
Test-Path "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\*\bin\Hostarm64\arm64\link.exe"
```

返回 `True` 即可。

> **如何判断是否为 ARM64？** 运行 `rustc -vV`，如果 `host` 显示 `aarch64-pc-windows-msvc`，则需要此步骤。

---

## macOS 构建环境安装

### 1. 安装 Xcode Command Line Tools

```bash
xcode-select --install
```

### 2. 安装 Rust 工具链

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"
```

---

## 安装依赖并启动

```bash
cd app
npm install

# sidecar (Node.js 服务) 也需要安装依赖
cd src-node
npm install
cd ..

# 预编译 sidecar TypeScript（大幅加速启动）
npm run build:sidecar

npm run tauri dev
```

首次编译 Rust 依赖需要几分钟，完成后桌面窗口会自动弹出。

> **提示**：`build:sidecar` 会将 `src-node/` 中的 TypeScript 预编译为 `src-node/dist/`。如果跳过此步骤，应用仍能运行，但启动时会通过 `tsx` 实时编译，在 Windows 上可能需要数分钟。修改 `src-node/*.ts` 后需重新运行此命令。

> **注意**：`src-node/npm install` 会自动安装 GitHub Copilot CLI 二进制（`@github/copilot-sdk` 的依赖），无需单独安装。

---

## 登录与认证

应用启动后需要完成两步认证才能正常使用：**连接**（建立 Sidecar 通信）和**登录**（GitHub 账号授权）。

### 方式一：GitHub Token 连接（推荐）

1. 在 GitHub 网页上生成 Personal Access Token：
   - 进入 [GitHub Settings > Developer settings > Personal access tokens](https://github.com/settings/tokens)
   - 点击 **Generate new token (classic)**
   - 勾选 `copilot` scope
   - 生成并复制 Token
2. 在应用侧边栏点击 **Enter Token** 按钮
3. 在弹出的输入框中粘贴 Token，按 Enter 确认
4. 连接成功后状态指示灯变绿

Token 会保存在本地，下次启动自动重连。

### 方式二：OAuth Device Code 登录

1. 在侧边栏点击 **Login (OAuth)** 按钮
2. 应用会显示一个 Device Code 和 GitHub 授权链接
3. 在浏览器中打开链接，输入 Device Code 完成授权
4. 授权完成后应用自动完成登录，侧边栏显示用户名

### 企业用户（SSO）

如果你的 GitHub Organization 配置了 SAML SSO：
- 使用上述任一方式登录后，Token 会自动继承你的 SSO 会话
- 确保你的 Token 已对目标 Organization [授权 SSO](https://docs.github.com/en/enterprise-cloud@latest/authentication/authenticating-with-saml-single-sign-on/authorizing-a-personal-access-token-for-use-with-saml-single-sign-on)
- 管理员在 GitHub Organization 后台统一管理 Copilot 席位分配

### 断开连接

点击侧边栏的 **Disconnect** 按钮可断开连接并清除已保存的 Token。

---

## 常见问题

| 问题 | 原因 | 解决方案 |
|------|------|----------|
| `cargo: program not found` | Rust 未安装或不在 PATH 中 | 安装 Rust 并重启终端 |
| `linker link.exe not found` | 缺少 MSVC Build Tools | 安装 Visual Studio Build Tools（含 C++ 工作负载） |
| `linker link.exe not found`（ARM64） | 缺少 ARM64 编译工具 | 在 VS Installer 中添加 ARM64 生成工具组件 |
| `ENOENT: package.json` | 在错误目录执行命令 | 确保在 `app/` 目录下运行 |
| `spawn copilot ENOENT` | Copilot CLI 未安装 | 在 `src-node/` 目录执行 `npm install` |

---

## 推荐 IDE 配置

- [VS Code](https://code.visualstudio.com/)
- 插件：[Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)
