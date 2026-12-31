// The runes and material on armor or a shield. Changing them swaps it for the same item with others, so its numbers move
// (521-architect monster-lab.md, "Runes on armor and shields"). A weapon's are only named: see ./runes.js.
import { RUNE_CHOICES } from './engine.js'
import { idOf } from './ids.js'

const lower = (s) => s.toLowerCase()
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const GRADES = 'minor|lesser|moderate|greater|major|supreme|true'

// A catalog name as gear has it: "Flaming (Greater)" is "greater flaming", "Silver Weapon (Low-Grade)" is "low-grade silver".
export const printed = (name) => lower(name).replace(/ \((?:weapon|armor) rune\)$/, '').replace(new RegExp(`^(.+) \\((${GRADES}|(?:low|standard|high)-grade)\\)$`), '$2 $1').replace(/ (?:weapon|armor|shield|rune)$/, '')

// A rune's grades are in this order in the catalog: "greater flaming" is flaming's second.
export const TIERS = ['', 'greater', 'major', 'true']
// ponytail: the list doesn't name its grades. Legacy dread is the only property rune of 47 with others (2026-12-31); read each rune's variants if there are more.
const DREAD = ['lesser', 'moderate', 'greater']
export const tiersOf = ({ name, grades }) => (/^dread$/i.test(name) && grades?.length === DREAD.length ? DREAD : TIERS)
const titled = (s) => s[0].toUpperCase() + s.slice(1)
// The rune that isn't potency or a property rune, by what it goes on.
export const TOUGH = {
  armor: { slot: 'resilient', name: 'Resilient', tiers: ['', 'greater', 'major'] },
  shield: { slot: 'reinforcing', name: 'Reinforcing', tiers: ['minor', 'lesser', 'moderate', 'greater', 'major', 'supreme'] },
}
export const NONE = { potency: 0, tough: 0, property: [], material: null }

const mythic = (r) => /^mythic/i.test(r.name)
const slotted = (all, slot, myth = false) => all.fundamental.find((r) => r.slot === slot && mythic(r) === myth)
// How many grades a slot has here. The mythic one goes after the rest.
export const gradesIn = (all, slot) => [slotted(all, slot)?.grades?.length ?? 0, slotted(all, slot, true) ? 1 : 0]

// What a rune asks the crafter for: { key, options }, or undefined.
export const asks = (name) => RUNE_CHOICES[printed(name).replace(new RegExp(`^(?:${GRADES}) `), '')]

// The catalog's row for each, by the ids on its gear line, or null if one isn't in it.
function byIds(entry, all) {
  const row = (rows, r) => rows.find((x) => (r.entry_id && x.entry_id === r.entry_id) || x.game_id === r.game_id)
  const now = { ...NONE, property: [] }
  for (const r of entry.runes ?? []) {
    const found = row([...all.fundamental, ...all.property], r)
    const at = found && (found.grades?.length > 1 ? found.grades.findIndex((g) => g.level === r.grade) : 0)
    if (!found || at < 0) return null
    if (found.slot === 'property') now.property.push({ row: found, at, ...(r.choices ? { choices: r.choices } : {}) })
    else now[found.slot === 'armor_potency' ? 'potency' : 'tough'] = mythic(found) ? gradesIn(all, found.slot)[0] + 1 : at + 1
  }
  if (entry.material) {
    const found = row(all.material, entry.material)
    if (!found) return null
    now.material = { row: found, grade: entry.material.grade ?? '' }
  }
  return now
}

const plain = (s) => lower(s).replace(/-/g, ' ').replace('chainmail', 'chain mail').split(/\s+/)

// Print names energy-resistant by its type: "+1 cold-resistant leather armor", "greater fire resistant", "lightning-resistant".
const TYPED = /(?<!\S)(acid|cold|electricity|lightning|fire)[- ]resistant(?!\S)/g
const typesIn = (name) => [...lower(name).matchAll(TYPED)].map(([, type]) => (type === 'lightning' ? 'electricity' : type))
// The same runes, in the line's order, with those types chosen where the data doesn't say.
const typed = (property, name) => {
  const types = typesIn(name)
  return property.map((p) => (printed(p.row.name) === 'energy-resistant' && !p.choices && types.length ? { ...p, choices: { damage_type: types.shift() } } : p))
}

