// What a creature looks like after its steps. The Lab API works this out too, and its
// answer is the one that's stored; the browser does it to show each step at once.
// The rules API applies templates, and engine.js, which the Lab API runs too, applies
// every other kind it knows. Any other kind is kept, and shown as not applied.
import { apply as applyChange, option, tag, untagItems } from './engine.js'
import { bareName, deityOf } from './deities.js'
import { partsIn } from './history.js'
import { gearLabel } from './gear.js'
import { published, templateLabel } from './ids.js'
import { addedText } from './items.js'
import { picksIn } from './options.js'
import { signed, valueAt } from './numbers.js'
import { withAnswers } from './fittings.js'
import { weaponLabel } from './strikes.js'
import { roadMapName } from './roadmaps.js'

const CHANGES = ['bonus', 'set', 'add', 'equip', 'unequip', 'remove', 'level', 'training', 'roadmap']

// base is null for a creature built from scratch: a roadmap step starts it.
// replay(base, steps, apply, cache, entry) -> { base, creature, rows, key }. rows[i] belongs to
// steps[i]: { before, after, patches, notes } when it ran, { error } when it couldn't,
// { waiting: reason } when what it changes isn't on the creature,
// { skipped: true } when it's off or of a kind that can't be applied here. A template
// that only fails with the choices made in it has { error, before, choices, refused }: what
// it asks for, so they can be made again, and whether the rules API said they're wrong.
// A step that fails is left out and the rest still run. cache is a Map the caller
// keeps, so a change at step n only runs from n. entry({ entry_id, game_id, version }) gets a published
// item, which a step that puts one on or takes it off only names. on: an earlier replay to go on from.
export async function replay(base, steps, apply, cache, entry, on) {
  let creature = on ? on.creature : base && tag(base, 'base') // items get the lab_ids that steps name them by
  let key = on ? on.key : base ? `${base['entry-id'] || base['game-id']}@${base.schema_version}` : 'scratch'
  const tagged = creature
  const rows = []
  const keyOf = (s) => `${key}|${s.id}|${s.kind}|${JSON.stringify(s.params)}`
  const one = async (s) => {
    if (published(s)) {
      const { reason, ...printed } = s.kind === 'option' ? option(base, s.params) : {}
      if (reason) throw Object.assign(new Error(reason), { status: 400 })
      const r = await apply(creature, { ...s, ...printed })
      return { ...r, creature: tag(r.creature, s.id) }
    }
    const equip = s.kind === 'equip'
    const { replaced, worn } = s.params
    const full = async (x) => (x.stat_block ? x : entry(x))
    const gear = equip || s.kind === 'unequip'
    const r = applyChange(creature, gear ? { ...s, params: { ...s.params, item: s.params.item ?? await entry(s.params), ...(replaced ? { replaced: await full(replaced) } : {}), ...(worn ? { worn: Object.fromEntries(await Promise.all(Object.entries(worn).map(async ([id, x]) => [id, await full(x)]))) } : {}) } } : s)
    if (r.status === 'failed') throw Object.assign(new Error(r.reason), { rule: true })
    return equip && r.status === 'applied' ? { ...r, creature: tag(r.creature, s.id) } : r
  }
  const run = (s) => {
    const k = keyOf(s)
    if (!cache.has(k)) cache.set(k, one(s).catch((e) => { cache.delete(k); throw e }))
    return cache.get(k)
  }
  for (const s of steps) {
    if (!s.on || (!published(s) && !CHANGES.includes(s.kind))) {
      rows.push({ skipped: true })
      continue
    }
    if (!creature && s.kind !== 'roadmap') {
      rows.push({ waiting: 'There is no creature to change yet' })
      continue
    }
    try {
      const { creature: after, patches, notes, status, reason } = await run(s)
      if (status === 'waiting') {
        rows.push({ waiting: reason })
        continue
      }
      rows.push({ before: creature, after, patches, ...(notes ? { notes } : {}) })
      creature = after
      key = keyOf(s)
    } catch (error) {
      const { selections, picks, ...params } = s.params
      // 500: the rules API can break on an answer instead of refusing it.
      const plain = [400, 500].includes(error.status) && (selections || picks) ? await run({ ...s, params }).catch(() => null) : null
      rows.push(plain ? { error, before: creature, choices: plain.patches?.selections || [], refused: error.status === 400 } : { error })
    }
  }
  return { base: tagged, creature, rows, key }
}

