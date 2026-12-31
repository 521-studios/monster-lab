// The store for an app that has the editor in it and keeps the creature itself (521-architect
// labs.md section 4): ./store.js, telling the app about every change.
import { errorMessage } from './api/errors.js'
import { came, memoryStore } from './store.js'

const later = (ms) => new Promise((done) => setTimeout(done, ms))

// value: { name, base, steps } as the app has it. If it has credits (json.lab_credits from /ref) or copied, they're in every record too: keep them. Not credits with a base of { json }, whose licence has them.
// onChange(record) is called twice for a change. At once, as { name, base, steps, pending: true }.
// Then as { name, base, steps, json, ref, level, read_level, mixed, results }, with what the server
// made of it; a change made meanwhile goes first, so only the latest is sure to get this one. It
// may return a promise, which must settle: if the server refuses a later change, this waits for it.
// Nothing else does. One that's rejected means the app won't keep the record, and this store is
// over: every later call fails, with the same message.
// While the server can't be reached it keeps trying. After three tries in a row the pending record comes again with
// failing: why, as do the changes after it, until a finished one comes: nothing since the last of those is safe yet.
// replay(record): POST /api/ml/replay.
// onRefused(record, message): called once, with the last finished record the app took. Go on from
// it in a new store. The changes since are gone, so the app should forget them too.
export function hostStore({ value, onChange, replay, onRefused, wait = later }) {
  const only = ({ name, base = null, steps = [], ...r }) => ({ name, base, steps, ...came({ ...r, base }) })
  const store = memoryStore(value)
  let now = only(value)
  let kept = { n: 0, record: now } // the last finished record the app took
  let n = 0 // of the latest change
  let over = null // the error that every call gets once a record is refused
  let working = false
  let failing // why the server didn't answer, once that has gone on
  let told = Promise.resolve() // when the app has answered the latest finished record: an older one no longer matters

  const refuse = (at, e) => {
    if (over || at <= kept.n) return
    const message = errorMessage(e)
    over = Object.assign(new Error(message), { status: 409 })
    now = kept.record
    onRefused(now, message)
  }
  const pending = () => ({ ...now, pending: true, ...(failing ? { failing } : {}) })
  const tell = async (at, record) => {
    try {
      await onChange(record)
      if (!record.pending && at > kept.n) kept = { n: at, record: only(record) }
    } catch (e) {
      refuse(at, e)
    }
  }
  const work = async () => {
    if (working) return
    working = true
    let done = 0
    let tries = 0
    while (n > done && !over) {
      const at = n
      const record = now
      try {
        const { replay: state, replay_error, ref, ...made } = await replay(record)
        if (state !== 'done') throw new Error(replay_error)
        tries = 0
        done = at
        if (at === n && !over) {
          failing = undefined
          told = tell(at, { ...record, ...made, ref: ref && (ref.game_id ? ref : { ...ref, json: made.json }) })
        }
      } catch (e) {
        // Only these say that the record is wrong. For the rest, it stays pending.
        if (e.status === 400 || e.status === 413) {
          await told // it goes back to the last one that the app takes, which it may still be saving
          refuse(at, e)
        } else {
          if (++tries === 3 && !over) {
            failing = errorMessage(e)
            tell(n, pending())
          }
          await wait(Math.min(1000 * 2 ** (tries - 1), 30000))
        }
      }
    }
    working = false
  }

  const change = (call) => async (...args) => {
    if (over) throw over
    const after = await store[call](...args)
    if (over) throw over
    now = after
    n += 1
    tell(n, pending())
    if (over) throw over // onChange threw
    work()
    return now
  }
  return {
    get: async () => now,
    ...Object.fromEntries(['rename', 'addStep', 'addGroup', 'editStep', 'removeStep', 'switchEdition'].map((call) => [call, change(call)])),
  }
}
