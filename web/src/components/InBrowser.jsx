import { useEffect, useRef, useState } from 'react'
import { errorMessage } from '../api/errors.js'
import { useBack } from '../focus.js'
import { local } from '../local.js'

const creatures = (n) => `${n} creature${n === 1 ? '' : 's'}`
const minus = (n) => String(n).replace('-', '−')

// Where a signed-out visitor's creatures are, under their list.
export function Kept({ className, count, onSignIn, onDeleteAll }) {
  const [asking, setAsking] = useState(false)
  const back = useBack(asking)
  if (!count) return null
  return (
    <div className={`in-browser ${className ?? ''}`}>
      {local.keepsAll() ? ( // else it isn't true of them all, and signing in leaves the page
        <p className="mute">
          Kept only in this browser, where anyone using it can see them. If its data is cleared, they're gone.{' '}
          <button type="button" className="link" onClick={onSignIn}>Sign in</button> to keep them in your account.
        </p>
      ) : null}
      {onDeleteAll ? <button type="button" ref={back} className="quiet" onClick={() => setAsking(true)}>Delete them all</button> : null}
      {asking ? (
        <div className="notice" role="group" aria-label="Delete them all">
          <p>Delete {count === 1 ? 'the 1 creature' : `all ${count} creatures`} from this browser? This can't be undone.</p>
          <div className="row">
            <button type="button" className="danger" onClick={() => { setAsking(false); onDeleteAll() }}>Delete {count === 1 ? 'it' : 'them'}</button>
            <button type="button" autoFocus onClick={() => setAsking(false)}>Keep {count === 1 ? 'it' : 'them'}</button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

// After signing in: the browser's creatures, to copy to the account. None is ticked and none is called theirs, since on a
// shared computer they may be someone else's.
// copy(record) resolves to the account's new creature. onCopied(id, creature): one landed. onChange: the browser's list did. onClose: it's done with.
export function CopyOffer({ offered, copy, onCopied, onChange, onClose, focus }) {
  const [ticked, setTicked] = useState([])
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null) // { copied: [{ id, rev }], failed: [{ id, name, why }], of }
  const box = useRef(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    if (focus) box.current?.focus()
    return () => { alive.current = false } // signed out, or someone else signed in: stop there
  }, [])
  useEffect(() => {
    if (done) box.current.focus() // the button that was pressed is gone
  }, [done])

  const chosen = offered.filter((c) => ticked.includes(c.id))
  const run = async (list, had = []) => {
    setBusy(true)
    const copied = [...had]
    const failed = []
    for (const { id, name } of list) {
      const record = local.read(id)
      try {
        if (!record) throw new Error("it isn't in this browser any more")
        const c = await copy(record)
        if (!alive.current) return
        local.copied(id, record.rev)
        copied.push({ id, rev: record.rev })
        onCopied(id, c)
      } catch (e) {
        if (!alive.current) return
        failed.push({ id, name, why: errorMessage(e) })
      }
    }
    local.askLater() // what's left is a line under the list
    setBusy(false)
    setTicked([])
    setDone({ copied, failed, of: had.length + list.length })
    onChange()
  }
  const remove = () => {
    done.copied.forEach(({ id, rev }) => local.remove(id, rev)) // one that was changed since stays
    onChange()
    onClose()
  }

  if (!done && !offered.length) return null // another tab has copied or deleted them
  const n = done?.copied.length
  return (
    <section className="notice copy-offer" aria-label="Creatures in this browser" tabIndex={-1} ref={box}>
      {done ? (
        <>
          <p role="status">
            {done.failed.length
              ? `Copied ${n} of ${done.of}. ${done.failed.map((f) => `Couldn't copy ${f.name}: ${f.why}.`).join(' ')}`
              : `Copied ${creatures(n)} to your account. ${n === 1 ? "It's" : "They're"} still in this browser too.`}
          </p>
          <div className="row">
            {done.failed.length ? <button type="button" className="primary" disabled={busy} onClick={() => run(done.failed, done.copied)}>Try again</button> : null}
            {n ? <button type="button" disabled={busy} onClick={remove}>Remove {done.failed.length ? 'the copied ones ' : ''}from this browser</button> : null}
            <button type="button" disabled={busy} onClick={onClose}>{!n ? 'Not now' : n === 1 && !done.failed.length ? 'Keep it' : 'Keep them'}</button>
          </div>
        </>
      ) : (
        <>
          <p><b>{creatures(offered.length)} {offered.length === 1 ? 'is' : 'are'} in this browser. Copy {offered.length === 1 ? 'it' : 'any'} to your account?</b></p>
          <ul>
            {offered.map((c) => (
              <li key={c.id}>
                <label>
                  <input type="checkbox" disabled={busy} checked={ticked.includes(c.id)} onChange={(e) => setTicked(e.target.checked ? [...ticked, c.id] : ticked.filter((x) => x !== c.id))} />
                  <span>{c.name}{Number.isInteger(c.level) ? <small> · level {minus(c.level)}</small> : null}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="row">
            <button type="button" className="primary" disabled={busy || !chosen.length} onClick={() => run(chosen)}>{busy ? 'Copying…' : chosen.length ? `Copy ${creatures(chosen.length)}` : 'Copy'}</button>
            {offered.length > 1 ? <button type="button" disabled={busy} onClick={() => setTicked(offered.map((c) => c.id))}>Tick all</button> : null}
            <button type="button" disabled={busy} onClick={() => { local.askLater(); onChange(); onClose() }}>Not now</button>
          </div>
        </>
      )}
    </section>
  )
}
