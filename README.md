# Pulse API Studio

**轻量级 Postman 风格 API 调试桌面客户端** —— HTTP / SSE / WebSocket / RabbitMQ、多 API 并发压测、AI 分析报告与应用内自动更新，一个安装包约 2.65 MB。

<p>
  <img alt="version" src="https://img.shields.io/badge/version-0.4.0-2563eb" />
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0ea5e9" />
  <img alt="tauri" src="https://img.shields.io/badge/Tauri-2.x-24C8DB" />
  <img alt="react" src="https://img.shields.io/badge/React-18-61DAFB" />
  <img alt="rust" src="https://img.shields.io/badge/Rust-stable-orange" />
</p>

基于 **Tauri 2 + React 18 + Rust** 构建，复用系统自带的 WebView2 运行时，安装后占用约 9 MB。所有请求由 Rust 后端（`reqwest`）代理发出，不受浏览器跨域限制。

## 下载与安装

当前版本 **v0.4.0**：从 [Releases](https://github.com/liukunke/Pulse/releases/latest) 下载安装包 `Pulse.API.Studio_0.4.0_x64-setup.exe`（约 2.65 MB），双击按向导安装即可。之后所有新版本都会统一发布到 GitHub Releases，沿用同一把签名私钥。

- 系统要求：Windows 10 / 11 x64，Microsoft Edge WebView2 Runtime（Windows 11 默认内置）。
- 安装包未做商业代码签名，首次运行时 Windows SmartScreen 可能提示，选择「更多信息 → 仍要运行」。
- 安装包与 `latest.json` 由 GitHub Actions 在 Windows 上构建并使用项目私钥签名，应用只接受与内置公钥匹配的更新包。
- 若早期安装的 0.2.0 仍指向已废弃的更新地址，检查更新会提示「无法获取更新清单」：可在「设置 → 检查版本更新 → 更新源与代理」中把更新地址填为 `https://github.com/liukunke/Pulse/releases/latest/download/latest.json`（后续新版本即可自动升级），或直接下载上方安装包覆盖安装。

## 自动更新

应用启动约 3 秒后自动读取 [latest.json](https://github.com/liukunke/Pulse/releases/latest/download/latest.json) 检查版本；首次打开时若发现新版本，会自动打开设置中的升级提醒。也可随时从侧边栏底部或欢迎页进入「设置 → 检查版本更新」手动检查：

1. 仅当清单中的 `version` **高于**当前版本时弹出升级提醒，展示版本号、发布日期与 Markdown 更新说明；
2. 点击「立即升级」后下载安装包并显示进度，下载完成后按 minisign 公钥验签（签名绑定版本号，验签失败或降级均会被拒绝）；
3. 以 NSIS `passive` 模式静默覆盖安装，完成后应用自动重启；
4. 支持「跳过此版本」、关闭自动检查，以及自定义 `latest.json` 更新源（同样强制验签）。

> 自动更新依次尝试 GitHub Releases 清单与仓库根目录的 `raw.githubusercontent.com` 镜像（单端点 30 秒、总上限 75 秒；安装包下载 180 秒），两端点均由 CI 同步生成并强制验签。若浏览器能下载而应用仍超时，通常是代理不一致，可在「设置 → 检查版本更新 → 更新源与代理」中填写浏览器所用的 HTTP/HTTPS 代理地址，或改填可访问的 `latest.json` 清单地址。
>
> 若提示「更新清单中没有适用于当前系统的发行包」，说明清单缺少 `windows-x86_64` 条目；若提示「无法获取更新清单」，通常是网络不可达、更新地址指向已废弃仓库，或 GitHub Release 尚未正式发布。

## 功能特性

### 请求调试

- **多请求标签页**：同时打开多个请求，独立保留请求配置与响应；支持新建、关闭、双击重命名、未保存标记（`Ctrl/⌘ + T` 新建）。
- **请求构建**：GET / POST / PUT / PATCH / DELETE / HEAD / OPTIONS；查询参数与请求头逐行启用/停用；Body 支持 None / JSON / Text / x-www-form-urlencoded / Form Data。
- **x-www-form-urlencoded 表单**：以键值对逐行编辑、支持逐行启用/停用，由 Rust 后端按标准表单规则自动百分号编码（空格转 `+`、中文与 `&` / `=` / `+` 等特殊字符转义）并设置 `Content-Type: application/x-www-form-urlencoded`；最多 100 个字段、编码后请求体上限 1 MB；历史中旧的原始文本表单请求会自动转换为可编辑行。
- **请求头快捷下拉**：内置 18 项常用请求头预设（Accept、Content-Type、Authorization、Cache-Control 等），支持输入自动补全、行尾下拉、行下方「快捷添加请求头」、推荐默认值填充、重复添加自动定位与 ↑↓ / Enter / Esc 键盘操作。
- **Authorization**：No Auth / API Key（Header 或 Query）/ Basic Auth / Bearer Token / JWT Bearer / OAuth 2.0（Token）；鉴权头由 Rust 后端注入。
- **附件上传（Form Data）**：支持文本字段与多个二进制附件（多选、拖拽），由 Rust 构建 `multipart/form-data` 并自动生成 boundary；单文件上限 20 MB、附件总计上限 32 MB；附件仅用于本次发送，不写入历史或集合，鉴权与查询参数可同时使用。
- **响应查看**：状态码、耗时、大小、格式化 JSON 高亮、响应头、一键复制；大响应体流式读取，硬上限 5 MB 并标记截断。
- **附件响应处理**：图片直接预览（含尺寸与透明棋盘格）、PDF 内嵌预览、其他文件显示文件信息卡与文本预览；文件名取自 `Content-Disposition`（支持 `filename*`）、URL 路径或 MIME 推断，缺少后缀时按 `Content-Type` 自动补全；支持「另存为」与「复制 Base64」。

### 集合、历史与界面

- **集合与分组**：侧边栏「集合」视图，新建分组、保存请求、重命名/删除；点击已保存请求在新标签页打开；数据本地持久化。
- **请求历史**：本地持久化，支持搜索、点击回填、清空；鉴权凭据在历史中脱敏保存；鼠标悬浮历史条目时显示完整请求方法与被截断的完整请求连接（含协议、查询参数）。
- **统一设置**：侧边栏底部与欢迎页的「设置」入口整合「AI 模型配置」与「检查版本更新」两个分页，包含更新源/代理配置、自动检查开关与跳过版本管理。
- **启动欢迎页**：默认不创建请求标签，由用户点击「新建请求」或「打开压力测试」开始；新建标签地址栏默认空白，地址为空时发送按钮禁用。
- **行布局与配色**：参数 / 请求头 / Form Data 默认显示一行空行，添加按钮紧跟数据行下方；请求方法下拉与侧边栏、标签页使用统一的颜色标识（GET 绿 / POST 橙 / PUT 蓝 / PATCH 紫 / DELETE 红 / HEAD 青 / OPTIONS 灰）。
- **快捷键**：`Ctrl / ⌘ + Enter` 发送或连接、`Ctrl / ⌘ + S` 保存、`Ctrl / ⌘ + T` 新建标签。

### SSE 与 WebSocket

- **协议切换**：请求行最左侧协议下拉可在 HTTP / SSE / WebSocket / AMQP 之间切换；选中 SSE 或 WebSocket 时按钮变为「连接 / 断开」，`Ctrl / ⌘ + Enter` 快捷操作。
- **SSE**：Rust 后端长连接增量解析（UTF-8 跨块、CRLF、BOM、注释行、`event` / `id` / `retry` / 多行 `data`）；用户未显式设置时自动补 `Accept: text/event-stream` 与 `Cache-Control: no-cache`；非 `text/event-stream` 响应判定为错误并附预览；日志逐条展示事件与 JSON 高亮。
- **WebSocket**：`http(s)://` 自动改写为 `ws(s)://`；Params / Headers / Authorization 参与握手；展示 `101 Switching Protocols` 握手信息；消息区分发送 / 接收、文本 / 二进制（Base64，超 64 KB 截断）与控制帧；支持 Enter 发送、Shift+Enter 换行与中文输入法组合输入保护。
- **会话面板**：状态栏展示状态、计时器、`↑ 发送 · ↓ 接收` 计数与累计流量；支持自动滚动、复制全部、清空（保持连接）与明确断开原因；切换协议或关闭标签时自动停止后端任务，流数据不写入历史与集合。

### RabbitMQ（AMQP 0-9-1）

- 地址支持 `amqp://` / `amqps://`（也兼容 `rabbitmq://` 与裸 `host:port`），协议下拉新增 `AMQP`。
- **发布消息**：指定 Exchange、Routing Key、Content-Type、持久化、Expiration、Priority、Correlation ID、Reply To 与自定义消息头，消息体支持 JSON 格式化。
- **获取一条**：`basic.get` 拉取一条消息后断开，队列为空时给出明确提示。
- **订阅消费**：后台长连接持续消费队列，消息通过事件实时推送，支持自动滚动、复制全部、清空与断开停止（自动确认 no-ack）。
- 消息逐条展示 `#序号`、routing key、exchange、队列、delivery tag、AMQP 属性与 JSON 高亮；二进制消息以 Base64 展示（超 64 KB 截断）；连接错误按拒绝 / 认证 / 超时 / 不存在等给出中文提示；单条文本与消息体上限 1 MB。

### 多 API 并发压测

- 从已保存请求、已打开标签或自定义空白 API 添加多个接口，设置并发数与每接口请求数。
- Rust 后端使用共享连接池并发执行，输出总览与分接口指标：成功率、错误率、QPS、平均、P50 / P95 / P99 / 最大延迟、状态码分布、错误样本。
- 报告支持一键复制 Markdown 文本与导出 `.md` 文件，可随时取消。

### OpenAPI 兼容大模型与 AI 分析报告

- 兼容任意 `/chat/completions` 接口，内置 OpenAI、DeepSeek、通义千问、智谱 GLM、Ollama 本地预设，支持测试连接。
- 压测完成后点击「AI 分析报告」，由 Rust 后端将指标发送给配置的大模型，生成中文 Markdown 分析：结论摘要、关键指标解读、分接口分析、风险与瓶颈定位、优化建议、后续压测建议；支持格式化展示、复制与导出 `.md`。

### 新版本检查与升级

- 基于 `tauri-plugin-updater` + minisign 签名校验，支持启动自动检查、手动检查、下载进度、跳过版本、自定义更新源与更新说明 Markdown 展示，详见[自动更新](#自动更新)。

## 快速开始

### 环境要求（Windows）

1. Node.js ≥ 18 与 npm
2. Rust stable（`https://rustup.rs`，host 选择 `x86_64-pc-windows-msvc`）
3. Visual Studio 2022 C++ Build Tools（workload `Microsoft.VisualStudio.Workload.VCTools`，含 Windows 10/11 SDK 与 MSVC 链接器）
4. Microsoft Edge WebView2 Runtime（Windows 11 默认内置）

> Tauri 2 必须使用官方 MSVC 工具链编译；非官方 MinGW / GNU 工具链不可用。

```bash
# 安装依赖
npm install

# 开发模式（Vite + Tauri）
npm run dev

# 仅构建前端（含 TypeScript 类型检查）
npm run build

# 打包 Windows NSIS 安装包
npm run dist

# 后端单元测试
cd src-tauri && cargo test --lib
```

安装包输出到 `src-tauri/target/release/bundle/nsis/Pulse API Studio_<version>_x64-setup.exe`。

### 版本号与发布

当前版本 `0.4.0` 已作为正式 Release 发布至 `liukunke/Pulse`。之后发布新版本统一走 GitHub Actions，不再进行本地手动发版：

```bash
# 校验 6 处版本清单是否一致
npm run release:check

# 升级版本、提交并创建附注标签（标签说明即更新弹窗中的更新说明）
npm run bump -- 0.4.0 --tag --notes "新增 XXX；修复 YYY"

# 推送提交与标签，触发 GitHub Actions 构建、签名并发布 Release
git push --follow-tags
```

版本号同时维护在 `package.json`、`package-lock.json`（2 处）、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 与 `src-tauri/Cargo.lock` 共 6 处，由 `npm run bump` 一次性同步。CI 在 Windows 上构建安装包、绑定版本签名、生成 `latest.json` 并发布到 GitHub Releases，无需本地打包。完整流程见 [docs/RELEASING.md](docs/RELEASING.md)，Actions 所需密钥配置见 [docs/GITHUB_SECRETS.md](docs/GITHUB_SECRETS.md)。

## 技术栈

| 层 | 选型 |
|---|---|
| 桌面容器 | Tauri 2（Rust，Windows NSIS） |
| 前端 | React 18 + TypeScript + Vite 6 + Tailwind CSS v4 |
| 后端能力 | `reqwest`（HTTP / 附件 / 压测 / AI 请求）、`tokio-tungstenite`（WebSocket）、`lapin`（AMQP 0-9-1）、`tauri-plugin-updater`（自动更新） |
| 图标 | `lucide-react`；字体 `Geist` / `JetBrains Mono` |

## 项目结构

```text
src-tauri/
  Cargo.toml                Rust 依赖与 release 优化配置
  tauri.conf.json           窗口、打包、NSIS 与 updater 公钥/endpoint
  capabilities/default.json  IPC 权限
  icons/                     全平台图标
  src/
    main.rs                  程序入口
    lib.rs                   Tauri Builder、命令注册、旧数据迁移
    models.rs                请求 / 响应 / 历史 / 集合 / 压测 / AI 配置数据结构
    commands.rs              HTTP 代理、鉴权注入、multipart 上传、并发压测、AI 分析、持久化
    streaming.rs             SSE 增量解析、WebSocket 会话、StreamHub 与事件推送
    rabbitmq.rs              RabbitMQ 发布 / BasicGet / 订阅消费、MqHub 与事件推送
    updates.rs               版本检查、minisign 验签安装、更新设置与进度推送
src/
  App.tsx                    主状态、多标签、欢迎页、AI 配置、流式/MQ/更新事件分发
  types.ts                   类型定义与会话工厂
  lib/                       bridge / update / stream / mq / protocols / format / markdown
  components/                欢迎页、请求面板、响应面板、标签栏、侧边栏、压测、
                             AI 配置、更新弹窗、SSE/WS 面板、MQ 面板、附件编辑器等
.github/workflows/release.yml  tag 触发构建、签名、生成 latest.json 并发布 Release
scripts/
  bump-version.mjs           同步升级 6 处版本，自动提交并创建 v* 附注标签
  release.mjs                版本清单一致性校验（--check-version）
  manifests.mjs              版本清单读取、一致性与写入逻辑
docs/
  RELEASING.md               发版与自动更新手册
  GITHUB_SECRETS.md          GitHub Actions Secrets 配置与排查
```

## 数据与隐私

- 历史、集合与 AI 模型配置保存在 Tauri 应用数据目录的 `history.json`、`collections.json` 与 `ai-config.json`。
- 鉴权凭据（密码、Token）与大模型 API Key 会保存在本地文件中，仅发送给用户配置的请求目标；应用不会上传任何请求数据或使用统计。
- 更新签名私钥仅保存在本地 `.workbuddy/updater/`（已 `.gitignore`）与 GitHub Actions Secrets 中，切勿提交到仓库。

## 已知限制

- 需要多步骤握手的鉴权（Digest、Hawk、OAuth 1.0、完整 OAuth 2.0 授权码流程、AWS Signature、NTLM）暂不支持，可在 Headers 中手动填入对应值。
- 附件二进制只保留在当前标签页内存中，从历史或集合重新打开需重新选择文件。
- 流式会话与 MQ 消息仅保存在当前标签页内存，不写入历史与集合。
- 安装包目前仅提供 Windows x64；未做代码签名，SmartScreen 可能提示。

## 相关文档

- [发版与自动更新手册](docs/RELEASING.md)
- [GitHub Actions Secrets 配置](docs/GITHUB_SECRETS.md)
- [问题反馈](https://github.com/liukunke/Pulse/issues) · [Releases](https://github.com/liukunke/Pulse/releases)
