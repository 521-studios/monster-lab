// The numbers on a stat block that can be changed. The display library names one by
// its position; a step names it by lab_id, so it still means the same item later.
import { apply } from './engine.js'

const SAVES = { fort: 'Fortitude', ref: 'Reflex', will: 'Will' }
const ATTRIBUTES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' }
const HP = '/stat_block/defense/hitpoints/(\\d+)'
const ACTION = '/stat_block/offense/offensive_actions/(\\d+)'

// [the path shown, what to add to reach the number, its name, whether it has a sign]
const KINDS = [
  ['/stat_block/defense/ac/value', '', () => 'AC'],
  ['/stat_block/defense/saves/(fort|ref|will)/value', '', (b, k) => SAVES[k], true],
  ['/stat_block/senses/perception/value', '', () => 'Perception', true],
  ['/stat_block/statistics/(str|dex|con|int|wis|cha)', '', (b, k) => ATTRIBUTES[k], true],
  ['/stat_block/statistics/skills/(\\d+)/value', '', (b, i) => b.statistics.skills[i].name, true],
  [`${HP}/hp`, '', (b, i) => ['HP', b.defense.hitpoints[i].name].filter(Boolean).join(', ')],
  [`${HP}/resistances/(\\d+)`, '/value', (b, i, j) => `${b.defense.hitpoints[i].resistances[j].name} resistance`],
  [`${HP}/weaknesses/(\\d+)`, '/value', (b, i, j) => `${b.defense.hitpoints[i].weaknesses[j].name} weakness`],
  [`${ACTION}/attack/bonus/bonuses`, '/0', (b, i) => `${b.offense.offensive_actions[i].attack.weapon || b.offense.offensive_actions[i].attack.name} attack`, true],
  [`${ACTION}/spells/saving_throw/dc`, '', (b, i) => `${b.offense.offensive_actions[i].spells.name} DC`],
  [`${ACTION}/spells/spell_attack`, '', (b, i) => `${b.offense.offensive_actions[i].spells.name} attack`, true],
  [`${ACTION}/ability/saving_throw/(\\d+)`, '/dc', (b, i, j) => dcName(b.offense.offensive_actions[i].ability, j)],
  ['/stat_block/defense/(automatic|reactive)_abilities/(\\d+)/saving_throw/(\\d+)', '/dc', (b, k, i, j) => dcName(b.defense[`${k}_abilities`][i], j)],
  ['/stat_block/interaction_abilities/(\\d+)/saving_throw/(\\d+)', '/dc', (b, i, j) => dcName(b.interaction_abilities[i], j)],
].map(([path, rest, name, sign]) => [new RegExp(`^${path}$`), rest, name, Boolean(sign)])

// Says which save only if the ability has more than one.
const dcName = ({ name, saving_throw: saves }, j) => {
  const save = saves.length > 1 && (SAVES[saves[j].save_type?.toLowerCase()] || saves[j].save_type)
  return `${name} DC${save ? ` (${save})` : ''}`
}

const capital = (s) => s[0].toUpperCase() + s.slice(1)
const keys = (pointer) => pointer.slice(1).split('/')
const get = (v, k) => (v == null ? undefined : k.startsWith('@') && Array.isArray(v) ? v.find((x) => x?.lab_id === k.slice(1)) : v[k])

// The value a target points to, or undefined if it isn't on the creature.
export const valueAt = (creature, target) => keys(target).reduce(get, creature)

// { path, target, name, value, sign } for a number the display library shows at path
// on a tagged creature, or null if it can't be changed here.
export function numberAt(creature, path) {
  for (const [re, rest, name, sign] of KINDS) {
    const m = re.exec(path)
    if (!m) continue
    let v = creature
    let target = ''
    for (const k of keys(path + rest)) {
      const item = get(v, k)
      target += `/${Array.isArray(v) && item?.lab_id ? `@${item.lab_id}` : k}`
      v = item
    }
    if (typeof v !== 'number') return null
    return { path, target, name: capital(name(creature.stat_block, ...m.slice(1))), value: v, sign }
  }
  return null
}

export const signed = (n) => (n < 0 ? `−${-n}` : `+${n}`)
export const shown = (n, sign) => (sign && n > 0 ? `+${n}` : String(n).replace('-', '−'))

// A whole number as typed, or null. Phones and pasted text have three kinds of minus.
export function parse(text) {
  const m = /^\s*([+−–-]?)\s*(\d{1,4})\s*$/.exec(text)
  return m && (m[1] && m[1] !== '+' ? 0 - Number(m[2]) : Number(m[2]))
}

// What a number is made of: [amount, where from][], the first being what it started
// as. steps and rows are a replay's.
export function parts(base, steps, rows, target) {
  const out = []
  const add = (n, from) => {
    const had = out.slice(1).find((p) => p[1] === from)
    if (had) had[0] += n
    else out.push([n, from])
  }
  const first = valueAt(base, target)
  if (typeof first === 'number') add(first, 'as published')
  steps.forEach((s, i) => {
    if (!rows[i].after) return
    const [was, now] = [valueAt(rows[i].before, target), valueAt(rows[i].after, target)]
    if (typeof now !== 'number' || now === was) return
    const own = s.kind !== 'template' && s.params.target === target
    add(now - (was ?? 0), own ? 'your changes' : s.kind === 'template' ? `${s.params.name} template` : s.params.name || 'another change')
  })
  return out.filter(([n], i) => n || !i)
}

const flat = (formula) => Number(/([+-]\d+)$/.exec(formula)?.[1] || 0)

// What else moves when a number does: [name, amount][].
export function alsoMoves(creature, target, amount) {
  const { patches } = apply(creature, { kind: 'bonus', id: 'try', v: 1, params: { target, amount, on: 'value' } })
  const out = []
  for (const { path, value } of patches?.applied_patches[0].operations || []) {
    const damage = /^\/stat_block\/offense\/offensive_actions\/(\d+)\/attack\/damage\/(\d+)\/formula$/.exec(path)
    if (damage) {
      const { attack } = creature.stat_block.offense.offensive_actions[damage[1]]
      out.push([capital(`${attack.weapon || attack.name} damage`), flat(value) - flat(attack.damage[damage[2]].formula)])
      continue
    }
    const n = numberAt(creature, path.replace(/\/bonuses\/0$/, '/bonuses'))
    if (n && n.target !== target) out.push([n.name, value - n.value])
  }
  return out
}
