import { useRef, useState } from 'react'
import { errorMessage } from '../api/errors.js'
import { focusTitle } from '../focus.js'
import { booksIn, licencesIn } from '../licence.js'
import NameField from './NameField.jsx'
import UnderEach from './UnderEach.jsx'

const maxAuthor = 100

// Whether everyone can see this creature. onShare(author) and onStop() resolve to the
// error, if there was one. community: whether it's open to them. While it isn't, only one that's shared has this, to change or stop.
export default function Sharing({ creature, community, onShare, onStop, onOpen }) {
  const [asking, setAsking] = useState(false)
  const [author, setAuthor] = useState('')
  const [missing, setMissing] = useState(false) // Share was pressed without a credit
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [fails, setFails] = useState(0) // each resets the credit to what is saved
  const heading = useRef(null)
  const credit = useRef(null)
  const { on, hidden } = creature.share || {}

  if (!community && !on) return null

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
    community ? heading.current?.focus() : focusTitle() // the button that was pressed is gone, and with the community closed so is all of this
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
  const { original } = creature
  const list = (names) => new Intl.ListFormat('en-GB').format(names)
  const under = <UnderEach licence={license} />

  const kept = <p id="credit-kept" className="mute">Copies of this creature, and games that add it, keep it and the name even if you stop sharing it or delete your account.</p>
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
        <p>Shared with the community, credited to {creature.share.author_name}. Changes you make show there. Anyone can make their own copy, with every change you have switched on, including text you've since replaced. Those copies stay as they are; games that added it keep theirs until the GM updates it.</p>
        {under}
        <NameField key={`${fails} ${creature.share.author_name}`} label="Credit as" name={creature.share.author_name} maxLength={maxAuthor} aria-describedby="credit-kept" onRename={(to) => run(() => onShare(to))} />
        {kept}
        <div className="row">
          <button type="button" onClick={onOpen}>See its community page</button>
          {stop}
        </div>
      </>
    )
  } else if (!Number.isInteger(creature.level)) {
    body = <p className="mute">It can't be shared yet: it has no finished stat block.</p>
  } else if (!asking) {
    body = <button type="button" onClick={() => { setAuthor(creature.share?.author_name || ''); setMissing(false); setError(null); setAsking(true) }}>Share with the community</button>
  } else {
    body = (
      <form className="notice" noValidate onSubmit={share}>
        <label className="name-field">
          <span>Credit as</span>
          <input ref={credit} autoFocus required value={author} maxLength={maxAuthor} aria-invalid={missing && !author.trim()} aria-describedby="credit-hint credit-kept" onChange={(e) => setAuthor(e.target.value)} />
        </label>
        <p id="credit-hint" className={missing && !author.trim() ? 'error' : 'mute'}>Required. Everyone sees it, so use a name, not an email address.</p>
        <p>
          Anyone will be able to find and read {creature.name}, and make their own copy. A copy has every change you have switched on, including text you've since replaced.{license ? ` It goes out under ${list(licencesIn(license).map((l) => `the ${l}`))}${books.length ? `, crediting ${list(books)}` : ''}${original ? ', with a copyright line in your name for what you added' : ''}.` : ''}
        </p>
        {kept}
        {under}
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

// In its place for a creature that's only in this browser: what sharing it takes first. onSignIn: null when they're signed in.
// onCopy: opens the offer to copy it, or null.
export function ShareFirst({ community, onSignIn, onCopy }) {
  if (!community) return null
  return (
    <section className="sharing" aria-labelledby="sharing">
      <h3 id="sharing">Sharing</h3>
      <p>{onSignIn ? <><button type="button" className="link" onClick={onSignIn}>Sign in</button> to share it.</> : <>{onCopy ? <button type="button" className="link" onClick={onCopy}>Copy it to your account</button> : 'Copy it to your account'} to share it.</>}</p>
    </section>
  )
}
