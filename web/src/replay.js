// What a creature looks like after its steps. Until the Lab API replays steps
// itself (h1hn.4), the browser does it for the one kind the rules API can apply:
// templates. Any other kind is kept, and shown as not applied.

// replay(base, steps, apply, cache) -> { creature, rows }. rows[i] belongs to
// steps[i]: { before, after, patches } when it ran, { error } when it couldn't,
// { skipped: true } when it's off or of a kind that can't be applied here. A template
// that only fails with the choices made in it has { error, choices, refused }: what it
// asks for, so they can be made again, and whether the rules API said they're wrong.
// A step that fails is left out and the rest still run. cache is a Map the caller
// keeps, so a change at step n only runs from n.
export async function replay(base, steps, apply, cache) {
  let creature = base
  let key = `${base['game-id']}@${base.schema_version}`
  const rows = []
  const run = (s) => {
    const k = `${key}|${JSON.stringify(s.params)}`
    if (!cache.has(k)) cache.set(k, apply(creature, s).catch((e) => { cache.delete(k); throw e }))
    return cache.get(k)
  }
  for (const s of steps) {
    if (!s.on || s.kind !== 'template') {
      rows.push({ skipped: true })
      continue
    }
    try {
      const { creature: after, patches } = await run(s)
      rows.push({ before: creature, after, patches })
      creature = after
      key = `${key}|${JSON.stringify(s.params)}`
    } catch (error) {
      const { selections, ...params } = s.params
      // 500: the rules API can break on an answer instead of refusing it.
      const plain = [400, 500].includes(error.status) && selections ? await run({ ...s, params }).catch(() => null) : null
      rows.push(plain ? { error, choices: plain.patches?.selections || [], refused: error.status === 400 } : { error })
    }
  }
  return { creature, rows }
}

export function stepLabel(s) {
  if (s.kind === 'template') return `${s.params.name} template`
  return `${s.kind[0].toUpperCase()}${s.kind.slice(1)} step`
}

// "Elite (×2), Air"
export function countNames(steps) {
  const n = new Map()
  for (const { params: { name } } of steps) n.set(name, (n.get(name) || 0) + 1)
  return [...n].map(([name, k]) => (k > 1 ? `${name} (×${k})` : name)).join(', ')
}
