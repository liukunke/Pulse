# Pulse API Studio

一个轻量级的 Postman 风格桌面 HTTP 客户端，已从 Electron 迁移至 **Tauri 2 + React + Rust + Vite + Tailwind CSS**。

## 功能

- **多请求标签页**：同时打开多个请求，独立保留各自的请求配置与响应；支持新建、关闭、双击重命名、未保存标记（`Ctrl/⌘ + T` 新建）
- **Authorization 鉴权**：No Auth / API Key（Header 或 Query）/ Basic Auth / Bearer Token / JWT Bearer / OAuth 2.0（Token）；鉴权头由 Rust 后端注入
- **集合与分组**：侧边栏「集合」视图，新建分组、保存请求到分组、重命名/删除分组与请求；点击已保存请求在新标签页打开；数据本地持久化
- **请求构建**：GET / POST / PUT / PATCH / DELETE / HEAD / OPTIONS，查询参数与请求头（可逐行启用/停用），Body 支持 None / JSON / Text / Form / Form Data
- **请求头快捷下拉**：Headers 中内置 18 项常用请求头预设（Accept、Content-Type、Authorization、Cache-Control 等），支持 Key 输入框自动补全过滤、行尾下拉箭头展开全部、行下方「快捷添加请求头」一键插入；选中后若 Value 为空则自动填入推荐默认值，重复添加时自动定位已有行；支持 ↑↓ / Enter / Esc 键盘操作
- **新建标签默认空白**：地址栏不再预填 `https://httpbin.org/get`，只显示示例占位提示；地址为空时「发送」与「连接」按钮禁用，避免误发
- **参数/请求头行布局**：默认显示一行空行，添加按钮紧跟在数据行下方，随行数增长而移动，不固定在面板底部；请求方法下拉采用与侧边栏标签、标签页圆点一致的彩色标识（GET 绿 / POST 橙 / PUT 蓝 / PATCH 紫 / DELETE 红 / HEAD 青 / OPTIONS 灰）；Form Data 同样采用虚拟空行 + 行下方添加按钮的布局
- **附件上传调试（Form Data）**：支持文本字段与多个二进制附件（多文件选择、拖拽上传），由 Rust 后端构建 `multipart/form-data` 并自动生成 boundary；单文件上限 20 MB、附件总计上限 32 MB；字段区默认显示一行可直接输入的虚拟空行（不写入配置），「添加字段 / 添加附件」按钮紧随最后一行下方，拖入或选择文件时虚拟行自动升级为附件行并据文件名填入字段名，不会产生多余空行；附件二进制仅用于本次发送，不写入历史或集合，从历史/集合打开时需重新选择文件；鉴权与查询参数可与上传同时使用
- **发送与响应**：状态码、耗时、大小、格式化 JSON 高亮、响应头、一键复制
- **附件响应处理**：响应为二进制附件（图片、PDF、ZIP/Office 等）时不再按 UTF-8 文本显示乱码，而是按 Content-Type 自动分类：图片直接预览（显示尺寸与透明背景棋盘格）、PDF 内嵌预览、其他文件显示文件信息卡（文件名、类型、大小、前 8 KB 文本预览）；文件名依次取自 Content-Disposition（支持 `filename*` 解码）、URL 路径、MIME 推断；缺少后缀的名称（如对象存储签名链接返回的不透明文件名）会按 `Content-Type` 自动补全扩展名，已有扩展名保持不变，另存为对话框默认名与写入文件名均保证带后缀；支持「另存为」（系统保存对话框，由 Rust 写盘）与「复制 Base64」；超过 5 MB 被截断时明确提示预览与另存文件不完整。附件字节仅保留在当前标签页内存中，不写入历史
- **SSE 与 WebSocket 实时流**：请求行最左侧新增协议下拉，可在 HTTP / SSE / WebSocket 之间切换；选中 SSE 或 WebSocket 时方法下拉隐藏（SSE 恒为 GET，WS 握手固定为 HTTP GET），按钮变为「连接 / 断开」，快捷键 `Ctrl / ⌘ + Enter` 连接 / 断开
  - **SSE（Server-Sent Events）**：由 Rust 后端长连接读取并按 SSE 规范增量解析（UTF-8 跨块、CRLF、BOM、注释行、`event` / `id` / `retry` / 多行 `data`，未以空行结束的尾段丢弃）；用户未显式设置时自动补 `Accept: text/event-stream` 与 `Cache-Control: no-cache`；响应非 `text/event-stream` 或非 2xx 时判定为错误并附 8 KB 预览；日志逐条显示注释、事件（`#序号`、事件名 / id / retry 徽标）与 JSON 高亮
  - **WebSocket**：`http://` / `https://` 自动改写为 `ws://` / `wss://`，仅支持 ws/wss；支持 Params / Headers / Authorization 参与握手，响应栏展示握手状态 `101 Switching Protocols` 与握手响应头；底部发送器支持 Enter 发送、Shift+Enter 换行（中文输入法组合输入时不误触）、JSON 格式化；消息逐条展示发送 / 接收方向、文本或二进制（二进制仅展示 Base64，超过 64 KB 截断）及 ping / pong 控制帧，单条文本上限 5 MB；发送失败保留草稿并写入红色系统行
  - **会话视图**：状态栏显示状态、计时器、`↑ 发送 · ↓ 接收` 计数与累计流量；`事件 / 消息` 与 `Headers` 可切换；自动滚动开关、复制全部（可直接导出为文本）、清空（保持连接）；断线 / 服务端关闭 / 取消均有明确标签（含关闭码与原因）；同一 Tab 内再次点击连接即断开并按新 `streamId` 重连；切换协议或关闭 Tab 时自动停止后端任务；流数据仅保存在当前标签页内存，不写入历史与集合，历史记录仅保留打开 / 连接结果
