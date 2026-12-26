// Taking one part of a published creature, the donor, for another: a Strike, an ability, a
// sense. It's an ordinary add step, with the donor as its from, so the Lab API credits its book.
import { TABLES, diff, moveItem, untagItems } from './engine.js'
import { GEAR, lineOf } from './gear.js'
import { ACTIONS, strikeText } from './strikes.js'
import { TRAITS, itemText, removeParams, slotOf, traitItem } from './items.js'
import { LANGUAGES, SENSES, senseText } from './senses.js'
import { refOf } from './ids.js'
import { levelOf, shown, targetAt, valueAt } from './numbers.js'

const HP = '/stat_block/defense/hitpoints/0'
const ABILITIES = ['/stat_block/interaction_abilities', '/stat_block/defense/automatic_abilities', '/stat_block/defense/reactive_abilities']
const lower = (s) => (s || '').toLowerCase()
const list = (creature, path) => valueAt(creature, path) || []
const cut = (s, n = 140) => (s.length > n ? `${s.slice(0, n).replace(/\s+\S*$/, '')}…` : s)
const plain = (s) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_]{1,2}/g, '').replace(/\s+/g, ' ').trim()

const abilityText = (a) => cut(plain([a.trigger, a.effect, a.text].filter(Boolean).join(' ')))
const spellsText = (s) => [[s.saving_throw?.dc && `DC ${s.saving_throw.dc}`, s.spell_attack && `attack ${shown(s.spell_attack, true)}`].filter(Boolean).join(', '), cut((s.spell_list || []).flatMap((l) => l.spells.map((x) => x.name)).join(', '))].filter(Boolean).join('; ')

// The part an entry of a list holds: { what, name, about, inner }.
const HOLDS = {
  attack: (e) => ({ what: 'Strike', name: e.attack.weapon || e.attack.name, about: e.attack.bonus?.bonuses && e.attack.damage ? strikeText(e.attack) : e.attack.text || '', inner: e.attack }),
  spells: (e) => ({ what: 'spells', name: e.spells.name, about: spellsText(e.spells), inner: e.spells }),
  ability: (e) => ({ what: 'ability', name: e.ability.name, about: abilityText(e.ability), inner: e.ability }),
}

const LISTS = [
  ['Traits', TRAITS, 'trait'],
  ['Senses', SENSES, 'sense'],
  ['Languages', LANGUAGES, 'language'],
  ['Abilities', ABILITIES[0], 'ability'],
  ['Immunities', `${HP}/immunities`, 'immunity'],
  ['Resistances', `${HP}/resistances`, 'resistance'],
  ['Weaknesses', `${HP}/weaknesses`, 'weakness'],
  ['Defensive abilities', ABILITIES[1], 'ability'],
  ['Defensive abilities', ABILITIES[2], 'ability'],
  ['Speeds', '/stat_block/offense/speed/movement', 'Speed'],
]
// The kinds of part there are, in words for several: "no Strikes".
export const KINDS = { trait: 'traits', sense: 'senses', language: 'languages', ability: 'abilities', immunity: 'immunities', resistance: 'resistances', weakness: 'weaknesses', Speed: 'Speeds', Strike: 'Strikes', spells: 'spells' }
const words = (what, item) => (what === 'sense' ? senseText(item) : what === 'Speed' ? item.name : [item.name, item.value, item.modifiers?.length ? `(${item.modifiers.map((m) => m.name).join(', ')})` : undefined].filter((x) => x !== undefined).join(' '))
const VALUED = ['resistance', 'weakness'] // these move with the level, and are nothing but their value
// What two parts must share to be the same one at another strength.
const same = { Speed: (x) => x.movement_type || 'walk', Strike: (x) => `${x.attack_type} ${lower(x.weapon)}`, trait: (x) => slotOf(x) || lower(x.name) }
const keyOf = (what, item) => (same[what] || ((x) => lower(x.name)))(item)

