# 发版与自动更新手册

本文说明 Pulse API Studio 当前版本 `v0.3.1` 的发布状态，以及之后如何把新版本发布到 GitHub Releases 并让已安装用户自动收到升级提示。Secrets 的具体取值与配置见 [GITHUB_SECRETS.md](GITHUB_SECRETS.md)。

## 当前版本状态

- 仓库：`https://github.com/liukunke/Pulse`（Public），已配置两个 Actions Secrets（`TAURI_SIGNING_PRIVATE_KEY`、`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）。
- 正式 Release：`v0.3.1`，资产为 `Pulse.API.Studio_0.3.1_x64-setup.exe` 与 `latest.json`。
- 内置更新清单端点（按顺序回退，写在 `src-tauri/tauri.conf.json` 的 `plugins.updater.endpoints`）：
  1. `https://github.com/liukunke/Pulse/releases/latest/download/latest.json`（Release 资产，权威来源）
  2. `https://raw.githubusercontent.com/liukunke/Pulse/main/latest.json`（CI 同步到 `main` 根目录的镜像，用于绕开 Release 资产重定向超时；`raw.githubusercontent.com` 的 CDN 缓存为 `max-age=300`，镜像更新最多约 5 分钟后生效）
- 之后的新版本统一由 GitHub Actions 构建、签名并发布到该仓库的 Releases，不再使用本地手动发版。

## 自动更新如何触发

已安装的应用启动约 3 秒后，若「自动检查更新」开启（默认开启），会读取更新清单：

```text
https://github.com/liukunke/Pulse/releases/latest/download/latest.json
https://raw.githubusercontent.com/liukunke/Pulse/main/latest.json
```

请求超时分三层：连接 12 秒、单个清单端点 30 秒、整次检查 75 秒；安装包下载 180 秒。用户也可在「检查更新 → 更新设置」中填写代理地址或自定义清单地址。

1. 清单中的 `version` 与当前版本比较，只有**更高**才弹出更新窗口（版本号必须严格递增，如 `0.3.0 → 0.3.1`）；
2. 点击「立即升级」后下载 `platforms.windows-x86_64.url` 指向的安装包，并显示下载进度；
3. 使用应用内置的 minisign 公钥验签，签名同时绑定版本号（`--app-version`），验签失败会拒绝安装；
4. 安装包以 NSIS `passive` 模式静默覆盖安装，完成后应用自动重启；
5. 手动检查入口位于侧边栏底部版本号与欢迎页；「跳过此版本」会记住版本号，可在更新设置中清除或改填自定义 `latest.json` 地址。

> 仓库路径必须保持为 `liukunke/Pulse`；若更换仓库，需要改 endpoints 并重新打包发布，否则已安装副本找不到更新清单。

## 之后发布新版本到 GitHub

```bash
# 1. 正常开发并提交代码
git add -A && git commit -m "feat: 本次新增功能"

# 2. 升级版本：一次同步 6 处版本号，
#    自动提交 "chore: 发布 v0.4.0" 并创建附注标签 v0.4.0（标签说明即更新弹窗中的更新说明）
npm run bump -- 0.4.0 --tag --notes "新增 XXX；修复 YYY"

# 3. 推送提交与标签，触发 GitHub Actions 自动构建、签名并发布 Release
git push --follow-tags
```

> `npm run` 透传含换行的参数时会拆词，因此 `--notes` 请使用单行文本；需要多行更新说明时直接运行 `node scripts/bump-version.mjs 0.4.0 --tag --notes $'## 本次更新\n- 新增 XXX'`，或在发版后修改附注标签说明并重新触发 CI。

工作流依次执行：

- 运行 `npm run release:check` 校验 6 处清单版本（`package.json`、`package-lock.json` 两处、`tauri.conf.json`、`Cargo.toml`、`Cargo.lock`）一致，且标签为 `v<package.json version>`；
- 在 `windows-latest` 上执行 `npm ci` 与 `npm run dist` 构建 NSIS 安装包；
- 用 Secrets 中的私钥按版本签名，复制为 `Pulse.API.Studio_<version>_x64-setup.exe`（GitHub Releases 会把资产名中的空格替换为点号）；
- 以附注标签说明作为 `notes` 生成 `latest.json`；
- 发布正式 GitHub Release（安装包 + `latest.json`），名称 `Pulse API Studio v<version>`；
- 将同一份 `latest.json` 提交到 `main` 分支根目录，供备用清单端点使用。

说明：

