import { useEffect, useRef, useState } from 'react'
import { LEVEL, alsoMoves, alsoSays, diceOf, difference, parse, parseFormula, parts, plus, shown, signed, staleDC, valueAt, within } from '../numbers.js'
import Popup from './Popup.jsx'

const PAUSE = 800 // ms after the last key or tap before it saves
const DICE = [4, 6, 8, 10, 12, 20]

// Changes one number, or damage formula. Mounted per number. onChange(from, to) saves. settled
// means nothing is being saved or worked out, so number.value is up to date; until
// then, sent has the total last saved for a target, and outlives the dialog.
// Closing it any way saves what was typed. base is what the number started on, and
// from says so. number.range is the least and most it can be, if it has limits. children is more to choose, under the number.
export default function NumberDialog({ number, creature, base, from, steps, rows, sent, settled, children, onChange, onClose }) {
  const [text, setText] = useState(null) // as typed, until the stat block shows it
  const timer = useRef(null)

  const now = sent.get(number.target) ?? number.value
  const [least, most] = number.range || [-Infinity, Infinity]
  const read = (t) => {
    const n = (number.formula ? parseFormula : parse)(t)
    return !number.formula && (n < least || n > most) ? null : n
  }
  const typed = text === null ? now : read(text)
  const save = () => {
    if (!timer.current) return // nothing typed since the last save, which can land as the box closes
    clearTimeout(timer.current)
    timer.current = null
    const from = sent.get(number.target) ?? number.value // not now: a save may have come since
    if (typed === null || typed === from) return
    sent.set(number.target, typed)
    onChange(from, typed)
  }
  const type = (t) => {
    setText(t)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => latest.current.save(), PAUSE)
  }
  const latest = useRef({})
  latest.current = { save }

  useEffect(() => {
    if (settled && !timer.current) setText((t) => (t !== null && read(t) === null ? t : null))
  }, [settled, number.value])

  const by = number.step || 1
  const step = (n) => type(shown(within(plus(typed ?? now, n * by), number.range), number.sign))
  const made = parts(base, steps, rows, number.target, from)
  const own = made.find(([, from]) => from === 'your changes')?.[0]
  // With no change yet: what each +1 would do.
  const moves = number.target === LEVEL ? [] : alsoMoves(creature, number.target, own ? -own : by) // a level's choice says what moves
  const says = alsoSays(creature, number.target, own ? -own : by)
  const unit = number.unit || ''
  const [dice, was] = [number.value, valueAt(base, number.target)].map((v) => (number.formula && v ? diceOf(v) : null))
  const die = number.formula && typed !== null && diceOf(typed).split('d')[1]
  const hint =
    typed === null
      ? number.formula ? `${text.trim() || 'That'} isn't dice and a number yet; not saved` : number.range ? `Whole numbers from ${shown(least)} to ${shown(most)}` : 'Whole numbers only'
      : die && !DICE.includes(+die) ? `d${die} isn't a standard die`
      : number.formula ? 'Dice and a number, such as 2d8+4' : ''
  const changed = was !== null && dice !== was
  const part = ([n, from], i) => {
    if (typeof n === 'string') return changed ? `${dice || 'no dice'}; dice changed from ${n} ${from}` : `${n} ${from}`
    return `${i || (number.formula && was) ? signed(n) : shown(n, number.sign)}${unit} ${from}`
  }
  const stale = staleDC(base, creature, number.target)
  return (
    <Popup name={number.name} onFlush={save} onClose={onClose}>
      <div className="stepper">
        <button type="button" aria-label={`Lower ${number.name}`} onClick={() => step(-1)}>−</button>
        <input
          autoComplete="off"
          aria-label={number.name}
          aria-invalid={typed === null}
          aria-describedby="number-hint"
          data-was={shown(number.value, number.sign)}
          value={text ?? shown(now, number.sign)}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save()
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
            e.preventDefault()
            step(e.key === 'ArrowUp' ? 1 : -1)
          }}
        />
        <button type="button" aria-label={`Raise ${number.name}`} onClick={() => step(1)}>+</button>
      </div>
      <p id="number-hint" className="mute" role="status">{hint}</p>
      <p>
        {made.map(part).join(', ')}
        {changed && typeof made[0][0] === 'number' ? `, dice changed from ${was || 'none'}` : ''}
      </p>
      {stale ? <p>{stale.where.join(' and ')} still {stale.where.length > 1 ? 'say' : 'says'} DC {stale.dc}.</p> : null}
      {says.length ? <p className="mute">Also changes: {says.join(', ')}</p> : null}
      {children}
      {moves.length ? (
        <p className="mute">
          {own ? `Your ${signed(own)} also moves ` : `Each +${by} also moves `}
          {moves.map(([name, by]) => `${name} ${signed(own ? -by : by)}`).join(', ')}
        </p>
      ) : null}
    </Popup>
  )
}