const abilitiesOf = (creature) => [...ABILITIES.flatMap((p) => list(creature, p)), ...list(creature, ACTIONS).filter((a) => a.ability).map((a) => ({ ...a.ability, lab_id: a.lab_id }))]

// What the creature has under the same name: { lab_id, about, inner, same: it's no different }, or null.
function rival(creature, part) {
  const { what, inner, path } = part
  const all = what === 'ability' ? abilitiesOf(creature) : list(creature, path).map((x) => ({ ...(what === 'Strike' ? x.attack : what === 'spells' ? x.spells : x), lab_id: x.lab_id }))
  const old = all.find((x) => x.name && keyOf(what, x) === keyOf(what, inner))
  if (!old) return null
  const about = what === 'Strike' ? HOLDS.attack({ attack: old }).about : what === 'spells' ? spellsText(old) : what === 'ability' ? '' : words(what, old)
  return { lab_id: old.lab_id, about, inner: old, same: !['Strike', 'spells', 'ability', ...VALUED].includes(what) && lower(about) === lower(part.about || part.name) }
}

// Whether the creature already has just this: item is the part's entry, its numbers moved or not. A Strike's
// words leave out what else it does (knockdown), so the whole of it is compared.
export const hasSame = ({ what, has }, item) =>
  Boolean(has && (has.same || (VALUED.includes(what) && lower(words(what, item)) === lower(has.about)) || (['Strike', 'spells', 'ability'].includes(what) && !diff(untagItems(has.inner), untagItems(item[item.offensive_action_type] || item)).length)))

// The donor's parts in stat block order: [{ label, parts: [{ what, path: its list, name, about,
// item: the list's entry, inner: what that holds, has }] }]. A size takes the
// place of the creature's own. Rarity and alignment aren't offered.
export function partsOf(donor, creature) {
  const groups = new Map()
  const put = (label, part) => groups.set(label, [...(groups.get(label) || []), { ...part, has: rival(creature, part) }])
  for (const [label, path, what] of LISTS) {
    for (const item of list(donor, path)) {
      if (!item.name || (what === 'trait' && [...(traitItem(item).classes || []), ...(item.classes || [])].some((c) => ['alignment', 'uncommon', 'rare', 'unique'].includes(c)))) continue
      const text = what === 'ability' ? abilityText(item) : words(what, item)
      put(label, { what, path, name: what === 'ability' ? item.name : text, about: what === 'ability' ? text : '', item, inner: item })
    }
  }
  for (const item of list(donor, ACTIONS)) {
    const held = HOLDS[item.offensive_action_type]
    if (held && item[item.offensive_action_type]) put({ attack: 'Strikes', spells: 'Spells', ability: 'Offensive abilities' }[item.offensive_action_type], { path: ACTIONS, item, ...held(item) })
  }
  return [...groups].map(([label, parts]) => ({ label, parts }))
}

