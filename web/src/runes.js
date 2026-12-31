// The runes and material in the name of a weapon on the Items line: "+1 striking flaming cold iron
// longsword". Naming them changes no numbers, as a stat block's are final. The engine reads the name
// too, and takes the runes off again when the weapon is swapped, but only in the order written here.
import { GEAR, lineOf, slotOf, strikeWith } from './gear.js'
import { ACTIONS, lostBySwap } from './strikes.js'
import { valueAt } from './numbers.js'

const lower = (s) => s.toLowerCase()
const tidy = (s) => s.trim().replace(/\s+/g, ' ')
export const STRIKING = ['striking', 'greater striking', 'major striking']
export const MYTHIC = 'mythic striking' // its potency is +4
const GRADES = 'lesser|moderate|greater|major|true'
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// A catalog name as gear has it: "Flaming (Greater)" is "greater flaming", "Silver Weapon (Low-Grade)" is "low-grade silver".
export const printed = (name) => lower(name).replace(/ \((?:weapon|armor) rune\)$/, '').replace(new RegExp(`^(.+) \\((${GRADES}|(?:low|standard|high)-grade)\\)$`), '$2 $1').replace(/ weapon$/, '')

const linkOf = (entry) => entry.links?.findLast((l) => l['game-obj'] === 'Weapons')
// The weapon's own name: some data has the runes in its link too, as "+1 hatchet".
const weaponOf = (entry) => lower(linkOf(entry)?.name || '').replace(/^\+\d+ (?:(?:(?:greater|major) )?striking )?/, '')
// The published weapon a gear line is, as a link, or null: armor or a shield can link to its spikes, and
// "sturdy shield with a +2 striking shield boss" is a shield, whose runes the engine doesn't read.
export function weaponLink(entry) {
  const link = linkOf(entry)
  if (!link || slotOf(entry)) return null
  const [name, weapon] = [entry.name, link.name || ''].map(lower)
  return name.slice(0, Math.max(0, name.lastIndexOf(weapon))).includes(' with ') ? null : link
}

// What a gear line's name says: { potency, striking, property: [], material, other, base }. base is the weapon's
// name and what follows it. known: { property, material }, the catalog's names; what isn't one is in other, and is kept.
export function readRunes(entry, known) {
  const name = tidy(entry.name)
  const weapon = weaponOf(entry)
  const at = weapon ? lower(name).lastIndexOf(weapon) : -1
  let head = at < 0 ? name : name.slice(0, at)
  const take = (re) => {
    const m = re.exec(head)
    if (m) head = tidy(`${head.slice(0, m.index)} ${head.slice(m.index + m[0].length)}`)
    return m
  }
  const potency = Number(take(/(?<!\S)\+(\d)(?!\S)/)?.[1] ?? 0)
  const striking = lower(take(/(?<!\S)(?:(?:greater|major|mythic) )?striking(?!\S)/i)?.[0] ?? '')
  // Longest first, so that "cold iron" isn't missed for a shorter name in it.
  const names = (all) => [...all].map(printed).sort((a, b) => b.length - a.length).map(escaped).join('|')
  const one = (all, grades) => (all.length ? take(new RegExp(`(?<!\\S)(?:(?:${grades}) )?(?:${names(all)})(?!\\S)`, 'i')) : null)
  const property = []
  for (let m; (m = one(known.property, GRADES)); ) property.push({ at: lower(name).indexOf(lower(m[0])), name: lower(m[0]) })
  const material = lower(one(known.material, '(?:low|standard|high)-grade')?.[0] ?? '')
  const rest = at < 0 ? { other: '', base: tidy(head) } : { other: tidy(head), base: name.slice(at) }
  return { potency, striking, property: property.sort((a, b) => a.at - b.at).map((p) => p.name), material, ...rest }
}

export const runedName = ({ potency, striking, property, material, other, base }) =>
  [potency ? `+${potency}` : '', striking, ...property, material, other, base].filter(Boolean).join(' ')

const parts = ({ striking, property, material }) => [striking, ...property, material].filter(Boolean)
// What to has that from hasn't, by printed name: each needs a link.
export const newParts = (from, to) => parts(to).filter((p) => !parts(from).includes(p))

// A rune's grades are in this order in the catalog: "greater flaming" is flaming's second.
const TIERS = ['', 'greater', 'major', 'true']
const idsOf = ({ game_id, entry_id }) => ({ game_id, ...(entry_id ? { entry_id } : {}), entry_type: 'equipment' })
// The row among rows that a part of a name is, and the word before it, or null.
function rowOf(rows, part) {
  const row = rows.filter((r) => ` ${part}`.endsWith(` ${printed(r.name)}`)).sort((a, b) => b.name.length - a.name.length)[0]
  return row ? { row, grade: part.slice(0, part.length - printed(row.name).length).trim() } : null
}
function runeOf(part, all) {
  const potency = Number(/^\+(\d)$/.exec(part)?.[1] ?? 0)
  const { row, grade } = rowOf([...all.fundamental, ...all.property], potency ? (potency > 3 ? 'mythic weapon potency' : 'weapon potency') : part) || {}
  const tier = potency > 3 ? 0 : potency ? potency - 1 : TIERS.indexOf(grade)
  const grades = row?.grades || []
  if (!row || tier < 0 || tier >= Math.max(1, grades.length)) return null
  return { ...idsOf(row), ...(grades.length > 1 ? { grade: grades[tier].level } : {}) } // the only grade isn't given
}
function materialOf(part, all) {
  const { row, grade } = rowOf(all.material, part) || {}
  return row ? { ...idsOf(row), ...(grade ? { grade: grade.replace('-grade', '') } : {}) } : null
}

