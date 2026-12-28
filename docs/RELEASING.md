# 发版与自动更新手册

本文说明 Pulse API Studio 如何发布新版本，以及已安装的旧版本如何自动收到升级提示。Secrets 的具体取值与配置见 [GITHUB_SECRETS.md](GITHUB_SECRETS.md)。

## 自动更新如何触发

已安装的应用启动约 3 秒后，若「自动检查更新」开启（默认开启），会读取更新清单：

```text
https://github.com/liukunke/Pulse/releases/latest/download/latest.json
```

1. 清单中的 `version` 与当前版本比较，只有**更高**才弹出更新窗口（版本号必须严格递增，如 `0.2.0 → 0.3.0`）；
2. 点击「立即升级」后下载 `platforms.windows-x86_64.url` 指向的安装包，并显示下载进度；
3. 使用应用内置的 minisign 公钥验签，签名同时绑定版本号（`--app-version`），验签失败会拒绝安装；
4. 安装包以 NSIS `passive` 模式静默覆盖安装，完成后应用自动重启；
5. 手动检查入口位于侧边栏底部版本号与欢迎页；「跳过此版本」会记住版本号，可在更新设置中清除或改填自定义 `latest.json` 地址。

> 默认更新清单地址写死在已打包应用的二进制中（`src-tauri/tauri.conf.json` 的 `plugins.updater.endpoints`），仓库路径必须保持为 `liukunke/Pulse`；若更换仓库，需要改 endpoints 并重新打包发布，否则已安装副本找不到更新清单。

## 首次发布准备（仅需一次）

1. 在 GitHub 创建**公开**仓库 `liukunke/Pulse`。仓库必须为 Public：未认证的更新客户端无法读取私有仓库的 Release 资产，会得到 404。
2. 推送主分支与标签：

   ```bash
   git remote add origin https://github.com/liukunke/Pulse.git   # 若尚未添加
   git push -u origin main --follow-tags
   ```

   本地已包含附注标签 `v0.2.0`；推送标签会触发 Release 工作流。也可以先只推 `main`，配置完 Secrets 后再推标签或手动触发。
3. 在仓库 **Settings → Secrets and variables → Actions** 中配置两个密钥（值来自本机 `.workbuddy/updater/`，该目录已在 `.gitignore` 中，切勿提交）：
   - `TAURI_SIGNING_PRIVATE_KEY`：签名私钥全文（`.workbuddy/updater/tauri.key`，单行 Base64，无换行）；
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`：对应密码（`.workbuddy/updater/key.password`，30 字节，无换行）。

   详细步骤、`gh` 命令与验证方式见 [GITHUB_SECRETS.md](GITHUB_SECRETS.md)。
4. 推送 `v*` 标签（或在 Actions 中手动触发工作流）后，工作流依次执行：

   - 校验 6 处清单版本（`package.json`、`package-lock.json` 两处、`tauri.conf.json`、`Cargo.toml`、`Cargo.lock`）一致，且标签为 `v<package.json version>`；
   - 在 `windows-latest` 上执行 `npm ci` 与 `npm run dist` 构建 NSIS 安装包；
   - 用 Secrets 中的私钥按版本签名；
   - 以附注标签说明作为 `notes` 生成 `latest.json`；
   - 发布 GitHub Release（原始安装包 + `latest.json`），Release 名称 `Pulse API Studio v<version>`。

5. 发布完成后在浏览器打开
   `https://github.com/liukunke/Pulse/releases/latest/download/latest.json`，
   确认返回的 `version` 正确、`platforms.windows-x86_64.url` 可下载、`signature` 非空。随后已安装的旧版本在下次启动时自动收到升级提示。

## 下次发版流程

```bash
# 1. 正常开发并提交代码
git add -A && git commit -m "feat: 本次新增功能"

# 2. 升级版本：一次同步 6 处版本号，
#    自动提交 "chore: 发布 v0.3.0" 并创建附注标签 v0.3.0（标签说明即更新弹窗中的更新说明，支持 Markdown）
npm run bump -- 0.3.0 --tag --notes $'## 本次更新\n- 新增 XXX\n- 修复 YYY'

# 3. 推送提交与标签，触发 GitHub Actions 自动构建、签名并发布 Release
git push --follow-tags
```

