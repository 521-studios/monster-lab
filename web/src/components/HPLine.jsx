// Adds to the HP line, and changes the words in an entry's brackets.
import { useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { addEntry, changeWords, commonFor, entryNamed, needsAmount, wordsHint, wordsLabel, wordsOf } from '../hpline.js'
import { parse } from '../numbers.js'
import { Field, Picks, Send, form, tidy, useTyped } from './form.jsx'

const title = (name) => name.replace(/\b[a-z]/g, (c) => c.toUpperCase()) // as the rules name it
const capital = (s) => s[0].toUpperCase() + s.slice(1)

// onMake(make): make() gives the steps, once the published ability is looked up.
export function AddToHPLine({ end, creature, edition, settled, onAdd, onMake }) {
  const [picked, setPicked] = useState(null) // fast healing or regeneration, which need an amount
  const [f, setF] = useState({ name: '', amount: '', words: '' })
  const put = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const name = picked || tidy(f.name)
  const already = name && entryNamed(creature, end.section, name)
  const none = !f.amount.trim()
  const value = none ? undefined : parse(f.amount)
  const ok = settled && name && !already && (none ? !needsAmount(name) : value > 0)
  const publish = (name, more) => onMake(async () => [addEntry(end.section, { name, ...more }, await pfsrd2.ability(title(name), edition))])
  const send = () => {
    const common = commonFor(creature, end.section, edition).find((n) => n === name.toLowerCase())
    if (common) publish(common, { value, words: f.words })
    else onAdd(addEntry(end.section, { name, value, words: f.words }))
  }
  const label = wordsLabel({ name })
  return (
    <form {...form(() => ok && send())}>
      {picked ? <p><b>{capital(picked)}</b></p> : (
        <>
          <Picks label="Common entries" names={commonFor(creature, end.section, edition).map(capital)} disabled={!settled} onPick={(n) => (needsAmount(n) ? setPicked(n.toLowerCase()) : publish(n.toLowerCase(), { words: f.words }))} />
          <Field label="Or your own words"><input value={f.name} maxLength={80} autoCapitalize="none" onChange={put('name')} /></Field>
        </>
      )}
      {already ? <p role="status">It already has {already.name}.</p> : null}
      <Field label="Amount" hint={needsAmount(name) ? '' : 'optional'}><input key={picked} autoFocus={Boolean(picked)} type="number" min="1" max="9999" step="1" value={f.amount} onChange={put('amount')} /></Field>
      <Field label={label} hint={wordsHint(label)}><input value={f.words} maxLength={120} autoCapitalize="none" onChange={put('words')} /></Field>
      <Send disabled={!ok}>Add it</Send>
    </form>
  )
}

// Saves as the field is left. was is the entry as published, if it was. onChange(params).
export function Words({ item, was, target, settled, onChange }) {
  const label = wordsLabel(item, was)
  const now = wordsOf(item, was)
  const field = useTyped(now, settled, (text, from) => { const params = changeWords(target, item, text, was, from); if (!params) return false; onChange(params) })
  return <div className="item-form"><Field label={label} hint={wordsHint(label)}><input {...field.input} maxLength={120} /></Field></div>
}
