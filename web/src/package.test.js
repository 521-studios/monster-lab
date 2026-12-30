import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('another app can install the package and use it in plain Node', () => {
  const dir = mkdtempSync(join(tmpdir(), 'monster-lab-'))
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } })
  const host = (code) => { writeFileSync(join(dir, 'host.js'), code); return JSON.parse(run('node', 'host.js')) }
  try {
    const [{ filename }] = JSON.parse(run('npm', 'pack', '--json', '--foreground-scripts=false', fileURLToPath(new URL('../..', import.meta.url))))
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
    run('npm', 'install', '--offline', '--no-audit', '--no-fund', `./${filename}`)
    // The engine needs nothing else.
    assert.deepEqual(host(`
      import { apply, diff, tag, untagItems } from '@521studios/monster-lab/engine'
      const base = tag({ name: 'Goblin', stat_block: { creature_type: { level: 1 }, senses: { perception: { value: 5 } } } }, 'base')
      const r = apply(base, { id: 'A', kind: 'set', on: true, v: 1, params: { target: '/name', value: 'Boss' } })
      console.log(JSON.stringify([r.status, r.creature.name, diff(base, r.creature).length, untagItems(r.creature).name]))`), ['applied', 'Boss', 1, 'Boss'])
    assert.deepEqual(host(`
      import { missingNumbers } from '@521studios/monster-lab/whole'
      console.log(JSON.stringify(missingNumbers({ stat_block: { creature_type: { level: 1 } } })))`), ['AC', 'HP', 'Perception', 'saves', 'attribute modifiers'])
    assert.equal(host(`
      import { ROAD_MAPS } from '@521studios/monster-lab/roadmaps'
      console.log(JSON.stringify(ROAD_MAPS[0][1]))`), 'Brute')
    // The editor needs what the app has already.
    const mods = join(dir, 'node_modules')
    mkdirSync(join(mods, '@521studios'), { recursive: true })
    for (const name of ['react', 'react-dom', '@521studios/pfsrd2-display']) symlinkSync(fileURLToPath(new URL(`../node_modules/${name}`, import.meta.url)), join(mods, name), 'dir')
    assert.deepEqual(host(`
      import { createElement } from 'react'
      import { renderToString } from 'react-dom/server'
      import Lab, { alignmentStep } from '@521studios/monster-lab'
      if (alignmentStep({}, 'Lawful Good').params.now !== 'LG') throw new Error('alignmentStep')
      console.log(JSON.stringify(renderToString(createElement(Lab, { value: { name: 'Boss', base: { game_id: 'g', version: '1.4' }, steps: [] }, onChange() {} }))))`), '<p class="mute">Loading…</p>')
    // Its styles stay inside it.
    const css = readFileSync(join(mods, '@521studios/monster-lab/dist/lab.css'), 'utf8').replace(/\/\*.*?\*\//gs, '')
    const heads = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1].split(';').at(-1).trim()).filter((h) => !/^@(media|container)/.test(h))
    assert.ok(heads.length > 100)
    assert.deepEqual(heads.filter((h) => !/^(:where\(\.lab\)|\.lab\.in-row|\.in-row )/.test(h) || /,\s*(?!:where\(\.lab\))[^()]*$/.test(h)), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
