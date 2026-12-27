// The numbers on a stat block that can be changed. The display library names one by
// its position; a step names it by lab_id, so it still means the same item later.
import { apply, calculatedLevel, damageWordsSpan, levelInputs, proseSpan } from './engine.js'
import { published, templateLabel } from './ids.js'

const SAVES = { fort: 'Fortitude', ref: 'Reflex', will: 'Will' }
const ATTRIBUTES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' }
const HP = '/stat_block/defense/hitpoints/(\\d+)'
const ACTION = '/stat_block/offense/offensive_actions/(\\d+)'

const ABILITY = '(/stat_block/(?:offense/offensive_actions/\\d+/ability|(?:defense/(?:hitpoints/\\d+/automatic|automatic|reactive)|interaction)_abilities/\\d+))'
const SPEED = { sign: false, step: 5, unit: ' feet', range: [0, 9999] }
const FORMULA = { sign: false, formula: true }
const FORMULA_TEXT = /^(\d+d\d+([+-]\d+)?|-?\d+)$/ // what the engine can add to: not a template's "+4"

// [the path shown, what to add to reach the number, its name, what else to know:
// true if it has a sign]. A damage formula's value is text: "2d6+4", or "3".
const KINDS = [
  ['/stat_block/defense/ac/value', '', () => 'AC'],
  ['/stat_block/defense/saves/(fort|ref|will)/value', '', (b, k) => SAVES[k], true],
  ['/stat_block/senses/perception/value', '', () => 'Perception', true],
  ['/stat_block/statistics/(str|dex|con|int|wis|cha)', '', (b, k) => ATTRIBUTES[k], true],
  ['/stat_block/statistics/skills/(\\d+)/value', '', (b, i) => b.statistics.skills[i].name, true],
  [`${HP}/hp`, '', (b, i) => ofHP('HP', b.defense.hitpoints[i])],
  [`${HP}/resistances/(\\d+)`, '/value', (b, i, j) => `${b.defense.hitpoints[i].resistances[j].name} resistance`],
  [`${HP}/weaknesses/(\\d+)`, '/value', (b, i, j) => `${b.defense.hitpoints[i].weaknesses[j].name} weakness`],
  [`${HP}/automatic_abilities/(\\d+)`, '/value', (b, i, j) => ofHP(b.defense.hitpoints[i].automatic_abilities[j].name, b.defense.hitpoints[i]), { sign: false, range: [1, 9999] }],
  [`${ACTION}/attack/bonus/bonuses`, '/0', (b, i) => `${b.offense.offensive_actions[i].attack.weapon || b.offense.offensive_actions[i].attack.name} attack`, true],
  [`${ACTION}/spells/saving_throw/dc`, '', (b, i) => `${b.offense.offensive_actions[i].spells.name} DC`],
  [`${ACTION}/spells/spell_attack`, '', (b, i) => `${b.offense.offensive_actions[i].spells.name} attack`, true],
  [`${ACTION}/attack/damage/(\\d+)`, '/formula', (b, i, j) => damageName(b.offense.offensive_actions[i].attack, j), FORMULA],
  ['/stat_block/offense/speed/movement/(\\d+)', '/value', (b, i) => speedName(b.offense.speed.movement[i]), SPEED],
  [`${ABILITY}/saving_throw/(\\d+)`, '/dc', (b, path, j) => dcName(valueAt({ stat_block: b }, path), j)],
  [`${ABILITY}/damage/(\\d+)`, '/formula', (b, path, j) => damageName(valueAt({ stat_block: b }, path), j), FORMULA],
].map(([path, rest, name, more]) => [new RegExp(`^${path}$`), rest, name, typeof more === 'object' ? more : { sign: Boolean(more) }])

// Says which hit points if they have a name, as a hydra's body and head do.
export const ofHP = (name, hp) => [name, hp.name].filter(Boolean).join(', ')

// Says which save only if the ability has more than one.
const dcName = ({ name, saving_throw: saves }, j) => {
  const save = saves.length > 1 && (SAVES[saves[j].save_type?.toLowerCase()] || saves[j].save_type)
  return `${name} DC${save ? ` (${save})` : ''}`
}

const damageName = ({ weapon, name, damage }, j) =>
  [weapon || name, damage[j].persistent && 'persistent', damage[j].splash && 'splash', damage[j].damage_type, 'damage'].filter(Boolean).join(' ')

