// Spells on a creature: how a stat block stores them, how often each is cast, and the steps
// that add an entry or a spell, or change one. The engine puts a new spell in its place.
import { apply } from './engine.js'
import { nth } from './choices.js'
import { part, valueAt } from './numbers.js'

const ACTIONS = '/stat_block/offense/offensive_actions'
const lower = (s) => s.toLowerCase()
const capital = (s) => s[0].toUpperCase() + s.slice(1)
export const TRADITIONS = ['arcane', 'divine', 'occult', 'primal']
export const KINDS = { innate: 'Innate Spells', prepared: 'Prepared Spells', spontaneous: 'Spontaneous Spells', focus: 'Focus Spells', ritual: 'Rituals' }

const entries = (creature) => (valueAt(creature, ACTIONS) || []).flatMap((a) => (a.spells ? [a.spells] : []))
// What kind an entry is. A plain "Spells", as a road map gives, is treated as innate, which can hold any.
export function kindOf({ name = '', spell_type: type = name, focus_points: points }) {
  const is = (re) => re.test(type) || re.test(name)
  if (is(/ritual/i)) return 'ritual'
  if (is(/spontaneous|known/i)) return 'spontaneous'
  if (is(/prepared/i)) return 'prepared'
  if (is(/innate/i)) return 'innate'
  return points || is(/focus|domain|composition|bloodline|devotion|order|school|hex|\bki\b|revelation|conflux|warden/i) ? 'focus' : 'innate'
}
export const traditionOf = ({ name = '', spell_tradition: t }) => TRADITIONS.find((x) => lower(t || '') === x || lower(name).startsWith(`${x} `))

// How often a spell is cast, from what follows its name: "at will; self only" is at will
// with a note. Slots are its rank's, so they count as a note here.
const OFTEN = /(?:^|[;,]\s*)(at will(?=\W|$)|[×x]?(\d+)(?=$|[;,]))/
const SLOTS = /(?:^|[;,]\s*)(\d+) slots?(?=$|[;,])/
const without = ({ count_text: t = '' }, re) => t.replace(re, '').replace(/^[;,]?\s*/, '')
// '1', '2'… or 'at will'.
export function oftenOf(spell) {
  const [, text, times] = OFTEN.exec(spell.count_text) || []
  return times || text || String((spell.count_text ? 0 : spell.count) || 1)
}
const oftenText = (often) => (often === 'at will' ? often : often === '1' ? '' : `×${often}`)
const says = (often) => oftenText(often) || 'once'
function withOften({ count, count_text, lab_id, ...spell }, often) {
  const text = [oftenText(often), without({ count_text }, OFTEN)].filter(Boolean).join('; ')
  return { ...spell, ...(text ? { count_text: text } : { count: 1 }) }
}
// The choices for a kind of entry, or none where the book doesn't say how often. now is
// what a spell has, which may be more than the usual.
export function oftenChoices(kind, now = '1') {
  const usual = kind === 'innate' ? ['1', '2', '3', 'at will'] : kind === 'prepared' ? ['1', '2', '3', '4', '5'] : []
  return usual.length && !usual.includes(now) ? [...usual, now] : usual
}
export const oftenName = (often) => (often === 'constant' ? often : says(often))

const rankName = ({ level, level_text: text, cantrips, constant }) => `${cantrips ? 'cantrip, ' : constant ? 'constant, ' : ''}${level ? nth(level) : text || 'no rank'}`

// { entry, target, list, spell, kind, rank: in words } for a spell at a path on a tagged creature.
const PATH = new RegExp(`^(${ACTIONS}/\\d+)/spells/spell_list/(\\d+)/spells/\\d+$`)
export function spellAt(creature, path) {
  const [, action, j] = PATH.exec(path) || []
  const entry = action && valueAt(creature, `${action}/spells`)
  const list = entry?.spell_list?.[j]
  const spell = list && valueAt(creature, path)
  if (!spell) return null
  return { entry, list, spell, kind: kindOf(entry), rank: rankName(list), section: `${ACTIONS}/@${valueAt(creature, action).lab_id}/spells/spell_list` }
}
export const entryAt = (creature, section) => valueAt(creature, section.replace(/\/spell_list$/, ''))

// The step that changes how often a spell is cast, or null if that's as it was. A constant
// spell is in a list of its own, so becoming one, or no longer being one, moves it.
export function changeOften(target, { list, spell, section }, often) {
  const was = list.constant ? 'constant' : oftenOf(spell)
  if (often === was) return null
  const text = `${capital(spell.name)} ${oftenName(was)} → ${oftenName(often)}`
  if (often !== 'constant' && was !== 'constant') {
    const now = withOften(spell, often)
    // Only the words after the name, so that a change made before this one can still be undone. A bare count would show again.
    return { kind: 'set', params: !now.count_text && spell.count > 1 ? { target, text, value: now } : { target: `${target}/count_text`, text, value: now.count_text || '' } }
  }
  const rank = { level: list.level, constant: often === 'constant' }
  const moved = { ...spell, count_text: without(spell, SLOTS) } // the slots are its old rank's
  return { kind: 'add', params: { section, text, replaces: spell.lab_id, item: rankItem(rank, withOften(moved, often === 'constant' ? '1' : often)) } }
}

function rankItem({ level, cantrips, constant }, spell) {
  const own = cantrips || constant
  return part('spell_list', { level, level_text: own ? `(${nth(level)})` : nth(level), ...(cantrips ? { cantrips } : {}), ...(constant ? { constant } : {}), spells: [spell] })
}

