import { useEffect, useRef, useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { ACTIONS } from '../strikes.js'
import { valueAt } from '../numbers.js'
import { asks } from '../fittings.js'
import { MYTHIC, STRIKING, gearData, newParts, printed, readRunes, runeSteps, runedName, strikesOf, weaponLink } from '../runes.js'
import { Remove } from './ItemDialog.jsx'
import Popup from './Popup.jsx'
import { Field } from './form.jsx'

export const Chips = ({ label, names, value, onPick }) => (
  <fieldset className="picks">
    <legend>{label}</legend>
    {names.map(([name, v]) => <button type="button" key={name} aria-pressed={v === value} onClick={() => onPick(v)}>{name}</button>)}
  </fieldset>
)

// What was chosen when a rune was made, such as fire for energy-resistant. It can be left open.
export function Choice({ rune, value, onPick }) {
  const ask = asks(rune)
  if (!ask) return null
  const said = (o) => [o].flat().join(' and ')
  return (
    <Field label={`${{ damage_type: 'Damage type', creature_trait: 'Creature trait' }[ask.key] ?? 'Choice'} for ${rune.toLowerCase()}`}>
      <select value={value?.[ask.key] ? said(value[ask.key]) : ''} onChange={(e) => onPick(e.target.value ? { [ask.key]: ask.options.find((o) => said(o) === e.target.value) } : undefined)}>
        <option value="">Not chosen</option>
        {ask.options.map((o) => <option key={said(o)}>{said(o)}</option>)}
      </select>
    </Field>
  )
}

const NONE = { fundamental: [], property: [], material: [] }
const knownIn = (all) => ({ property: all.property.map((r) => r.name), material: all.material.map((m) => m.name) })
const plain = (name) => printed(name).replace(/^(low|standard|high)-grade /, '')

// Names the runes and material of a weapon on the Items line, as the book prints them. It changes
// no numbers (521-architect, h1hn.58). Closing it any way saves the name. onSave(make): make(steps)
// gives the steps, with what the creature's steps are by then. onGo(path) goes to one of its Strikes.
export default function Runes({ entry, creature, settled, onGo, onSave, onRemove, onClose }) {
  const link = weaponLink(entry)
  const [all, setAll] = useState(null) // the catalog's for this weapon
  const [error, setError] = useState(null)
  const [failed, setFailed] = useState(false) // its runes couldn't be looked up
  const [tries, setTries] = useState(0)
  const [looking, setLooking] = useState(false) // trying again
  const fields = useRef(null)
  const [to, setTo] = useState(null) // as chosen, until it's saved
  const [picked, setPicked] = useState(null) // the property rune in the list: { rune, names: its grades, or null while they're asked for }
  const [chosen, setChosen] = useState({}) // for its runes, by printed name: null for nothing
  const list = useRef(null)
  const saved = useRef(false)
  useEffect(() => {
    let alive = true
    pfsrd2.runes(link, entry.entry_type === 'weapons' ? entry.entry_id : undefined).then( // a staff's own entry is equipment, which takes no runes
      (found) => {
        if (!alive) return
        setError(null)
        setFailed(false)
        setLooking(false)
        setAll(found || NONE)
        setTo((t) => t && readRunes({ ...entry, name: runedName(t) }, knownIn(found || NONE))) // chosen while they were missing
        if (!found) setError("This weapon isn't in the published rules, so only its potency and striking runes can be named here.")
      },
      (e) => alive && (setAll(NONE), setFailed(true), setLooking(false), setError(`Couldn't look up its runes: ${errorMessage(e)}. You can still name its potency and striking, but other apps won't know about them.`)),
    )
    return () => { alive = false }
  }, [link['game-obj'], link.aonid, entry.entry_id, tries])

  // Try again goes once it has worked, and the focus with it.
  useEffect(() => { if (tries && !failed && document.activeElement === document.body) fields.current?.querySelector('button')?.focus() }, [failed])

  const from = all && readRunes(entry, knownIn(all))
  const now = to ?? from
  const put = (changes) => setTo({ ...now, ...changes })

  // The catalog's link for a part of the name.
  const linkFor = async (part) => {
    const base = (r) => plain(r.name)
    const row = [...all.fundamental, ...all.property, ...all.material].filter((r) => part === base(r) || part.endsWith(` ${base(r)}`)).sort((a, b) => b.name.length - a.name.length)[0]
    if (!row) return []
    const item = await pfsrd2.item(row).catch(() => null) // the name matters more than its link
    return item ? [[part, { aonid: item.aonid, 'game-obj': item['game-obj'] }]] : []
  }
  // What the line's data says after it, with each rune in the creature's edition.
  const dataFor = async () => {
    const said = `${runedName(from)} ${runedName(now)}`.toLowerCase()
    const own = (rows) => Promise.all(rows.map((r) => (said.includes(plain(r.name)) || r.slot === 'weapon_potency' ? pfsrd2.inEdition(r, creature.edition) : r)))
    const [fundamental, property, material] = await Promise.all([all.fundamental, all.property, all.material].map(own))
    return gearData(entry, from, now, { fundamental, property, material }, chosen)
  }
  const flush = () => {
    const anew = Object.entries(chosen).some(([part, c]) => now.property.includes(part) && JSON.stringify(c ?? null) !== JSON.stringify(chosenOn(part) ?? null))
    if (saved.current || (!to || runedName(to) === entry.name) && !anew) return
    saved.current = true
    onSave(async (steps) => runeSteps(creature, entry, from, now, Object.fromEntries((await Promise.all(newParts(from, now).map(linkFor))).flat()), steps, await dataFor().catch(() => undefined), anew)) // without it, the engine marks the line's runes as unknown
  }

  // Choosing one in the list adds nothing yet: the arrow keys go through them all.
  const pickRune = async (rune) => {
    if (!rune) return setPicked(null)
    if ((rune.grades || []).length < 2) return setPicked({ rune, names: [printed(rune.name)] })
    setPicked({ rune, names: null })
    try {
      const { stat_block: { rune: r, variants } } = await pfsrd2.item(rune)
      const names = (r?.variants || variants || []).map((v) => printed(v.name))
      setPicked((p) => (p?.rune === rune ? { rune, names: names.length ? names : [printed(rune.name)] } : p))
    } catch (e) {
      setPicked((p) => (p?.rune === rune ? null : p))
      setError(`Couldn't look up its grades: ${errorMessage(e)}.`)
    }
  }

  // What the line's data has chosen for one.
  const chosenOn = (part) => {
    const row = all.property.find((r) => part === plain(r.name) || part.endsWith(` ${plain(r.name)}`))
    return row && entry.runes?.find((r) => r.game_id === row.game_id)?.choices
  }

  // The button that did it goes, so the focus goes to the list.
  const setProperty = (property) => { setPicked(null); put({ property }); list.current?.focus() }
  const strikes = strikesOf(creature, entry)
  const paths = strikes.map((s) => `${ACTIONS}/${valueAt(creature, ACTIONS).indexOf(s)}`)
  const mythic = all?.fundamental.some((r) => r.name.startsWith('Mythic')) || now?.potency === 4 || now?.striking === MYTHIC
  const material = now && all.material.find((m) => plain(m.name) === now.material.replace(/^(low|standard|high)-grade /, ''))
  const grade = now && (/^(low|standard|high)-grade /.exec(now.material)?.[1] ?? '')
  const left = now && all.property.filter((r) => !now.property.some((p) => p === plain(r.name) || p.endsWith(` ${plain(r.name)}`)))
  return (
    <Popup name="Runes and material" onFlush={flush} onClose={onClose}>
      {now ? <p className="rune-name" role="status">{runedName(now)}</p> : null}
      <p className="runes-about">
        {strikes.length ? <>
          Attack and damage stay as they are: change them by hand on its {strikes.map(({ attack }, i) => (
            <span key={paths[i]}>{i ? ' or ' : ''}<button type="button" className="link" onClick={() => onGo(paths[i])}>{strikes.length > 1 ? `${attack.name} ` : ''}Strike</button></span>
          ))}. Swapping the weapon later takes the runes off again.
        </> : 'This names what is on it. No Strike on the stat block uses it, so no numbers change.'}
      </p>
      {error ? <p className={looking ? 'mute' : 'error'} role="alert">{looking ? 'Looking up its runes…' : error}</p> : null}
      {failed ? <p><button type="button" aria-disabled={looking} onClick={() => { if (!looking) { setLooking(true); setTries(tries + 1) } }}>Try again</button></p> : null}
      {!now ? <p className="mute">Loading…</p> : (
        <fieldset className="runes" ref={fields} disabled={!settled}>
          <Chips label="Potency" names={[['None', 0], ...[1, 2, 3, ...(mythic ? [4] : [])].map((n) => [`+${n}`, n])]} value={now.potency} onPick={(potency) => put({ potency })} />
          <Chips label="Striking" names={[['None', ''], ...[...STRIKING, ...(mythic ? [MYTHIC] : [])].map((s) => [s === 'striking' ? 'Striking' : s[0].toUpperCase() + s.slice(1).replace(' striking', ''), s])]} value={now.striking} onPick={(striking) => put({ striking })} />
          {now.property.length ? (
            <fieldset className="picks">
              <legend>Property runes</legend>
              {now.property.map((p) => <button type="button" key={p} aria-label={`Remove ${p}`} onClick={() => setProperty(now.property.filter((x) => x !== p))}>{p} ×</button>)}
            </fieldset>
          ) : null}
          {now.property.filter(asks).map((p) => <Choice key={p} rune={p} value={p in chosen ? chosen[p] ?? undefined : chosenOn(p)} onPick={(c) => setChosen({ ...chosen, [p]: c ?? null })} />)}
          {left.length ? (
            <Field label="Add a property rune">
              <select ref={list} value={picked?.rune.name ?? ''} onChange={(e) => pickRune(left.find((r) => r.name === e.target.value))}>
                <option value="">Choose one</option>
                {left.map((r) => <option key={r.name}>{r.name}</option>)}
              </select>
            </Field>
          ) : null}
          {picked ? (picked.names ? (
            <div className="picks" role="group" aria-label="Add it">
              {picked.names.map((n) => <button type="button" key={n} onClick={() => setProperty([...now.property, n])}>Add {n}</button>)}
            </div>
          ) : <p className="mute">Loading…</p>) : null}
          {now.property.length && !now.potency ? <p className="mute">Property runes normally need a potency rune.</p> : null}
          {all.material.length ? (
            <Field label="Material">
              <select value={material?.name ?? ''} onChange={(e) => put({ material: e.target.value && plain(e.target.value) })}>
                <option value="">None</option>
                {all.material.map((m) => <option key={m.name} value={m.name}>{m.name.replace(/ Weapon$/, '')}</option>)}
              </select>
            </Field>
          ) : null}
          {material ? <Chips label="Grade" names={[['Not stated', ''], ...[...new Set(material.grade_prices.map((g) => g.grade))].map((g) => [g[0].toUpperCase() + g.slice(1), g])]} value={grade} onPick={(g) => put({ material: `${g ? `${g}-grade ` : ''}${plain(material.name)}` })} /> : null}
          {now.other ? <p className="mute">“{now.other}” isn't a rune or material listed for this weapon, so it stays as printed.</p> : null}
        </fieldset>
      )}
      {strikes.length ? null : <Remove onRemove={() => { saved.current = true; onRemove() }} />}
    </Popup>
  )
}
