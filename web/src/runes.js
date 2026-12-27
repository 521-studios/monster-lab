// The runes and material in the name of a weapon on the Items line: "+1 striking flaming cold iron
// longsword". Naming them changes no numbers, as a stat block's are final. The engine reads the name
// too, and takes the runes off again when the weapon is swapped, but only in the order written here.
import { GEAR, strikeWith } from './gear.js'
import { ACTIONS } from './strikes.js'
import { valueAt } from './numbers.js'

const lower = (s) => s.toLowerCase()
const tidy = (s) => s.trim().replace(/\s+/g, ' ')
export const STRIKING = ['striking', 'greater striking', 'major striking']
const GRADES = 'lesser|moderate|greater|major|true'
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// A catalog name as gear has it: "Flaming (Greater)" is "greater flaming", "Silver Weapon (Low-Grade)" is "low-grade silver".
export const printed = (name) => lower(name).replace(new RegExp(`^(.+) \\((${GRADES}|(?:low|standard|high)-grade)\\)$`), '$2 $1').replace(/ weapon$/, '')

const weaponOf = (entry) => entry.links?.findLast((l) => l['game-obj'] === 'Weapons')?.name

// What a gear line's name says: { potency, striking, property: [], material, other, base }. base is the weapon's
// name and what follows it. known: { property, material }, the catalog's names; what isn't one is in other, and is kept.
export function readRunes(entry, known) {
  const name = tidy(entry.name)
  const weapon = lower(weaponOf(entry) || '')
  const at = weapon ? lower(name).lastIndexOf(weapon) : -1
  let head = at < 0 ? name : name.slice(0, at)
  const take = (re) => {
    const m = re.exec(head)
    if (m) head = tidy(`${head.slice(0, m.index)} ${head.slice(m.index + m[0].length)}`)
    return m
  }
  const potency = Number(take(/(?<!\S)\+(\d)(?!\S)/)?.[1] ?? 0)
  const striking = lower(take(/(?<!\S)(?:(?:greater|major) )?striking(?!\S)/i)?.[0] ?? '')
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

// The steps that rename a weapon's gear line to have the runes in to, and give its Strikes the magical trait, or take
// it off with the last rune. links: the catalog's links to what may be new in it, by printed name.
export function runeSteps(creature, entry, from, to, links = {}) {
  const line = `${GEAR}/@${entry.lab_id}`
  const parts = ({ striking, property, material }) => [striking, ...property, material].filter(Boolean)
  const has = (r) => Boolean(r.potency || r.striking || r.property.length) // not a material alone
  const gone = parts(from).filter((p) => !parts(to).includes(p))
  const now = runedName(to)
  // Some data has the potency in the rune's link: "+1 striking".
  const linked = (l) => l['game-obj'] !== 'Weapons' && l.name && lower(l.name).replace(/^\+?\d+ /, '')
  const steps = [
    ...(now === entry.name ? [] : [{ kind: 'set', params: { target: `${line}/name`, name: 'weapon', was: entry.name, now, value: now } }]),
    ...(entry.links || []).filter((l) => l.lab_id && gone.includes(linked(l))).map((l) => ({ kind: 'remove', params: { target: `${line}/links/@${l.lab_id}`, name: l.name } })),
    ...parts(to).filter((p) => links[p] && !parts(from).includes(p)).map((p) => ({ kind: 'add', params: { section: `${line}/links`, item: { ...links[p], name: p, alt: p, type: 'link' } } })),
  ]
  if (has(from) === has(to)) return steps
  for (const { lab_id, attack } of strikesOf(creature, entry)) {
    const traits = `${ACTIONS}/@${lab_id}/attack/traits`
    const magical = attack.traits?.find((t) => lower(t.name) === 'magical')
    if (has(to) && !magical) steps.push({ kind: 'add', params: { section: traits, item: { name: 'magical', type: 'trait' } } })
    if (has(from) && magical) steps.push({ kind: 'remove', params: { target: `${traits}/@${magical.lab_id}`, name: 'magical trait' } })
  }
  return steps
}

// Every Strike made with a weapon on the gear: a dagger is often listed twice, as melee and thrown.
export function strikesOf(creature, entry) {
  const at = strikeWith(creature, entry)
  const weapon = at && lower(valueAt(creature, at).attack.weapon)
  return weapon ? valueAt(creature, ACTIONS).filter((a) => a.attack?.weapon && lower(a.attack.weapon) === weapon) : []
}