// Half the creature's level, rounded up: what cantrips and focus spells are heightened to.
const halfLevel = (creature) => Math.min(10, Math.max(1, Math.ceil((valueAt(creature, '/stat_block/creature_type/level') || 1) / 2)))
// The rank a spell in an entry takes without asking, or null where the GM chooses it.
export function fixedRank(creature, entry, { cantrip }) {
  const focus = kindOf(entry) === 'focus'
  if (!cantrip && !focus) return null
  const lists = entry.spell_list || []
  return lists.find((l) => (cantrip ? l.cantrips : !l.cantrips && !l.constant) && l.level)?.level ?? halfLevel(creature)
}

// found is a published spell, as api/pfsrd2.js finds it, or { name } as typed.
export function addSpell(section, entry, { name, aonid, cantrip }, { level, often = '1' }) {
  const own = lower(name)
  const links = aonid ? [{ alt: own, aonid, 'game-obj': 'Spells', name: own, type: 'link' }] : []
  const constant = often === 'constant'
  const item = rankItem({ level, cantrips: cantrip, constant }, withOften(part('spell', { name: own, links }), constant ? '1' : often))
  return { kind: 'add', params: { section, text: `Added ${own} (${rankName(item)}${constant || often === '1' ? '' : `, ${says(often)}`}) to ${entry.name}`, item } }
}
// Where an entry has a spell already: "5th and 3rd", or ''.
export const ranksWith = (entry, name) => (entry.spell_list || []).filter((l) => l.spells.some((s) => lower(s.name) === lower(name))).map(rankName).join(' and ')

// "5th · arcane, primal", with "not divine" when the entry's tradition isn't one of them.
// A focus spell has no tradition of its own.
export function spellNote({ level, cantrip, focus, traditions = [] }, entry) {
  const own = traditionOf(entry)
  const rank = cantrip ? 'cantrip' : `${focus ? 'focus, ' : ''}${nth(level)}`
  return [rank, traditions.join(', '), own && traditions.length && !traditions.includes(own) && `not ${own}`].filter(Boolean).join(' · ')
}

// The ranks of an entry that can have slots: [{ level, name, slots: a number or null, target, last }].
export function slotsOf(section, entry) {
  return (entry.spell_list || [])
    .filter((l) => !l.cantrips && !l.constant && l.spells.length)
    .map((l) => {
      const last = l.spells.findLast((s) => SLOTS.test(s.count_text)) || l.spells.at(-1)
      const slots = SLOTS.exec(last.count_text)?.[1]
      return { name: rankName(l), slots: slots ? +slots : null, target: `${section}/@${l.lab_id}/spells/@${last.lab_id}`, last }
    })
}
// The step that gives a rank its slots, a number or null for none.
export function changeSlots({ name, slots: was, target, last }, slots) {
  const text = (n) => (n === null ? 'none' : String(n))
  const now = [without(last, SLOTS), slots !== null && `${slots} slot${slots === 1 ? '' : 's'}`].filter(Boolean).join('; ')
  return { kind: 'set', params: { target: `${target}/count_text`, text: `${name} slots ${text(was)} → ${text(slots)}`, value: now } }
}
export const changeFocus = (section, entry, points) => ({
  kind: 'set',
  params: { target: section.replace(/spell_list$/, 'focus_points'), text: `Focus Points ${entry.focus_points ?? 'none'} → ${points}`, value: points },
})

// The DC and attack a new entry starts with: the ones the creature casts with already, or the
// book's for its level, as the spellcaster road map has them. { dc, attack }, '' if there are none.
export function startNumbers(creature) {
  const all = entries(creature)
  const best = (f) => Math.max(...all.map(f).filter(Number.isInteger))
  const own = { dc: best((s) => s.saving_throw?.dc), attack: best((s) => s.spell_attack || undefined) }
  const level = valueAt(creature, '/stat_block/creature_type/level')
  const r = apply(null, { id: 'preview', v: 1, kind: 'roadmap', params: { road_map: 'spellcaster', level } })
  const book = (r.creature && entries(r.creature)[0]) || {}
  // One without the other is the book's way for a creature whose spells need no attack.
  const tradition = all.map(traditionOf).find(Boolean) || 'arcane'
  return { tradition, dc: Number.isFinite(own.dc) ? own.dc : book.saving_throw?.dc ?? '', attack: Number.isFinite(own.attack) ? own.attack : Number.isFinite(own.dc) ? '' : book.spell_attack ?? '' }
}

// The step for a new entry. dc and attack are numbers, or null for none; points are for a focus entry.
export function addEntry({ tradition, kind, dc, attack, points }) {
  const name = `${capital(tradition)} ${KINDS[kind]}`
  const spells = part('spells', {
    name, spell_tradition: capital(tradition), spell_type: KINDS[kind],
    ...(dc === null ? {} : { saving_throw: part('save_dc', { dc, text: `DC ${dc}` }) }),
    ...(attack === null || kind === 'ritual' ? {} : { spell_attack: attack }),
    ...(kind === 'focus' ? { focus_points: points } : {}),
    spell_list: [],
  })
  const text = [`Added ${name}`, dc !== null && `DC ${dc}`].filter(Boolean).join(', ')
  return { kind: 'add', params: { section: ACTIONS, text, item: part('offensive_action', { name, offensive_action_type: 'spells', spells }) } }
}