const speedName = ({ movement_type: type }) => (!type || type === 'walk' ? 'Speed' : `${type} Speed`)

export const LEVEL = '/stat_block/creature_type/level'
export const levelOf = (creature) => valueAt(creature, LEVEL)
const inTables = (level) => level >= -1 && level <= 24 // GM Core's by-level tables

// What a level change does to the numbers. saved is the level step's params, chosen the
// GM's choice until there are some, under the level below the step, by its change.
// { want: what the GM asked for, mode: what is so, noTable: the level without a table,
//   if any, how(want)(by): the params for a change }. auto marks a Keep that the Lab
// chose for want of a table, so that Move comes back with a level that has one.
export function levelChoice(saved, chosen, under, by) {
  const outside = (by) => [under, under + by].find((l) => !inTables(l))
  const how = (want) => (by) => (want === 'move' && outside(by) !== undefined ? { mode: 'keep', auto: true } : { mode: want })
  const want = saved ? (saved.auto ? 'move' : saved.mode) : chosen
  return { want, mode: saved ? saved.mode : how(chosen)(by).mode, noTable: outside(by), how }
}
// The level a creature's numbers suggest, or null if it has none to go by.
export const readLevel = (creature) => (Object.values(levelInputs(creature)).some((v) => v !== undefined) ? calculatedLevel(creature).level : null)
// How much further the GM's own changes put the level the numbers suggest from the
// creature's level. Many published creatures are one off, and so are some templates.
export function drift(steps, rows) {
  const off = (creature) => (readLevel(creature) ?? NaN) - levelOf(creature)
  const own = rows.filter((r, i) => r.after && r.before && !published(steps[i]))
  return own.reduce((n, r) => n + (off(r.after) - off(r.before) || 0), 0)
}

export const part = (subtype, more) => ({ ...more, subtype, type: 'stat_block_section' }) // of a stat block, as the data has it
export const capital = (s) => s[0].toUpperCase() + s.slice(1)
const keys = (pointer) => pointer.slice(1).split('/')
const get = (v, k) => (v == null ? undefined : k.startsWith('@') && Array.isArray(v) ? v.find((x) => x?.lab_id === k.slice(1)) : v[k])

// The value a target points to, or undefined if it isn't on the creature.
export const valueAt = (creature, target) => keys(target).reduce(get, creature)

// What a step calls the place at path: list items by lab_id.
export function targetAt(creature, path) {
  let v = creature
  return keys(path).map((k) => {
    const [list, item] = [v, get(v, k)]
    v = item
    return `/${Array.isArray(list) && item?.lab_id ? `@${item.lab_id}` : k}`
  }).join('')
}

// Where that place is now, or null if an item on the way is gone.
export function pathAt(creature, target) {
  let v = creature
  let path = ''
  for (const k of keys(target)) {
    const at = k.startsWith('@') && Array.isArray(v) ? v.findIndex((x) => x?.lab_id === k.slice(1)) : k
    if (at === -1) return null
    path += `/${at}`
    v = v?.[at]
  }
  return path
}

// { path, target, name, value, sign, step, unit, formula } for a number the display
// library shows at path on a tagged creature, or null if it can't be changed here.
export function numberAt(creature, path) {
  for (const [re, rest, name, more] of KINDS) {
    const m = re.exec(path)
    if (!m) continue
    const v = valueAt(creature, path + rest)
    if (more.formula ? !FORMULA_TEXT.test(v) : typeof v !== 'number') return null
    return { path, target: targetAt(creature, path + rest), name: capital(name(creature.stat_block, ...m.slice(1))), value: v, ...more }
  }
  return null
}

// Whether the stat block prints the number at a step's target with its sign.
export function isSigned(creature, target) {
  const path = pathAt(creature, target)
  return KINDS.some(([re, rest, , { sign }]) => sign && path?.endsWith(rest) && re.test(path.slice(0, path.length - rest.length)))
}

// Where an ability's own sentence says the number at path: the display library makes
// it the button there. null prints it on a line of its own.
export function spanAt(creature, path) {
  const up = path.split('/').slice(0, -2).join('/')
  return new RegExp(`^${ABILITY}$`).test(up) ? proseSpan(valueAt(creature, up), valueAt(creature, path)) : null
}

