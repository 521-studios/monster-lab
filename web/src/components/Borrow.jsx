import { useEffect, useMemo, useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { borrowStep, hasSame, movePart, partsOf } from '../borrow.js'
import { levelOf } from '../numbers.js'
import { EDITIONS } from '../roadmaps.js'
import Popup from './Popup.jsx'
import { Editions, Send, form, tidy, useBoth } from './form.jsx'

const minus = (n) => String(n).replace('-', '−')

// Takes one part of a published creature for this one: find the creature, choose the part,
// then see it as it will read here. onBorrow(step) saves it.
export default function Borrow({ creature, edition, toSharing, settled, onBorrow, onClose }) {
  const [donor, setDonor] = useState(null) // { game_id, version, name, edition }
  const [part, setPart] = useState(null)
  return (
    <Popup name={donor ? `Borrow from ${donor.name}` : 'Borrow from a creature'} onClose={onClose}>
      {!donor ? <Find {...{ edition, toSharing }} onPick={setDonor} /> : (
        <Parts key={donor.game_id} {...{ donor, creature, edition, toSharing, settled, part, onBorrow }} onPart={setPart} onDonor={(d) => { setPart(null); setDonor(d) }} />
      )}
    </Popup>
  )
}

function Find({ edition, toSharing, onPick }) {
  const [q, setQ] = useState('')
  const [from, setFrom] = useState(edition)
  const text = tidy(q)
  const { rows, others, elsewhere, looked, error } = useBoth('creatures', text, from)
  const shut = (e) => e !== edition && toSharing // a shared creature can't take the other edition's
  const row = (r) => (
    <li key={r.game_id}>
      <button type="button" disabled={Boolean(shut(r.edition))} onClick={() => onPick(r)}>
        <b>{r.name}</b> <small>Creature {minus(r.level ?? '?')}</small>
        <small className="about mute">{r.source}</small>
      </button>
    </li>
  )
  return (
    <div className="picker">
      <input type="search" autoFocus value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} placeholder="Find a creature" aria-label="Find a creature" />
      <Editions own={edition} value={from} onChange={setFrom} toSharing={toSharing} />
      {error ? <p className="error" role="alert">{error.replace(/ You can still.*/, '')}</p> : null}
      {looked && !rows.length && !others.length ? <p>No creature matches “{text}”.</p> : null}
      {rows.length || others.length ? (
        <ul>
          {rows.map(row)}
          {others.length ? <li className="mute">In {EDITIONS[elsewhere]}</li> : null}
          {others.map(row)}
        </ul>
      ) : null}
    </div>
  )
}

function Parts({ donor, creature, edition, toSharing, settled, part, onPart, onDonor, onBorrow }) {
  const [got, setGot] = useState(null) // { entry } or { error }
  const [twin, setTwin] = useState(null) // the same creature in this one's edition
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let alive = true
    setGot(null)
    pfsrd2.item(donor.game_id, donor.version).then(
      (entry) => {
        if (!alive) return
        setGot({ entry })
        const link = entry.alternate_link
        if (donor.edition !== edition && link?.aonid) pfsrd2.linked(link).then((t) => alive && t && setTwin({ ...t, edition }), () => {}) // only an offer
      },
      (e) => alive && setGot({ error: errorMessage(e) }),
    )
    return () => {
      alive = false
    }
  }, [donor, tries])
  const groups = useMemo(() => (got?.entry ? partsOf(got.entry, creature) : []), [got, creature])
  if (!got) return <p className="mute">Loading…</p>
  if (got.error) return <p className="error" role="alert">Couldn't load {donor.name}: {got.error}. <button type="button" onClick={() => setTries(tries + 1)}>Try again</button></p>
  // Looked up again, as an undo can change what the creature has of it.
  const now = part && groups.flatMap((g) => g.parts).find((p) => p.item === part.item)
  if (now) return <Confirm {...{ donor, creature, part: now, settled, onBorrow }} from={levelOf(got.entry)} mixes={donor.edition !== edition} onBack={() => onPart(null)} />
  return (
    <div className="picker parts">
      <p className="mute">
        Creature {minus(levelOf(got.entry))}, {EDITIONS[donor.edition]}. <button type="button" className="link again" autoFocus onClick={() => onDonor(null)}>Choose another</button>
      </p>
      {donor.edition === edition ? null : twin ? (
        <p>{twin.name} is also in {EDITIONS[edition]}, like this creature. <button type="button" className="link" onClick={() => onDonor(twin)}>Use that one</button></p>
      ) : null}
      <ul>
        {groups.map(({ label, parts }) => [
          <li key={label} className="mute">{label}</li>,
          ...parts.map((p, i) => (
            <li key={`${label} ${i}`}>
              <button type="button" onClick={() => onPart(p)}>
                <b>{p.name}</b>{p.has ? <small> already has {p.has.same || !p.has.about || p.about ? 'it' : p.has.about}</small> : null}
                {p.about ? <small className="about mute">{p.about}</small> : null}
              </button>
            </li>
          )),
        ])}
      </ul>
    </div>
  )
}

function Confirm({ donor, creature, part, from, mixes, settled, onBack, onBorrow }) {
  const [printed, setPrinted] = useState(false)
  const to = levelOf(creature)
  const move = useMemo(() => movePart(part, from, to), [part, from, to])
  const { item, about } = printed ? part : move
  const { has } = part
  const same = hasSame(part, item)
  const goes = move.moved.length > 0
  return (
    <form {...form(() => settled && !same && onBorrow(borrowStep(creature, donor, part, item, printed ? [] : [...move.left, move.high].filter(Boolean))))}>
      <p>
        <b>{part.name}</b> <button type="button" className="link again" autoFocus onClick={onBack}>Choose another part</button>
        {about ? <small className="about">{about}</small> : null}
      </p>
      {same ? <p role="status">This creature already has it, so there's nothing to add.</p> : has ? <p role="status">Replaces its {part.what === 'Strike' ? `${part.name}: ${has.about} → ${about}` : has.about && part.what !== 'spells' ? `${has.about} → ${part.name}` : part.name}</p> : null}
      {goes ? <p>{printed ? `Numbers as printed for level ${minus(from)}.` : `Moved from level ${minus(from)} to ${minus(to)}: ${move.moved.join(', ')}`}</p> : null}
      {!printed && !same && move.left.length ? <div><p className="mute">Check {move.left.length === 1 ? 'this' : 'these'}, which can't be moved:</p><ul className="left">{move.left.map((t) => <li key={t}>{t} stays as printed</li>)}</ul></div> : null}
      {!printed && !same && move.high ? <p className="mute">Check {move.high}: it adds more than most Strikes do at level {minus(to)}.</p> : null}
      {goes ? <label className="keep"><input type="checkbox" checked={printed} onChange={(e) => setPrinted(e.target.checked)} /> Keep the printed numbers</label> : null}
      {mixes && !same ? <p className="mute">{donor.name} is {EDITIONS[donor.edition]}. Borrowing from it mixes editions, so this creature can't be shared.</p> : null}
      <Send disabled={!settled || same}>Borrow it</Send>
    </form>
  )
}
