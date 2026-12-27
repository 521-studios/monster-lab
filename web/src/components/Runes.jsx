import { useEffect, useRef, useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { ACTIONS } from '../strikes.js'
import { valueAt } from '../numbers.js'
import { MYTHIC, STRIKING, newParts, printed, readRunes, runeSteps, runedName, strikesOf, weaponLink } from '../runes.js'
import { Remove } from './ItemDialog.jsx'
import Popup from './Popup.jsx'
import { Field } from './form.jsx'

const Chips = ({ label, names, value, onPick }) => (
  <fieldset className="picks">
    <legend>{label}</legend>
    {names.map(([name, v]) => <button type="button" key={name} aria-pressed={v === value} onClick={() => onPick(v)}>{name}</button>)}
  </fieldset>
)

const NONE = { fundamental: [], property: [], material: [] }
const plain = (name) => printed(name).replace(/^(low|standard|high)-grade /, '')

// Names the runes and material of a weapon on the Items line, as the book prints them. It changes
// no numbers (521-architect, h1hn.58). Closing it any way saves the name. onSave(make): make(steps)
// gives the steps, with what the creature's steps are by then. onGo(path) goes to one of its Strikes.
export default function Runes({ title, entry, creature, settled, onGo, onSave, onRemove, onClose }) {
  const link = weaponLink(entry)
  const [all, setAll] = useState(null) // the catalog's for this weapon
  const [error, setError] = useState(null)
  const [to, setTo] = useState(null) // as chosen, until it's saved
  const [graded, setGraded] = useState(null) // a rune that comes in grades: { name, names }, or null while they're asked for
  const saved = useRef(false)
  useEffect(() => {
    let alive = true
    pfsrd2.runes(link).then(
      (found) => {
        if (!alive) return
        setAll(found || NONE)
        if (!found) setError("This weapon isn't in the published rules, so only its potency and striking runes can be named here.")
      },
      (e) => alive && (setAll(NONE), setError(`Couldn't look up its runes: ${errorMessage(e)}. Close this and try again for more than potency and striking.`)),
    )
    return () => { alive = false }
  }, [link['game-obj'], link.aonid])

  const known = all && { property: all.property.map((r) => r.name), material: all.material.map((m) => m.name) }
  const from = all && readRunes(entry, known)
  const now = to ?? from
  const put = (changes) => setTo({ ...now, ...changes })

  // The catalog's link for a part of the name.
  const linkFor = async (part) => {
    const base = (r) => plain(r.name)
    const row = [...all.fundamental, ...all.property, ...all.material].filter((r) => part === base(r) || part.endsWith(` ${base(r)}`)).sort((a, b) => b.name.length - a.name.length)[0]
    if (!row) return []
    const { aonid, 'game-obj': type } = await pfsrd2.item(row)
    return [[part, { aonid, 'game-obj': type }]]
  }
  const flush = () => {
    if (saved.current || !to || runedName(to) === entry.name) return
    saved.current = true
    onSave(async (steps) => runeSteps(creature, entry, from, to, Object.fromEntries((await Promise.all(newParts(from, to).map(linkFor))).flat()), steps))
  }

  const pickRune = async (rune) => {
    if ((rune.grades || []).length < 2) return put({ property: [...now.property, printed(rune.name)] })
    setGraded({ name: rune.name, names: null })
    try {
      const { stat_block: { rune: r, variants } } = await pfsrd2.item(rune)
      const names = (r?.variants || variants || []).map((v) => printed(v.name))
      setGraded((g) => g?.name === rune.name ? { ...g, names: names.length ? names : [printed(rune.name)] } : g)
    } catch (e) {
      setGraded(null)
      setError(`Couldn't look up its grades: ${errorMessage(e)}.`)
    }
  }

  const strikes = strikesOf(creature, entry)
  const paths = strikes.map((s) => `${ACTIONS}/${valueAt(creature, ACTIONS).indexOf(s)}`)
  const mythic = all?.fundamental.some((r) => r.name.startsWith('Mythic')) || now?.potency === 4 || now?.striking === MYTHIC
  const material = now && all.material.find((m) => plain(m.name) === now.material.replace(/^(low|standard|high)-grade /, ''))
  const grade = now && (/^(low|standard|high)-grade /.exec(now.material)?.[1] ?? '')
  const left = now && all.property.filter((r) => !now.property.some((p) => p === plain(r.name) || p.endsWith(` ${plain(r.name)}`)))
  return (
    <Popup name={title} onFlush={flush} onClose={onClose}>
      {now ? <p className="rune-name" role="status">{runedName(now)}</p> : null}
      <p className="runes-about">
        {strikes.length ? <>
          Attack and damage stay as they are: change them by hand on its {strikes.map(({ attack }, i) => (
            <span key={paths[i]}>{i ? ' or ' : ''}<button type="button" className="link" onClick={() => onGo(paths[i])}>{strikes.length > 1 ? `${attack.name} ` : ''}Strike</button></span>
          ))}. Swapping the weapon later takes the runes off again.
        </> : 'This names what is on it. No Strike on the stat block uses it, so no numbers change.'}
      </p>
      {error ? <p className="error" role="alert">{error}</p> : null}
      {!now ? <p className="mute">Loading…</p> : (
        <fieldset className="runes" disabled={!settled}>
          <Chips label="Potency" names={[['None', 0], ...[1, 2, 3, ...(mythic ? [4] : [])].map((n) => [`+${n}`, n])]} value={now.potency} onPick={(potency) => put({ potency })} />
          <Chips label="Striking" names={[['None', ''], ...[...STRIKING, ...(mythic ? [MYTHIC] : [])].map((s) => [s === 'striking' ? 'Striking' : s[0].toUpperCase() + s.slice(1).replace(' striking', ''), s])]} value={now.striking} onPick={(striking) => put({ striking })} />
          {now.property.length ? (
            <fieldset className="picks">
              <legend>Property runes</legend>
              {now.property.map((p) => <button type="button" key={p} aria-label={`Remove ${p}`} onClick={() => put({ property: now.property.filter((x) => x !== p) })}>{p} ×</button>)}
            </fieldset>
          ) : null}
          {left.length ? (
            <Field label="Add a property rune">
              <select value="" onChange={(e) => pickRune(left.find((r) => r.name === e.target.value))}>
                <option value="">Choose one</option>
                {left.map((r) => <option key={r.name}>{r.name}</option>)}
              </select>
            </Field>
          ) : null}
          {graded ? (graded.names ? <Chips label={`Which ${graded.name}?`} names={graded.names.map((n) => [n, n])} onPick={(n) => { setGraded(null); put({ property: [...now.property, n] }) }} /> : <p className="mute">Loading…</p>) : null}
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
