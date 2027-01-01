import { useEffect, useMemo, useRef, useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { asks, fittedWords, fittingsOf, gradesIn, leftOut, NONE, printed, readFittings, sameFittings, tiersOf, TOUGH } from '../fittings.js'
import { gearStep, previewGear } from '../gear.js'
import { idOf } from '../ids.js'
import { ruledOut } from '../replay.js'
import { Chips, Choice } from './Runes.jsx'
import { Field } from './form.jsx'

const titled = (s) => s[0].toUpperCase() + s.slice(1)

// The runes and material on armor or a shield, with what they change. worn is the one in question, all everything worn,
// as Gear.jsx's useWorn finds them. Closing the box any way saves: flush is a ref that the box runs then.
// onSave(make): make() gives the steps.
export default function Fittings({ worn, all: suits, creature, settled, flush, onSave }) {
  const { entry, slot, link } = worn
  const [found, setFound] = useState(null) // { row: it in the creature's own edition, all: what the catalog has for it }
  const [error, setError] = useState(null)
  const [tries, setTries] = useState(0)
  const [to, setTo] = useState(null) // as chosen, until it's saved
  const saved = useRef(false)
  const fields = useRef(null)
  const list = useRef(null)
  const [effect, setEffect] = useState(null) // { of: what it's for, text or error }
  useEffect(() => {
    let alive = true
    setError(null)
    pfsrd2.counterpart(worn.row, creature.edition).then(async (row) => ({ row, all: await pfsrd2.runes(link, row.entry_id ?? row.game_id) })).then((f) => alive && setFound(f), (e) => alive && setError(e))
    return () => { alive = false }
  }, [idOf(worn.row), creature.edition, tries])
  const { row, all } = found ?? {}

  // The button that opened this is gone, and the focus with it.
  useEffect(() => { if (found && document.activeElement === document.body) fields.current?.querySelector('button, select')?.focus() }, [found])

  const read = useMemo(() => all && readFittings(entry, row.name, slot, all), [all, entry, row, slot])
  const now = to ?? read?.now
  const changed = Boolean(to) && !sameFittings(to, read.now)
  const picked = useMemo(() => now && fittingsOf(now, slot, all), [now, slot, all])

  useEffect(() => {
    if (!changed) return
    let alive = true
    pfsrd2.fit(picked).then(async (fit) => previewGear(creature, { ...row, ...fit, item: await pfsrd2.fitted({ ...row, ...fit }) }, worn, suits)).then(
      ({ text, refused }) => alive && setEffect({ of: to, text: text ?? refused }),
      (e) => alive && setEffect({ of: to, error: e }),
    )
    return () => { alive = false }
  }, [to, creature])

  flush.current = () => {
    if (!changed || saved.current) return
    saved.current = true
    onSave(async () => [gearStep({ ...row, ...await pfsrd2.fit(picked) }, worn, suits)])
  }

  if (error) return <div><p className="error" role="alert">Couldn't look up its runes: {errorMessage(error)}.</p><button type="button" onClick={() => setTries(tries + 1)}>Try again</button></div>
  if (!now) return <p className="mute">Loading…</p>
  const put = (changes) => setTo({ ...now, ...changes })
  const [potencies, mythicPotency] = gradesIn(all, 'armor_potency')
  const { slot: kind, name, tiers } = TOUGH[slot]
  // ponytail: no mythic resilient, as the engine names it plain "resilient" and so leaves +3 on the saves when it comes off. Offer it once that's fixed.
  const [toughs] = gradesIn(all, kind)
  const { property, material } = now
  const change = (i, p) => put({ property: property.map((x, j) => (j === i ? { ...x, ...p } : x)) })
  const grades = material ? [...new Set(material.row.grade_prices?.map((g) => g.grade))] : []
  const left = all.property.filter((r) => asks(r.name) || !property.some((p) => p.row === r)) // two that differ in what was chosen both count
  if (slot === 'armor' && read.now.tough > TOUGH.armor.tiers.length) return <p>Armor with a mythic resilient rune can't be changed here yet: its saves would come out wrong.</p>
  if (!potencies && !toughs && !all.property.length && !all.material.length) return <p className="mute">No published rune or material goes on it.</p>
  return (
    <>
      <div className="rune-top">
        <p className="rune-name" role="status">{[fittedWords(picked), row.name.toLowerCase()].filter(Boolean).join(' ')}</p>
        <p role="status">{!changed ? 'Nothing is changed yet.' : effect?.of !== to ? 'Working out what changes…' : effect.error ? (ruledOut(effect.error) ? `It can't have these: ${errorMessage(effect.error)}.` : "Couldn't work out what changes just now.") : titled(effect.text)}</p>
      </div>
      {read.unknown ? <p>If you change anything here, “{read.unknown}” is dropped from the line.</p> : null}
      <fieldset className="runes" ref={fields} disabled={!settled}>
        {potencies ? <Chips label="Potency" names={[['None', 0], ...Array.from({ length: potencies + mythicPotency }, (_, i) => [`+${i + 1}`, i + 1])]} value={now.potency} onPick={(potency) => put({ potency })} /> : null}
        {toughs ? <Chips label={name} names={[['None', 0], ...Array.from({ length: toughs }, (_, i) => [titled(tiers[i] || name), i + 1])]} value={now.tough} onPick={(tough) => put({ tough })} /> : null}
        {property.map((p, i) => (
          <fieldset className="picks rune-on" key={i}>
            <legend>{p.row.name}</legend>
            {p.row.grades?.length > 1 ? p.row.grades.slice(0, tiersOf(p.row).length).map((_, at) => <button type="button" key={at} aria-pressed={at === p.at} onClick={() => change(i, { at })}>{titled(tiersOf(p.row)[at] || 'standard')}</button>) : null}
            <Choice rune={p.row.name} value={p.choices} onPick={(choices) => change(i, { choices })} />
            <button type="button" aria-label={`Remove ${printed(p.row.name)}`} onClick={() => { put({ property: property.filter((_, j) => j !== i) }); list.current?.focus() }}>Remove</button>
            {leftOut(p, read.now) ? <p>{leftOut(p, read.now)}</p> : null}
          </fieldset>
        ))}
        {left.length ? (
          <Field label="Add a property rune">
            <select ref={list} value="" onChange={(e) => put({ property: [...property, { row: left.find((r) => idOf(r) === e.target.value), at: 0 }] })}>
              <option value="">Choose one</option>
              {left.map((r) => <option key={idOf(r)} value={idOf(r)}>{r.name}</option>)}
            </select>
          </Field>
        ) : null}
        {property.length > now.potency ? <p className="mute">{now.potency ? `+${now.potency} armor normally holds ${now.potency} property rune${now.potency > 1 ? 's' : ''}.` : 'Property runes normally need a potency rune.'}</p> : null}
        {all.material.length ? (
          <Field label="Material">
            <select value={material ? idOf(material.row) : ''} onChange={(e) => { const m = all.material.find((x) => idOf(x) === e.target.value); put({ material: m ? { row: m, grade: '' } : null }) }}>
              <option value="">None</option>
              {all.material.map((m) => <option key={idOf(m)} value={idOf(m)}>{m.name.replace(/ (Armor|Shield)$/, '')}</option>)}
            </select>
          </Field>
        ) : null}
        {material && grades.length ? <Chips label="Grade" names={[['Not stated', ''], ...grades.map((g) => [titled(g), g])]} value={material.grade} onPick={(grade) => put({ material: { ...material, grade } })} /> : null}
        {sameFittings(now, NONE) ? null : <button type="button" className="quiet" onClick={() => { setTo(NONE); fields.current.querySelector('button, select').focus() }}>Take them all off</button>}
      </fieldset>
    </>
  )
}
