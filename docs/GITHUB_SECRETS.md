# GitHub Actions Secrets 配置

Release 工作流 `.github/workflows/release.yml` 需要两个仓库级 Actions Secrets，用于给构建出的 Windows 安装包做 minisign 签名并生成 `latest.json`。本文只说明配置方法，**不要将密钥内容提交到仓库、聊天记录或截图中**。

## 需要配置的 Secrets

| Secret 名称 | 值来源（本机路径） | 格式 | 用途 |
|---|---|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | `.workbuddy/updater/tauri.key` | 单行 Base64 文本（348 字节，无换行） | `tauri signer sign` 为安装包生成 `.sig`，签名绑定版本号 |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | `.workbuddy/updater/key.password` | 30 个字符（无换行） | 解密上面的加密私钥 |

说明：

- `GITHUB_TOKEN` 由 GitHub Actions 自动注入，无需手动配置；工作流已声明 `permissions: contents: write` 用于创建 Release。
- `.workbuddy/` 与 `*.key`、`key.password` 已写入 `.gitignore`，不会被提交；推送前可用 `git status --ignored` 确认。
- 两个值均可从文件**原样**读取后粘贴，不要添加引号、空格或额外换行。
- 应用内置公钥位于 `src-tauri/tauri.conf.json` → `plugins.updater.pubkey`（对应 `.workbuddy/updater/tauri.key.pub`），CI 使用的私钥必须与这把公钥配对；**不要重新生成密钥对**，否则已安装的 0.2.0 无法验证新安装包。

## 方式一：GitHub 网页配置

1. 打开仓库页面 → **Settings** → **Secrets and variables** → **Actions**；
2. 在 **Repository secrets** 点击 **New repository secret**；
3. Name 填 `TAURI_SIGNING_PRIVATE_KEY`，Secret 粘贴 `.workbuddy/updater/tauri.key` 的完整单行内容，点击 **Add secret**；
4. 重复上一步，Name 填 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`，Secret 粘贴 `.workbuddy/updater/key.password` 的内容。

保存后页面只显示 Secret 名称和更新时间，无法再查看明文；填错只能重新添加覆盖。

## 方式二：使用 GitHub CLI（推荐，避免手工复制出错）

```bash
# 首次使用先登录（需要 repo 与 workflow 权限）
gh auth login

# 在仓库根目录执行：用重定向直接读取文件，内容不会出现在命令行历史里
gh secret set TAURI_SIGNING_PRIVATE_KEY --repo Creack/pulse-api-studio < .workbuddy/updater/tauri.key
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --repo Creack/pulse-api-studio < .workbuddy/updater/key.password

# 只列出名称与更新时间，不显示内容
gh secret list --repo Creack/pulse-api-studio
```

预期输出包含：

```text
TAURI_SIGNING_PRIVATE_KEY            2026-12-28T...
TAURI_SIGNING_PRIVATE_KEY_PASSWORD   2026-12-28T...
```

> PowerShell 不支持 `<` 重定向输入，请在 Git Bash / WSL 中执行上面的命令，或使用网页方式配置。若提示缺少 `gh`，可在 <https://cli.github.com/> 安装，或改用网页方式。

## 方式三：GitHub REST API（无 gh 时）

需要一个具有 `repo` 权限的 Personal Access Token（classic）或 Fine-grained token（需 `Secrets: Read and write`）：

```bash
REPO=Creack/pulse-api-studio
export TOKEN=<your-token>   # 只需 repo 权限（fine-grained 需 Secrets: Read and write）

# 用 PyNaCl 加密并写入（pip install pynacl）
python - <<'PY'
import base64, json, os, urllib.request
from nacl import encoding, public

repo = "Creack/pulse-api-studio"
token = os.environ["TOKEN"]  # 先 export TOKEN=...
key_id = os.environ["KEY_ID"]

