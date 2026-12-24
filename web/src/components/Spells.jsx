import { useEffect, useState } from 'react'
import { SpellCard } from '@521studios/pfsrd2-display'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { nth } from '../choices.js'
import { EDITIONS } from '../roadmaps.js'
import { parse } from '../numbers.js'
import { KINDS, TRADITIONS, addEntry, addSpell, changeFocus, changeOften, changeSlots, entryAt, fixedRank, kindOf, oftenChoices, oftenName, oftenOf, ranksWith, slotsOf, spellAt, spellNote, startNumbers } from '../spells.js'
import { Editions, Field, OtherEdition, Send, form, tidy, useSearch } from './form.jsx'

const capital = (s) => s[0].toUpperCase() + s.slice(1)
const Often = ({ choices, value, onChange, ...more }) => (
  <Field label="How often">
    <select value={value} {...more} onChange={(e) => onChange(e.target.value)}>
      {choices.map((o) => <option key={o} value={o}>{oftenName(o)}</option>)}
    </select>
  </Field>
)

// The rules of the published spell that a printed one links to, once asked for.
export function Rules({ spell }) {
  const link = spell.links?.find((l) => l['game-obj'] === 'Spells' && l.aonid)
  const [open, setOpen] = useState(false)
  const [found, setFound] = useState(null) // { entry } or { error }
  useEffect(() => {
    if (!open || found || !link) return
    let alive = true
    pfsrd2.linked(link).then(
      (row) => alive && setFound(row ? { entry: row.item } : { error: "It isn't in the published rules." }),
      (e) => alive && setFound({ error: `Couldn't load its rules: ${errorMessage(e)}` }),
    )
    return () => {
      alive = false
    }
  }, [open, found, link])
  if (!link) return null
  return (
    <>
      <p><button type="button" className="link rules-link" aria-expanded={open} onClick={() => { setOpen(!open); if (found?.error) setFound(null) }}>{open ? 'Hide its rules' : 'See its rules'}</button></p>
      {!open ? null : !found ? <p className="mute">Loading…</p> : found.error ? <p className="error" role="alert">{found.error}</p> : <div className="spell-rules" data-pf-theme="light"><SpellCard data={found.entry} /></div>}
    </>
  )
}

// One spell on the stat block: where it is, and how often it's cast.
export function SpellForm({ creature, path, target, settled, onSave }) {
  const at = spellAt(creature, path)
  const was = at.list.constant ? 'constant' : oftenOf(at.spell)
  const [often, setOften] = useState(was)
  const usual = at.list.cantrips ? [] : oftenChoices(at.kind, was === 'constant' ? '1' : was)
  const choices = usual.length && at.list.level && (at.kind === 'innate' || was === 'constant') ? [...usual, 'constant'] : usual
  const step = changeOften(target, at, often)
  return (
    <>
      <p className="mute">{capital(at.rank)}, {at.entry.name}</p>
      {choices.length ? (
        <form {...form(() => settled && step && onSave(step))}>
          <Often choices={choices} value={often} onChange={setOften} />
          <Send disabled={!settled || !step}>Save</Send>
        </form>
      ) : null}
    </>
  )
}

// Adds a spell to an entry: finds it, then asks for what the entry needs to know. A cantrip
// or a focus spell takes the entry's rank, so where there's nothing to ask, one tap adds it.
export function AddSpell({ end, creature, edition, settled, onAdd }) {
  const entry = entryAt(creature, end.section)
  const kind = kindOf(entry)
  const [q, setQ] = useState('')
  const [from, setFrom] = useState(edition)
  const [chosen, setChosen] = useState(null)
  const text = tidy(q)
  const { found, error } = useSearch('spells', text, from)
  const named = (s) => s.name.toLowerCase().includes(text.toLowerCase())
  // With nothing of that name in the edition it's looking in, it looks in the other one too.
  const miss = Boolean(text) && found.q === text && !found.rows.some(named)
  const elsewhere = Object.keys(EDITIONS).find((k) => k !== from)
  const other = useSearch('spells', miss ? text : '', elsewhere)
  const looked = other.found.q === text
  const pick = (spell) => {
    const rank = fixedRank(creature, entry, spell)
    if (rank !== null && (spell.cantrip || !oftenChoices(kind).length)) return onAdd(addSpell(end.section, entry, spell, { level: rank }))
    setChosen({ ...spell, own: rank ?? spell.level ?? '', fixed: rank !== null })
  }
  if (chosen) return <SpellDetails {...{ end, entry, kind, chosen, settled, onAdd }} onBack={() => setChosen(null)} />
  const rows = text ? found.rows : []
  const others = miss && looked ? other.found.rows.filter(named) : []
  const same = [...rows, ...others].some((s) => s.name.toLowerCase() === text.toLowerCase())
  const row = (s, badge) => {
    const has = ranksWith(entry, s.name)
    return (
      <li key={s.game_id}>
        <button type="button" disabled={!settled} onClick={() => pick(s)}>
          <b>{s.name}</b> {badge}
          <small className="about mute">{spellNote(s, entry)}{has ? ` · it has this at ${has}` : ''}</small>
        </button>
      </li>
    )
  }
  return (
    <div className="picker">
      <input type="search" autoFocus value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} placeholder="Find a spell, or type its name" aria-label="Find a spell, or type its name" />
      <Editions own={edition} value={from} onChange={setFrom} />
      {error ? <p className="error" role="alert">{error}</p> : null}
      {text ? (
        <ul>
          {rows.map((s) => row(s, <OtherEdition own={edition} value={from} />))}
          {others.length ? <li className="mute">In {EDITIONS[elsewhere]}</li> : null}
          {others.map((s) => row(s))}
          {(error || (found.q === text && (!miss || looked || other.error))) && !same ? (
            <li><button type="button" disabled={!settled} onClick={() => pick({ name: text })}>Add “{text}”<small className="about mute">{kind === 'ritual' ? 'rituals have no published entries yet' : 'by name only, with no rules'}</small></button></li>
          ) : null}
        </ul>
      ) : null}
    </div>
  )
}

