/**
 * Shared manifest helpers for the release tooling.
 *
 * An installed app only sees a new version when the Tauri app version, the
 * installer version and `latest.json` agree, so every place that carries the
 * version is read and written through this module:
 *   package.json / package-lock.json / src-tauri/tauri.conf.json /
 *   src-tauri/Cargo.toml / src-tauri/Cargo.lock
 */
import fs from 'node:fs'
import path from 'node:path'

const PACKAGE_NAME = 'pulse-api-studio'

const FIELD_FILES = {
  packageJson: { file: 'package.json', label: 'package.json version' },
  packageLock: { file: 'package-lock.json', label: 'package-lock.json version' },
  packageLockRoot: { file: 'package-lock.json', label: 'package-lock.json packages[""].version' },
  tauriConf: { file: 'src-tauri/tauri.conf.json', label: 'src-tauri/tauri.conf.json version' },
  cargoToml: { file: 'src-tauri/Cargo.toml', label: 'src-tauri/Cargo.toml [package].version' },
  cargoLock: { file: 'src-tauri/Cargo.lock', label: 'src-tauri/Cargo.lock pulse-api-studio version' },
}

function read(root, rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8')
}

function jsonVersion(root, rel) {
  return JSON.parse(read(root, rel)).version
}

function cargoTomlVersion(root) {
  const raw = read(root, 'src-tauri/Cargo.toml')
  const match = /\[package\][\s\S]*?\r?\nversion\s*=\s*"([^"]+)"/.exec(raw)
  return match ? match[1] : ''
}

function cargoLockVersion(root) {
  const raw = read(root, 'src-tauri/Cargo.lock')
  const match = new RegExp(`name = "${PACKAGE_NAME}"\\r?\\nversion = "([^"]+)"`).exec(raw)
  return match ? match[1] : ''
}

/** Read every manifest field that carries the application version. */
export function readManifestVersions(root) {
  const lock = JSON.parse(read(root, 'package-lock.json'))
  return {
    packageJson: jsonVersion(root, 'package.json'),
    packageLock: lock.version || '',
    packageLockRoot: lock.packages?.['']?.version || '',
    tauriConf: jsonVersion(root, 'src-tauri/tauri.conf.json'),
    cargoToml: cargoTomlVersion(root),
    cargoLock: cargoLockVersion(root),
  }
}

/** Return every manifest field that differs from package.json's version. */
export function collectMismatches(root) {
  const versions = readManifestVersions(root)
  const expected = versions.packageJson
  if (!expected) {
    return [{ field: 'package.json version', expected: '(missing)', actual: '' }]
  }
  const mismatches = []
  for (const [field, meta] of Object.entries(FIELD_FILES)) {
    if (field === 'packageJson') continue
    if (versions[field] !== expected) {
      mismatches.push({ field: meta.label, expected, actual: versions[field] || '(missing)' })
    }
  }
  return mismatches
}

/** Describe which fields a bump to `next` would change. */
export function planVersionUpdates(root, next) {
  const versions = readManifestVersions(root)
  const plan = []
  for (const [field, meta] of Object.entries(FIELD_FILES)) {
    const from = versions[field] || ''
    if (from !== next) plan.push({ file: meta.file, field: meta.label, from: from || '(missing)' })
  }
  return plan
}

/** Write `next` into every manifest field. Returns the list of files changed. */
export function applyVersion(root, next) {
  const written = []

  // package.json — keep formatting, replace the top-level version string.
  const pkgRaw = read(root, 'package.json')
  if (JSON.parse(pkgRaw).version !== next) {
    const pkgNext = pkgRaw.replace(/("version"\s*:\s*")[^"]+(")/, `$1${next}$2`)
    if (JSON.parse(pkgNext).version !== next) throw new Error('Failed to update package.json version')
    fs.writeFileSync(path.join(root, 'package.json'), pkgNext, 'utf8')
    written.push('package.json')
  }

  // package-lock.json — root entry + packages[""].
  const lock = JSON.parse(read(root, 'package-lock.json'))
  let lockDirty = false
  if (lock.version !== next) {
    lock.version = next
    lockDirty = true
  }
  if (lock.packages?.[''] && lock.packages[''].version !== next) {
    lock.packages[''].version = next
    lockDirty = true
  }
  if (lockDirty) {
    fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify(lock, null, 2) + '\n', 'utf8')
    written.push('package-lock.json')
  }

  // tauri.conf.json — top-level version string.
  const tauriRaw = read(root, 'src-tauri/tauri.conf.json')
  if (JSON.parse(tauriRaw).version !== next) {
    const tauriNext = tauriRaw.replace(/("version"\s*:\s*")[^"]+(")/, `$1${next}$2`)
    if (JSON.parse(tauriNext).version !== next) throw new Error('Failed to update tauri.conf.json version')
    fs.writeFileSync(path.join(root, 'src-tauri/tauri.conf.json'), tauriNext, 'utf8')
    written.push('src-tauri/tauri.conf.json')
  }

  // Cargo.toml — [package] version only (dependencies may have their own).
  if (cargoTomlVersion(root) !== next) {
    const cargoRaw = read(root, 'src-tauri/Cargo.toml')
    const cargoNext = cargoRaw.replace(/(\[package\][\s\S]*?\r?\nversion\s*=\s*")[^"]+(")/, `$1${next}$2`)
    const check = /\[package\][\s\S]*?\r?\nversion\s*=\s*"([^"]+)"/.exec(cargoNext)
    if (!check || check[1] !== next) throw new Error('Failed to update Cargo.toml version')
    fs.writeFileSync(path.join(root, 'src-tauri/Cargo.toml'), cargoNext, 'utf8')
    written.push('src-tauri/Cargo.toml')
  }

  // Cargo.lock — application package entry only.
  if (cargoLockVersion(root) !== next) {
    const cargoLockRaw = read(root, 'src-tauri/Cargo.lock')
    const re = new RegExp(`(name = "${PACKAGE_NAME}"\\r?\\nversion = ")[^"]+(")`)
    const cargoLockNext = cargoLockRaw.replace(re, `$1${next}$2`)
    const check = new RegExp(`name = "${PACKAGE_NAME}"\\r?\\nversion = "([^"]+)"`).exec(cargoLockNext)
    if (!check || check[1] !== next) throw new Error('Failed to update Cargo.lock version')
    fs.writeFileSync(path.join(root, 'src-tauri/Cargo.lock'), cargoLockNext, 'utf8')
    written.push('src-tauri/Cargo.lock')
  }

  // Final consistency assertion so a failed replace can never pass silently.
  const after = readManifestVersions(root)
  const stillWrong = Object.entries(after).filter(([, value]) => value !== next)
  if (stillWrong.length) {
    throw new Error(`Version update incomplete: ${stillWrong.map(([key, value]) => `${key}=${value}`).join(', ')}`)
  }
  return written
}

/** Resolve `owner/repo` from the configured GitHub updater endpoint. */
export function defaultRepoFromConfig(root) {
  try {
    const conf = JSON.parse(read(root, 'src-tauri/tauri.conf.json'))
    const endpoints = conf?.plugins?.updater?.endpoints || []
    for (const endpoint of endpoints) {
      const match = /github\.com\/([^/]+)\/([^/]+)\/releases/i.exec(endpoint)
      if (match) return `${match[1]}/${match[2]}`
    }
  } catch {
    // fall through to the caller's fallback
  }
  return ''
}