- 省略 `--notes` 时标签说明为 `Pulse API Studio v0.4.0`；也可先只改版本（`--commit` 或不带参数）再手动 `git tag -a v0.4.0 -m "更新说明"`。
- 版本号必须严格大于当前版本，脚本会拒绝相同或更小的版本（误操作可加 `--force`）；标签已存在会提前报错。
- `npm run bump -- --sync` 只把所有清单对齐到 `package.json` 当前版本，不改变版本号（用于修复不一致）。
- 无需本地重新打包，CI 产出的安装包与 `latest.json` 即最终发布资产；发版后约 1–3 分钟可看到 Release 完成。
- Release 必须是正式发布（不能是 Draft 或 Pre-release），否则 `releases/latest/download/latest.json` 不会指向它。
- 发布完成后打开 `https://github.com/liukunke/Pulse/releases/latest/download/latest.json`，确认 `version` 正确、`platforms.windows-x86_64.url` 可下载、`signature` 非空。

## latest.json 格式

`latest.json` 遵循 Tauri 静态清单格式，当前 `v0.3.1` 的结构如下（新版本由 CI 自动生成，并同步一份到 `main` 分支根目录作为镜像）：

```json
{
  "version": "0.3.1",
  "notes": "Pulse API Studio v0.3.1\n\n- 修复检查更新超时：放宽连接/请求超时，新增 raw.githubusercontent.com 备用清单端点，支持在更新设置中配置代理\n- 新增 x-www-form-urlencoded 请求体：键值对逐行编辑、自动百分号编码与 Content-Type 处理",
  "pub_date": "<UTC 发布时间>",
  "platforms": {
    "windows-x86_64": {
      "signature": "<minisign 签名，绑定版本号>",
      "url": "https://github.com/liukunke/Pulse/releases/download/v0.3.1/Pulse.API.Studio_0.3.1_x64-setup.exe"
    }
  }
}
```

应用内置公钥位于 `tauri.conf.json` 的 `plugins.updater.pubkey`，只有与该公钥匹配的签名包才能安装；自定义更新源同样强制验签并校验签名绑定版本号，防止降级与篡改。更新设置保存在应用数据目录的 `update_config.json`。

## 发版检查清单与排查

| 现象 | 排查方向 |
|---|---|
| 提示「检查更新超时，请检查网络后重试」 | 清单端点会 302 跳转到 `release-assets.githubusercontent.com`，直连波动大；0.3.1 起已放宽超时并增加 `raw.githubusercontent.com` 镜像回退。若浏览器能下载安装包而应用超时，多为代理不一致：在「检查更新 → 更新设置」填写浏览器所用的 HTTP/HTTPS 代理地址，或直接填 `https://raw.githubusercontent.com/liukunke/Pulse/main/latest.json` 作为自定义清单地址（仍强制验签）。 |
| 提示「无法获取更新清单，请检查网络或更新地址」 | 更新地址返回非 2xx（如 404）：仓库为私有、Release 尚未正式发布、地址指向已废弃仓库（例如早期构建内置的 `Creack/pulse-api-studio`），或本机网络/代理返回了错误页面。可在「检查更新 → 更新设置」改填 `https://github.com/liukunke/Pulse/releases/latest/download/latest.json` 或直接重装最新版。 |
| 提示「更新清单中没有适用于当前系统的发行包」 | 清单确实已取到，但 `platforms` 中缺少 `windows-x86_64`（或 `windows-x86_64-nsis`）条目；确认 CI 已成功生成并上传 `latest.json`。 |
| 已安装旧版本未弹窗 | 确认新版本号更高且 Release 已正式发布（非 Draft / Pre-release）；`releases/latest/download/latest.json` 可直接访问；用户未点过「跳过此版本」且未关闭自动检查；仓库地址与内置 endpoint 一致。 |
| 提示「更新包签名校验失败」 | 签名私钥与内置公钥不匹配，或 `latest.json` 的 `signature` 与安装包不一致（始终用同一把 `.workbuddy/updater/tauri.key`，不要重新生成密钥）。 |
| 下载 404 | Release 资产名与清单 URL 不一致（GitHub 会把空格替换为点号；CI 自动重命名上传，资产名应为 `Pulse.API.Studio_<version>_x64-setup.exe`），或仓库为私有。 |
| Actions 失败 | 检查两个 Secrets 是否配置且无多余换行、标签与 `package.json` 版本是否一致（工作流会提前校验并输出明确错误）。 |