// The ability whose damage is at path: { name, follows: whether its text changes with the damage's type and
// persistence }. null for a Strike's.
export function abilityDamage(creature, path) {
  const up = path.split('/').slice(0, -2).join('/')
  const ability = new RegExp(`^${ABILITY}$`).test(up) && valueAt(creature, up)
  return ability ? { name: ability.name, follows: Boolean(damageWordsSpan(ability, valueAt(creature, path))) } : null
}

export const signed = (n) => (n < 0 ? `−${-n}` : `+${n}`)
export const shown = (n, sign) => (sign && n >= 0 ? `+${n}` : String(n).replace('-', '−'))

// A damage formula as typed, as the stat block writes it, or null.
export function parseFormula(text) {
  const m = /^\s*(?:(\d{1,3})\s*d\s*(\d{1,3})\s*(?:([+−–-])\s*(\d{1,4}))?|([+−–-]?)\s*(\d{1,4}))\s*$/i.exec(text)
  if (!m) return null
  if (!m[1]) return String((m[5] && m[5] !== '+' ? -1 : 1) * m[6] || 0)
  if (!+m[1] || !+m[2]) return null
  return joined(`${+m[1]}d${+m[2]}`, (m[3] === '+' ? 1 : -1) * (m[4] || 0))
}
export const diceOf = (formula) => /^\d+d\d+/.exec(formula)?.[0] || ''

// Where a save's ability still says the DC it had when published, once that has
// changed: { dc, where: [part of the ability][] } or null. The engine rewrites it, unless
// it can't tell whose DC it is.
const RESULTS = { critical_success: 'Critical Success', success: 'Success', failure: 'Failure', critical_failure: 'Critical Failure' }
export function staleDC(base, creature, target) {
  const up = /^(.*)\/saving_throw\/[^/]+\/dc$/.exec(target)?.[1]
  const [dc, now] = [valueAt(base, target), valueAt(creature, target)]
  if (!up || dc === undefined || dc === now) return null
  const where = places(valueAt(creature, up)).filter(([, , text]) => new RegExp(`\\bDC ${dc}\\b`).test(text)).map(([, name]) => name)
  return where.length ? { dc, where: [...new Set(where)] } : null
}
// [field, its name, its text][]: where an ability can say a number.
const places = (ability) => [
  ['text', 'The description', ability.text],
  ['effect', 'The description', ability.effect],
  ...Object.entries(RESULTS).map(([k, name]) => [k, `${name}'s text`, ability[k]]),
  ...(ability.stages || []).map((s, i) => [`stages/${i}/text`, `${s.name}'s text`, s.text]),
]

// Where else an ability says its DC or damage, and so changes with it: a name each.
// The mention that the stat block makes the number's button isn't one.
export function alsoSays(creature, target, amount) {
  const [, up, entry] = /^(.*)(\/(?:saving_throw|damage)\/[^/]+)\/(?:dc|formula)$/.exec(target) || []
  const ability = up && valueAt(creature, up)
  if (!ability) return []
  const after = apply(creature, { kind: 'bonus', id: 'try', v: 1, params: { target, amount, on: 'value' } }).creature
  if (!after) return []
  const now = valueAt(creature, target)
  const says = typeof now === 'number' ? `DC ${now}` : now
  const button = proseSpan(ability, valueAt(creature, up + entry))
  const then = places(valueAt(after, up))
  const out = places(ability).flatMap(([field, name, text], i) =>
    text === then[i][2]
      ? []
      : [...text.matchAll(new RegExp(`(?<!\\w)${says.replace('+', '\\+')}(?![\\w+-])`, 'g'))]
          .filter((m) => field !== button?.field || m.index !== button.start)
          .map((m) => (/\bEscape $/.test(text.slice(0, m.index)) ? `Escape ${says}` : name.replace('The ', 'the '))),
  )
  return [...new Set(out)]
}

// What the last of steps changed target from, or undefined if the replay ({ steps,
// rows }) isn't of the same steps under it, or one of them failed and may yet apply.
export const valueUnder = (replay, steps, target) => {
  const creature = creatureUnder(replay, steps)
  return creature && valueAt(creature, target)
}
export function creatureUnder(replay, steps) {
  const under = (list) => JSON.stringify([...list.slice(0, -1), list.at(-1)?.id])
  if (!replay || under(replay.steps) !== under(steps) || replay.rows.some((r) => r.error)) return undefined
  return replay.rows.at(-1).before
}
const flat = (formula) => Number(formula.slice(diceOf(formula).length)) || 0
const joined = (dice, n) => (dice ? `${dice}${n ? (n > 0 ? '+' : '') + n : ''}` : String(n))

