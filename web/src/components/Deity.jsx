import { useEffect, useId, useRef, useState } from 'react'
import { Markdown } from '@521studios/pfsrd2-display'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { bareName, capital, chosen, droppedText, headingOf, manyOf, matching, missingText, noteOf, recordIn, rowsOf, withAnswer } from '../deities.js'
import { idOf } from '../ids.js'
import { EDITIONS } from '../roadmaps.js'
import { Editions, OtherEdition } from './form.jsx'

const countOf = (n) => `${n} ${n === 1 ? 'deity' : 'deities'}`

// Finds a deity, in the edition that spec (the option's choose_deity) names first. On a touch screen the focus goes to the
// whole of it, as a keyboard would cover the list.
export function DeityPicker({ spec, onPick, onClose }) {
  const own = spec.from?.edition ?? 'remastered'
  const [from, setFrom] = useState(own)
  const [lists, setLists] = useState({}) // edition: its rows, or { error }
  const [q, setQ] = useState('')
  const [said, setSaid] = useState('')
  const root = useRef(null)
  const [quiet] = useState(() => window.matchMedia('(pointer: coarse)').matches)
  useEffect(() => { if (quiet) root.current.focus({ preventScroll: true }) }, [])
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const load = (edition) => {
    setLists((l) => ({ ...l, [edition]: undefined }))
    pfsrd2.deities(edition).then((r) => rowsOf(r, spec.except), (e) => ({ error: errorMessage(e) })).then((got) => alive.current && setLists((l) => ({ ...l, [edition]: got })))
  }
  const list = lists[from]
  const hits = Array.isArray(list) ? matching(list, q) : null
  const elsewhere = Object.keys(EDITIONS).find((k) => k !== from)
  const need = hits && !hits.length ? elsewhere : from // the other's too, to say how many it has
  useEffect(() => { if (!(need in lists)) load(need) }, [need])
  const others = Array.isArray(lists[elsewhere]) ? matching(lists[elsewhere], q).length : 0
  const count = hits?.length
  useEffect(() => { // once typing stops
    const timer = setTimeout(() => setSaid(count === undefined ? '' : countOf(count)), 600)
    return () => clearTimeout(timer)
  }, [count, q])
  const close = (e) => { e.stopPropagation(); onClose() } // an app around the editor may close on Escape too
  return (
    <div className="picker deities" ref={root} role="group" aria-label="Deities" tabIndex={-1} onKeyDown={(e) => e.key === 'Escape' && close(e)}>
      <input type="search" autoFocus={!quiet} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a deity" aria-label="Find a deity" />
      <Editions value={from} onChange={setFrom} />
      <p className="mute">{hits ? countOf(count) : '\u00a0'}</p>
      <p className="unseen" role="status">{said}</p>
      {list?.error ? <p className="error" role="alert">Couldn't load the deities: {list.error} <button type="button" onClick={() => load(from)}>Try again</button></p> : !hits ? <p className="mute">Loading…</p> : null}
      {hits && !hits.length ? (
        others ? <p>No {from} deity matches “{q}”. <button type="button" onClick={() => { root.current.focus({ preventScroll: true }); setFrom(elsewhere) }}>Show {others} {elsewhere}</button></p>
          : elsewhere in lists && lists[elsewhere] ? <p>No {lists[elsewhere].error ? `${from} ` : ''}deity matches “{q}”.</p> : <p className="mute">Loading…</p>
      ) : null}
      <ul>
        {hits?.map((d) => (
          <li key={idOf(d)}>
            <button type="button" onClick={() => onPick(d)}>
              <b>{d.name}</b> <OtherEdition own={own} row={{ edition: from }} />
              <small className="about">{[d.category, d.source].filter(Boolean).join(' · ')}</small>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={close}>Cancel</button>
    </div>
  )
}

// What the deity of a choice leaves open: its questions, as the engine lists them. dropped: say what it doesn't offer of
// what was picked for the one before. workedOut: whether what the rules say is about this deity yet.
export function DeityQuestions({ params, choice, workedOut, dropped, onAnswer }) {
  const at = useId()
  const { questions = [], dropped_answers: gone = [] } = choice
  const name = bareName(recordIn(params, choice.id).name)
  const lines = (list) => list.map((d, i) => <p key={i} className={questions.some((q) => q.id === d.id) ? 'todo' : undefined} role="status">{droppedText(d, name, questions)}</p>)
  const left = dropped && workedOut ? gone : []
  return (
    <div className="deity">
      {missingText(workedOut ? choice.missing : [], name).map((t) => <p key={t} className="mute">{t}</p>)}
      {lines(left.filter((d) => !questions.some((q) => q.id === d.id)))}
      {questions.map((q) => {
        const now = chosen(params, choice.id, q)
        const many = manyOf(q)
        const full = q.count > 1 && now.length >= q.count && q.count < q.options.length
        const note = noteOf(q)
        return (
          <fieldset className="choice" key={q.id}>
            <legend>{headingOf(q)}</legend>
            {note ? <p className="mute"><Markdown text={note} /></p> : null}
            {lines(left.filter((d) => d.id === q.id))}
            <div className="options">
              {q.count > 1 ? <p className="mute" role="status">{full ? `${now.length} of ${q.count} picked: untick one to pick another.` : ''}</p> : null}
              {q.options.map((o) => {
                const on = now.includes(o)
                const label = (
                  <label key={o.id ?? idOf(o)}>
                    <input type={many ? 'checkbox' : 'radio'} name={`${at} ${q.id}`} checked={on} disabled={!on && full} onChange={() => onAnswer((p) => withAnswer(p, choice.id, q, o))} />
                    <span>{capital(o.name)}</span>
                  </label>
                )
                return o.id ? label : <Domain key={idOf(o)} o={o}>{label}</Domain>
              })}
            </div>
          </fieldset>
        )
      })}
    </div>
  )
}

// A domain, whose text and spells load when they're asked for.
function Domain({ o, children }) {
  const [open, setOpen] = useState(false)
  const [entry, setEntry] = useState(null)
  const id = useId()
  const load = () => {
    setEntry(null)
    pfsrd2.item(o).then(setEntry, (e) => setEntry({ error: errorMessage(e) }))
  }
  const d = entry?.domain
  return (
    <div className={open ? 'option open' : 'option'}>
      {children}
      <button type="button" className="link" aria-label={`Read ${o.name}`} aria-expanded={open} aria-controls={id} onClick={() => { if (!open && !d) load(); setOpen(!open) }}>Read</button>
      <div id={id} hidden={!open} className="rules">
        {entry?.error ? <p className="error" role="alert">Couldn't load it: {entry.error} <button type="button" onClick={load}>Try again</button></p> : !entry ? <p className="mute">Loading…</p> : null}
        {d?.text ? <Markdown text={d.text} /> : null}
        {d ? <p><b>Domain spell</b> {d.domain_spell?.name}; <b>Advanced</b> {d.advanced_domain_spell?.name}</p> : null}
      </div>
    </div>
  )
}
