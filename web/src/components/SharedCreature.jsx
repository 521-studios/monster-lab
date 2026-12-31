import { useEffect, useRef, useState } from 'react'
import { CreatureStatBlock } from '@521studios/pfsrd2-display'
import { lab } from '../api/lab.js'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { focusTitle } from '../focus.js'
import { idOf } from '../ids.js'
import { basedOn, ulid } from '../store.js'
import Guard from './Guard.jsx'
import Paper from './Paper.jsx'
import { Licence } from './UnderEach.jsx'

const maxReason = 500

// A shared creature as anyone sees it, signed in or not. onCopy(creature, id) makes their own copy and opens it; id is the same for a retry.
export default function SharedCreature({ id, onName, onOpenOwn, onCopy, onMore }) {
  const [creature, setCreature] = useState(null)
  const [error, setError] = useState(null)
  const [tries, setTries] = useState(0)

  useEffect(() => {
    let alive = true
    setError(null)
    lab.shared(id).then(
      (c) => {
        if (!alive) return
        setCreature(c)
        onName(c.name)
      },
      (e) => alive && setError(e),
    )
    return () => {
      alive = false
      onName(null)
    }
  }, [id, tries])

  const from = creature?.base
  const [base, setBase] = useState(null) // the published creature it started from
  useEffect(() => {
    if (!from) return
    let alive = true
    pfsrd2.entry(from).then((b) => alive && setBase(b), () => {}) // the line does without its name
    return () => {
      alive = false
    }
  }, [from && idOf(from), from?.version])
  const book = base?.sources?.[0]

  const more = <button type="button" onClick={onMore}>More creatures</button>
  if (error) {
    const gone = [401, 404].includes(error.status)
    return (
      <div className="alone">
        <p className="error" role="alert">{gone ? "This creature isn't shared, or it doesn't exist." : `Couldn't open it: ${errorMessage(error)}`}</p>
        {gone ? more : <button type="button" onClick={() => { focusTitle(); setTries(tries + 1) }}>Try again</button>}
      </div>
    )
  }
  if (!creature) return <p className="mute alone">Loading…</p>

  const { license } = creature.json || {}
  return (
    <div className="lab">
      <div className="sheet-side">
        {creature.hidden ? <p className="notice">A moderator has hidden this creature, so the community can't see it.</p> : null}
        <div className="sheet">
          <Guard block={creature.json} message="This stat block can't be drawn.">
            <CreatureStatBlock data={creature.json} get={pfsrd2.get} />
          </Guard>
        </div>
        {license ? (
          <details className="licence">
            <summary>Licence and credits</summary>
            <Guard block={license} message="The licence can't be drawn.">
              <Licence licence={license} />
            </Guard>
          </details>
        ) : null}
      </div>
      <aside className="panel">
        <p>
          Shared with the community by <b>{creature.author_name}</b>
        </p>
        {creature.credits ? <p>{basedOn(creature.credits)}</p> : null}
        <p>
          {from ? <>{creature.credits ? 'Started from' : 'Based on'} {base ? base.name : 'a published creature'}{book ? ` (${book.name}${book.page ? ` pg. ${book.page}` : ''})` : ''}, changed in Monster Lab</> : `Built from scratch in Monster Lab${{ remastered: ' with GM Core', legacy: ' with the Gamemastery Guide' }[creature.json?.edition] ?? ''}`}
        </p>
        <div className="row">
          {creature.mine ? <button type="button" className="primary" onClick={() => onOpenOwn(id)}>Change it</button> : null}
          {creature.copy && !creature.copy.refused ? <Copy primary={!creature.mine} onCopy={(as) => onCopy(creature, as)} /> : null}
          {more}
        </div>
        {creature.copy?.refused ? <p className="mute">It can't be copied: {creature.copy.refused}.</p> : null}
        <Paper block={creature.json} name={creature.name} licence={license} from={Boolean(from)} changed={creature.changed} author={creature.author_name} />
        {creature.mine ? null : <Report id={id} />}
      </aside>
    </div>
  )
}

function Copy({ primary, onCopy }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const as = useRef(null)
  const copy = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    as.current ??= ulid()
    try {
      await onCopy(as.current)
      as.current = null
    } catch (e) {
      setError(`Couldn't make your copy: ${errorMessage(e)}. Try again.`)
    }
    setBusy(false)
  }
  return (
    <>
      <button type="button" className={primary ? 'primary' : undefined} aria-disabled={busy} onClick={copy}>{busy ? 'Making your copy…' : 'Make my own copy'}</button>
      {error ? <p className="error copy-error" role="alert">{error}</p> : null}
    </>
  )
}

function Report({ id }) {
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [sent, setSent] = useState(false)
  const thanks = useRef(null)
  useEffect(() => {
    if (sent) thanks.current.focus() // the form is gone
  }, [sent])

  const send = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await lab.report(id, reason.trim())
      setSent(true)
    } catch (e) {
      setError(`That wasn't sent: ${errorMessage(e)}`)
    }
    setBusy(false)
  }
  if (sent) return <p className="notice" ref={thanks} tabIndex={-1}>Thanks. A moderator will look at it.</p>
  if (!asking) return <p><button type="button" onClick={() => setAsking(true)}>Report this creature</button></p>
  return (
    <form className="notice" onSubmit={send}>
      <label htmlFor="reason">What's wrong with it?</label>
      <textarea id="reason" autoFocus required rows={4} maxLength={maxReason} value={reason} aria-describedby="reason-count" onChange={(e) => setReason(e.target.value)} />
      <p id="reason-count" className="mute">{reason.length} of {maxReason} characters</p>
      <div className="row">
        <button type="submit" className="primary" disabled={busy || !reason.trim()}>Send report</button>
        <button type="button" disabled={busy} onClick={() => setAsking(false)}>Cancel</button>
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}
    </form>
  )
}
