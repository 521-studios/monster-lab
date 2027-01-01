// Strikes: worked out from a published weapon, which the engine bases on the creature's
// own Strikes, or written by the GM.
import { apply, tag } from './engine.js'
import { parse, parseFormula, shown, valueAt } from './numbers.js'
import { part } from './items.js'
import { refOf } from './ids.js'

export const ACTIONS = '/stat_block/offense/offensive_actions'
const attacks = (creature) => (valueAt(creature, ACTIONS) || []).filter((a) => a.attack)
const lower = (s) => s.toLowerCase()

// A Strike in one line, under its weapon's name: "+11 [+7/+3], 1d8+3 slashing · agile, versatile P".
export function strikeText({ bonus, damage, traits = [] }) {
  const [first, ...rest] = bonus.bonuses.map((n) => shown(n, true))
  const hits = damage.map((d) => [d.formula, d.damage_type].filter(Boolean).join(' ')).join(', ')
  const has = traits.map((t) => [lower(t.name), t.value].filter(Boolean).join(' ')).join(', ')
  return `${first} [${rest.join('/')}], ${hits}${has ? ` · ${has}` : ''}`
}

const RANGED = ({ subtype }) => subtype === 'ranged'
const RARITY = ['uncommon', 'rare', 'unique'] // no printed Strike lists its weapon's
const kindsOf = (item) => [...new Set(item.stat_block.offense.weapon_modes.map((m) => (RANGED(m) ? 'ranged' : 'melee')))]

// What a published weapon would add: { lines: each Strike in words }, or { refused: why
// not, in a few words, and why in a sentence }. replaces is the Strike it takes the place of.
export function previewStrike(creature, item, replaces) {
  const r = apply(creature, { id: 'preview', v: 1, kind: 'equip', params: { item, ...(replaces ? { replaces: replaces.lab_id } : {}) } })
  if (r.status === 'applied') return { lines: attacks(r.creature).filter((a) => !a.lab_id || a.lab_id.startsWith('preview.')).map((a) => strikeText(a.attack)) }
  const kinds = kindsOf(item).join(' or ')
  if (replaces) return { refused: [`a ${kinds} weapon`, `${item.name} can't take the place of a ${replaces.attack.attack_type} Strike.`] }
  if (/^no printed/.test(r.reason)) return { refused: [`no ${kinds} Strike to work from`, `This creature has no ${kinds} Strike to work out a ${lower(item.name)}'s bonus from, so its numbers are yours to choose.`] }
  return { refused: ["can't be worked out", `The Lab can't work out a Strike with a ${lower(item.name)}, so its numbers are yours to choose.`] }
}

// Whether a weapon can take a Strike's place: the engine needs its bonus and its dice.
export const swappable = ({ attack }) => Number.isInteger(attack?.bonus?.bonuses?.[0]) && /^\d+d\d+([+-]\d+)?$/.test(attack.damage?.[0]?.formula ?? '')

// The step that gives a creature a published weapon. row is api/pfsrd2.js's.
export const weaponStep = (weapon, replaces) => ({
  kind: 'equip',
  params: { ...refOf(weapon), ...(replaces ? { replaces: replaces.lab_id, was: replaces.attack.weapon } : {}) },
})
export const weaponLabel = ({ name, was }) => (was ? `Swapped Strike ${was} → ${lower(name)}` : `Added Strike ${lower(name)}`)

// The attack bonus a new Strike of a kind starts with: the creature's best, as typed, or ''.
export function bestBonus(creature, kind) {
  const all = attacks(creature).filter((a) => a.attack.attack_type === kind).map((a) => a.attack.bonus?.bonuses?.[0]).filter(Number.isInteger)
  return all.length ? shown(Math.max(...all), true) : ''
}

export const draftKey = (section) => `${section} Strike`
export const NEW_STRIKE = { name: '', kind: 'melee', bonus: '', damage: '', type: '', traits: '', range: '' }
const list = (s) => s.split(',').map((t) => t.trim().replace(/\s+/g, ' ')).filter(Boolean)

const feet = (value) => value?.replace(/\bft\./, 'feet') // a weapon's entry says "30 ft."; stat blocks say "30 feet"

