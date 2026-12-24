import { useEffect, useState } from 'react'
import { Action } from '@521studios/pfsrd2-display'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { ACTION_TYPES, NINE, RARITIES, SIZES, abilityFields, abilityStep, alignmentOf, alignmentStep, defenseItem, hasTrait, isAlignment, speedItem, traitItem, traitStep, triggered } from '../items.js'
import { parse } from '../numbers.js'
import Popup, { dismiss } from './Popup.jsx'

const SPEEDS = ['walk', 'fly', 'swim', 'climb', 'burrow']
const IMMUNITIES = ['fire', 'poison', 'mental', 'paralyzed', 'sleep', 'death effects', 'critical hits', 'precision']
const tidy = (s) => s.trim().replace(/\s+/g, ' ')

// Adds one thing to a list. end is items.js's endAt. onAdd(step) saves it.
export default function AddDialog({ end, creature, edition, settled, drafts, onAdd, onClose }) {
  const Form = { trait: Trait, Speed, ability: Ability }[end.what] || Defense
  return (
    <Popup name={end.label} onClose={onClose}>
      <Form end={end} creature={creature} edition={edition} settled={settled} drafts={drafts} onAdd={onAdd} />
    </Popup>
  )
}

const Picks = ({ label, names, disabled, onPick }) =>
  names.length ? (
    <div className="picks" role="group" aria-label={label}>
      {names.map((name) => <button type="button" key={name} disabled={disabled} onClick={() => onPick(name)}>{name}</button>)}
    </div>
  ) : null

// The nine alignments as every player knows them, three by three, with none below.
const Alignments = ({ creature, settled, onAdd }) => {
  const now = alignmentOf(creature)
  return (
    <div className="alignments" role="group" aria-label="Alignment">
      {[...NINE, ''].map((to) => (
        <button type="button" key={to} aria-pressed={to === now} disabled={!settled} onClick={(e) => (to === now ? dismiss(e.target) : onAdd(alignmentStep(creature, to)))}>{to || 'No alignment'}</button>
      ))}
    </div>
  )
}
// Changes a legacy creature's alignment.
export const AlignmentDialog = ({ creature, settled, onAdd, onClose }) => (
  <Popup name="Alignment" onClose={onClose}><Alignments creature={creature} settled={settled} onAdd={onAdd} /></Popup>
)

// Waits until creature is settled, as what it has decides what a new trait replaces.
function Trait({ end, creature, edition, settled, onAdd }) {
  const [q, setQ] = useState('')
  const [found, setFound] = useState({ q: '', rows: [] })
  const [error, setError] = useState(null)
  const text = tidy(q)
  useEffect(() => {
    setError(null)
    if (!text) return
    let alive = true
    const timer = setTimeout(() => {
      pfsrd2.traits(text, edition).then(
        (rows) => alive && setFound({ q: text, rows }),
        (e) => alive && setError(`Couldn't search the traits: ${errorMessage(e)}. You can still type your own.`),
      )
    }, 250)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [text, edition])
  const pick = (trait) => onAdd(traitStep(creature, end.section, traitItem(trait)))
  const lacking = (names) => names.filter((name) => !hasTrait(creature, name))
  const rows = text ? found.rows.filter((t) => !hasTrait(creature, t.name) && !(edition === 'remastered' && isAlignment(t.name))) : []
  const same = (name) => name.toLowerCase() === text.toLowerCase()
  const fixed = [...SIZES, ...RARITIES, ...(edition === 'legacy' ? ['Lawful', 'Chaotic', 'Good', 'Evil', 'Neutral'] : [])]
  const own = fixed.find(same) || text
  return (
    <div className="picker">
      <input type="search" value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} placeholder="Find a trait, or type your own" aria-label="Find a trait, or type your own" />
      {error ? <p className="error" role="alert">{error}</p> : null}
      {text ? (
        <ul>
          {rows.map((t) => (
            <li key={t.game_id}>
              <button type="button" disabled={!settled} onClick={() => pick(t)}>
                <b>{t.name}</b> <small className="about">{t.about}</small>
              </button>
            </li>
          ))}
          {hasTrait(creature, text) ? <li><p>It already has “{text}”.</p></li> : found.q === text && rows.some((t) => same(t.name)) ? null : (
            <li><button type="button" disabled={!settled} onClick={() => pick({ name: own, edition })}>Add “{own}”</button></li>
          )}
        </ul>
      ) : (
        <>
          <p className="mute">Size: replaces the one it has</p>
          <Picks label="Size" names={lacking(SIZES)} disabled={!settled} onPick={(name) => pick({ name })} />
          <p className="mute">Rarity</p>
          <Picks label="Rarity" names={lacking(RARITIES)} disabled={!settled} onPick={(name) => pick({ name })} />
          {edition === 'legacy' ? <><p className="mute">Alignment: replaces the one it has</p><Alignments creature={creature} settled={settled} onAdd={onAdd} /></> : null}
        </>
      )}
    </div>
  )
}

