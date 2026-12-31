// Keeps a creature in memory for a host that stores it itself: { name, base, steps }, and what came() says. It has
// the calls of ./api/lab.js that the editor makes, and keeps steps as the Lab's API does
// (service/internal/lab/lab.go): both pass service/internal/api/testdata/steps.json.
// It doesn't check what's in a step: the editor writes them, and /replay checks them.

const DIGITS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
// A ULID: when, then chance.
export function ulid() {
  let ms = Date.now()
  const when = Array.from({ length: 10 }, () => { const d = DIGITS[ms % 32]; ms = Math.floor(ms / 32); return d }).reverse()
  return [...when, ...Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => DIGITS[b % 32])].join('')
}

const refuse = (status, message) => { throw Object.assign(new Error(message), { status, body: { error: status === 409 ? 'step_exists' : 'invalid_request', error_description: message } }) }

// What a copy of someone's shared creature came with, which goes wherever its record does and never changes
// (521-architect monster-lab.md section 5.2): credits, for its licence (a whole creature in base.json has them in it already, and /replay refuses both), and copied, which tells their changes from yours.
export const came = ({ base, credits, copied }) => ({ ...(credits?.length && !base?.json ? { credits } : {}), ...(copied?.length ? { copied } : {}) })

export const basedOn = (credits) => (credits?.length ? `Based on ${credits.at(-1).title} by ${credits.at(-1).author}` : '')

export function memoryStore(record, id = ulid) {
  let now = { name: record.name, base: record.base ?? null, steps: record.steps ?? [], ...came(record) }
  const save = (more) => (now = { ...now, ...more })
  // Every step that changes along with the one called stepId.
  const mates = (stepId) => {
    const step = now.steps.find((s) => s.id === stepId) || refuse(404, 'no such step')
    return now.steps.filter((s) => s === step || (s.group && s.group === step.group))
  }
  const put = (rest, steps, index = rest.length) => {
    if (!(index >= 0 && index <= rest.length)) refuse(400, `index must be 0 to ${rest.length}`)
    if (rest[index]?.group && rest[index].group === rest[index - 1]?.group) refuse(400, `index ${index} is inside a group`)
    return save({ steps: rest.toSpliced(index, 0, ...steps) })
  }
  const add = (steps, index, rest = now.steps) => {
    const whole = steps.map((s) => ({ on: true, v: 1, ...s, id: s.id ?? id() }))
    if (whole.some((s) => rest.some((x) => x.id === s.id))) refuse(409, 'a step with this id already exists')
    return put(rest, whole, index)
  }
  return {
    get: async () => now,
    rename: async (_, name) => (name.trim() ? save({ name: name.trim() }) : refuse(400, 'a creature needs a name')),
    addStep: async (_, { index, ...step }) => add([step], index),
    addGroup: async (_, { steps, index, replaces }) => {
      if (replaces !== undefined && index !== undefined) refuse(400, 'send index or replaces, not both')
      const gone = replaces === undefined ? [] : mates(replaces)
      const rest = now.steps.filter((s) => !gone.includes(s))
      if (gone.length) index = now.steps.indexOf(gone[0])
      const group = steps[0]?.group ?? id()
      if (gone.length && steps.length === 1) return steps[0].group ? refuse(400, 'group is for steps added together') : add(steps, index, rest)
      if (steps.length < 2) refuse(400, 'a group needs at least 2 steps')
      if (rest.some((s) => s.group === group)) refuse(400, 'group is already on this creature')
      if (steps.some((s) => (s.on ?? true) !== (steps[0].on ?? true))) refuse(400, "a group's steps are on or off together")
      return add(steps.map((s) => ({ ...s, group })), index, rest)
    },
    editStep: async (_, stepId, { on, params, index }) => {
      const all = mates(stepId)
      if (on === undefined && params === undefined && index === undefined) refuse(400, 'send at least one of on, params and index')
      const changed = all.map((s) => ({ ...s, on: on ?? s.on, params: params && s.id === stepId ? params : s.params }))
      return put(now.steps.filter((s) => !all.includes(s)), changed, index ?? now.steps.indexOf(all[0]))
    },
    // As the API's PATCH with a base (lab.go Switch). Whether base is the other edition's is for the caller to know.
    switchEdition: async (_, { base, name, params = {} }) => {
      if (Object.keys(params).some((id) => !now.steps.some((s) => s.id === id))) refuse(400, 'params: no such step')
      return save({ base, name: name ?? now.name, steps: now.steps.map((s) => (params[s.id] ? { ...s, params: params[s.id] } : s)) })
    },
    removeStep: async (_, stepId) => {
      const all = mates(stepId)
      return save({ steps: now.steps.filter((s) => !all.includes(s)) })
    },
  }
}
