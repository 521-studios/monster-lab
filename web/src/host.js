// The store for an app that has the editor in it and keeps the creature itself (521-architect
// labs.md section 4): ./store.js, telling the app about every change.
import { errorMessage } from './api/errors.js'
import { memoryStore } from './store.js'

const later = (ms) => new Promise((done) => setTimeout(done, ms))

// value: { name, base, steps } as the app has it.
// onChange(record) is called twice for a change. At once, as { name, base, steps, pending: true }.
// Then as { name, base, steps, json, ref, level, read_level, mixed, results }, with what the server
// made of it; a change made meanwhile goes first, so only the latest is sure to get this one. It
// may return a promise. One that takes long holds nothing up. One that's rejected means the app
// won't keep the record: the store goes back to the last finished one it took, and forgets every
// change since, so the app should too.
// replay(record): POST /api/ml/replay.
// onRefused(record, message): it went back to this record.
export function hostStore({ value, onChange, replay, onRefused, wait = later }) {
  const only = ({ name, base = null, steps = [] }) => ({ name, base, steps })
  let store = memoryStore(value)
  let now = only(value)
  let kept = { n: 0, record: now } // the last finished record the app took
  let n = 0 // of the latest change
  let dropped = 0 // changes up to this one are over
  let working = false

  const refuse = (at, e) => {
    if (at <= dropped || at <= kept.n) return
    dropped = n
    now = kept.record
    store = memoryStore(now)
    onRefused(now, errorMessage(e))
  }
  const tell = async (at, record) => {
    try {
      await onChange(record)
      if (!record.pending && at > dropped && at > kept.n) kept = { n: at, record: only(record) }
    } catch (e) {
      refuse(at, e)
    }
  }
  const work = async () => {
    if (working) return
    working = true
    let done = 0
    let tries = 0
    while (n > Math.max(done, dropped)) {
      const at = n
      const record = now
      try {
        const { replay: state, replay_error, ref, ...made } = await replay(record)
        if (state !== 'done') throw new Error(replay_error)
        tries = 0
        done = at
        if (at === n && at > dropped) tell(at, { ...record, ...made, ref: ref && (ref.game_id ? ref : { ...ref, json: made.json }) })
      } catch (e) {
        // Only these say that the record is wrong. For the rest, it stays pending.
        if (e.status === 400 || e.status === 413) refuse(at, e)
        else await wait(Math.min(1000 * 2 ** tries++, 30000))
      }
    }
    working = false
  }

  const change = (call) => async (...args) => {
    const from = store
    const after = await from[call](...args)
    if (from !== store) return now // refused meanwhile: this went with the rest
    now = after
    n += 1
    tell(n, { ...now, pending: true })
    work()
    return now
  }
  return {
    get: async () => now,
    ...Object.fromEntries(['rename', 'addStep', 'addGroup', 'editStep', 'removeStep'].map((call) => [call, change(call)])),
  }
}
