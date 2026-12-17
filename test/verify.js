import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')
const pkg = JSON.parse(read('package.json'))

assert.equal(pkg.name, '@waknow/dsh-ui-tweaks')
assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
assert.ok(pkg.engines?.dsh, 'engines.dsh must declare the supported DSH range')
assert.ok(pkg.files?.includes('cordis.patch.yml'))
assert.ok(pkg.files?.includes('locale/*.json'))
assert.ok(pkg.files?.includes('icon.svg'))

// Bundle patch rows must name packages this bundle installs.
const patch = read(pkg.dsh.bundle.patch)
const rows = [...patch.matchAll(/^\s+- id:\s*(\S+)\s*\n\s+name:\s*['"]?([^'"\s]+)['"]?\s*$/gm)]
  .map((match) => ({ id: match[1], name: match[2] }))
assert.ok(rows.length > 0, 'cordis.patch.yml must insert at least one theme row')
assert.equal(new Set(rows.map((row) => row.id)).size, rows.length, 'row ids must be unique')
for (const row of rows) {
  const parts = row.name.split('/')
  const packageName = row.name.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
  if (packageName === pkg.name) continue
  assert.ok(pkg.dependencies?.[packageName], `${row.id}: ${packageName} must be listed in dependencies`)
}

// Every bare theme package must be installed and expose display text.
for (const row of rows) {
  const bare = row.name.startsWith('@') ? row.name.split('/').length === 2 : !row.name.includes('/')
  if (!bare) continue
  const themeDir = join(root, 'node_modules', ...row.name.split('/'))
  const manifestPath = join(themeDir, 'package.json')
  assert.ok(existsSync(manifestPath), `${row.name} must be installed: run npm install`)
  const theme = JSON.parse(readFileSync(manifestPath, 'utf8'))
  assert.equal(theme.name, row.name)
  for (const language of ['en', 'zh']) {
    const localePath = join(themeDir, 'locale', `${language}.json`)
    if (!existsSync(localePath)) continue
    const meta = JSON.parse(readFileSync(localePath, 'utf8')).meta
    assert.ok(meta?.title?.trim(), `${row.name} locale/${language}.json needs meta.title`)
    assert.ok(meta?.description?.trim(), `${row.name} locale/${language}.json needs meta.description`)
  }
}

// This bundle's own display metadata.
for (const language of ['en', 'zh']) {
  const meta = JSON.parse(read(`locale/${language}.json`)).meta
  assert.ok(meta?.title?.trim(), `locale/${language}.json needs meta.title`)
  assert.ok(meta?.description?.trim(), `locale/${language}.json needs meta.description`)
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
}

// Icon limits from the Plugin Manager.
const iconPath = join(root, pkg.icon)
assert.ok(existsSync(iconPath), 'icon file must exist')
assert.ok(statSync(iconPath).size <= 256 * 1024, 'icon must stay under 256 KiB')
assert.match(read(pkg.icon), /<svg[\s>]/, 'icon must be an SVG document')

// Both READMEs must list every theme package.
for (const readme of ['README.md', 'README.en.md']) {
  const content = read(readme)
  for (const row of rows) assert.ok(content.includes(row.name), `${readme} must mention ${row.name}`)
}

// Local workspace sub-plugin packaging.
assert.ok(pkg.workspaces?.includes('packages/*'), 'root package must expose the packages workspace')
const autoPin = JSON.parse(readFileSync(join(root, 'packages/auto-pin-workspaces/package.json'), 'utf8'))
assert.equal(autoPin.name, 'dsh-auto-pin-workspaces')
assert.ok(rows.some(row => row.name === 'dsh-auto-pin-workspaces'), 'bundle patch must insert dsh-auto-pin-workspaces')
assert.equal(autoPin.exports['./client'], './lib/client.js')
assert.equal(autoPin.dsh?.client?.platform, 'web')
assert.ok(existsSync(join(root, 'node_modules/dsh-auto-pin-workspaces/lib/client.js')), 'workspace sub-plugin must be installed')

console.log(`dsh-ui-tweaks: ${rows.length} theme row(s) verified`)
