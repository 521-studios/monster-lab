// Armor and shields on a creature: what wearing one would change, as the engine works it
// out, and the steps that put one on, swap it or take it off.
import { apply } from './engine.js'
import { refOf } from './ids.js'
import { fittedWords } from './fittings.js'
import { part } from './items.js'
import { shown, valueAt } from './numbers.js'

export const GEAR = '/stat_block/gear'
const ACTIONS = '/stat_block/offense/offensive_actions'
const lower = (s) => s.toLowerCase()
const KINDS = { Armor: 'armor', Shields: 'shield' }
const linkOf = (entry) => entry.links?.find((l) => KINDS[l['game-obj']])
// 'armor', 'shield' or null, by the published entry that a gear entry links to.
export const slotOf = (entry) => KINDS[linkOf(entry)?.['game-obj']] ?? null
export const kindOf = (item) => KINDS[item['game-obj']] ?? null

// Some religious symbols and poisons link to a suit of armor by mistake (bd 2cez), so one
// name must hold the other as whole words. A printed one can be short ("studded leather"),
// spelled its own way ("half-plate", "chainmail"), and name its runes or a decoration.
const words = (s) => ` ${lower(s).replace(/-/g, ' ').replace('chainmail', 'chain mail').replace(/ armor\b/, '')} `
export const sameItem = (entry, item) => [entry.name, linkOf(entry)?.name].some((n) => n && (words(n).includes(words(item.name)) || words(item.name).includes(words(n))))

// The armor or shield a creature has: { entry: on its gear, link: to the published one }[].
export const wornBy = (creature) => (valueAt(creature, GEAR) || []).filter((e) => e.lab_id && slotOf(e)).map((entry) => ({ entry, slot: slotOf(entry), link: linkOf(entry) }))

// A weapon link's own name: some data has the runes in it too, as "+1 hatchet".
export const weaponOf = (link) => lower(link?.name || '').replace(/^\+\d+ (?:(?:(?:greater|major) )?striking )?/, '')

// The place of the Strike a creature makes with a weapon on its gear, or null: the longest
// name that the entry holds ("+1 hand crossbow"), or one that holds the weapon's own
// ("holy warhammer"). Either can be plural.
export function strikeWith(creature, entry) {
  const link = !slotOf(entry) && entry.links?.findLast((l) => l['game-obj'] === 'Weapons')
  if (!link) return null
  const one = (s) => words(s).replace(/s\b/g, '')
  const [gear, own] = [one(entry.name), one(weaponOf(link) || entry.name)]
  const fit = (weapon) => (gear.includes(weapon) ? weapon.length + 100 : weapon.includes(own) ? 1 : 0)
  const fits = (valueAt(creature, ACTIONS) || []).map(({ attack }) => (attack?.weapon ? fit(one(attack.weapon)) : 0))
  const best = Math.max(0, ...fits)
  return best ? `${ACTIONS}/${fits.indexOf(best)}` : null
}

// The line of the creature's gear that a Strike's weapon is, or null: a natural attack has none.
export function lineOf(creature, { attack } = {}) {
  const weapon = attack?.weapon && lower(attack.weapon)
  return (weapon && valueAt(creature, GEAR)?.find((e) => { const at = strikeWith(creature, e); return at && lower(valueAt(creature, at).attack.weapon) === weapon })) || null
}