// Whether a damage formula adds over 2 more than the level's High Strike does (GM Core's table). Weapons keep their
// dice, so a weak one moved far can end at 2d6+26, and no book prints that.
// ponytail: measured on every published Strike, it marks nearly all that end 6 over any printed one when moved up 9
// levels, about half moved up 5, and under 2% of ordinary ones; fewer after small moves.
const flatOf = (formula) => Number(/^\d+d\d+\+(\d+)$/.exec(formula)?.[1] ?? 0)
const tooHigh = (formula, level) => {
  const { columns, formulas } = TABLES.strike_damage
  return flatOf(formula) > flatOf(formulas[level + 1]?.[columns.indexOf('high')]) + 2
}
const DURATION = /\d (?:rounds?|minutes?|hours?|days?|weeks?|months?|years?)$/ // it doesn't go by level
const NAMES = [[/bonuses\/\d$/, 'attack', true], [/spell_attack$/, 'attack', true], [/\/dc$/, 'DC'], [/formula$/, 'damage']]
// A part with its numbers moved from the donor's level to the creature's:
// { item, about, moved: ["attack +9 → +20"], left: ["2d6 poison in its text"],
// high: "2d6+26 damage", or null }.
export function movePart({ what, path, item, about }, from, to) {
  const r = ['Strike', 'spells', 'ability', ...VALUED].includes(what) ? moveItem(path, item, from, to) : { item, moved: [], left: [] }
  const unmoved = r.left.filter((l) => !/\/traits\/\d+\/(?!value$)/.test(l.path)) // a trait's own rules aren't the creature's numbers
  const nameOf = (at) => (VALUED.includes(what) ? [null, item.name] : NAMES.find(([re]) => re.test(at)))
  const later = ({ path: at }) => !/bonuses\/[1-9]/.test(at) // the later attacks follow the first
  const moved = r.moved.filter(later).flatMap(({ path: at, from: was, to: now }) => {
    const [, label, sign] = nameOf(at) || []
    return label ? [`${label} ${shown(was, sign)} → ${shown(now, sign)}`] : []
  })
  const said = unmoved.map((l) => l.text).filter((t) => !DURATION.test(t))
  const left = unmoved.filter(later).filter(({ path: at, text }) => !DURATION.test(text) && !(/formula$/.test(at) && said.some((t) => t.startsWith(`${text} `)))).map(({ path: at, text }) => {
    const [, label, sign] = nameOf(at) || []
    return !label ? `${text} in its text` : label === 'damage' ? `${text} ${valueAt(r.item, at.replace(/formula$/, 'damage_type')) || 'damage'}` : `${label} ${shown(Number(text), sign)}`
  })
  const high = what === 'Strike' && r.moved.find((m) => /formula$/.test(m.path) && tooHigh(m.to, to))
  const held = HOLDS[item.offensive_action_type]
  return { item: r.item, about: held ? held(r.item).about : what === 'ability' ? abilityText(r.item) : VALUED.includes(what) && r.moved.length ? words(what, r.item) : about, moved: [...new Set(moved)], left: [...new Set(left)], high: high ? `${high.to} damage` : null }
}

// The step that borrows part. donor is { entry_id, game_id, version, name }. item is the part's entry
// with its numbers moved. check: the ones left as printed or that came out high, in words.
export function borrowStep(creature, donor, part, item = part.item, check = []) {
  const { what, path, has, name, inner } = part
  const put = what === 'trait' ? traitItem({ name: item.name, entry_id: item['entry-id'], game_id: item['game-id'], aonid: item.aonid, edition: item.edition }) : item
  const said = what === 'trait' && slotOf(item) ? `size ${name}` : ['Strike', 'spells', 'ability', 'sense', 'language'].includes(what) ? name : what === 'Speed' ? itemText(what, inner) : `${what} ${VALUED.includes(what) ? words(what, item) : name}`
  return {
    kind: 'add',
    params: {
      section: targetAt(creature, path),
      item: put,
      text: `Borrowed ${said} from ${donor.name}`,
      from: refOf(donor),
      ...(has ? { replaces: has.lab_id } : {}),
      ...(check.length ? { check } : {}),
    },
  }
}

const STRIKING = /\b(?:(greater|major) )?striking ?/i
const POTENCY = /^\+\d+ /
const diceOn = (line) => (STRIKING.test(line.name) ? { greater: 3, major: 4 }[STRIKING.exec(line.name)[1]?.toLowerCase()] ?? 2 : 1)

