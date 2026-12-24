import { useState } from 'react'
import { valueAt } from '../numbers.js'
import { PRECISION, SENSES, addLanguage, addSense, addTelepathy, changeSense, fieldsOf, knows, languagesFor, senseText, sensesFor, spelled, startOf, unitOf, visionInstead } from '../senses.js'
import { Field, Picks, Send, form, tidy } from './form.jsx'

// As typed: a number, null for none, or undefined if it can't be used.
const readFeet = (text) => (text.trim() === '' ? null : /^\d{1,4}$/.test(text.trim()) && +text > 0 ? +text : undefined)

const Range = ({ unit = 'feet', value, onChange }) => <Field label={`Range in ${unit}`} hint="optional"><input type="number" min="0" max="9999" step={unit === 'feet' ? 5 : 1} value={value} onChange={(e) => onChange(e.target.value)} /></Field>
const Precision = ({ value, onChange }) => (
  <Field label="Precision">
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">not stated</option>
      {PRECISION.map((p) => <option key={p}>{p}</option>)}
    </select>
  </Field>
)

export function AddSense({ creature, settled, onAdd }) {
  const [f, setF] = useState({ name: '', range: '', precision: '' })
  const [old, setOld] = useState(null) // the sense it takes the place of
  const name = tidy(f.name)
  const range = readFeet(f.range)
  const already = (valueAt(creature, SENSES) || []).find((s) => s.name.toLowerCase() === name.toLowerCase())
  const pick = (name) => { setF({ name, ...startOf(name) }); setOld(visionInstead(creature, name)) }
  const names = sensesFor(creature, name).filter((n) => n !== name)
  const ok = settled && name && !already && range !== undefined
  return (
    <form {...form(() => ok && onAdd(addSense(name, { range, precision: f.precision }, old)))}>
      <Field label="Sense"><input value={f.name} maxLength={80} onChange={(e) => { setF({ ...f, name: e.target.value }); setOld(null) }} /></Field>
      <Picks label="Common senses" names={names} note={(n) => { const v = visionInstead(creature, n); return v && `in place of ${v.name}` }} onPick={pick} />
      {already ? <p>It already has {senseText(already)}.</p> : null}
      {old ? <p role="status">Takes the place of {old.name}. <button type="button" className="link" onClick={() => setOld(null)}>Keep both</button></p> : null}
      <Range value={f.range} onChange={(range) => setF({ ...f, range })} />
      <Precision value={f.precision} onChange={(precision) => setF({ ...f, precision })} />
      <Send disabled={!ok}>Add it</Send>
    </form>
  )
}

// Changes a sense's range and precision, or telepathy's range.
export function SenseForm({ found, settled, onSave }) {
  const [f, setF] = useState(() => fieldsOf(found.item))
  const range = readFeet(f.range)
  const step = range === undefined ? null : changeSense(found.target, found.item, { ...f, range })
  return (
    <form {...form(() => settled && step && onSave(step))}>
      <Range unit={unitOf(found.item)} value={f.range} onChange={(range) => setF({ ...f, range })} />
      {found.what === 'sense' ? <Precision value={f.precision} onChange={(precision) => setF({ ...f, precision })} /> : null}
      <Send disabled={!settled || !step}>Save</Send>
    </form>
  )
}

export function AddLanguage({ creature, edition, settled, onAdd }) {
  const [q, setQ] = useState('')
  const [feet, setFeet] = useState('100')
  const text = tidy(q)
  const mind = text.toLowerCase() === 'telepathy'
  const already = text && knows(creature, text)
  const range = readFeet(feet)
  const ok = settled && text && !already && !(mind && range === undefined)
  return (
    <form {...form(() => ok && onAdd(mind ? addTelepathy(range) : addLanguage(spelled(edition, text))))}>
      <Field label="Language" hint="or telepathy"><input value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} /></Field>
      {mind ? null : <Picks label="Languages" names={languagesFor(creature, edition, text)} disabled={!settled} onPick={(name) => (name === 'telepathy' ? setQ(name) : onAdd(addLanguage(name)))} />}
      {already ? <p>It already has {text}.</p> : null}
      {mind && !already ? <Range value={feet} onChange={setFeet} /> : null}
      <Send disabled={!ok}>Add it</Send>
    </form>
  )
}