// The other suits of armor among all, by lab id, as f makes them: { worn }, or {} if there's one suit. AC counts
// only one, so the engine asks for the rest when one goes. all is what wornBy finds, each with its row.
function others(all, { entry }, f) {
  const suits = all.filter((w) => w.slot === 'armor' && w.row?.item && w.entry.lab_id !== entry.lab_id)
  return suits.length ? { worn: Object.fromEntries(suits.map((w) => [w.entry.lab_id, f(w.row)])) } : {}
}
// row is a published one, as api/pfsrd2.js finds it. old, if it takes one's place, is
// { entry, row }. row has the runes and material to put on it, if any, as api/pfsrd2.js's fit gives them.
export const gearStep = (row, old, all = []) => ({
  kind: 'equip',
  params: { ...refOf(row), slot: kindOf(row.item), ...(row.runes?.length ? { runes: row.runes } : {}), ...(row.material ? { material: row.material } : {}), ...(old ? { replaces: old.entry.lab_id, replaced: refOf(old.row), was: old.entry.name, ...(kindOf(row.item) === 'armor' ? others(all, old, refOf) : {}) } : {}) },
})
export const takeOff = ({ entry, row }, all = []) => ({ target: `${GEAR}/@${entry.lab_id}`, ...refOf(row), name: entry.name, ...(kindOf(row.item) === 'armor' ? others(all, { entry }, refOf) : {}) })
export const plainItem = (name) => ({ kind: 'add', params: { section: GEAR, item: part('item', { name }) } })
const runed = (r) => [fittedWords(r), lower(r.name)].filter(Boolean).join(' ')
export const gearLabel = ({ was, replaced, ...r }) => (!was ? `Added ${runed(r)}` : replaced?.name === r.name ? `Changed ${was} to ${runed(r)}` : `Swapped ${was} for ${runed(r)}`)

// The equip and unequip steps of an app that keeps the gear, filled in: it may give only the item.
export const wornSteps = (steps) =>
  steps.map(({ params, ...s }, i) => {
    const slot = params.item && kindOf(params.item)
    return { id: `gear${i}`, on: true, v: 1, ...s, params: { ...(params.item ? { name: params.item.name } : {}), ...(slot ? { slot } : {}), ...params } }
  })

const list = (names) => new Intl.ListFormat('en-GB').format(names)
const RAISED = / with shield raised$/
const raised = (c) => valueAt(c, '/stat_block/defense/ac/modifiers')?.find((m) => RAISED.test(m.name))?.name
const block = (c) => (valueAt(c, '/stat_block/defense/reactive_abilities') || []).some((a) => lower(a.name) === 'shield block')

// What an app's gear does after the changes, in a sentence, or ''.
export function wornText(steps) {
  const [on, off] = ['equip', 'unequip'].map((kind) => steps.filter((s) => s.kind === kind).map((s) => lower(s.params.name || 'an item')))
  const say = (names, one, many, more = '') => (names.length ? [`${list(names)} ${names.length > 1 ? many : one}${more}`] : [])
  const after = ' after these changes'
  const text = [...say(on, 'goes on', 'go on', after), ...say(off, 'comes off', 'come off', on.length ? '' : after)].join('; ')
  return text && `${text[0].toUpperCase()}${text.slice(1)}.`
}

// Each resistance's number, by its name. One with words of its own ("except silver") is another, which no armor changes.
const resists = (c) => new Map((valueAt(c, '/stat_block/defense/hitpoints/0/resistances') || []).filter((r) => typeof r.value === 'number' && !r.modifiers?.length).map((r) => [lower(r.name), r.value]))

const strikes = (c) => (valueAt(c, ACTIONS) || []).flatMap(({ attack }) => attack?.weapon || [])

