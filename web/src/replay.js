// What a creature looks like after its steps. The Lab API works this out too, and its
// answer is the one that's stored; the browser does it to show each step at once.
// The rules API applies templates, and engine.js, which the Lab API runs too, applies
// bonus, set and level. Any other kind is kept, and shown as not applied.
import { apply as applyChange, tag } from './engine.js'
import { signed } from './numbers.js'

const CHANGES = ['bonus', 'set', 'level']

// replay(base, steps, apply, cache) -> { base, creature, rows }. rows[i] belongs to
// steps[i]: { before, after, patches } when it ran, { error } when it couldn't,
// { waiting: reason } when what it changes isn't on the creature,
// { skipped: true } when it's off or of a kind that can't be applied here. A template
// that only fails with the choices made in it has { error, choices, refused }: what it
// asks for, so they can be made again, and whether the rules API said they're wrong.
// A step that fails is left out and the rest still run. cache is a Map the caller
// keeps, so a change at step n only runs from n.
export async function replay(base, steps, apply, cache) {
  let creature = tag(base, 'base') // items get the lab_ids that steps name them by
  let key = `${base['game-id']}@${base.schema_version}`
  const tagged = creature
  const rows = []
  const keyOf = (s) => `${key}|${s.id}|${s.kind}|${JSON.stringify(s.params)}`
  const one = async (s) => {
    if (s.kind === 'template') {
      const r = await apply(creature, s)
      return { ...r, creature: tag(r.creature, s.id) }
    }
    const r = applyChange(creature, s)
    if (r.status === 'failed') throw Object.assign(new Error(r.reason), { rule: true })
    return r
  }
  const run = (s) => {
    const k = keyOf(s)
    if (!cache.has(k)) cache.set(k, one(s).catch((e) => { cache.delete(k); throw e }))
    return cache.get(k)
  }
  for (const s of steps) {
    if (!s.on || (s.kind !== 'template' && !CHANGES.includes(s.kind))) {
      rows.push({ skipped: true })
      continue
    }
    try {
      const { creature: after, patches, status, reason } = await run(s)
      if (status === 'waiting') {
        rows.push({ waiting: reason })
        continue
      }
      rows.push({ before: creature, after, patches })
      creature = after
      key = keyOf(s)
    } catch (error) {
      const { selections, ...params } = s.params
      // 500: the rules API can break on an answer instead of refusing it.
      const plain = [400, 500].includes(error.status) && selections ? await run({ ...s, params }).catch(() => null) : null
      rows.push(plain ? { error, choices: plain.patches?.selections || [], refused: error.status === 400 } : { error })
    }
  }
  return { base: tagged, creature, rows }
}

// A step made through the API may not say what its number is called.
function nameOf(target) {
  const item = target.match(/@[^/]*\.([^./]+)\.\d+/g)?.at(-1)?.split('.').at(-2)
  const name = (item || target.split('/').filter((k) => k && k !== 'value').at(-1) || target).replace(/[-_]/g, ' ')
  return name.length < 3 ? name.toUpperCase() : name[0].toUpperCase() + name.slice(1) // AC, HP
}

// Whether the rules said no to a step, so that trying again can't help.
export const ruledOut = (error) => Boolean(error.rule) || error.status === 400

export function stepLabel(s) {
  if (s.kind === 'template') return `${s.params.name} template`
  if (s.kind === 'level') return `Level ${signed(s.params.by)}, numbers ${s.params.mode === 'move' ? 'moved' : 'kept'}`
  if (CHANGES.includes(s.kind)) {
    const name = s.params.name || nameOf(s.params.target)
    if (s.kind === 'set') return `${name} changed`
    return `${name} ${s.params.on === 'roll' && s.params.note ? s.params.note : signed(s.params.amount)}`
  }
  return `${s.kind[0].toUpperCase()}${s.kind.slice(1)} step`
}