// What the form starts with for a published weapon that the engine can't work out.
export function fieldsFrom(item) {
  const modes = item.stat_block.offense.weapon_modes
  const m = modes[0]
  const damage = m.damage?.[0] || {}
  const traits = [...(item.stat_block.traits || []), ...(m.traits || [])].filter((t) => !RARITY.includes(lower(t.name))).map((t) => [lower(t.name), feet(t.value)].filter(Boolean).join(' '))
  const { value: reload, unit } = m.reload ?? {}
  if (RANGED(m) && Number.isInteger(reload) && reload >= 0) traits.push(`reload ${reload}${!unit || unit === 'action' ? '' : ` ${unit}`}`) // as the engine writes it
  return { ...NEW_STRIKE, name: lower(item.name), kind: RANGED(m) ? 'ranged' : 'melee', damage: damage.formula || '', type: damage.damage_type || '', traits: [...new Set(traits)].join(', '), range: String(m.range?.range ?? '') }
}

// { bonus, damage, range } as read from the form: null for what can't be used.
export const readStrike = ({ bonus, damage, kind, range }) => ({
  bonus: parse(bonus),
  damage: parseFormula(damage),
  range: kind !== 'ranged' || !range.trim() ? undefined : parse(range) > 0 ? parse(range) : null,
})

// The step for a hand-written Strike, or null while something in it can't be used. from is
// the published weapon the form was filled in from, if any: the Lab API credits its book.
export function strikeStep(section, f, from) {
  const { bonus, damage, range } = readStrike(f)
  const weapon = f.name.trim().replace(/\s+/g, ' ')
  if (!weapon || bonus === null || damage === null || range === null) return null
  const traits = list(f.traits)
  const less = traits.some((t) => lower(t) === 'agile') ? 4 : 5
  const reload = traits.findIndex((t) => /^reload\b/i.test(t)) // print has it after the range
  const at = reload < 0 ? traits.length : reload
  const trait = (t) => ({ name: t, type: 'trait' })
  const name = f.kind === 'ranged' ? 'Ranged' : 'Melee'
  const attack = part('attack', {
    name,
    attack_type: f.kind,
    weapon,
    action_type: part('action_type', { name: 'One Action' }),
    bonus: part('attack_bonus', { bonuses: [bonus, bonus - less, bonus - 2 * less] }),
    damage: [part('attack_damage', { formula: String(damage), ...(f.type.trim() ? { damage_type: f.type.trim() } : {}) })],
    traits: [...traits.slice(0, at).map(trait), ...(range ? [{ name: 'Range', value: `increment ${range} feet`, type: 'trait' }] : []), ...traits.slice(at).map(trait)],
  })
  return { kind: 'add', params: { section, item: part('offensive_action', { name, offensive_action_type: 'attack', attack }), ...(from ? { from: refOf(from) } : {}) } }
}
const sorted = (k, v) => (k === 'traits' ? v.map((t) => JSON.stringify(t, sorted)).sort() : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v)
const plain = (v) => JSON.stringify(v, sorted) // whatever order its keys and traits were stored in: Reload was once before the range
// Whether the form wrote a stored Strike. One made through the API may hold more than the
// form does, which saving it there would lose.
export function ownStrike({ section, item }) {
  try {
    return plain(strikeStep(section, strikeFields({ item })).params.item) === plain(item)
  } catch {
    return false
  }
}
// What a step with this id adds has another id once it adds now instead of was: a Strike's is made from its kind, an
// ability's from its name. An ability can also go to another list, from one section to the other. As [old, new][],
// which the later changes to it must follow. An ability's is its whole path, or what a
// borrowed one replaces: a trait of the same name has the same id.
export function movedIds(was, now, id, [from, to] = []) {
  const [a, b] = [was, now].map((x) => tag({ x: [x] }, id).x[0])
  const ids = [a.lab_id, b.lab_id]
  const pairs = now.attack ? [ids] : [[`${from}/@${ids[0]}`, `${to}/@${ids[1]}`], ids.map((x) => `replaces":"${x}`)]
  return pairs.filter(([x, y]) => x !== y)
}
// A step's params with those ids moved.
export const withIds = (params, moved) =>
  JSON.parse(moved.reduce((s, [a, b]) => s.replace(new RegExp(`(?<=[@"])${a.replaceAll('.', '\\.')}(?=[/"])`, 'g'), b), JSON.stringify(params)))