// A weapon's line with the striking rune for a Strike of so many dice: "+3 greater striking spiked chain"
// is "+3 striking spiked chain" for two. For one it has none, and no potency rune either, unless it has
// other runes, which need that one and may be in the Strike's damage: "longsword", "+1 flaming glaive".
function lineFor(dice, line, weapon) {
  const all = line.links.filter((l) => l['game-obj'] === 'Weapons')
  const link = all.find((l) => lower(weapon).includes(lower(l.name))) || all.at(-1)
  const own = (link.name || line.name).replace(STRIKING, '').replace(POTENCY, '')
  const fit = (s) => s.replace(STRIKING, ['', '', 'striking ', 'greater striking '][dice])
  const name = fit(line.name)
  const bare = lower(name.replace(POTENCY, '')) === lower(own)
  return { ...line, name: bare ? own : name, links: line.links.flatMap((l) => {
    if (l === link) return [{ ...l, alt: own, name: own }]
    if (bare || (dice < 2 && STRIKING.test(l.name))) return []
    return [STRIKING.test(l.name) ? { ...l, name: fit(l.name).trim(), alt: fit(l.alt || l.name).trim() } : l] // all the striking runes are one published entry
  }) }
}

// The line of the donor's items that a Strike's weapon is, for the creature's own: { of: the line,
// line: what to add, with the rune for so many dice if that's given, text: that in words, old: the line of the
// Strike it replaces, if it has one, has: the creature has line already }. null for a natural attack.
// entry is the donor as published. Ammunition is part of its weapon's line.
function weaponLine(creature, entry, { what, item, has }, dice) {
  const of = what === 'Strike' && lineOf(entry, item)
  if (!of) return null
  const line = dice ? lineFor(dice, of, item.attack.weapon) : of
  return { of, line, text: words('item', line), old: has && lineOf(creature, { attack: has.inner }), has: list(creature, GEAR).some((g) => lower(g.name) === lower(line.name)) }
}
// How many dice the line's runes give and how many the Strike rolls, if that's fewer: { runes, rolls }, or
// null. No book prints that. More is common: big creatures hit harder.
export function fewerDice(line, item) {
  const [runes, rolls] = [diceOn(line), Number(/^(\d+)d/.exec(item.attack.damage?.[0]?.formula)?.[1] ?? NaN)]
  return rolls < runes ? { runes, rolls } : null
}
// The Strike's entry, item, with the weapon as weaponLine gives it: it isn't magical if that has no runes left.
export function strikeWithLine(item, { of, line }) {
  if (line === of || /\+\d/.test(line.name) || !item.attack.traits) return item
  return { ...item, attack: { ...item.attack, traits: item.attack.traits.filter((t) => lower(t.name) !== 'magical') } }
}

// Whether a line of the donor's items names the Strike's weapon, linked or not ("cold iron silver flame whip"). A
// giant's rocks, in a sack, are its own.
const bare = (s) => ` ${lower(s).replace(/[^a-z]+/g, ' ').trim()} `
const named = (entry, { attack }) => Boolean(attack?.weapon) && (entry.stat_block.gear || []).some(({ name }) => {
  const line = bare(name)
  return !/ (sack|pouch|satchel) with /.test(line) && [line, line.replace(/s(?= )/g, '')].some((l) => l.includes(bare(attack.weapon)))
})

// The picks for what makes the donor what it is: every part but its weapons, spells and walking Speed. The
// creature stays what it was in all it does, so its own Strikes and abilities of the same name stay too.
export function whole(creature, entry) {
  const does = ({ what, inner, item, has }) => what === 'spells' || (what === 'Speed' && keyOf(what, inner) === 'walk') || (what === 'Strike' && (lineOf(entry, item) || named(entry, item))) || (['Strike', 'ability'].includes(what) && has)
  const parts = partsOf(entry, creature).flatMap((g) => g.parts)
  return wantedOf(creature, entry, parts.flatMap((p, n) => (does(p) ? [] : [{ n }]))).map(({ n }) => ({ n }))
}

// The creature's traits that a borrowed one can take the place of. Nothing in the data says which are
// ancestries, so that an elf isn't human any more is for the GM to say.
export const swappable = (creature) => list(creature, TRAITS).filter((t) => t.lab_id && !slotOf(t) && !t.classes?.includes('alignment'))

