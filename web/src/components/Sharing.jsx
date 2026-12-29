import { useEffect, useRef, useState } from 'react'
import { errorMessage } from '../api/errors.js'
import { pfsrd2 } from '../api/pfsrd2.js'
import { published } from '../ids.js'
import { booksIn, broughtBy, licencesIn, unfitIn } from '../licence.js'
import { stepLabel } from '../replay.js'
import NameField from './NameField.jsx'

const maxAuthor = 100

// Whether everyone can see this creature. onShare(author) and onStop() resolve to the
// error, if there was one. onFix(step) opens a change.
export default function Sharing({ creature, onFix, onShare, onStop, onOpen }) {
  const [asking, setAsking] = useState(false)
  const [author, setAuthor] = useState('')
  const [missing, setMissing] = useState(false) // Share was pressed without a credit
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [fails, setFails] = useState(0) // each resets the credit to what is saved
  const heading = useRef(null)
  const credit = useRef(null)
  const { on, hidden } = creature.share || {}
  const { mixed, steps = [] } = creature
  const [items, setItems] = useState({}) // the published content on it, by game_id: entries that share one share a book, and so a licence
  useEffect(() => {
    if (!mixed) return
    let alive = true
    for (const ref of steps.map(broughtBy).filter(Boolean)) {
      pfsrd2.item(ref).then((e) => alive && setItems((was) => ({ ...was, [ref.game_id]: e })), () => {}) // not named, then
    }
    return () => {
      alive = false
    }
  }, [mixed, steps])

  const run = async (call) => {
    setBusy(true)
    setError(null)
    const e = await call()
    setBusy(false)
    if (e) {
      setFails((n) => n + 1)
      setError(e.status ? `That wasn't saved: ${errorMessage(e).replace('author_name', 'that name')}.` : 'The connection dropped, so that may not be saved. Reload the page to see.')
      return false
    }
    return true
  }
  const finish = async (call) => {
    if (!(await run(call))) return
    setAsking(false)
    heading.current?.focus() // the button that was pressed is gone
  }
  const share = (e) => {
    e.preventDefault()
    if (author.trim()) return finish(() => onShare(author.trim()))
    setMissing(true)
    credit.current.focus()
  }
  // Never disabled: pressing it may first save the credit, and it waits its turn.
  const stop = <button type="button" onClick={() => finish(onStop)}>Stop sharing</button>
  const { license } = creature.json || {}
  const books = booksIn(license)
  // As the API decides it: templates and printed options are published, so they aren't the GM's.
  const original = !creature.base || (creature.results || []).some((r) => ['applied', 'pending'].includes(r.status) && !published(creature.steps.find((s) => s.id === r.step)))
  const list = (names) => new Intl.ListFormat('en-GB').format(names)
  // Why it's mixed.
  const [own, ...more] = [...new Set(licencesIn(license))]
  const both = more.length ? `content under both the ${own} and the ${list(more)}` : null // else the rules service couldn't say
  const others = both ? unfitIn(creature, items) : []
  const unfit = others.length ? (
    <>
      <p>The creature itself is under the {own}. {others.length === 1 ? "This isn't" : "These aren't"}:</p>
      <ul className="mixing">{others.map((s) => <li key={s.id}><button type="button" className="link" onClick={() => onFix(s)}>{stepLabel(s)}</button></li>)}</ul>
    </>
  ) : null

  let body
  if (hidden) {
    body = (
      <>
        <p>A moderator has hidden this creature from the community, so only you can see it.</p>
        {on ? stop : null}
      </>
    )
  } else if (on) {
    body = (
      <>
        <p>
          {!mixed ? `Shared with the community, credited to ${creature.share.author_name}. Changes you make show there; games that already added it keep their copy until the GM updates it.` : `Sharing is on, but only you can see it: ${both ? `it has ${both}` : "its licence couldn't be worked out just now"}.`}
        </p>
        {mixed ? unfit : null}
        <NameField key={`${fails} ${creature.share.author_name}`} label="Credit as" name={creature.share.author_name} maxLength={maxAuthor} onRename={(to) => run(() => onShare(to))} />
        <div className="row">
          {mixed ? null : <button type="button" onClick={onOpen}>See its community page</button>}
          {stop}
        </div>
      </>
    )
  } else if (!Number.isInteger(creature.level)) {
    body = <p className="mute">It can't be shared yet: it has no finished stat block.</p>
  } else if (mixed) {
    body = (
      <>
        <p>{both ? `This creature has ${both}, so it can't be shared. It's yours to use.` : "Its licence couldn't be worked out just now, so it can't be shared yet. Reload the page to try again."}</p>
        {unfit}
      </>
    )
  } else if (!asking) {
    body = <button type="button" onClick={() => { setAuthor(creature.share?.author_name || ''); setMissing(false); setError(null); setAsking(true) }}>Share with the community</button>
  } else {
    body = (
      <form className="notice" noValidate onSubmit={share}>
        <label className="name-field">
          <span>Credit as</span>
          <input ref={credit} autoFocus required value={author} maxLength={maxAuthor} aria-invalid={missing && !author.trim()} aria-describedby="credit-hint" onChange={(e) => setAuthor(e.target.value)} />
        </label>
        <p id="credit-hint" className={missing && !author.trim() ? 'error' : 'mute'}>Required. Everyone sees it, so use a name, not an email address.</p>
        <p>
          Anyone will be able to find and read {creature.name}.{license ? ` It goes out under the ${list(licencesIn(license))}${books.length ? `, crediting ${list(books)}` : ''}${original ? ', with a copyright line in your name for what you added' : ''}.` : ''}
        </p>
        <div className="row">
          <button type="submit" className="primary" disabled={busy}>Share it</button>
          <button type="button" disabled={busy} onClick={() => setAsking(false)}>Not now</button>
        </div>
      </form>
    )
  }
  return (
    <section className="sharing" aria-labelledby="sharing">
      <h3 id="sharing" ref={heading} tabIndex={-1}>Sharing</h3>
      {body}
      {error ? <p className="error" role="alert">{error}</p> : null}
    </section>
  )
}