// What strikeStep was given, from the step.
export function strikeFields({ item: { attack: a } }) {
  const range = a.traits.find((t) => t.name === 'Range')
  return {
    name: a.weapon, kind: a.attack_type, bonus: shown(a.bonus.bonuses[0], true), damage: a.damage[0].formula, type: a.damage[0].damage_type || '',
    traits: a.traits.filter((t) => t !== range).map((t) => t.name).join(', '), range: /\d+/.exec(range?.value)?.[0] || '',
  }
}

// The parts of a Strike that can be changed one by one. on is its weapon, for the words a change is told in.
const words = (...all) => all.filter(Boolean).join(' ')
export const strikeName = ({ attack }) => lower(attack.weapon || attack.name || 'Strike')
export const traitText = ({ name, value }) => words(lower(name), value)
export const damageText = ({ formula, effect, persistent, splash, damage_type }) => effect || words(formula, persistent && 'persistent', splash && 'splash', damage_type, 'damage')

// Traits that say how much, or of what kind, and the values printed most.
const VALUES = {
  reach: ['10 feet', '15 feet', '20 feet'], thrown: ['10 feet', '20 feet', '30 feet'], range: ['increment 30 feet', 'increment 60 feet', 'increment 120 feet'],
  versatile: ['B', 'P', 'S'], deadly: ['d8', 'd10', 'd12'], fatal: ['d8', 'd10', 'd12'], 'two-hand': ['d8', 'd10', 'd12'], volley: ['20 feet', '30 feet', '50 feet'],
  reload: ['0', '1', '2'], jousting: ['d6'], scatter: ['5 feet', '10 feet'], capacity: ['3', '5'], modular: ['B, P, or S'],
}
export const valuesFor = (name) => VALUES[lower(name)]
// "reach 10 feet" as { name, value }. Only the traits above are split.
export function splitTrait(text) {
  const name = Object.keys(VALUES).find((n) => lower(text).startsWith(`${n} `))
  return name ? { name: text.slice(0, name.length), value: text.slice(name.length + 1).trim() } : { name: text, value: '' }
}
// row is a trait from api/pfsrd2.js, or only a name. Its rules text stays behind, as for a creature's own.
const strikeTrait = ({ name, entry_id, game_id, aonid, edition }, value) => ({
  name, ...(value ? { value } : {}), type: 'trait', ...(game_id ? { 'game-obj': 'Traits', ...(entry_id ? { 'entry-id': entry_id } : {}), 'game-id': game_id, aonid, edition } : {}),
})
export function addTrait(section, on, row, value) {
  const item = strikeTrait(row, value)
  return { kind: 'add', params: { section, item, text: `Added ${traitText(item)} to its ${on}` } }
}
// The steps for a trait's new name and value, or null if they're as they were. target is the trait's. Another name is
// another trait, with other rules, so it goes and the new one comes.
export function changeTrait(target, on, was, name, value) {
  if (lower(name) === lower(was.name)) return value === (was.value ?? '') ? null : [changed(`${target}/value`, words(on, lower(name)), was.value, value, 'no value')]
  const { params } = addTrait(target.replace(/\/@[^/]+$/, ''), on, { name }, value)
  return [{ kind: 'remove', params: { target, name: traitText(was) } }, { kind: 'add', params: { ...params, text: `Changed ${on} ${traitText(was)} → ${traitText(params.item)}` } }]
}
// The same for an effect. A published one's link is to its own rules, so another name is another effect.
export function changeEffect({ target, on, item }, name) {
  if (!item.links?.length) return [changed(`${target}/effect`, `${on} effect`, item.effect, name)]
  return [{ kind: 'remove', params: { target, name: item.effect } }, { kind: 'add', params: { section: target.replace(/\/@[^/]+$/, ''), item: effectItem(name), text: `Changed ${on} effect ${item.effect} → ${name}` } }]
}
// Whether a Strike has a trait that it can only have once. One with a value, such as versatile, can come twice.
export const hasOnce = ({ attack }, name) => !valuesFor(name) && (attack.traits || []).some((t) => lower(t.name) === lower(name))
// A set step that says what it was: "Changed claw damage slashing → fire".
export const changed = (target, name, was, value, none) => ({ kind: 'set', params: { target, name, was: was || none, now: value || none, value } })

