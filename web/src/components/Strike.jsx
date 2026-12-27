import { useMemo, useState } from 'react'
import { NEW_STRIKE, bestBonus, draftKey, fieldsFrom, previewStrike, readStrike, strikeFields, strikeStep, weaponStep } from '../strikes.js'
import { idOf } from '../ids.js'
import { Editions, Field, OtherEdition, Send, form, tidy, useSearch } from './form.jsx'

// Finds a published weapon, each with the Strike this creature would have with it. replaces
// is the Strike it takes the place of, if any. onRefused(row, why) is for one that the
// engine can't work out; without it, those can't be chosen.
export function WeaponSearch({ creature, edition, toSharing, settled, replaces, q, onType, onAdd, onRefused }) {
  const text = tidy(q)
  const [from, setFrom] = useState(edition)
  const { found, error } = useSearch('weapons', text, from)
  const rows = useMemo(() => found.rows.map((w) => ({ ...w, ...previewStrike(creature, w.item, replaces) })), [found, creature, replaces])
  return (
    <>
      <input type="search" autoFocus value={q} maxLength={60} onChange={(e) => onType(e.target.value)} placeholder="Find a weapon" aria-label="Find a weapon" />
      <Editions own={edition} value={from} onChange={setFrom} toSharing={toSharing} />
      {error ? <p className="error" role="alert">{error}</p> : null}
      {text && (from === edition || !toSharing) ? (
        <ul>
          {rows.map((w) => (
            <li key={idOf(w)}>
              <button type="button" disabled={!settled || (w.refused && !onRefused)} onClick={() => (w.refused ? onRefused(w, w.refused[1]) : onAdd(weaponStep(w, replaces)))}>
                <b>{w.name}</b> <OtherEdition own={edition} value={from} />
                {w.refused ? <small className="about mute">{w.refused[0]}</small> : w.lines.map((line) => <small className="about" key={line}>{line}</small>)}
              </button>
            </li>
          ))}
          {found.q === text && !rows.length ? <li><p>No published weapon matches “{text}”.</p></li> : null}
        </ul>
      ) : null}
    </>
  )
}

// Adds a Strike: a published weapon's, or the GM's own. start: what to look for first. onGear: where
// weapons are added, in an app that keeps the creature's gear.
export function AddStrike({ end, creature, edition, toSharing, settled, drafts, onAdd, onGear, start = '' }) {
  const [q, setQ] = useState(start)
  const [writing, setWriting] = useState(onGear ? { start: NEW_STRIKE } : null) // { start: what the form starts with, why, from: why a weapon isn't worked out, and its row }
  if (writing) {
    return (
      <>
        {onGear ? <p>For a natural attack, such as a claw. <button type="button" className="link" onClick={onGear}>Add a weapon</button></p> : null}
        {writing.why ? <p>{writing.why}</p> : null}
        <StrikeForm section={end.section} creature={creature} start={writing.start} from={writing.from} drafts={drafts} button="Add it" onSave={onAdd} />
      </>
    )
  }
  return (
    <div className="picker">
      <WeaponSearch creature={creature} edition={edition} toSharing={toSharing} settled={settled} q={q} onType={setQ} onAdd={onAdd} onRefused={(w, why) => setWriting({ why, start: fieldsFrom(w.item), from: w })} />
      <button type="button" className="quiet own" onClick={() => setWriting({ start: { ...NEW_STRIKE, name: tidy(q) } })}>Write your own</button>
    </div>
  )
}

// Writes a Strike. step: the one that added it, to change its name and kind: the rest is changed where it's printed. start: what it
// opens with if there's no draft. from: the weapon it's filled in from, which has a draft of
// its own. drafts and onSave are as AbilityForm's.
export function StrikeForm({ section, step, creature, start, from, drafts, button, onSave }) {
  const key = step?.id || draftKey(section) + (from?.name || '')
  const [f, setF] = useState(() => {
    const draft = drafts.get(key)
    const was = draft ? { ...draft, name: draft.name || start?.name || '' } : step ? strikeFields(step.params) : start
    return step || was.bonus ? was : { ...was, bonus: bestBonus(creature, was.kind) }
  })
  const put = (changes) => {
    const now = { ...f, ...changes }
    drafts.set(key, now)
    setF(now)
  }
  const typed = (k) => ({ value: f[k], onChange: (e) => put({ [k]: e.target.value }) })
  const turn = (kind) => put({ kind, ...(!step && [bestBonus(creature, f.kind), ''].includes(f.bonus) ? { bonus: bestBonus(creature, kind) } : {}) })
  const read = readStrike(f)
  const made = strikeStep(section, f, from)
  const send = () => {
    if (!made) return
    drafts.delete(key)
    onSave(made, () => drafts.has(key) || drafts.set(key, f))
  }
  return (
    <form {...form(send)}>
      <Field label="Name"><input autoFocus maxLength={80} {...typed('name')} /></Field>
      <fieldset className="action-types">
        <legend>Kind</legend>
        {['melee', 'ranged'].map((kind) => (
          <label key={kind}><input type="radio" name="kind" checked={f.kind === kind} onChange={() => turn(kind)} /> {kind === 'melee' ? 'Melee' : 'Ranged'}</label>
        ))}
      </fieldset>
      {step ? <p className="mute">Tap its attack, damage or traits on the stat block to change them.</p> : (
        <>
          <Field label="Attack bonus" hint={f.bonus.trim() && read.bonus === null ? 'whole numbers only' : ''}><input inputMode="text" maxLength={6} aria-invalid={Boolean(f.bonus.trim()) && read.bonus === null} {...typed('bonus')} /></Field>
          <Field label="Damage" hint={f.damage.trim() && read.damage === null ? `${f.damage.trim()} isn't dice and a number yet` : 'dice and a number, such as 2d8+4'}><input maxLength={20} aria-invalid={Boolean(f.damage.trim()) && read.damage === null} {...typed('damage')} /></Field>
          <Field label="Damage type" hint="such as slashing"><input maxLength={60} {...typed('type')} /></Field>
          <Field label="Traits" hint="optional, with commas between"><input maxLength={200} autoCapitalize="none" {...typed('traits')} /></Field>
          {f.kind === 'ranged' ? <Field label="Range increment in feet" hint={read.range === null ? 'whole numbers above 0' : 'optional'}><input inputMode="numeric" maxLength={5} aria-invalid={read.range === null} {...typed('range')} /></Field> : null}
        </>
      )}
      <Send disabled={!made}>{button}</Send>
    </form>
  )
}