// What changes from one creature to another, in the order the stat block has it.
export function changes(a, b) {
  const moved = (path, name, sign, unit = '') => {
    const [was, now] = [valueAt(a, path), valueAt(b, path)]
    return was === now || typeof now !== 'number' ? [] : [{ name, was, now, text: `${name} ${shown(was, sign)} → ${shown(now, sign)}${unit}`, by: now - was, unit }]
  }
  // Those that move by the same amount go together: "Acrobatics and Stealth −2".
  const grouped = (all) => [...new Set(all.map((m) => m.by))].map((by) => [by, all.filter((m) => m.by === by)]).map(([by, ms]) => (ms.length === 1 ? ms[0].text : `${list(ms.map((m) => m.name))} ${shown(by, true)}${ms[0].unit}`))
  const each = (path, f) => (valueAt(b, path) || []).flatMap((x, i) => f(x, i))
  const ac = '/stat_block/defense/ac/value'
  const note = raised(b) !== raised(a) && raised(b)
  const now = valueAt(b, ac)
  const [had, has] = [resists(a), resists(b)]
  return [
    ...(raised(a) && !raised(b) ? [`AC ${now} (no longer ${raised(a)})`] : note ? [`AC ${now === valueAt(a, ac) ? '' : `${valueAt(a, ac)} → `}${now} (${note})`] : moved(ac, 'AC').map((m) => m.text)),
    ...grouped([['fort', 'Fortitude'], ['ref', 'Reflex'], ['will', 'Will']].flatMap(([k, name]) => moved(`/stat_block/defense/saves/${k}/value`, name, true))),
    ...[...had].filter(([type]) => !has.has(type)).map(([type, value]) => `loses its ${type} resistance ${value}`),
    ...[...has].filter(([type, value]) => had.get(type) !== value).map(([type, value]) => `${type} resistance ${had.has(type) ? `${had.get(type)} → ` : ''}${value}`),
    ...grouped(each('/stat_block/offense/speed/movement', ({ movement_type: t }, i) => moved(`/stat_block/offense/speed/movement/${i}/value`, !t || t === 'walk' ? 'Speed' : `${t} Speed`, false, ' feet'))),
    ...grouped(each('/stat_block/statistics/skills', ({ name }, i) => moved(`/stat_block/statistics/skills/${i}/value`, name, true))),
    ...strikes(a).filter((w) => !strikes(b).includes(w)).map((w) => `loses its ${w} Strike`), // a shield's boss or spikes
  ].concat(block(b) && !block(a) ? ['adds Shield Block'] : [])
}

// Of the armor or shields a creature has, the one that a new one takes the place of: what
// adds most to AC, so real armor before the explorer's clothing listed with it.
export const mainOf = (worn, slot) => worn.filter((w) => w.slot === slot).reduce((best, w) => (!best || bonusOf(w) > bonusOf(best) ? w : best), undefined)
const bonusOf = ({ row }) => row?.item?.stat_block?.defense?.ac_bonus?.bonus_value ?? 0

// What taking off { entry, row } would change.
export function previewOff(creature, worn, all = []) {
  const r = apply(creature, { id: 'preview', v: 1, kind: 'unequip', params: { ...takeOff(worn), item: worn.row.item, ...others(all, worn, (r) => r.item) } })
  return r.status === 'applied' ? changes(creature, r.creature).join(', ') || 'no numbers change' : ''
}

// What a published armor or shield, with any runes already in its item, would do to the creature: { text }, or { refused: why }.
export function previewGear(creature, row, old, all = []) {
  if (old && !row.runes && lower(old.entry.name) === lower(row.name)) return { refused: 'It has this already' }
  const { params } = gearStep(row, old)
  const r = apply(creature, { id: 'preview', v: 1, kind: 'equip', params: { ...params, item: row.item, ...(old ? { replaced: old.row.item, ...others(all, old, (r) => r.item) } : {}) } })
  if (r.status !== 'applied') return { refused: r.reason[0].toUpperCase() + r.reason.slice(1) }
  // "Hardness 5 → 8", or "Hardness 5" if it's new or the same.
  const had = (name) => old?.entry.modifiers?.map((m) => m.name).find((was) => was !== name && was.replace(/\d+$/, '') === name.replace(/\d+$/, ''))
  const stats = r.creature.stat_block.gear.find((g) => !g.lab_id || g.lab_id.startsWith('preview.'))?.modifiers?.map(({ name }) => (had(name) ? `${had(name)} → ${/\d+$/.exec(name)[0]}` : name)) || []
  const moved = changes(creature, r.creature)
  const last = moved.at(-1) === 'adds Shield Block' ? moved.splice(-1) : []
  return { text: [...moved, ...stats, ...last].join(', ') || 'no numbers change' }
}