def put_secret(name: str, path: str) -> None:
    with urllib.request.urlopen(urllib.request.Request(
        f"https://api.github.com/repos/{repo}/actions/secrets/public-key",
        headers={"Authorization": f"Bearer {token}"},
    )) as r:
        pub = json.load(r)
    sealed = public.SealedBox(public.PublicKey(pub["key"].encode("utf-8"), encoding.Base64Encoder()))
    raw = open(path, "rb").read()
    encrypted = base64.b64encode(sealed.encrypt(raw)).decode()
    body = json.dumps({"encrypted_value": encrypted, "key_id": pub["key_id"]}).encode()
    req = urllib.request.Request(
        f"https://api.github.com/repos/{repo}/actions/secrets/{name}",
        data=body, method="PUT",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json",
                 "Accept": "application/vnd.github+json"},
    )
    with urllib.request.urlopen(req) as resp:
        print(name, resp.status)

put_secret("TAURI_SIGNING_PRIVATE_KEY", ".workbuddy/updater/tauri.key")
put_secret("TAURI_SIGNING_PRIVATE_KEY_PASSWORD", ".workbuddy/updater/key.password")
PY
```

## 配置后验证

```bash
# 1. 手动触发发布工作流（或推送 v0.2.0 标签）
gh workflow run release.yml --repo Creack/pulse-api-studio --ref main
gh run list --repo Creack/pulse-api-studio --workflow release.yml --limit 3

# 2. 等待工作流完成后确认 Release 资产（原始安装包 + latest.json）
gh release view v0.2.0 --repo Creack/pulse-api-studio

# 3. 确认更新清单可公开访问且版本、签名、下载地址齐全
curl -sL https://github.com/Creack/pulse-api-studio/releases/latest/download/latest.json
```

工作流关键步骤依次为：校验 6 处版本与标签一致 → `npm ci` → `npm run dist` → `npx tauri signer sign --app-version ...` → 生成 `latest.json` → 发布 Release。任一步失败可在 Actions 日志中定位，常见报错：

| 报错 | 原因与处理 |
|---|---|
| `Missing secret TAURI_SIGNING_PRIVATE_KEY` | Secret 名称拼写错误或未配置；按上表重新添加。 |
| `failed to decrypt` / `invalid password` / 签名报错 | 密码与私钥不匹配，或粘贴时混入了多余换行/空格；用 `gh secret set ... < 文件` 重新写入原文。 |
| `failed to decode secret key` | 私钥被换行截断或复制不完整；确认粘贴的是 `.workbuddy/updater/tauri.key` 的完整单行内容（348 字节）。 |
| `TAURI_SIGNING_PRIVATE_KEY is not set` 之外的验签失败 | 使用的私钥与 `tauri.conf.json` 内置公钥不配对；不要重新生成密钥对。 |
| Release 创建了但 `releases/latest/download/latest.json` 404 | Release 仍是 Draft / Pre-release，仓库为私有，或尚未完成发布；将 Release 设为 Latest 且仓库保持 Public。 |

## 安全与备份

- **备份**：`.workbuddy/updater/tauri.key` 与 `key.password` 是唯一能把后续版本签给已安装用户的关键文件。请离线备份（密码管理器 / 加密盘），不要只留在开发机上。
- **丢失后果**：私钥丢失后已安装的 0.2.0 无法验证新安装包，只能让用户手动下载新版本；若必须换密钥，需要生成新密钥对、更新 `tauri.conf.json` 的 `pubkey`、重新打包发布，并通知用户手动升级一次。
- **泄露处理**：立即停止使用并更换密钥对（同上流程），同时检查 Release 是否被替换；不要试图通过修改历史提交清除已公开的密钥，应视为已泄露。
- **最小暴露**：只在仓库级配置这两个 Secrets，不要写入 `.env`、脚本、README 或日志；GitHub 不会回显 Secret 明文，`gh secret list` 只显示名称与时间。
