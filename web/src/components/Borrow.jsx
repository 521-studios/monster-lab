import { useEffect, useMemo, useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { KINDS, borrowSteps, fewerDice, hasSame, lineIn, movePart, partsOf, strikeWithLine, swappable, whole } from '../borrow.js'
import { lineOf } from '../gear.js'
import { levelOf } from '../numbers.js'
import { strikeText } from '../strikes.js'
import { EDITIONS } from '../roadmaps.js'
import { idOf } from '../ids.js'
import { licencesIn } from '../licence.js'
import Popup from './Popup.jsx'
import { Editions, Send, form, tidy, useBoth } from './form.jsx'

const minus = (n) => String(n).replace('-', '−')

// Takes parts of a published creature for this one: find the creature, choose a part, then see
// it as it will read here. It can be borrowed then, or kept while others are chosen.
// onBorrow(steps) saves them as one change. draft is a ref that outlives the box, which a press
// outside closes: { donor, chosen } while parts are chosen, or null. kind is the only kind of part
// it lists at first, when it was opened from that kind's place on the stat block, and at is that
// place: its group comes first. licence is the creature's, and toSharing is there if it's shared: it takes the GM to Sharing. gear: the app keeps the creature's gear, so weapons aren't borrowed.
export default function Borrow({ creature, licence, edition, toSharing, settled, draft, gear, kind, at, onBorrow, onClose }) {
  const [donor, setDonor] = useState(draft.current?.donor ?? null) // { entry_id, game_id, version, name, edition }
  const [part, setPart] = useState(null)
  return (
    <Popup name={donor ? `Borrow from ${donor.name}` : 'Borrow from a creature'} onClose={onClose}>
      {!donor ? <Find edition={edition} onPick={setDonor} /> : (
        <Parts key={idOf(donor)} {...{ donor, creature, licence, edition, toSharing, settled, part, draft, gear, kind, at, onBorrow }} onPart={setPart} onDonor={(d) => { draft.current = null; setPart(null); setDonor(d) }} />
      )}
    </Popup>
  )
}

function Find({ edition, onPick }) {
  const [q, setQ] = useState('')
  const [from, setFrom] = useState(edition)
  const text = tidy(q)
  const { rows, others, elsewhere, looked, error } = useBoth('creatures', text, from)
  const row = (r) => (
    <li key={idOf(r)}>
      <button type="button" onClick={() => onPick(r)}>
        <b>{r.name}</b> <small>Creature {minus(r.level ?? '?')}</small>
        <small className="about mute">{r.source}</small>
      </button>
    </li>
  )
  return (
    <div className="picker">
      <input type="search" autoFocus value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} placeholder="Find a creature" aria-label="Find a creature" />
      <Editions value={from} onChange={setFrom} />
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

const focusOn = (el) => el?.focus() // once, as it appears

function Parts({ donor, creature, licence, edition, toSharing, settled, part, draft, gear, kind, at, onPart, onDonor, onBorrow }) {
  const [got, setGot] = useState(null) // { entry } or { error }
  const [twin, setTwin] = useState(null) // the same creature in this one's edition
  const [tries, setTries] = useState(0)
  const [only, setOnly] = useState(kind)
  const [chosen, setChosen] = useState(draft.current?.chosen ?? []) // parts chosen so far: [{ n, printed, dice, over }]
  const setKept = (to) => {
    setChosen(to)
    draft.current = to.length ? { donor, chosen: to } : null
  }
  useEffect(() => {
    let alive = true
    setGot(null)
    pfsrd2.item(donor).then(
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
  const is = useMemo(() => (got?.entry ? whole(creature, got.entry) : []), [got, creature])
  if (!got) return <p className="mute">Loading…</p>
  if (got.error) return <p className="error" role="alert">Couldn't load {donor.name}: {got.error}. <button type="button" onClick={() => setTries(tries + 1)}>Try again</button></p>
  // Looked up again, as an undo can change what the creature has of it.
  const all = groups.flatMap((g) => g.parts)
  const kept = chosen.filter((k) => borrowSteps(creature, donor, got.entry, [k]).length) // a redo can give the creature one of them
  const instead = (k) => k.over && swappable(creature).find((t) => t.lab_id === k.over)
  const here = (g) => only && g.parts.some((p) => p.path === at && p.what === only)
  const weapon = (p) => gear && p.what === 'Strike' && Boolean(lineOf(got.entry, p.item))
  const listed = groups.map((g) => ({ ...g, parts: g.parts.filter((p) => !only || p.what === only) })).filter((g) => g.parts.length).sort((a, b) => here(b) - here(a))
  const n = part ? all.findIndex((p) => p.item === part.item) : -1
  const others = kept.filter((k) => k.n !== n) // the part can be a chosen one, to change how it comes
  const withPart = (how) => (others.length < kept.length ? kept.map((k) => (k.n === n ? { n, ...how } : k)) : [...kept, { n, ...how }])
  const mixes = <Mixes {...{ donor, licence, toSharing }} from={got.entry.license} />
  const borrow = (picks) => {
    const steps = borrowSteps(creature, donor, got.entry, picks)
    if (settled && steps.length) onBorrow(steps)
  }
  if (n >= 0)
    return (
      <Confirm
        {...{ donor, creature, settled, mixes }}
        part={all[n]}
        pick={kept.find((k) => k.n === n)}
        items={(how) => lineIn(creature, got.entry, how ? withPart(how) : others, n)}
        own={all[n].what === 'trait' && !all[n].has ? swappable(creature).filter((t) => !others.some((k) => k.over === t.lab_id)) : []}
        from={levelOf(got.entry)}
        others={others.length}
        onBack={() => onPart(null)}
        onKeep={(how) => { setKept(withPart(how)); onPart(null) }}
        onBorrow={(how) => borrow(withPart(how))}
      />
    )
  return (
    <div className="picker parts">
      <p className="mute">
        Creature {minus(levelOf(got.entry))}, {EDITIONS[donor.edition]}. {kept.length ? null : <button type="button" className="link again" autoFocus onClick={() => onDonor(null)}>Choose another</button>}
      </p>
      {kept.length ? (
        <form {...form(() => borrow(kept))}>
          <div className="kept">
            <p key={kept.length} ref={focusOn} tabIndex={-1}>{kept.length} {kept.length === 1 ? 'part' : 'parts'} chosen</p>
            <ul>
              {kept.map((k) => (
                <li key={k.n}>
                  <button type="button" className="link again" onClick={() => onPart(all[k.n])}>{all[k.n].name}</button>{k.printed ? ', printed numbers' : ''}{k.dice ? `, listed as ${lineIn(creature, got.entry, kept, k.n).line.name}` : ''}{instead(k) ? `, in place of ${instead(k).name}` : ''} <button type="button" className="link again" aria-label={`Leave out ${all[k.n].name}`} onClick={() => setKept(kept.filter((x) => x !== k))}>Leave out</button>
                </li>
              ))}
            </ul>
          </div>
          {mixes}
          <Send disabled={!settled}>{kept.length === 1 ? 'Borrow it' : `Borrow all ${kept.length}`}</Send>
        </form>
      ) : null}
      {donor.edition === edition || kept.length ? null : twin ? (
        <p>{twin.name} is also in {EDITIONS[edition]}, like this creature. <button type="button" className="link" onClick={() => onDonor(twin)}>Use that one</button></p>
      ) : null}
      {kept.length || only || !is.length ? null : (
        <p>
          <button type="button" onClick={() => setKept(is)}>Choose what makes it what it is</button>
          <small className="about mute">Its traits, size, senses, abilities, natural attacks and the like. This creature keeps its own level, numbers, skills, weapons and spells. You can leave any of it out before you borrow.</small>
        </p>
      )}
      <ul>
        {listed.map(({ label, parts }) => [
          <li key={label} className="mute">{label}{parts.some(weapon) ? '. Weapons are added with the creature’s items, not here.' : ''}</li>,
          ...parts.map((p, i) => (
            <li key={`${label} ${i}`}>
              <button type="button" disabled={weapon(p) || kept.some((k) => all[k.n] === p)} onClick={() => onPart(p)}>
                <b>{p.name}</b>{kept.some((k) => all[k.n] === p) ? <small> chosen</small> : p.has ? <small> already has {p.has.same || !p.has.about || p.about ? 'it' : p.has.about}</small> : null}
                {p.about ? <small className="about mute">{p.about}</small> : null}
              </button>
            </li>
          )),
        ])}
      </ul>
      {only && !listed.length ? <p>{donor.name} has no {KINDS[only]} to borrow.</p> : null}
      {only ? <button type="button" className="link again" onClick={() => setOnly(null)}>Show all its parts</button> : null}
    </div>
  )
}

// Says when borrowing would put the creature under both licences. from is the donor's, and licence the creature's.
export function Mixes({ donor, from, licence, toSharing }) {
  const own = licencesIn(licence)
  const [theirs] = licencesIn(from)
  if (!own.length || !theirs || own.includes(theirs)) return null
  return toSharing ? (
    <p className="unshare">{donor.name} is under the {theirs}. This creature is shared under the {own[0]}, so it can't borrow from it. <button type="button" className="link" onClick={toSharing}>Stop sharing</button> it first.</p>
  ) : <p className="mute">{donor.name} is under the {theirs}, and this creature is under the {own[0]}. If you borrow from it, this creature can't be shared.</p>
}

const DICE = ['no dice', 'one die', 'two dice', 'three dice', 'four dice']

// items(how): borrow.js's lineIn for the part with those already chosen, or for only those without how.
// own: the creature's traits that this one can take the place of.

function Confirm({ donor, creature, part, pick, items, own, from, mixes, others, settled, onBack, onKeep, onBorrow }) {
  const [printed, setPrinted] = useState(Boolean(pick?.printed))
  const [without, setWithout] = useState(Boolean(pick?.dice)) // the rune that the Strike hasn't the dice for
  const [over, setOver] = useState(pick?.over ?? '')
  const to = levelOf(creature)
  const move = useMemo(() => movePart(part, from, to), [part, from, to])
  const { item, about: words } = printed ? part : move
  const { has } = part
  const same = hasSame(part, item)
  const goes = move.moved.length > 0
  const before = items()
  const as = same ? undefined : items({ printed })
  const full = as && (pick?.dice ? as.of : as.line) // a chosen one that asked for a lower rune can take that back
  const fewer = as && (pick?.dice || !as.has) && fewerDice(full, item)
  // If a chosen Strike has already brought the rune down, this one asks for it too, in case that one is left out.
  const dice = fewer ? (without ? fewer.rolls : undefined) : !pick && as && as.line !== as.of ? fewerDice(as.of, item)?.rolls : undefined
  const how = { printed, dice, ...(over ? { over } : {}) }
  const line = dice ? items(how) : as
  const news = line && (!before || before.text !== line.text || before.old !== line.old)
  const about = line && line.line !== line.of ? strikeText(strikeWithLine(item, line).attack) : words
  return (
    <form {...form(() => settled && !same && onBorrow(how))}>
      <p>
        <b>{part.name}</b> <button type="button" className="link again" autoFocus onClick={onBack}>Choose another part</button>
        {about && part.about ? <small className="about">{about}</small> : null}
      </p>
      {same ? <p role="status">This creature already has it, so there's nothing to add.</p> : has ? <p role="status">Replaces its {part.what === 'Strike' ? `${part.name}: ${has.about} → ${about}` : has.about && part.what !== 'spells' ? `${has.about} → ${about || part.name}` : part.name}</p> : null}
      {news && (dice || !line.has) ? <p>{line.has ? `Its ${line.line.name} stays in the items.` : line.old ? `Its ${line.old.name} becomes ${line.text} in the items.` : `Adds ${line.text} to the items.`}</p> : null}
      {fewer ? <p className="mute">{full.name} rolls {DICE[fewer.runes]}, but this Strike rolls {DICE[fewer.rolls] ?? fewer.rolls}.</p> : null}
      {fewer ? <label className="keep"><input type="checkbox" checked={without} onChange={(e) => setWithout(e.target.checked)} /> List it as {items({ printed, dice: fewer.rolls }).line.name}</label> : null}
      {pick?.dice && !without && as?.line !== as?.of ? <p className="mute">Another chosen Strike still lists it as {as.line.name}.</p> : null}
      {own.length ? (
        <label className="item-field">
          <span>Takes the place of</span>
          <select value={over} onChange={(e) => setOver(e.target.value)}>
            <option value="">Nothing: add it to the others</option>
            {own.map((t) => <option key={t.lab_id} value={t.lab_id}>{t.name}</option>)}
          </select>
        </label>
      ) : null}
      {goes ? <p>{printed ? `Numbers as printed for level ${minus(from)}.` : `Moved from level ${minus(from)} to ${minus(to)}: ${move.moved.join(', ')}`}</p> : null}
      {!printed && !same && move.left.length ? <div><p className="mute">Check {move.left.length === 1 ? 'this' : 'these'}, which can't be moved:</p><ul className="left">{move.left.map((t) => <li key={t}>{t} stays as printed</li>)}</ul></div> : null}
      {!printed && !same && move.high ? <p className="mute">Check {move.high}: it adds more than most Strikes do at level {minus(to)}.</p> : null}
      {goes ? <label className="keep"><input type="checkbox" checked={printed} onChange={(e) => setPrinted(e.target.checked)} /> Keep the printed numbers</label> : null}
      {same ? null : mixes}
      <div className="row">
        <Send disabled={!settled || same}>{others ? `Borrow all ${others + 1}` : 'Borrow it'}</Send>
        <button type="button" disabled={same} onClick={() => onKeep(how)}>{others ? 'Borrow more with them' : 'Borrow more with it'}</button>
      </div>
    </form>
  )
}
