import { useEffect, useMemo, useRef, useState } from 'react'
import { lab } from '../api/lab.js'
import { errorMessage } from '../api/errors.js'
import { focusTitle } from '../focus.js'
import { local, localStore } from '../local.js'
import { came } from '../store.js'
import DeleteCreature from './DeleteCreature.jsx'
import Editor from './Editor.jsx'
import Paper from './Paper.jsx'

// A creature kept in this browser (../local.js). onChange: it was saved, or it went. onSignIn: null when they're
// signed in. onCopy: opens the offer to copy it, or null.
export default function LocalCreature({ id, titleActions, onChange, onDeleted, onNew, onSignIn, onCopy }) {
  const [{ record, refusal }, setNow] = useState(() => ({ record: local.read(id) }))
  const [made, setMade] = useState(null) // what the server made of it as it is now
  const [behind, setBehind] = useState(null) // { why, status }: the server isn't answering
  const [tries, setTries] = useState(0)
  const [, redraw] = useState(0)
  const latest = useRef(0) // counts changes, so an older answer is dropped
  const hurry = useRef(() => {}) // tries again now
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => { here.current = false }
  }, [])
  const told = useRef(onChange)
  told.current = onChange

  const store = useMemo(() => record && !record.unreadable && localStore({
    record,
    kept: local,
    replay: lab.replay,
    wait: (ms) => new Promise((done) => {
      const t = setTimeout(done, ms)
      hurry.current = () => { clearTimeout(t); done() }
    }),
    on: {
      open: () => here.current,
      changed() { latest.current += 1; setMade(null); redraw((n) => n + 1); told.current() },
      made(r) { setMade(r); setBehind(null); told.current() },
      behind: (why, status) => setBehind({ why, status }),
      reopen(next, why) { latest.current += 1; setMade(null); setBehind(null); setNow({ record: next, refusal: why }); told.current() },
    },
  }), [record])

  useEffect(() => {
    if (!store) return
    const at = latest.current
    const had = local.read(id) ?? record
    lab.replay({ name: had.name, base: had.base, steps: had.steps, ...came(had) }).then(
      (r) => {
        if (latest.current !== at) return
        if (r.replay === 'done') {
          setMade(r)
          setBehind(null)
          local.summarise(id, r, had)
          told.current()
        } else setBehind({ why: errorMessage(new Error(r.replay_error)) })
      },
      (e) => latest.current === at && setBehind({ why: errorMessage(e), status: e.status }),
    )
    return () => { latest.current += 1 }
  }, [store, tries])

  if (!store) {
    return (
      <div className="alone">
        <p className="error" role="alert">{record ? "This version of Monster Lab can't open this creature. It's still in this browser." : "This creature isn't in this browser."}</p>
        <button type="button" onClick={onNew}>New creature</button>
      </div>
    )
  }
  const note = (
    <>
      {local.keeps(id) ? null : <p className="error" role="alert">This browser won't keep this creature. Export it as a PDF before you leave the page.</p>}
      {behind ? (
        <p className="notice" role="alert">
          {behind.status === 429 ? "That's a lot of changes at once. Try again in a moment." : `The last change isn't finished: ${behind.why}.`}{' '}
          <button type="button" onClick={() => { focusTitle(); setBehind(null); hurry.current(); setTries(tries + 1) }}>Try again</button>
        </p>
      ) : null}
    </>
  )
  return (
    <Editor api={store} id="" {...{ refusal, titleActions, note }}>
      {({ creature, block, settled }) => (
        <>
          {onSignIn && !local.keepsAll() ? null : ( // signing in leaves the page, and would lose one that isn't kept
            <section className="sharing" aria-labelledby="sharing">
              <h3 id="sharing">Sharing</h3>
              <p>{onSignIn ? <><button type="button" className="link" onClick={onSignIn}>Sign in</button> to share it.</> : <>{onCopy ? <button type="button" className="link" onClick={onCopy}>Copy it to your account</button> : 'Copy it to your account'} to share it.</>}</p>
            </section>
          )}
          <Paper block={settled && made ? block : null} name={creature.name} licence={made?.json?.license} from={Boolean(creature.base)} changed={creature.steps.some((s) => s.on)} behind={Boolean(behind)} again="Try again" />
          <DeleteCreature name={creature.name} also="It's only in this browser." onDelete={() => { local.remove(id); onDeleted() }} />
        </>
      )}
    </Editor>
  )
}