// The picks that the creature hasn't already, each with its part, move and the item to add.
function wantedOf(creature, entry, picks) {
  const parts = partsOf(entry, creature).flatMap((g) => g.parts)
  return picks.map(({ n, printed, dice, over }) => {
    const part = parts[n]
    const old = part.what === 'trait' && !part.has && swappable(creature).find((t) => t.lab_id === over)
    const move = movePart(part, levelOf(entry), levelOf(creature))
    return { n, part, printed, dice, old, move, item: printed ? part.item : move.item }
  }).filter(({ part, item }) => !hasSame(part, item))
}
// What the wanted ones do to the items: a Map from the donor's line to its weaponLine. A weapon can have
// two Strikes, of which only one replaces one here. If both ask for a rune that fits, the lower one goes.
function linesOf(creature, entry, wanted) {
  const lines = new Map()
  for (const { part, dice } of wanted.toSorted((a, b) => (b.dice ?? 9) - (a.dice ?? 9))) {
    const weapon = weaponLine(creature, entry, part, dice)
    if (weapon) lines.set(weapon.of, { ...weapon, old: lines.get(weapon.of)?.old || weapon.old })
  }
  return lines
}
// The line that the picks bring for the weapon of entry's nth part, as weaponLine has it, or undefined.
export function lineIn(creature, entry, picks, n) {
  const { what, item } = partsOf(entry, creature).flatMap((g) => g.parts)[n]
  return what === 'Strike' ? linesOf(creature, entry, wantedOf(creature, entry, picks)).get(lineOf(entry, item)) : undefined
}

// The steps that borrow several of entry's parts as one change. picks: [{ n: which of its parts,
// printed: as printed, not moved to the creature's level, dice: list its weapon with the rune for so many,
// over: the lab id of the creature's trait that this one takes the place of }]. They're worked out afresh for the creature as it is now. Leaves out what it already has. Two that would replace the same thing
// both come, and it goes once. A weapon's line comes just before its Strike.
export function borrowSteps(creature, donor, entry, picks) {
  const gone = new Set() // by kind too: an id is only one of a kind in its list, as with the trait fire and the immunity fire
  const wanted = wantedOf(creature, entry, picks)
  const lines = linesOf(creature, entry, wanted)
  return wanted.flatMap(({ part, printed, old, move, item }) => {
    const weapon = lines.get(part.what === 'Strike' && lineOf(entry, part.item))
    const step = borrowStep(creature, donor, part, weapon ? strikeWithLine(item, weapon) : item, printed ? [] : [...move.left, move.high].filter(Boolean))
    const { replaces, ...params } = step.params
    const id = replaces && `${part.what} ${replaces}`
    const own = gone.has(id) ? { ...step, params } : step
    if (id) gone.add(id)
    if (old && !gone.has(old)) {
      gone.add(old) // removed by a step of its own, as the engine's add leaves its name on the stat block
      return [{ kind: 'remove', params: removeParams({ target: `${params.section}/@${old.lab_id}`, what: 'trait', item: old }) }, { ...own, params: { ...own.params, text: `${own.params.text} in place of ${old.name}` } }]
    }
    if (!weapon || weapon.has || weapon.done) return [own]
    weapon.done = true
    const had = !gone.has(weapon.old) && weapon.old
    gone.add(weapon.old)
    return [borrowStep(creature, donor, { what: 'item', path: GEAR, name: weapon.text, item: weapon.line, has: had }), own]
  })
}

// Whether step borrowed a part whose numbers are still to be looked at. A later change to the part settles it.
export const toCheck = (steps, step) =>
  Boolean(step?.on && Array.isArray(step.params.check)) && !steps.slice(steps.indexOf(step) + 1).some((s) => s.on && (s.params.target ?? s.params.section)?.includes(`/@${step.id}.`))
// The step that borrowed the item at target, if so.
export const uncheckedAt = (steps, target) => steps.find((s) => toCheck(steps, s) && target.split('/@').at(-1).startsWith(`${s.id}.`)) || null