- **RabbitMQ（AMQP 0-9-1）消息调试**：协议下拉新增 `AMQP`（琥珀色标识），地址栏填写 `amqp://` / `amqps://`（也支持 `rabbitmq://` 或裸 `host:port`，HTTP 标签粘贴 `amqp://` 会自动切换）；提供「发布消息 / 获取一条 / 订阅消费」三种操作：
  - **发布消息**：指定 Exchange（留空使用默认交换机）与 Routing Key，可设置 Content-Type、持久化（delivery_mode=2）、Expiration（TTL ms）、Priority、Correlation ID、Reply To 与自定义消息头（复用 Headers 行编辑器），消息体支持文本/JSON 格式化；
  - **获取一条**：`basic.get` 从指定队列拉取一条消息后立即断开，队列为空时给出明确提示；
  - **订阅消费**：后台长连接持续消费队列，消息通过 `mq-event` 实时推送，支持自动滚动、复制全部、清空（保持连接）与断开停止；采用自动确认（no-ack）；
  - 消息列表逐条展示 `#序号`、routing key、exchange、队列、delivery tag、AMQP 属性与 JSON 高亮；二进制消息以 Base64 展示（超过 64 KB 截断），单条文本上限 1 MB、发布消息体上限 1 MB；连接错误按拒绝/认证/超时/不存在等给出中文提示；消息只保存在当前标签页内存，不写入历史与集合
- **新版本检查与升级**：基于 `tauri-plugin-updater` + minisign 签名校验；启动时自动静默检查（可关闭），也可从侧边栏底部版本号或欢迎页手动检查；弹窗展示版本号、发布日期与 Markdown 更新说明，点击「立即升级」后下载并显示进度，验签通过后自动安装并重启；支持「跳过此版本」与自定义 `latest.json` 更新源（默认指向 GitHub Releases）
- **请求历史**：本地持久化，支持搜索、点击回填、清空
- **启动欢迎页**：默认不创建请求标签，由用户点击「新建请求」或「打开压力测试」主动开始；关闭全部标签后回到欢迎页
- **多 API 并发压测**：从已保存请求或已打开标签添加多个 API（也可自定义空白 API），设置并发数与每接口请求数，Rust 后端使用共享连接池并发执行，输出总览/分接口指标（成功率、错误率、QPS、平均、P50/P95/P99/最大延迟、状态码分布、错误样本）；报告支持一键复制 Markdown 文本与导出 `.md` 文件，可随时取消
- **OpenAPI 大模型配置与 AI 分析报告**：兼容任意 `/chat/completions` 接口（内置 OpenAI、DeepSeek、通义千问、智谱 GLM、Ollama 本地预设），支持测试连接；压测完成后点击「AI 分析报告」，由 Rust 后端将报告指标发送给配置的大模型，生成中文 Markdown 分析（结论摘要、关键指标解读、分接口分析、风险与瓶颈定位、优化建议、后续压测建议），支持格式化展示、复制与导出 `.md`
- **快捷键**：`Ctrl / ⌘ + Enter` 发送、`Ctrl / ⌘ + S` 保存、`Ctrl / ⌘ + T` 新建标签
- **无跨域限制**：请求由 Rust 后端（`reqwest`）代理发出，不受浏览器同源策略约束
- **大响应体保护**：`reqwest` 流式读取，硬上限 5 MB（文本与二进制附件同样适用），超限标记 `truncated` 并在界面提示

> 需要多步骤握手的鉴权（Digest、Hawk、OAuth 1.0、完整 OAuth 2.0 授权码流程、AWS Signature、NTLM）需交互式令牌交换，轻量版暂不支持，可在 Headers 中手动填入对应值。

## 构建环境要求（Tauri 2 / Windows）

Tauri 2 复用系统自带的 WebView2 运行时，不再打包 Chromium，但**必须使用官方 MSVC 工具链编译**：