// What steps do to the attacks after a Strike's first, in words. The engine knows agile's rule.
export function laterAttacks(creature, id, steps) {
  const said = (c) => attacks(c).find((a) => a.lab_id === id)?.attack.bonus?.bonuses?.map((n) => shown(n, true)).join('/')
  const after = steps.reduce((c, s) => apply(c, { id: 'preview', v: 1, ...s }).creature ?? c, creature)
  const [was, now] = [said(creature), said(after)]
  return was === now ? `its attacks stay ${was}.` : `its attacks go from ${was} to ${now}.`
}

// What a Strike can do as well: the creature's own abilities first, as the book writes them, without what it does already.
export const COMMON = ['Grab', 'Improved Grab', 'Knockdown', 'Improved Knockdown', 'Push']
export function effectsFor(creature, { attack }) {
  const has = (attack.damage || []).map((d) => d.effect && lower(d.effect))
  const lacks = (name) => !has.includes(lower(name))
  const common = (name) => COMMON.some((c) => lower(c) === lower(name))
  const own = (valueAt(creature, ACTIONS) || []).filter((a) => ['ability', 'affliction'].includes(a.offensive_action_type)).map((a) => a[a.offensive_action_type] || a)
  return { own: [...new Set(own.filter((x) => x.name && !common(x.name)).map((x) => (x.universal_monster_ability ? x.name : lower(x.name))))].filter(lacks), common: COMMON.filter(lacks) }
}
export const abilityNamed = (creature, name) => ['offense/offensive_actions', 'interaction_abilities', 'defense/automatic_abilities', 'defense/reactive_abilities']
  .flatMap((at) => valueAt(creature, `/stat_block/${at}`) || []).find((a) => lower(a.name || '') === lower(name))

// A published ability's rules, as a stat block holds them. row is from api/pfsrd2.js.
export const rulesOf = ({ item: { license, other_licenses, schema_version, type, ...rules } }) => rules

// The steps that give a Strike an effect. row is its published ability, from api/pfsrd2.js, or null. too: the ability
// goes among the creature's own as well, unless it's there.
export function effectSteps(creature, section, on, name, row, too) {
  const both = row && too && !abilityNamed(creature, name)
  const link = row && { name, alt: name, type: 'link', 'game-obj': row.item['game-obj'], aonid: row.item.aonid }
  const effect = { kind: 'add', params: { section, item: effectItem(name, link), text: `Added ${name} to its ${on}${both ? ' and its abilities' : ''}` } }
  if (!both) return [effect]
  const ability = part('ability', { name, ability_type: 'offensive', ...(row.item.action_type ? { action_type: row.item.action_type } : {}), universal_monster_ability: rulesOf(row) })
  return [effect, { kind: 'add', params: { section: ACTIONS, item: part('offensive_action', { name, offensive_action_type: 'ability', ability }), text: `Added ability ${name}`, from: refOf(row) } }]
}
export function addDamage(section, on, fields) {
  const item = damageItem(fields)
  return { kind: 'add', params: { section, item, text: `Added ${damageText(item)} to its ${on}` } }
}
export const typesFor = (edition) => ['bludgeoning', 'piercing', 'slashing', 'fire', 'cold', 'acid', 'electricity', 'sonic', 'poison', 'mental', 'bleed', 'force', ...(edition === 'legacy' ? ['negative', 'positive', 'evil', 'good'] : ['void', 'vitality', 'spirit'])]

// One part of a Strike's damage: more dice, or something it does as well, such as Grab.
export const damageItem = ({ formula, type, persistent }) => part('attack_damage', { formula, ...(type ? { damage_type: type } : {}), ...(persistent ? { persistent: true } : {}) })
export const effectItem = (name, link) => part('attack_damage', { effect: name, ...(link ? { links: [link] } : {}) })

// The GM's changes to one Strike that swapping its weapon would lose. The engine works the new Strike out from
// its attack bonus and first damage, so changes to those come through; the rest is the new weapon's. target is the Strike's.
export function lostBySwap(steps, target, { attack }) {
  const kept = [`${target}/attack/bonus/`, `${target}/attack/damage/@${attack.damage?.[0]?.lab_id}/formula`]
  return steps.filter(({ on, params: p }) => on && [p.target, p.section].some((t) => t?.startsWith(`${target}/attack/`) && !kept.some((k) => t.startsWith(k))))
}
