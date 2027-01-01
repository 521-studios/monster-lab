import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, tag } from './engine.js'
import { itemAt, removeParams } from './items.js'
import { hasSkill, loreNamed, skillPath } from './skills.js'

const creature = () => tag({ name: 'Ghost', stat_block: { creature_type: { level: 4 }, statistics: { int: 0, skills: [{ name: 'Dwelling Lore', value: 10, modifiers: [{ name: 'applies only to the place' }] }, { name: 'Stealth', value: 11 }] } } }, 'base')

test('a printed skill can be removed, and is called by its name', () => {
  const c = creature()
  const found = itemAt(c, '/stat_block/statistics/skills/1')
  assert.deepEqual(removeParams(found), { target: '/stat_block/statistics/skills/@base.stealth.0', name: 'Stealth' })
  const out = apply(c, { id: 's1', on: true, v: 1, kind: 'remove', params: removeParams(found) })
  assert.deepEqual(out.creature.stat_block.statistics.skills.map((s) => s.name), ['Dwelling Lore'])
})

test('a renamed Lore keeps its number and note, and is found by its new name', () => {
  const c = creature()
  const { target } = itemAt(c, '/stat_block/statistics/skills/0')
  const out = apply(c, { id: 's1', on: true, v: 1, kind: 'set', params: { target: `${target}/name`, value: 'Sanctum Lore' } }).creature
  const [lore] = out.stat_block.statistics.skills
  assert.deepEqual([lore.name, lore.value, lore.modifiers.length], ['Sanctum Lore', 10, 1])
  assert.equal(skillPath(out, 'sanctum lore'), '/stat_block/statistics/skills/0/value')
  assert.equal(hasSkill(out, 'Dwelling Lore'), false)
})

test('a Lore is named as one however it is typed', () => {
  for (const [typed, name] of [['sanctum', 'Sanctum Lore'], ['sailing ships', 'Sailing Ships Lore'], [' Sanctum  of Qelios lore ', 'Sanctum of Qelios Lore'], ['lore', ''], ['', ''], ['Folklore', 'Folklore Lore']]) assert.equal(loreNamed(typed), name)
})