1. Node.js ≥ 18 与 npm
2. Rust stable（`https://rustup.rs`，安装时勾选 `x86_64-pc-windows-msvc` host）
3. **Visual Studio 2022 C++ Build Tools**（workload `Microsoft.VisualStudio.Workload.VCTools`，含 Windows 10/11 SDK 与 MSVC 链接器）
4. Microsoft Edge WebView2 Runtime（Windows 11 默认内置）

```bash
# 安装 Rust 依赖
npm install

# 开发模式（Vite + Tauri）
npm run dev

# 仅构建前端
npm run build

# 打包为 Windows NSIS 安装包
npm run dist
```

安装包输出到 `src-tauri/target/release/bundle/nsis/`，已归档为 `release5/PulseAPIStudio-Setup-0.2.0.exe`。Rust 后端单元测试：

```bash
cd src-tauri && cargo test --lib
```

## 体积对比

| 方案 | 安装包 | 安装后占用 | 主程序 |
|---|---|---|---|
| Electron（旧版） | 82.7 MB | 约 270 MB | `electron.exe` 192 MB |
| **Tauri 2（当前源码）** | **约 2.65 MB** | **约 9 MB** | 单二进制约 6.7 MB |

Tauri 版无需捆绑 Chromium，业务代码与 Rust 运行时压缩后仅约 2 MB；剩余占用来自系统 WebView2 运行时（已随 Windows 预装，不计入应用体积）。

## 已交付的新版安装包

`release5/PulseAPIStudio-Setup-0.2.0.exe`（2,780,027 字节 ≈ 2.65 MiB，Tauri 2 NSIS 安装包，主程序单二进制约 6.7 MB，SHA-256 `0d730e710b25111d544a4feedd41b9347f1193a11788176268cfb8c795a7a84f`）。已在本机完成验证：

- 官方 MSVC 工具链（VS 2022 Build Tools 14.44 + Windows 11 SDK 10.0.22621）通过离线布局提取至 `D:\msvc-portable`，无需 UAC 安装，项目配置仍为标准 `stable-x86_64-pc-windows-msvc`；
- `cargo test --lib` 35 项后端单元测试通过（含多目标并发压测、延迟分位计算、OpenAPI 兼容端点 AI 报告生成与响应解析、multipart 二进制附件上传与大小限制、历史脱敏、SSE 增量解析/端到端流式/非流式响应拒绝、WebSocket 真实回显收发与连接失败、RabbitMQ URL 规范化/消息属性/文本与二进制编码/投递 JSON 契约、更新配置与错误映射），另有 2 项手动忽略的端到端测试验证本地更新清单下载 + minisign 有效签名通过与篡改签名拒绝；`npm run dist` 打包通过；
- IPC `app_version` 返回 `0.2.0`；压测界面、Markdown 复制/导出、AI 分析报告生成、Form Data 文件上传与 SSE / WebSocket 流式界面（63 项无头浏览器交互断言）均经端到端验证；新建标签空地址与 Form Data 行布局另经 45 项无头浏览器断言与截图复核；RabbitMQ 发布 / 获取 / 订阅消费、消息属性、JSON 高亮、二进制 Base64、复制导出与生命周期经 54 项无头浏览器断言与截图复核；新版本检查弹窗、下载进度、跳过、自定义更新源、启动自动检查经 52 项无头浏览器断言与截图复核。

> 本机受限环境下 WebView2 自身的沙箱/GPU 子进程会被系统阻断（Breadcrumbs 记录 `Memory Pressure: Critical` → `RenderProcessGone`），因此本机验证时使用 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--no-sandbox --disable-gpu"` 启动。该环境变量仅用于当前受限测试环境，正常 Windows 桌面无需设置；非官方 MinGW/GNU 工具链构建仍不可用。

## GitHub 发布与自动更新

项目已初始化为 Git 仓库，并附带 GitHub Actions 发布工作流 `.github/workflows/release.yml`。

