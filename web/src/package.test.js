import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('another app can install the package and run the engine in plain Node', () => {
  const dir = mkdtempSync(join(tmpdir(), 'monster-lab-'))
  try {
    const npm = (...args) => execFileSync('npm', args, { cwd: dir, encoding: 'utf8' })
    const [{ filename }] = JSON.parse(npm('pack', '--json', fileURLToPath(new URL('../..', import.meta.url))))
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
    npm('install', '--offline', '--no-audit', '--no-fund', `./${filename}`)
    writeFileSync(join(dir, 'host.js'), `
      import { apply, diff, tag, untagItems } from '@521studios/monster-lab/engine'
      const base = tag({ name: 'Goblin', stat_block: { creature_type: { level: 1 }, senses: { perception: { value: 5 } } } }, 'base')
      const r = apply(base, { id: 'A', kind: 'set', on: true, v: 1, params: { target: '/name', value: 'Boss' } })
      console.log(JSON.stringify([r.status, r.creature.name, diff(base, r.creature).length, untagItems(r.creature).name]))`)
    assert.deepEqual(JSON.parse(execFileSync('node', ['host.js'], { cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } })), ['applied', 'Boss', 1, 'Boss'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
