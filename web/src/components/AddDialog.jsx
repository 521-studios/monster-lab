import { useState } from 'react'
import { Action } from '@521studios/pfsrd2-display'
import { ACTION_TYPES, NINE, RARITIES, SAVE_TYPES, SIZES, abilityFields, abilityStep, alignmentOf, alignmentStep, defenseItem, hasTrait, SPEEDS, newSpeed, speedItem, traitItem, traitStep, triggered } from '../items.js'
import { parse, valueAt } from '../numbers.js'
import { KINDS } from '../borrow.js'
import Popup, { dismiss } from './Popup.jsx'
import { GearSearch } from './Gear.jsx'
import { AddToHPLine } from './HPLine.jsx'
import { AddLanguage, AddSense } from './Senses.jsx'
import { AddSpell, AddSpells } from './Spells.jsx'
import { AddStrike } from './Strike.jsx'
import { AddDamage, AddStrikeTrait } from './StrikeParts.jsx'
import { Field, Picks, Send, form, tidy } from './form.jsx'
import { TraitSearch } from './TraitSearch.jsx'

const IMMUNITIES = ['fire', 'poison', 'mental', 'paralyzed', 'sleep', 'death effects', 'critical hits', 'precision']

// Adds one thing to a list. end is items.js's endAt. onAdd(step) saves it. more is for the
// form: what a search starts with, and where else it can send the GM. onBorrow goes to
// borrowing one of these instead.
export default function AddDialog({ end, creature, edition, settled, drafts, onAdd, onBorrow, onClose, ...more }) {
  const Form = { trait: Trait, Speed, ability: Ability, Strike: AddStrike, 'Strike trait': AddStrikeTrait, damage: AddDamage, item: GearSearch, sense: AddSense, language: AddLanguage, rank: AddSpell, spells: AddSpells, 'HP entry': AddToHPLine }[end.what] || Defense
  return (
    <Popup name={end.label} onClose={onClose}>
      <Form end={end} creature={creature} edition={edition} settled={settled} drafts={drafts} onAdd={onAdd} {...more} />
      {KINDS[end.what] ? <button type="button" className="quiet own" onClick={onBorrow}>Borrow {end.what === 'spells' ? 'them' : 'one'} from a creature</button> : null}
    </Popup>
  )
}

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

// Waits until creature is settled, as what it has decides what a new trait replaces. A shared
// creature can take the other edition's traits: only the name goes on it, not a book's text.
function Trait({ end, creature, edition, settled, onAdd }) {
  const pick = (trait) => onAdd(traitStep(creature, end.section, traitItem(trait, edition)))
  const lacking = (names) => names.filter((name) => !hasTrait(creature, name))
  const fixed = [...SIZES, ...RARITIES, ...(edition === 'legacy' ? ['Lawful', 'Chaotic', 'Good', 'Evil', 'Neutral'] : [])]
  const spelled = (text) => fixed.find((name) => name.toLowerCase() === text.toLowerCase()) || text
  return (
    <TraitSearch edition={edition} settled={settled} has={(name) => hasTrait(creature, name)} spelled={spelled} onPick={pick}>
      <p className="mute">Size: replaces the one it has</p>
      <Picks label="Size" names={lacking(SIZES)} disabled={!settled} onPick={(name) => pick({ name })} />
      <p className="mute">Rarity</p>
      <Picks label="Rarity" names={lacking(RARITIES)} disabled={!settled} onPick={(name) => pick({ name })} />
      {edition === 'legacy' ? <><p className="mute">Alignment: replaces the one it has</p><Alignments creature={creature} settled={settled} onAdd={onAdd} /></> : null}
    </TraitSearch>
  )
}

function Speed({ end, creature, onAdd }) {
  const [type, setType] = useState(() => newSpeed(valueAt(creature, end.section)))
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
  const none = !amount.trim() // the book prints some with no number, such as "fear of crabs"
  const value = none ? undefined : parse(amount)
  const ok = tidy(name) && (immune || none || value > 0)
  const add = (name) => onAdd({ kind: 'add', params: { section: end.section, item: defenseItem(end.what, { name, value, except: tidy(except) }) } })
  return (
    <form {...form(() => ok && add(tidy(name)))}>
      <Field label={immune ? 'Immune to' : `${end.what === 'weakness' ? 'Weak' : 'Resistant'} to`}><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
      {immune ? <Picks label="Common immunities" names={IMMUNITIES} onPick={add} /> : (
        <>
          <Field label="Amount" hint="empty if it has no number"><input type="number" min="1" max="9999" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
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
    const was = step ? abilityFields(step.params) : { name: '', action: '', traits: [], trigger: '', text: '', save: '', dc: '', basic: false }
    return { ...was, traits: was.traits.join(', ') }
  })
  const put = (k) => (e) => {
    const now = { ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }
    drafts.set(key, now)
    setF(now)
  }
  const name = tidy(f.name)
  const dc = parse(String(f.dc))
  const ok = name && (!f.save || dc > 0)
  const send = () => {
    if (!ok) return
    drafts.delete(key)
    onSave(abilityStep(section, { ...f, name, dc, trigger: f.trigger.trim(), text: f.text.trim(), traits: f.traits.split(',').map(tidy).filter(Boolean) }), () => drafts.has(key) || drafts.set(key, f))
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
      <div className="save-row">
        <Field label="Saving throw" hint="optional">
          <select value={f.save} onChange={put('save')}>
            <option value="">None</option>
            {Object.entries(SAVE_TYPES).map(([k, save]) => <option key={k} value={k}>{save}</option>)}
          </select>
        </Field>
        {f.save ? <Field label="DC"><input type="number" min="1" max="99" value={f.dc} onChange={put('dc')} aria-describedby="dc-hint" /></Field> : null}
      </div>
      {f.save ? (
        <>
          <p id="dc-hint" className="mute">Later changes, such as Weak, come on top of the DC.</p>
          <label className="checkline"><input type="checkbox" checked={f.basic} onChange={put('basic')} /><span>Basic save</span></label>
        </>
      ) : null}
      <Send disabled={!ok}>{button}</Send>
    </form>
  )
}
