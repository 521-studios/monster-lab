// What a creature looks like after its steps. Until the Lab API replays steps
// itself (h1hn.4), the browser does it for the one kind the rules API can apply:
// templates. Any other kind is kept, and shown as not applied.

// replay(base, steps, apply, cache) -> { creature, rows }. rows[i] belongs to
// steps[i]: { before, after, patches } when it ran, { error } when it couldn't,
// { skipped: true } when it's off or of a kind that can't be applied here.
// A step that fails is left out and the rest still run. cache is a Map the caller
// keeps, so a change at step n only runs from n.
export async function replay(base, steps, apply, cache) {
  let creature = base
  let key = `${base['game-id']}@${base.schema_version}`
  const rows = []
  for (const s of steps) {
    if (!s.on || s.kind !== 'template') {
      rows.push({ skipped: true })
      continue
    }
    const next = `${key}|${s.template_game_id}@${s.template_version} ${JSON.stringify(s.selections ?? null)}`
    if (!cache.has(next)) cache.set(next, apply(creature, s))
    try {
      const { creature: after, patches } = await cache.get(next)
      rows.push({ before: creature, after, patches })
      creature = after
      key = next
    } catch (error) {
      cache.delete(next)
      rows.push({ error })
    }
  }
  return { creature, rows }
}

export function stepLabel(s) {
  if (s.kind === 'template') return `${s.template_name || 'Unnamed'} template`
  return `${s.kind[0].toUpperCase()}${s.kind.slice(1)} step`
}

// "Elite (×2), Air"
export function countNames(steps) {
  const n = new Map()
  for (const { template_name: name = 'Unnamed' } of steps) n.set(name, (n.get(name) || 0) + 1)
  return [...n].map(([name, k]) => (k > 1 ? `${name} (×${k})` : name)).join(', ')
}
