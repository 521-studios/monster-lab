// The deity a family lets the GM name (521-architect monster-lab.md section 1, "A choice can take a deity"). An option
// with choose_deity takes one. The engine reads the deity, and lists what print leaves open in the choice's questions:
// { id, description, count, optional?, open?, options }. The answer is { id, option_indices, record: ref, answers? }.
// Nothing here reads a deity's own fields.
import { refOf, sameEntry } from './ids.js'

export const bareName = (name = '') => name.replace(/\s*\(.*\)$/, '')
export const capital = (s) => s[0].toUpperCase() + s.slice(1)

export const deityAt = (selection) => (selection.options || []).findIndex((o) => o.choose_deity)
const answerOf = (params, id) => params.selections?.find((a) => a.id === id)
export const recordIn = (params, id) => answerOf(params, id)?.record
// The deity a step names, for its label.
export const deityOf = (params) => params.selections?.find((a) => a.record?.name)?.record

// The deities to choose from, of the rows /search gives for an edition.
export const rowsOf = (results, except = []) =>
  results.filter((r) => !except.includes(r.entry_id)).map(({ entry_id, game_id, name, edition, source, attrs, current_schema_version: version }) => ({ entry_id, game_id, version, name, edition, source, category: attrs?.category }))

// Those that match what's typed: names that start with it, then names with a word that does, then the rest.
const plain = (s) => s.toLowerCase().replaceAll('’', "'")
export function matching(rows, text) {
  const q = plain(text.trim())
  const near = ({ name, category = '' }) => {
    const n = plain(name)
    return n.startsWith(q) ? 0 : [...' ("-'].some((c) => n.includes(c + q)) ? 1 : n.includes(q) || plain(category).includes(q) ? 2 : 3
  }
  return rows.map((r) => [near(r), r]).filter(([n]) => n < 3).sort(([a, x], [b, y]) => a - b || x.name.localeCompare(y.name)).map(([, r]) => r)
}

const put = (params, answer) => ({ ...params, selections: [...(params.selections || []).filter((a) => a.id !== answer.id), answer] })

// params with row as the deity of a choice. What was answered for another stays: the engine leaves out what this one doesn't
// offer. edition: only kept when it isn't the page's.
export function withDeity(params, { id, selection }, row) {
  const at = deityAt(selection)
  const { answers } = answerOf(params, id) || {}
  return put(params, { id, option_indices: [at], record: { ...refOf(row), ...(row.edition === selection.options[at].choose_deity.from?.edition ? {} : { edition: row.edition }) }, ...(answers ? { answers } : {}) })
}

const isRef = (o) => Boolean(o.entry_id || o.game_id)
const same = (o, a) => (isRef(o) ? typeof a === 'object' && sameEntry(o, a) : o.id === a)
// The options of a question that are picked.
export function chosen(params, id, { id: key, options }) {
  const all = [answerOf(params, id)?.answers?.[key] ?? []].flat()
  return options.filter((o) => all.some((a) => same(o, a)))
}
export const manyOf = (q) => q.count > 1 || Boolean(q.optional) // tick boxes, which can be unticked

// params with one more option of a question picked, or unpicked if it was.
export function withAnswer(params, id, q, o) {
  const now = chosen(params, id, q)
  const off = now.includes(o)
  if (off && !manyOf(q)) return params
  if (!off && q.count > 1 && now.length >= q.count) return params
  const next = off ? now.filter((x) => x !== o) : q.count > 1 ? [...now, o] : [o]
  const { answers: { [q.id]: was, ...rest } = {}, ...answer } = answerOf(params, id)
  const answers = next.length ? { ...rest, [q.id]: isRef(o) ? next.map(refOf) : next[0].id } : rest
  return put(params, { ...answer, ...(Object.keys(answers).length ? { answers } : {}) })
}

const HEADINGS = { domains: 'Domains', font: 'Divine font', weapon: 'Favored weapon', sanctification: 'Holy or unholy', cantrip: 'Cantrip' }
export const headingOf = (q) => (HEADINGS[q.id] ? `${HEADINGS[q.id]}${q.count > 1 ? `: choose ${q.count}` : ''}${q.optional ? ' (optional)' : ''}` : q.description)
// The engine's own words, where they have the deity's note: "The deity allows holy or unholy (…)."
export const noteOf = (q) => (HEADINGS[q.id] && q.description.includes('(') ? q.description : null)

export const droppedText = ({ id, answer }, name, questions = []) =>
  `${name} doesn't offer ${capital(answer.name ?? String(answer))}${questions.some((q) => q.id === id) ? '. Choose again.' : ', so it was left out.'}`

// What a deity has nothing for, by the engine's names of the parts: a sentence each for what the creature goes without, and
// for an alignment, which stays the creature's own.
const LACKS = { domains: 'domains', font: 'divine font', weapon: 'favored weapon' }
export function missingText(missing = [], name) {
  const none = Object.keys(LACKS).filter((k) => missing.includes(k)).map((k) => LACKS[k])
  return [
    none.length && `${name} has no ${new Intl.ListFormat('en-GB', { type: 'disjunction' }).format(none)}, so the creature gets none.`,
    missing.includes('alignment') && `${name} has no alignment in these rules, so the creature keeps its own.`,
  ].filter(Boolean)
}

// The deity that decides a choice in the GM's place, { record, choice, part }: another choice's, whose option takes over
// this one with that part of the deity.
export function decidedBy(params, list, c) {
  for (const x of list) {
    const record = recordIn(params, x.id)
    const parts = record && x.selection.options?.[deityAt(x.selection)]?.choose_deity.parts
    const part = Object.keys(parts ?? {}).find((k) => parts[k]?.replaces?.includes(c.id))
    if (part) return { record, choice: x, part }
  }
  return undefined
}
export function decidedText({ record, choice, part }, workedOut) {
  const name = bareName(record.name)
  if (choice.questions?.some((q) => q.id === part)) return `Asked below, under ${name}.`
  if (!workedOut || !choice.missing?.includes(part)) return `Set by ${name}`
  return part === 'sanctification' ? `${name} allows neither holy nor unholy, so the creature gets neither.` : missingText([part], name)[0]
}