const Field = ({ label, hint, children }) => <label className="item-field"><span>{label}{hint ? <small className="mute"> {hint}</small> : null}</span>{children}</label>
const Send = ({ children, disabled }) => <button type="submit" className="primary" disabled={disabled}>{children}</button>
const form = (send) => ({ className: 'item-form', autoComplete: 'off', onSubmit: (e) => { e.preventDefault(); send() } })

function Speed({ end, onAdd }) {
  const [type, setType] = useState('walk')
  const [other, setOther] = useState('')
  const [feet, setFeet] = useState('25')
  const value = parse(feet)
  const name = type === 'other' ? tidy(other) : type
  const ok = value !== null && value >= 0 && name
  return (
    <form {...form(() => ok && onAdd({ kind: 'add', params: { section: end.section, item: speedItem(name, value) } }))}>
      <Field label="Feet"><input type="number" min="0" max="9999" step="5" value={feet} onChange={(e) => setFeet(e.target.value)} /></Field>
      <Field label="Kind">
        <select value={type} onChange={(e) => setType(e.target.value)}>
          {SPEEDS.map((s) => <option key={s} value={s}>{s === 'walk' ? 'land' : s}</option>)}
          <option value="other">another kind</option>
        </select>
      </Field>
      {type === 'other' ? <Field label="Its name"><input value={other} maxLength={60} onChange={(e) => setOther(e.target.value)} /></Field> : null}
      <Send disabled={!ok}>Add it</Send>
    </form>
  )
}

function Defense({ end, onAdd }) {
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('5')
  const [except, setExcept] = useState('')
  const immune = end.what === 'immunity'
  const value = parse(amount)
  const ok = tidy(name) && (immune || value > 0)
  const add = (name) => onAdd({ kind: 'add', params: { section: end.section, item: defenseItem(end.what, { name, value, except: tidy(except) }) } })
  return (
    <form {...form(() => ok && add(tidy(name)))}>
      <Field label={immune ? 'Immune to' : `${end.what === 'weakness' ? 'Weak' : 'Resistant'} to`}><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
      {immune ? <Picks label="Common immunities" names={IMMUNITIES} onPick={add} /> : (
        <>
          <Field label="Amount"><input type="number" min="1" max="9999" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="Note" hint="optional, such as “except silver”"><input value={except} maxLength={120} onChange={(e) => setExcept(e.target.value)} /></Field>
        </>
      )}
      <Send disabled={!ok}>Add it</Send>
    </form>
  )
}

const Ability = ({ end, drafts, onAdd }) => <AbilityForm section={end.section} drafts={drafts} button="Add it" onSave={onAdd} />

// step: the one that added it, to change what it says. drafts is a Map that outlives the
// box, so that closing it early, or a save that fails, loses nothing. onSave(step, undo):
// undo brings the draft back.
export function AbilityForm({ section, step, drafts, button, onSave }) {
  const key = step?.id || section
  const [f, setF] = useState(() => {
    if (drafts.has(key)) return drafts.get(key)
    const was = step ? abilityFields(step.params) : { name: '', action: '', traits: [], trigger: '', text: '' }
    return { ...was, traits: was.traits.join(', ') }
  })
  const put = (k) => (e) => {
    const now = { ...f, [k]: e.target.value }
    drafts.set(key, now)
    setF(now)
  }
  const name = tidy(f.name)
  const send = () => {
    if (!name) return
    drafts.delete(key)
    onSave(abilityStep(section, { ...f, name, trigger: f.trigger.trim(), text: f.text.trim(), traits: f.traits.split(',').map(tidy).filter(Boolean) }), () => drafts.has(key) || drafts.set(key, f))
  }
  return (
    <form {...form(send)}>
      <Field label="Name"><input value={f.name} maxLength={120} onChange={put('name')} /></Field>
      <fieldset className="action-types">
        <legend>Actions</legend>
        {['', ...ACTION_TYPES].map((a) => (
          <label key={a}>
            <input type="radio" name="action" value={a} checked={f.action === a} onChange={put('action')} /> {a ? <span aria-hidden="true"><Action name={a} /></span> : null}
            {a ? a[0] + a.slice(1).toLowerCase() : 'None'}
          </label>
        ))}
      </fieldset>
      <Field label="Traits" hint="optional, with commas between"><input value={f.traits} maxLength={200} onChange={put('traits')} /></Field>
      {triggered(f.action) ? <Field label="Trigger" hint="optional"><textarea rows={2} maxLength={2000} value={f.trigger} onChange={put('trigger')} /></Field> : null}
      <Field label={triggered(f.action) && f.trigger.trim() ? 'Effect' : 'What it does'}><textarea rows={4} maxLength={8000} value={f.text} onChange={put('text')} /></Field>
      <Send disabled={!name}>{button}</Send>
    </form>
  )
}
