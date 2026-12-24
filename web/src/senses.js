// Special senses, languages and telepathy: what each is stored as, how it reads, and the
// steps that add or change one.
import { part } from './items.js'
import { valueAt } from './numbers.js'

export const SENSES = '/stat_block/senses/special_senses'
export const LANGUAGES = '/stat_block/statistics/languages/languages'
export const TELEPATHY = '/stat_block/statistics/languages/communication_abilities'
export const PRECISION = ['precise', 'imprecise', 'vague']
const lower = (s) => s.toLowerCase()
const same = (a, b) => lower(a) === lower(b)
const has = (creature, list, name) => (valueAt(creature, list) || []).some((x) => same(x.name, name))

// The senses most published creatures have, each with the range and precision it starts with.
const COMMON = { darkvision: [], 'low-light vision': [], scent: [30, 'imprecise'], tremorsense: [60, 'imprecise'], 'greater darkvision': [], lifesense: [30], wavesense: [60, 'imprecise'], echolocation: [], truesight: [] }
export const startOf = (name) => { const [range = '', precision = ''] = COMMON[lower(name)] || []; return { range: String(range), precision } }
const starts = (text) => (name) => lower(name).startsWith(lower(text)) || lower(name).includes(` ${lower(text)}`)
export const sensesFor = (creature, text) => Object.keys(COMMON).filter((n) => !has(creature, SENSES, n)).filter(starts(text))

// Darkvision is what low-light vision becomes, so picking one offers to replace the other.
const VISION = ['low-light vision', 'darkvision', 'greater darkvision']
export const visionInstead = (creature, name) => (VISION.includes(lower(name)) && (valueAt(creature, SENSES) || []).find((s) => VISION.includes(lower(s.name)) && !same(s.name, name))) || null

const feet = (n) => part('range', { range: n, text: `${n} feet`, unit: 'feet' })
const precisionOf = (item) => item.modifiers?.find((m) => PRECISION.includes(lower(m.name)))
export const fieldsOf = (item) => ({ range: item.range?.range === undefined ? '' : String(item.range.range), precision: precisionOf(item)?.name.toLowerCase() || '' })

// item with another range (a number or null) and precision ('' for none); the rest stays.
function withFields({ lab_id, range: _, modifiers = [], ...item }, { range, precision }) {
  const was = precisionOf({ modifiers })
  const now = was && same(was.name, precision) ? was : precision && part('modifier', { name: precision })
  const mods = [...(now ? [now] : []), ...modifiers.filter((m) => m !== was)]
  return { ...item, ...(mods.length ? { modifiers: mods } : {}), ...(range === null ? {} : { range: feet(range) }) }
}
const sense = (name, fields) => withFields(part('ability', { name, ability_type: 'special_sense' }), fields)
export const telepathy = (range) => withFields(part('ability', { name: 'telepathy', ability_type: 'communication' }), { range, precision: '' })

// As the book writes it: "scent (imprecise) 30 feet".
export const senseText = ({ name, modifiers, range }) => [name, modifiers?.length && `(${modifiers.map((m) => m.name).join(', ')})`, range?.text].filter(Boolean).join(' ')

export const addSense = (name, fields, old) =>
  old
    ? { kind: 'set', params: { target: `${SENSES}/@${old.lab_id}`, text: `Swapped ${old.name} for ${senseText(sense(name, fields))}`, value: sense(name, fields) } }
    : { kind: 'add', params: { section: SENSES, item: sense(name, fields) } }

// The step that changes a sense's or telepathy's range and precision, or null if they're as they were.
export function changeSense(target, item, fields) {
  const was = fieldsOf(item)
  const now = { range: fields.range === null ? '' : String(fields.range), precision: fields.precision }
  const moved = [
    was.precision !== now.precision && `${was.precision || 'no precision'} → ${now.precision || 'no precision'}`,
    was.range !== now.range && (was.range && now.range ? `${was.range} → ${now.range} feet` : `${was.range ? `${was.range} feet` : 'no range'} → ${now.range ? `${now.range} feet` : 'no range'}`),
  ].filter(Boolean)
  if (!moved.length) return null
  return { kind: 'set', params: { target, text: `${item.name[0].toUpperCase()}${item.name.slice(1)} ${moved.join(', ')}`, value: withFields(item, fields) } }
}

// Languages have no entries in the published rules, only names on creatures. These are the
// ones that at least four creatures of the edition have, most common first.
const SHARED = ['Draconic', 'Aklo', 'Necril', 'Jotun', 'Elven', 'Dwarven', 'Goblin', 'Gnomish', 'Halfling', 'Orcish', 'Shadowtongue', 'Daemonic', 'Requian', 'Utopian', 'Protean', 'Arboreal', 'Tien', 'Erutaki', 'Skald', 'Mwangi', 'Osiriani', 'Hallit', 'Caligni', 'Boggard', 'Iruxi', 'Tengu', 'Cyclops', 'Amurrun', 'Ysoki', 'Alghollthu']
const NAMES = {
  remastered: ['Common', 'Fey', 'Empyrean', 'Diabolic', 'Chthonian', 'Sakvroth', ...SHARED, 'Thalassic', 'Petran', 'Pyric', 'Sussuran', 'Talican', 'Muan', 'Wildsong', 'Azlanti', 'Kholo'],
  legacy: ['Common', 'Sylvan', 'Celestial', 'Infernal', 'Abyssal', 'Undercommon', ...SHARED, 'Aquan', 'Terran', 'Ignan', 'Auran', 'Druidic', 'Varisian', 'Kelish', 'Gnoll', 'Thassilonian', 'Vudrani', 'Anadi', 'Akitonian', 'Sphinx', 'Nagaji'],
}
export const knows = (creature, name) => has(creature, LANGUAGES, name) || has(creature, TELEPATHY, name)
export const languagesFor = (creature, edition, text) => [...NAMES[edition], 'telepathy'].filter((n) => !knows(creature, n)).filter(starts(text)).slice(0, 12)
// A name as typed, in the book's capitals if it's one of the edition's.
export const spelled = (edition, name) => NAMES[edition].find((n) => same(n, name)) || name
export const addLanguage = (name) => ({ kind: 'add', params: { section: LANGUAGES, item: part('language', { name }) } })
export const addTelepathy = (range) => ({ kind: 'add', params: { section: TELEPATHY, item: telepathy(range) } })