// What the gear line's data holds after the change, as { runes, material } (bd mchxw), or undefined if part of it
// isn't in the catalog: the engine then marks the line as unknown. A published line's own runes stay as they are,
// with any that its name says in words not known here.
export function gearData(entry, from, to, all) {
  const [was, now] = [from, to].map((r) => [r.potency ? `+${r.potency}` : '', r.striking, ...r.property].filter(Boolean))
  const settled = entry.game_id && !entry.pending
  const [gone, added] = (settled ? [was.filter((p) => !now.includes(p)), now.filter((p) => !was.includes(p))] : [[], now]).map((ps) => ps.map((p) => runeOf(p, all)))
  if ([...gone, ...added].includes(null)) return undefined
  if (!settled && (to.other || !lower(to.base).startsWith(weaponOf(entry)))) return undefined
  const runes = settled ? (entry.runes || []).map(({ lab_id, ...r }) => r) : []
  for (const { game_id } of gone) {
    const at = runes.findIndex((r) => r.game_id === game_id)
    if (at < 0) return undefined
    runes.splice(at, 1)
  }
  const kept = settled && to.material === from.material
  const material = kept ? entry.material ?? null : to.material ? materialOf(to.material, all) : null
  return to.material && !material && !kept ? undefined : { runes: [...runes, ...added], material }
}

// The steps that rename a weapon's gear line to have the runes in to, and give its Strikes the magical trait. The last
// rune off takes that away again, if naming one here is what added it: steps are the creature's so far.
// links: the catalog's links for newParts, by printed name. gear: what gearData says.
export function runeSteps(creature, entry, from, to, links = {}, steps = [], gear = undefined) {
  const line = `${GEAR}/@${entry.lab_id}`
  const ours = (id) => {
    const { group } = steps.find((s) => id.startsWith(`${s.id}.`)) || {}
    return Boolean(group) && steps.some((s) => s.group === group && s.params.target === `${line}/name`)
  }
  const has = (r) => Boolean(r.potency || r.striking || r.property.length) // not a material alone
  const gone = parts(from).filter((p) => !parts(to).includes(p))
  const now = runedName(to)
  // Some data has the potency in the rune's link: "+1 striking".
  const linked = (l) => l['game-obj'] !== 'Weapons' && l.name && lower(l.name).replace(/^\+?\d+ /, '')
  const made = [
    ...(now === entry.name ? [] : [{ kind: 'set', params: { target: `${line}/name`, name: 'weapon', was: entry.name, now, value: now, ...(gear ? { gear } : {}) } }]),
    ...(entry.links || []).filter((l) => l.lab_id && gone.includes(linked(l))).map((l) => ({ kind: 'remove', params: { target: `${line}/links/@${l.lab_id}`, name: l.name } })),
    ...newParts(from, to).filter((p) => links[p]).map((p) => ({ kind: 'add', params: { section: `${line}/links`, item: { ...links[p], name: p, alt: p, type: 'link' } } })),
  ]
  if (has(from) === has(to)) return made
  for (const { lab_id, attack } of strikesOf(creature, entry)) {
    const traits = `${ACTIONS}/@${lab_id}/attack/traits`
    const magical = attack.traits?.find((t) => lower(t.name) === 'magical')
    if (has(to) && !magical) made.push({ kind: 'add', params: { section: traits, item: { name: 'magical', type: 'trait' } } })
    if (has(from) && magical && ours(magical.lab_id)) made.push({ kind: 'remove', params: { target: `${traits}/@${magical.lab_id}`, name: 'magical trait' } })
  }
  return made
}

// Every Strike made with a weapon on the gear: a dagger is often listed twice, as melee and thrown.
export function strikesOf(creature, entry) {
  const at = strikeWith(creature, entry)
  const weapon = at && lower(valueAt(creature, at).attack.weapon)
  return weapon ? valueAt(creature, ACTIONS).filter((a) => a.attack?.weapon && lower(a.attack.weapon) === weapon) : []
}

// What swapping a Strike's weapon would take away, in words, or []. steps are the creature's, label puts one in words.
export function swapLoses(creature, steps, target, strike, label) {
  const line = lineOf(creature, strike)
  const named = line && readRunes(line, { property: [], material: [] })
  const runes = named && Boolean(named.potency || named.striking || named.other)
  const naming = new Set(steps.filter((s) => s.group && line && s.params.target === `${GEAR}/@${line.lab_id}/name`).map((s) => s.group))
  const shared = line && strikesOf(creature, line).length > 1 // then the line stays, for its other Strike
  return [...(runes ? [`what is on its ${line.name}${shared ? ' (its other Strike keeps it)' : ''}`] : []), ...lostBySwap(steps, target, strike).filter((s) => !naming.has(s.group)).map((s) => `“${label(s)}”`)]
}