// What a gear line has on it: { now, unknown: the words that aren't in the catalog }. By its ids, or by its name if it has none.
// item: its published name.
export function readFittings(entry, item, slot, all) {
  const known = !entry.pending && (entry.runes?.length || entry.material) ? byIds(entry, all) : null
  if (known) return { now: { ...known, property: typed(known.property, entry.name) }, unknown: '' }
  let rest = lower(entry.name)
  if (all.property.some((r) => printed(r.name) === 'energy-resistant')) rest = rest.replace(TYPED, 'energy-resistant')
  const take = (re) => {
    const m = re.exec(rest)
    if (m) rest = `${rest.slice(0, m.index)}${' '.repeat(m[0].length)}${rest.slice(m.index + m[0].length)}`
    return m
  }
  const { slot: name, tiers } = TOUGH[slot]
  const plus = Number(take(/(?<!\S)\+(\d)(?!\S)/)?.[1] ?? 0)
  const [most, myth] = gradesIn(all, 'armor_potency')
  const potency = plus > most + myth ? 0 : plus // +4 is mythic, which legacy has none of
  const tough = slotted(all, name) && take(new RegExp(`(?<!\\S)(?:(${[...tiers, slotted(all, name, true) && 'mythic'].filter(Boolean).join('|')}) )?${name}(?!\\S)`))
  const one = (rows, grades) => {
    const names = [...rows].sort((a, b) => b.name.length - a.name.length)
    const m = rows.length ? take(new RegExp(`(?<!\\S)(?:(${grades}) )?(${names.map((r) => escaped(printed(r.name))).join('|')})(?!\\S)`)) : null
    return m && { index: m.index, row: names.find((r) => printed(r.name) === m[2]), grade: m[1] ?? '' }
  }
  const property = []
  for (let m; (m = one(all.property, GRADES)); ) property.push({ ...m, at: tiersOf(m.row).indexOf(m.grade) })
  const material = one(all.material, '(?:low|standard|high)-grade')
  const own = [...plain(item), 'armor']
  const strange = property.filter((p) => p.at < 0 || p.at >= Math.max(1, p.row.grades?.length ?? 0))
  const chosen = entry.runes?.some((r) => r.choices) ? ['what was chosen for its runes'] : []
  return {
    now: {
      potency,
      tough: tough ? (tough[1] === 'mythic' ? tiers.length : tiers.indexOf(tough[1] ?? '')) + 1 : 0,
      property: typed(property.filter((p) => !strange.includes(p)).sort((a, b) => a.index - b.index).map(({ row, at }) => ({ row, at })), entry.name),
      material: material && { row: material.row, grade: material.grade.replace('-grade', '') },
    },
    unknown: [...(potency === plus ? [] : [`+${plus}`]), ...plain(rest).filter((w) => w && !own.includes(w)), ...strange.map((p) => `${p.grade} ${printed(p.row.name)}`.trim()), ...chosen].join(' '),
  }
}

// What the step names, in the order it goes on: { runes, material }, each { row, name: with its grade, grade?, choices? }.
export function fittingsOf({ potency, tough, property, material }, slot, all) {
  const put = (kind, tier, label) => {
    const [plainGrades, myth] = gradesIn(all, kind)
    const row = slotted(all, kind, tier > plainGrades && myth > 0)
    if (!tier || !row) return []
    return [{ row, name: mythic(row) ? row.name : label(row), ...levelOf(row, mythic(row) ? 0 : tier - 1) }]
  }
  const graded = (name, word) => (word ? `${name} (${titled(word)})` : name)
  return {
    runes: [
      ...put('armor_potency', potency, (r) => `${r.name} (+${potency})`),
      ...put(TOUGH[slot].slot, tough, (r) => graded(r.name, TOUGH[slot].tiers[tough - 1])),
      ...property.map(({ row, at, choices }) => ({ row, name: graded(row.name, tiersOf(row)[at]), ...levelOf(row, at), ...(choices ? { choices } : {}) })),
    ],
    material: material && { row: material.row, name: material.row.name, ...(material.grade ? { grade: material.grade } : {}) },
  }
}
const levelOf = (row, at) => (row.grades?.[at] ? { grade: row.grades[at].level } : {})

// " (fire)", for a rune that asks for something.
const answer = (choices) => (choices ? ` (${Object.values(choices).flat().join(' and ')})` : '')

// A weapon's name with what was chosen for its runes: "bane (dragon) longsword".
export const withAnswers = (name, runes = []) => runes.reduce((said, { choices }) => {
  const rune = choices && Object.keys(RUNE_CHOICES).find((r) => RUNE_CHOICES[r].key in choices && said.includes(r))
  return rune ? said.replace(rune, `${rune}${answer(choices)}`) : said
}, name)

// What a property rune does and the stat block won't say, or '' if it was on the line already: a printed creature may have it. One with no type chosen never gives its resistance.
// ponytail: the engine puts on only potency, resilient, reinforcing and the resistances.
export function leftOut(p, was) {
  const name = printed(p.row.name)
  const type = RUNE_CHOICES[name]?.key === 'damage_type'
  if (type && !p.choices?.damage_type) return 'Choose a damage type, or its resistance isn\'t added to the stat block.'
  if (was.property.some((w) => idOf(w.row) === idOf(p.row) && w.at === p.at && JSON.stringify(w.choices) === JSON.stringify(p.choices))) return ''
  if (!type) return `What ${name} does isn't added to the stat block.`
  return name === 'energy-resistant' ? '' : "Its reaction isn't added to the stat block."
}

// The words that go before the item's name: "+1 resilient energy-resistant (fire) cold iron".
export const fittedWords = ({ runes = [], material } = {}) => [
  ...runes.map(({ name, choices }) => (/^mythic armor potency$/i.test(name) ? '+4' : /potency \((\+\d)\)$/i.exec(name)?.[1] ?? printed(name).replace(/resilent$/, 'resilient')) + answer(choices)),
  ...(material ? [printed(material.name)] : []),
].join(' ')

export const sameFittings = (a, b) => {
  const flat = ({ potency, tough, property, material }) => JSON.stringify([potency, tough, property.map((p) => [idOf(p.row), p.at, p.choices ?? null]), material && [idOf(material.row), material.grade]])
  return flat(a) === flat(b)
}