// One value plus a number, and what takes one value to another.
export const plus = (value, by) => (typeof value === 'string' ? joined(diceOf(value), flat(value) + by) : value + by)
// A number held to its range, if it has one.
export const within = (value, range) => (range ? Math.min(range[1], Math.max(range[0], value)) : value)
export const difference = (to, from) => (typeof to === 'string' ? flat(to) - flat(from) : to - from)

// A whole number as typed, or null. Phones and pasted text have three kinds of minus.
export function parse(text) {
  const m = /^\s*([+−–-]?)\s*(\d{1,4})\s*$/.exec(text)
  return m && (m[1] && m[1] !== '+' ? 0 - Number(m[2]) : Number(m[2]))
}

export const targetOf = (s) => (s.kind === 'level' ? LEVEL : ['template', 'option', 'training', 'add', 'equip', 'unequip', 'remove'].includes(s.kind) ? null : s.params.target)

// What a number is made of: [amount, where from][], the first being what it started
// as. For a damage formula that's its flat part, and dice, if they changed, are what
// they were. steps and rows are a replay's.
export function parts(base, steps, rows, target, from = 'as published') {
  const out = []
  const add = (n, from) => {
    const had = out.slice(1).find((p) => p[1] === from)
    if (had) had[0] += n
    else out.push([n, from])
  }
  const first = valueAt(base, target)
  if (first !== undefined) add(typeof first === 'string' ? flat(first) || first : first, from)
  steps.forEach((s, i) => {
    if (!rows[i].after) return
    const [was, now] = [valueAt(rows[i].before, target), valueAt(rows[i].after, target)]
    if (now === undefined || now === was) return
    const own = targetOf(s) === target
    add(difference(now, was ?? (typeof now === 'string' ? '0' : 0)), own ? 'your changes' : s.kind === 'template' ? templateLabel(s.params) : s.kind === 'level' ? 'level change' : was === undefined && ['add', 'training'].includes(s.kind) ? 'as added' : s.kind === 'training' ? 'training' : s.params.name || 'another change')
  })
  return out.filter(([n], i) => n || !i)
}

// Every number on a creature by its name, in stat block order: a Map to { value, sign }[], as two can share a name.
const ORDER = ['senses', 'statistics/skills', 'statistics', 'defense/ac', 'defense/saves', 'defense/hitpoints', 'defense', 'offense/speed', 'offense', ''].map((p) => `/stat_block/${p}`)
function numbersOf(creature) {
  const all = []
  const walk = (v, path) => {
    const n = numberAt(creature, path)
    if (n) all.push(n)
    if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, `${path}/${k}`))
  }
  walk(creature, '')
  const place = ({ path }) => ORDER.findIndex((p) => path.startsWith(p))
  const level = levelOf(creature)
  const byName = new Map(level === undefined ? [] : [['Level', [{ value: level }]]])
  for (const n of all.sort((a, b) => place(a) - place(b))) byName.set(n.name, [...(byName.get(n.name) || []), n])
  return byName
}
// The numbers that aren't the same on two versions of a creature, in words: "AC 21 → 23". They're
// matched by name, as a Speed's or a Strike's id can change with it. A name that one of them has
// more often isn't in it: which is which can't be told.
export function changedNumbers(was, now) {
  const old = numbersOf(was)
  return [...numbersOf(now)].flatMap(([name, all]) => {
    const then = old.get(name)
    return then?.length === all.length ? all.flatMap(({ value, sign }, i) => (then[i].value === value ? [] : [`${name} ${shown(then[i].value, sign)}\u00a0→\u00a0${shown(value, sign)}`])) : []
  })
}

// What else moves when a number does: [name, amount][].
export function alsoMoves(creature, target, amount) {
  const { patches } = apply(creature, { kind: 'bonus', id: 'try', v: 1, params: { target, amount, on: 'value' } })
  const out = []
  for (const { path, value } of patches?.applied_patches[0].operations || []) {
    const n = numberAt(creature, path.replace(/\/bonuses\/0$/, '/bonuses').replace(/\/formula$/, ''))
    if (n && n.target !== target) out.push([n.name, difference(value, n.value)])
  }
  return out
}
