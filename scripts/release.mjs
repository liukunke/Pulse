#!/usr/bin/env node
/**
 * Build, sign and emit the Tauri updater manifest (`latest.json`) for a Windows release.
 *
 * Usage:
 *   node scripts/release.mjs [--skip-build] [--repo owner/name] [--notes "release notes"]
 *
 * The signing key lives outside git at `.workbuddy/updater/tauri.key` together with
 * `.workbuddy/updater/key.password`. In CI these are supplied through
 * `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const opt = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const tauriConf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'))
const version = pkg.version
const asset = `Pulse API Studio_${version}_x64-setup.exe`
const bundle = path.join(root, 'src-tauri/target/release/bundle/nsis', asset)
const keyPath = path.join(root, '.workbuddy/updater/tauri.key')
const passwordPath = path.join(root, '.workbuddy/updater/key.password')

const isWin = process.platform === 'win32'
const tauriCli = path.join(root, 'node_modules/@tauri-apps/cli/tauri.js')

if (!flag('--skip-build')) {
  console.log('[1/3] Building installer...')
  execFileSync(isWin ? 'cmd.exe' : 'npm', isWin ? ['/c', 'npm', 'run', 'dist'] : ['run', 'dist'], {
    cwd: root,
    stdio: 'inherit',
    shell: false,
  })
}

if (!fs.existsSync(bundle)) {
  throw new Error(`Installer not found: ${bundle}`)
}

const privateKey = process.env.TAURI_SIGNING_PRIVATE_KEY || fs.readFileSync(keyPath, 'utf8').trim()
const password =
  process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ||
  (fs.existsSync(passwordPath) ? fs.readFileSync(passwordPath, 'utf8').trim() : '')

console.log('[2/3] Signing installer with app-version binding...')
execFileSync(
  process.execPath,
  [tauriCli, 'signer', 'sign', '--app-version', version, bundle],
  {
    cwd: root,
    stdio: 'ignore',
    env: {
      ...process.env,
      TAURI_SIGNING_PRIVATE_KEY: privateKey,
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password,
    },
    shell: false,
  }
)
const signature = fs.readFileSync(`${bundle}.sig`, 'utf8').trim()
if (!signature) throw new Error('Signer produced an empty signature')

const repo = opt('--repo', 'Creack/pulse-api-studio')
const tag = `v${version}`
const notes = opt('--notes', '功能优化与问题修复')
const url = `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(asset)}`
const manifest = {
  version,
  notes,
  pub_date: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  platforms: {
    'windows-x86_64': { signature, url },
  },
}

console.log('[3/3] Writing latest.json...')
const text = JSON.stringify(manifest, null, 2) + '\n'
for (const out of [path.join(root, 'latest.json'), path.join(root, 'release5/latest.json')]) {
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, text, 'utf8')
  console.log(`  wrote ${path.relative(root, out)}`)
}

const bytes = fs.readFileSync(bundle)
console.log(`Installer: ${path.relative(root, bundle)} (${bytes.length} bytes)`)
console.log(`SHA-256:   ${createHash('sha256').update(bytes).digest('hex')}`)
console.log(`Pubkey:    ${tauriConf.plugins.updater.pubkey.slice(0, 24)}...`)
console.log(`Asset URL: ${url}`)