- 省略 `--notes` 时标签说明为 `Pulse API Studio v0.3.0`；也可先只改版本（`--commit` 或不带参数）再手动 `git tag -a v0.3.0 -m "更新说明"`。
- 版本号必须严格大于当前版本，脚本会拒绝相同或更小的版本（误操作可加 `--force`）；标签已存在会提前报错。
- `npm run bump -- --sync` 只把所有清单对齐到 `package.json` 当前版本，不改变版本号（用于修复不一致）。
- 工作流开头会运行 `npm run release:check` 并校验标签为 `v<package.json version>`，版本不一致会直接失败，避免构建出无法触发更新的安装包。
- 无需本地重新打包，CI 产出的安装包与 `latest.json` 即最终发布资产；发版后约 1–3 分钟可看到 Release 完成。
- Release 必须是正式发布（不能是 Draft 或 Pre-release），否则 `releases/latest/download/latest.json` 不会指向它。

## 不走 CI 的本地发版方式

```bash
npm run release -- --repo <owner>/<repo> --notes "本次更新说明"
# 已构建完成、仅补生成签名与 latest.json 时：node scripts/release.mjs --skip-build
```

脚本会执行 `npm run dist`、用 `.workbuddy/updater/tauri.key` 绑定版本签名并写出 `latest.json`（仓库根目录与 `release5/`）。随后手动创建 `v<version>` Release，并上传 `src-tauri/target/release/bundle/nsis/` 下的安装包与 `latest.json`：

- 上传前把 `Pulse API Studio_<version>_x64-setup.exe` 复制/改名为 `Pulse.API.Studio_<version>_x64-setup.exe`：GitHub Releases 会把资产名中的空格替换为点号，`latest.json` 的下载地址按带点文件名生成，**文件名不一致会导致下载 404**；
- 归档用的 `release5/PulseAPIStudio-Setup-<version>.exe` 仅供本地分发，与清单 URL 不对应。

## latest.json 格式

`latest.json` 遵循 Tauri 静态清单格式：

```json
{
  "version": "0.3.0",
  "notes": "本次更新说明（来自附注标签或提交信息）",
  "pub_date": "2026-12-28T06:29:34Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "<minisign 签名，绑定版本号>",
      "url": "https://github.com/liukunke/Pulse/releases/download/v0.3.0/Pulse.API.Studio_0.3.0_x64-setup.exe"
    }
  }
}
```

应用内置公钥位于 `tauri.conf.json` 的 `plugins.updater.pubkey`，只有与该公钥匹配的签名包才能安装；自定义更新源同样强制验签并校验签名绑定版本号，防止降级与篡改。更新设置保存在应用数据目录的 `update_config.json`。

## 发版检查清单与排查

| 现象 | 排查方向 |
|---|---|
| 提示「检查更新超时，请检查网络后重试」 | 本机无法访问 `github.com`（被网络阻断、需代理/VPN），或仓库/Release 尚不存在导致连接挂起；先在浏览器打开 `https://github.com/liukunke/Pulse/releases/latest/download/latest.json` 确认可达。访问受限时可在「检查更新 → 更新设置」填写可访问的镜像清单地址。 |
| 已安装旧版本未弹窗 | 确认新版本号更高且 Release 已正式发布（非 Draft / Pre-release）；`releases/latest/download/latest.json` 可直接访问；用户未点过「跳过此版本」且未关闭自动检查；仓库地址与内置 endpoint 一致。 |
| 提示「更新包签名校验失败」 | 签名私钥与内置公钥不匹配，或 `latest.json` 的 `signature` 与安装包不一致（始终用同一把 `.workbuddy/updater/tauri.key`，不要重新生成密钥）。 |
| 提示「更新清单中没有适用于当前系统的发行包」 | 清单缺少 `windows-x86_64` 平台键。 |
| 下载 404 | Release 资产名与清单 URL 不一致（GitHub 会把空格替换为点号；CI 自动重命名上传，手工上传请使用 `Pulse.API.Studio_<version>_x64-setup.exe`），或仓库为私有。 |
| Actions 失败 | 检查两个 Secrets 是否配置且无多余换行、标签与 `package.json` 版本是否一致（工作流会提前校验并输出明确错误）。 |
