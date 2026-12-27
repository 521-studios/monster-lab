// The boxes for the parts of a Strike: its traits, and what its damage does.
import { useEffect, useRef, useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { parseFormula, valueAt } from '../numbers.js'
import { COMMON, addDamage, addTrait, changeEffect, changeTrait, changed, effectSteps, effectsFor, hasOnce, laterAttacks, splitTrait, strikeName, typesFor, valuesFor } from '../strikes.js'
import { Field, Picks, Send, form, tidy } from './form.jsx'
import { TraitSearch } from './TraitSearch.jsx'

const strikeAt = (creature, list) => valueAt(creature, list.replace(/\/attack\/\w+$/, ''))
const Check = ({ checked, onChange, children }) => <label className="checkline"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>
const lower = (s) => s.toLowerCase()

// The type of one part of a Strike's or an ability's damage, under its number. fixed: the ability's text can't follow. item is the part, target its own, and name what a change calls it.
// Both save as they're changed, as the number does.
export function DamageKind({ item, target, name, fixed, edition, settled, onChange }) {
  const [text, setText] = useState(null) // as typed, until it's saved
  const sent = useRef(null) // saved, but maybe not shown yet
  const now = item.damage_type || ''
  useEffect(() => { if (settled) sent.current = null }, [settled, now]) // shown by now, or it failed
  const save = (to) => {
    const was = sent.current ?? now
    setText(null)
    if (to === null || tidy(to) === was) return
    sent.current = tidy(to)
    onChange(changed(`${target}/damage_type`, name, was, tidy(to), 'no type').params)
  }
  const latest = useRef(null)
  latest.current = () => save(text)
  useEffect(() => () => latest.current(), []) // Escape closes the box without leaving the field
  const persist = (on) => onChange({ ...changed(`${target}/persistent`, name, on ? 'not persistent' : 'persistent', on ? 'persistent' : 'not persistent').params, value: on })
  return (
    <div className="item-form damage-kind">
      <Field label="Type"><input value={text ?? sent.current ?? now} maxLength={60} autoCapitalize="none" onChange={(e) => setText(e.target.value)} onBlur={() => save(text)} onKeyDown={(e) => e.key === 'Enter' && save(text)} /></Field>
      {fixed ? <p className="mute">Its text can't follow a new type or persistence: the words stay as they are.</p> : null}
      <Picks label="Common types" names={typesFor(edition).filter((t) => t !== (text ?? now))} onPick={save} />
      <Check checked={Boolean(item.persistent)} onChange={persist}>Persistent</Check>
    </div>
  )
}

// Renames what a Strike does as well as its damage. onSave(steps).
export function EffectForm({ found, settled, onSave }) {
  const [f, setF] = useState(found.item.effect)
  const name = tidy(f)
  const ok = settled && name && name !== found.item.effect
  return (
    <form {...form(() => ok && onSave(changeEffect(found, name)))}>
      <Field label="Effect"><input value={f} maxLength={120} autoCapitalize="none" onChange={(e) => setF(e.target.value)} /></Field>
      <Send disabled={!ok}>Save</Send>
    </form>
  )
}

const agile = (name) => lower(name) === 'agile'
const Value = ({ name, value, onChange }) => (
  <>
    <Field label="Value" hint="optional, such as d8 or 10 feet"><input value={value} maxLength={60} autoCapitalize="none" onChange={(e) => onChange(e.target.value)} /></Field>
    <Picks label="Common values" names={(valuesFor(name) || []).filter((v) => v !== value)} onPick={onChange} />
  </>
)

// Changes one of a Strike's traits. onSave(steps).
export function TraitForm({ found, creature, settled, onSave }) {
  const { item, target, on, list } = found
  const [f, setF] = useState({ name: lower(item.name), value: item.value ?? '' })
  const name = tidy(f.name)
  const strike = strikeAt(creature, list)
  const twice = lower(name) !== lower(item.name) && hasOnce(strike, name)
  const steps = name && !twice ? changeTrait(target, on, item, name, agile(name) ? '' : tidy(f.value)) : null
  const id = strike.lab_id
  return (
    <form {...form(() => settled && steps && onSave(steps))}>
      <Field label="Trait"><input value={f.name} maxLength={60} autoCapitalize="none" onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      {agile(name) ? null : <Value name={name} value={f.value} onChange={(value) => setF({ ...f, value })} />}
      {twice ? <p role="status">It already has {lower(name)}.</p> : null}
      {steps && agile(item.name) !== agile(name) ? <p role="status">{agile(name) ? 'With' : 'Without'} agile, {laterAttacks(creature, id, steps)}</p> : null}
      <Send disabled={!settled || !steps}>Save</Send>
      {agile(item.name) && !steps ? <p>Without agile, {laterAttacks(creature, id, [{ kind: 'remove', params: { target } }])}</p> : null}
    </form>
  )
}

export function AddStrikeTrait({ end, creature, edition, settled, onAdd }) {
  const strike = strikeAt(creature, end.list)
  const on = strikeName(strike)
  const [row, setRow] = useState(null) // chosen, if it needs a value or a word about the attacks
  const [value, setValue] = useState('')
  const pick = (row, text) => {
    if (!valuesFor(row.name) && !agile(row.name)) return onAdd(addTrait(end.section, on, row))
    setValue(splitTrait(text).value)
    setRow(row)
  }
  if (!row) return <TraitSearch edition={edition} settled={settled} has={(name) => hasOnce(strike, name)} nameOf={(text) => splitTrait(text).name} onPick={pick} />
  const step = addTrait(end.section, on, row, tidy(value))
  return (
    <form {...form(() => settled && onAdd(step))}>
      <p><b>{row.name}</b></p>
      {agile(row.name) ? <p>With agile, {laterAttacks(creature, strike.lab_id, [step])}</p> : <Value name={row.name} value={value} onChange={setValue} />}
      <Send disabled={!settled}>Add it</Send>
    </form>
  )
}

// Adds something a Strike does as well, such as Grab, or a second kind of damage. onMake(make): make() gives the
// steps, once a published ability is looked up.
export function AddDamage({ end, creature, edition, settled, onAdd, onMake }) {
  const strike = strikeAt(creature, end.list)
  const on = strikeName(strike)
  const { own, common } = effectsFor(creature, strike)
  const [too, setToo] = useState(false)
  const [missing, setMissing] = useState([]) // the effects whose ability isn't in this edition's rules
  useEffect(() => {
    if (!too) return
    let alive = true
    Promise.all(common.map((name) => pfsrd2.ability(name, edition).then((row) => (row ? [] : [name]), () => []))).then((all) => alive && setMissing(all.flat()))
    return () => { alive = false }
  }, [too, edition])
  const [other, setOther] = useState('')
  const [f, setF] = useState({ dice: '', type: '', persistent: false })
  const effect = (text) => {
    const name = COMMON.find((c) => lower(c) === lower(text))
    if (!name) return onAdd(effectSteps(creature, end.section, on, text)[0])
    onMake(async () => effectSteps(creature, end.section, on, name, await pfsrd2.ability(name, edition), too))
  }
  const formula = parseFormula(f.dice)
  const typed = f.dice.trim()
  const ok = settled && formula !== null
  return (
    <>
      {common.length ? <Check checked={too} onChange={setToo}>Also list Grab and the like among its abilities, if it's missing</Check> : null}
      {too && missing.length ? <p role="status">The rules have no {edition} entry for {new Intl.ListFormat('en-GB', { type: 'disjunction' }).format(missing)}, so only the Strike says it.</p> : null}
      <Picks label="Its own abilities" names={own} disabled={!settled} onPick={effect} />
      <Picks label="Common effects" names={common} disabled={!settled} onPick={effect} />
      <form {...form(() => settled && tidy(other) && effect(tidy(other)))}>
        <Field label="Another effect"><input value={other} maxLength={120} autoCapitalize="none" onChange={(e) => setOther(e.target.value)} /></Field>
        <Send disabled={!settled || !tidy(other)}>Add the effect</Send>
      </form>
      <h3>More damage</h3>
      <form {...form(() => ok && onAdd(addDamage(end.section, on, { formula: String(formula), type: tidy(f.type), persistent: f.persistent })))}>
        <Field label="Damage" hint={typed && formula === null ? `${typed} isn't dice and a number yet` : 'dice and a number, such as 1d6'}><input value={f.dice} maxLength={20} aria-invalid={Boolean(typed) && formula === null} onChange={(e) => setF({ ...f, dice: e.target.value })} /></Field>
        <Field label="Type"><input value={f.type} maxLength={60} autoCapitalize="none" onChange={(e) => setF({ ...f, type: e.target.value })} /></Field>
        <Picks label="Common types" names={typesFor(edition).filter((t) => t !== f.type)} onPick={(type) => setF({ ...f, type, persistent: f.persistent || type === 'bleed' })} />
        <Check checked={f.persistent} onChange={(persistent) => setF({ ...f, persistent })}>Persistent</Check>
        <Send disabled={!ok}>Add the damage</Send>
      </form>
    </>
  )
}