// The same, with the gear of an app that keeps it (521-architect labs.md section 4) put on last.
// worn: its equip and unequip steps, as ./gear.js's wornSteps fills them in. An item can be in its step, as the app may
// have put runes on it. creature and rows are without the gear; dressed: { creature, rows } has it.
// The app only has the finished creature, without ids, so it names what's on that by tag(json, 'base').
export async function replayWorn(base, steps, worn, apply, cache, entry) {
  const r = await replay(base, steps, apply, cache, entry)
  const theirs = r.creature && tag(untagItems(r.creature), 'base')
  // An id is only one of a kind in its list.
  const ours = (list, id) => valueAt(r.creature, list)?.[valueAt(theirs, list).findIndex((x) => x.lab_id === id)]?.lab_id ?? id
  const named = worn.map((s) => {
    const { target, replaces, slot, worn: rest } = s.params
    const own = {
      ...(target ? { target: target.replace(/^(.*)\/@([^/]+)$/, (_, list, id) => `${list}/@${ours(list, id)}`) } : {}),
      ...(replaces ? { replaces: ours(slot ? '/stat_block/gear' : '/stat_block/offense/offensive_actions', replaces) } : {}),
      ...(rest ? { worn: Object.fromEntries(Object.entries(rest).map(([id, x]) => [ours('/stat_block/gear', id), x])) } : {}),
    }
    return { ...s, params: { ...s.params, ...own } }
  })
  const { creature, rows } = await replay(base, named, apply, cache, entry, r)
  return { ...r, dressed: { creature, rows } }
}

// A step made through the API may not say what its number is called.
function nameOf(target) {
  const item = target.match(/@[^/]*\.([^./]+)\.\d+/g)?.at(-1)?.split('.').at(-2)
  const name = (item || target.split('/').filter((k) => k && k !== 'value').at(-1) || target).replace(/[-_]/g, ' ')
  return name.length < 3 ? name.toUpperCase() : name[0].toUpperCase() + name.slice(1) // AC, HP
}

// Whether the rules said no to a step, so that trying again can't help.
export const ruledOut = (error) => Boolean(error.rule) || [400, 409, 413, 422].includes(error.status)

// A change of one or more steps. Parts borrowed together are from one creature. printed: the creature's options, which
// name the choices picked in one.
export function changeLabel(all, printed) {
  const steps = partsIn(all)
  const from = steps[0].params.from?.name
  if (steps[0].kind === 'option' && steps.length > 1) return `${stepLabel(steps[0], printed)}, with ${steps.slice(1).map((s) => s.params.name).join(' and ')}`
  if (steps.length === 1) return stepLabel(steps[0], printed)
  return from && steps.every((s) => s.params.from?.name === from) ? `Borrowed ${steps.length} parts from ${from}` : `${stepLabel(steps[0])} and ${steps.length - 1} more`
}

const list = new Intl.ListFormat('en-GB')
export function stepLabel(s, printed = []) {
  if (s.kind === 'template') return deityOf(s.params) ? `${s.params.name} (${bareName(deityOf(s.params).name)})` : templateLabel(s.params)
  if (s.kind === 'option') {
    const picks = picksIn(printed, s)
    return `${s.params.name || nameOf(s.params.option)}${picks.length ? `: ${picks.map((names) => list.format(names)).join('; ')}` : ''}`
  }
  if (s.kind === 'roadmap') return `${roadMapName(s.params.road_map)} road map, level ${String(s.params.level).replace('-', '−')}`
  if (s.kind === 'level') return `Level ${signed(s.params.by)}, numbers ${s.params.mode === 'move' ? 'moved' : 'kept'}`
  if (s.kind === 'training') return [s.params.rank, s.params.skill].map((t) => t[0].toUpperCase() + t.slice(1)).join(' in ')
  if (['set', 'add'].includes(s.kind) && s.params.text) return s.params.text
  const { name: slot, was, now = s.params.value?.name ?? s.params.item?.name } = s.params
  if (was && now) {
    const said = withAnswers(now, s.params.gear?.runes)
    return was === said ? `Changed what was chosen for ${now}'s runes` : `Changed ${slot} ${was} → ${said}`
  }
  if (s.kind === 'equip') return s.params.slot ? gearLabel(s.params) : weaponLabel(s.params)
  if (s.kind === 'add') return `Added ${addedText(s.params)}`
  if (s.kind === 'remove' || s.kind === 'unequip') return `Removed ${s.params.name || (s.params.target ? nameOf(s.params.target) : 'an item')}`
  if (CHANGES.includes(s.kind)) {
    const name = s.params.name || nameOf(s.params.target)
    if (s.kind === 'set') return `${name} changed`
    return `${name} ${s.params.on === 'roll' && s.params.note ? s.params.note : signed(s.params.amount)}`
  }
  return `${s.kind[0].toUpperCase()}${s.kind.slice(1)} step`
}
