#!/usr/bin/env node
/**
 * Bump the application version everywhere the updater depends on it.
 *
 * Usage:
 *   node scripts/bump-version.mjs <x.y.z> [--tag] [--commit] [--notes "更新说明"] [--dry-run] [--force]
 *   node scripts/bump-version.mjs --sync            # align all manifests to package.json
 *
 * Examples:
 *   npm run bump -- 0.3.0 --tag --notes "新增 WebSocket 断线重连；修复上传进度"
 *   git push --follow-tags
 *
 * `--tag` implies `--commit`: changed manifests are committed as
 * `chore: 发布 vX.Y.Z` and an annotated tag `vX.Y.Z` is created whose message
 * becomes the release notes in `latest.json` (via the GitHub Actions workflow).
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyVersion, collectMismatches, planVersionUpdates, readManifestVersions } from './manifests.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/

function fail(message) {
  console.error(`✖ ${message}`)
  process.exit(1)
}

function parseSemver(value) {
  const match = SEMVER.exec(value)
  return match ? match.slice(1).map(Number) : null
}

function compareSemver(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i]
  }
  return 0
}

function git(args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

const argv = process.argv.slice(2)
let version = ''
let notes = ''
let commit = false
let tag = false
let dryRun = false
let sync = false
let force = false

for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i]
  if (arg === '--commit') commit = true
  else if (arg === '--tag') tag = true
  else if (arg === '--dry-run') dryRun = true
  else if (arg === '--sync') sync = true
  else if (arg === '--force') force = true
  else if (arg === '--notes') notes = argv[++i] ?? ''
  else if (arg === '--help' || arg === '-h') {
    console.log(
      [
        '用法: node scripts/bump-version.mjs <x.y.z> [--tag] [--commit] [--notes "更新说明"] [--dry-run] [--force]',
        '      node scripts/bump-version.mjs --sync',
        '',
        '  --tag      提交改动并创建附注标签 vX.Y.Z（隐含 --commit），标签说明即更新说明',
        '  --commit   仅提交版本改动',
        '  --notes    更新说明，写入附注标签，CI 会写入 latest.json 的 notes 字段',
        '  --dry-run  只显示将修改哪些文件，不写入',
        '  --sync     不升级版本，仅把所有清单对齐到 package.json 的当前版本',
        '  --force    允许版本号不递增（默认要求严格大于当前版本）',
      ].join('\n')
    )
    process.exit(0)
  } else if (arg.startsWith('--')) {
    fail(`未知参数：${arg}`)
  } else if (!version) {
    version = arg
  } else {
    fail(`多余的参数：${arg}`)
  }
}

if (tag) commit = true

const current = readManifestVersions(root).packageJson
let target

if (sync) {
  target = current
  if (!parseSemver(target)) fail(`package.json 当前版本无效：${target}`)
} else {
  if (!version) fail('缺少目标版本号，例如：npm run bump -- 0.3.0 --tag')
  if (!parseSemver(version)) fail(`版本号格式无效：${version}（应为 x.y.z，例如 0.3.0）`)
  const next = parseSemver(version)
  const now = parseSemver(current)
  if (!now) fail(`package.json 当前版本无效：${current}`)
  if (!force && compareSemver(next, now) <= 0) {
    fail(`新版本 ${version} 必须大于当前版本 ${current}（如确需回退请追加 --force）`)
  }
  target = version
}

const existingMismatches = collectMismatches(root)
if (existingMismatches.length && !sync) {
  console.log('注意：以下清单当前与 package.json 不一致，本次会一并修正：')
  for (const m of existingMismatches) console.log(`  - ${m.field}: ${m.actual} → ${m.expected}`)
}

if (tag) {
  let tagExists = false
  try {
    git(['rev-parse', '--verify', '--quiet', `refs/tags/v${target}`])
    tagExists = true
  } catch {
    tagExists = false
  }
  if (tagExists) fail(`标签 v${target} 已存在，请换一个版本号或先删除旧标签`)
  try {
    git(['rev-parse', '--verify', '--quiet', 'HEAD'])
  } catch {
    fail('当前目录还没有任何提交，无法创建标签；请先提交代码')
  }
}

const plan = planVersionUpdates(root, target)
if (plan.length === 0) {
  console.log(`✓ 所有清单版本已一致：v${target}，无需修改`)
  if (tag) console.log(`提示：如需为当前版本创建标签，可运行 git tag -a v${target} -m "更新说明"`)
  process.exit(0)
}

console.log(`${dryRun ? '[预览] 将更新' : '更新'}版本：${current} → ${target}`)
for (const item of plan) {
  console.log(`  - ${item.file}  ${item.field}: ${item.from} → ${target}`)
}

if (dryRun) {
  console.log('（--dry-run：未写入文件）')
  process.exit(0)
}

const written = applyVersion(root, target)
console.log(`✓ 已写入：${[...new Set(written)].join(', ')}`)

if (commit) {
  const files = [...new Set(plan.map((item) => item.file))]
  try {
    git(['add', '--', ...files])
    git(['commit', '-m', `chore: 发布 v${target}`])
  } catch (error) {
    const detail =
      error?.stderr?.toString?.().trim() || error?.stdout?.toString?.().trim() || error?.message || String(error)
    fail(`提交失败：${detail}\n  可先配置 git 身份（git config user.name / user.email）或手动提交上述文件`)
  }
  console.log(`✓ 已提交：chore: 发布 v${target}`)
}

if (tag) {
  const message = notes.trim() || `Pulse API Studio v${target}`
  try {
    git(['tag', '-a', `v${target}`, '-m', message])
  } catch (error) {
    const detail = error?.stderr?.toString?.().trim() || error?.message || String(error)
    fail(`创建标签失败：${detail}`)
  }
  console.log(`✓ 已创建附注标签：v${target}`)
}

if (!fs.existsSync(path.join(root, 'latest.json'))) {
  console.log('提示：仓库根目录缺少 latest.json（CI 构建时会自动生成并上传）')
}

console.log('')
if (tag) {
  console.log('下一步：git push --follow-tags')
  console.log('GitHub Actions 会构建安装包、绑定版本签名、生成 latest.json 并发布 Release；')
  console.log(`已安装的旧版本下次启动时会读取 v${target} 的 latest.json 并提示升级。`)
} else if (commit) {
  console.log('下一步：git tag -a v' + target + ' -m "更新说明" && git push --follow-tags')
} else {
  console.log('下一步：检查改动后提交并打标签（或重新加 --tag 运行本脚本）')
}