function SpellDetails({ end, entry, kind, chosen, settled, onAdd, onBack }) {
  const [level, setLevel] = useState(chosen.own)
  const [often, setOften] = useState('1')
  const choices = oftenChoices(kind)
  const ranks = Array.from({ length: 11 - (chosen.level || 1) }, (_, i) => i + (chosen.level || 1))
  return (
    <form {...form(() => settled && level !== '' && onAdd(addSpell(end.section, entry, chosen, { level, often })))}>
      <p>
        <b>{chosen.name}</b> <button type="button" className="link" onClick={onBack}>Choose another</button>
      </p>
      {chosen.level ? <p className="mute">{spellNote(chosen, entry)}</p> : null}
      {chosen.fixed ? null : (
        <Field label="Rank" hint={level > chosen.level ? `heightened from ${nth(chosen.level)}` : ''}>
          <select autoFocus value={level} onChange={(e) => setLevel(+e.target.value)}>{level === '' ? <option value="" disabled>Choose its rank</option> : null}{ranks.map((r) => <option key={r} value={r}>{nth(r)}</option>)}</select>
        </Field>
      )}
      {choices.length ? <Often choices={kind === 'innate' ? [...choices, 'constant'] : choices} value={often} onChange={setOften} autoFocus={chosen.fixed} /> : null}
      <Send disabled={!settled || level === ''}>Add it</Send>
    </form>
  )
}

const read = (text) => (text.trim() === '' ? null : parse(text) ?? undefined) // a number, null for none, undefined if it can't be used

// Adds an entry, which the GM then fills from its plus.
export function AddSpells({ creature, settled, onAdd }) {
  const [start] = useState(() => startNumbers(creature))
  const [f, setF] = useState({ tradition: start.tradition, kind: 'innate', dc: String(start.dc), attack: String(start.attack), points: '1' })
  const ritual = f.kind === 'ritual'
  const [dc, attack, points] = [read(f.dc), ritual ? null : read(f.attack), read(f.points)]
  const put = (k) => (e) => setF({ ...f, [k]: e.target.value })
  // Books print a DC for a ritual only now and then, so it starts without one.
  const turn = (e) => {
    const kind = e.target.value
    const was = f.kind === 'ritual' ? '' : String(start.dc)
    setF({ ...f, kind, dc: f.dc === was ? (kind === 'ritual' ? '' : String(start.dc)) : f.dc })
  }
  const ok = settled && dc !== undefined && (ritual || dc !== null) && attack !== undefined && (f.kind !== 'focus' || points > 0)
  return (
    <form {...form(() => ok && onAdd(addEntry({ tradition: f.tradition, kind: f.kind, dc, attack, points })))}>
      <Field label="Tradition"><select value={f.tradition} onChange={put('tradition')}>{TRADITIONS.map((t) => <option key={t} value={t}>{capital(t)}</option>)}</select></Field>
      <Field label="Kind"><select value={f.kind} onChange={turn}>{Object.entries(KINDS).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select></Field>
      <Field label="DC" hint={ritual ? 'optional' : ''}><input inputMode="numeric" maxLength={4} value={f.dc} aria-invalid={dc === undefined} onChange={put('dc')} /></Field>
      {ritual ? null : <Field label="Spell attack" hint="optional"><input inputMode="text" maxLength={5} value={f.attack} aria-invalid={attack === undefined} onChange={put('attack')} /></Field>}
      {f.kind === 'focus' ? <Field label="Focus Points"><input type="number" min="1" max="9" value={f.points} onChange={put('points')} /></Field> : null}
      <Send disabled={!ok}>Add it</Send>
    </form>
  )
}

// What an entry has besides its spells: Focus Points, or slots at each rank. onSave takes
// the steps, one for each number that changed.
export function EntryForm({ creature, section, settled, onSave }) {
  const entry = entryAt(creature, section)
  const kind = kindOf(entry)
  const rows = kind === 'spontaneous' ? slotsOf(section, entry) : []
  const [points, setPoints] = useState(String(entry.focus_points ?? ''))
  const [slots, setSlots] = useState(() => rows.map((r) => String(r.slots ?? '')))
  if (kind !== 'focus' && !rows.length) return null
  const focus = read(points)
  const now = slots.map(read)
  const bad = kind === 'focus' ? !(focus > 0) : now.some((n) => n === undefined || (n !== null && n < 1))
  const steps = bad ? [] : kind === 'focus' ? (focus === entry.focus_points ? [] : [changeFocus(section, entry, focus)]) : rows.flatMap((r, i) => (now[i] === r.slots ? [] : [changeSlots(r, now[i])]))
  return (
    <form {...form(() => settled && steps.length && onSave(steps))}>
      {kind === 'focus' ? <Field label="Focus Points"><input type="number" min="1" max="9" value={points} onChange={(e) => setPoints(e.target.value)} /></Field> : (
        <fieldset className="slots">
          <legend>Slots at each rank</legend>
          {rows.map((r, i) => <label key={r.target}><span>{r.name}</span><input type="number" min="1" max="99" value={slots[i]} onChange={(e) => setSlots(slots.with(i, e.target.value))} /></label>)}
        </fieldset>
      )}
      <Send disabled={!settled || !steps.length}>Save</Send>
    </form>
  )
}