**首次发布准备**
1. 在 GitHub 创建仓库（默认配置中的地址是 `https://github.com/Creack/pulse-api-studio`，若账号名不同，可修改 `tauri.conf.json` 的 `plugins.updater.endpoints` 或直接在应用「更新源设置」中填写自定义地址）；
2. 将仓库添加为 `origin` 并推送代码与主分支；
3. 在仓库 Settings → Secrets and variables → Actions 中配置两个密钥：
   - `TAURI_SIGNING_PRIVATE_KEY`：签名私钥全文（本机位置 `.workbuddy/updater/tauri.key`，**切勿提交到仓库**）；
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`：对应密码（本机位置 `.workbuddy/updater/key.password`）。
4. 推送 `v<version>` 标签（如 `git tag v0.2.0 && git push origin v0.2.0`）或在 Actions 中手动触发工作流。工作流会在 Windows 上构建 NSIS 安装包，使用 `--app-version` 绑定版本签名，生成 `latest.json` 并上传至 GitHub Release。

**本地生成签名与更新清单**

```bash
node scripts/release.mjs --repo <owner>/<repo> --notes "本次更新说明"
# 已构建完成、仅补生成签名与 latest.json 时追加 --skip-build
```

`latest.json` 遵循 Tauri 静态清单格式，包含 `version`、`notes`、`pub_date` 与 `platforms.windows-x86_64.{signature,url}`。应用内置公钥位于 `tauri.conf.json` 的 `plugins.updater.pubkey`，只有与该公钥匹配的签名包才能安装；自定义更新源同样强制验签并校验签名绑定版本号，防止降级与篡改。更新设置保存在应用数据目录的 `update_config.json`。

## 目录结构

```
src-tauri/
  Cargo.toml              Rust 依赖与 release 优化配置
  tauri.conf.json         窗口、打包与 NSIS 安装选项
  build.rs                Tauri 构建脚本
  capabilities/default.json  IPC 权限
  icons/                  从 build/icon.png 生成的全套图标
  src/
    main.rs               程序入口
    lib.rs                Tauri Builder 与命令注册、旧数据迁移
    models.rs             请求/响应/历史/集合/压测/AI 配置数据结构（serde 兼容旧 JSON）
    commands.rs           HTTP 代理、鉴权注入、multipart 文件上传、5 MB 流式限流、并发压测与统计、OpenAPI 兼容 AI 分析、JSON 持久化、单元测试
    streaming.rs          SSE 增量解析与流式读取、WebSocket 会话（tokio-tungstenite）、StreamHub 连接管理、流式事件推送与单测
    rabbitmq.rs           RabbitMQ（lapin 4 / AMQP 0-9-1）发布、BasicGet、订阅消费、MqHub 与 mq-event 推送、单测
    updates.rs            新版本检查、minisign 验签安装、更新源与自动检查设置、update-progress 推送与单测
.github/workflows/release.yml  tag 触发构建、签名、生成 latest.json 并发布 GitHub Release
scripts/release.mjs       本地一键构建、绑定版本签名与生成 latest.json
src/
  App.tsx                 应用主状态、多标签管理、欢迎页、AI 配置、流式/MQ/更新事件分发与快捷键
  types.ts                类型定义与状态/响应/流会话/MQ 会话工厂函数
  lib/bridge.ts           Tauri invoke 桥接层（含流式、MQ 与更新命令、三类事件监听）
  lib/update.ts           版本比较、发布日期与下载进度格式化、更新说明清理
  lib/stream.ts           流会话纯函数 reducer、日志上限裁剪、SSE/WS 导出格式化
  lib/mq.ts               MQ 会话纯函数 reducer、日志上限裁剪、消息导出格式化
  lib/protocols.ts        HTTP / SSE / WebSocket / AMQP 协议元数据与配色
  lib/format.ts           格式化工具、JSON 高亮与方法配色
  lib/markdown.ts         压测报告 Markdown 序列化
  components/
    Welcome.tsx           启动欢迎页
    LoadTestPanel.tsx     多 API 并发压测配置、报告、AI 分析与导出
    AiConfigDialog.tsx    OpenAPI 兼容大模型配置与连通性测试
    UpdateDialog.tsx      新版本说明、下载进度、升级与更新源设置
    MarkdownView.tsx      AI 分析 Markdown 安全渲染
    TabBar.tsx            多请求标签栏
    Sidebar.tsx           集合/分组、历史与压测入口
    RequestPanel.tsx      请求构建区（协议切换、Authorization 与 Form Data 入口）
    ProtocolSelect.tsx    HTTP / SSE / WebSocket / AMQP 协议下拉
    StreamPanel.tsx       SSE 事件流 / WebSocket 消息面板（状态栏、日志、发送器）
    MqRequestEditor.tsx   RabbitMQ 操作、路由字段、消息属性与消息体编辑器
    MqPanel.tsx           RabbitMQ 消息列表、连接信息与操作工具栏
    MultipartEditor.tsx   Form Data 文本字段与二进制附件编辑器
    AuthEditor.tsx        Authorization 编辑器
    SaveDialog.tsx        保存请求对话框
    KeyValueEditor.tsx    键值对编辑器
    ResponsePanel.tsx     响应查看区
```

## 数据说明

历史、集合与 AI 模型配置保存在 Tauri 应用数据目录的 `history.json`、`collections.json` 与 `ai-config.json`。首次启动时会自动检测并迁移旧 Electron 版本（`%APPDATA%\pulse-api-studio\`）中的历史与集合文件，无需手动导入。鉴权凭据（密码、Token）与大模型 API Key 会保存在本地文件中，仅发送给用户配置的请求目标，请注意本机账户安全。
