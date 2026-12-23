import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { LEVEL, alsoMoves, alsoSays, diceOf, difference, parse, parseFormula, parts, plus, shown, signed, staleDC, valueAt } from '../numbers.js'

const PAUSE = 800 // ms after the last key or tap before it saves
const phone = () => window.matchMedia('(max-width: 819px)').matches

// The number's button. Looked up each time: a change to the number can replace it.
const anchor = () => document.querySelector(':is(.Monster__edit, .level-edit)[aria-expanded="true"]')

const DICE = [4, 6, 8, 10, 12, 20]

// Changes one number, or damage formula. Mounted per number. onChange(from, to) saves. settled
// means nothing is being saved or worked out, so number.value is up to date; until
// then, sent has the total last saved for a target, and outlives the dialog.
// Closing it any way saves what was typed. base is what the number started on, and
// from says so. number.range is the least and most it can be, if it has limits. children is more to choose, under the number.
export default function NumberDialog({ number, creature, base, from, steps, rows, sent, settled, children, onChange, onClose }) {
  const [text, setText] = useState(null) // as typed, until the stat block shows it
  const root = useRef(null)
  const timer = useRef(null)

  const now = sent.get(number.target) ?? number.value
  const [least, most] = number.range || [-Infinity, Infinity]
  const read = (t) => {
    const n = (number.formula ? parseFormula : parse)(t)
    return !number.formula && (n < least || n > most) ? null : n
  }
  const typed = text === null ? now : read(text)
  const save = () => {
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
  latest.current = { save, onClose }

  useEffect(() => {
    if (settled && !timer.current) setText((t) => (t !== null && read(t) === null ? t : null))
  }, [settled, number.value])

  // On a phone it is a modal sheet; on a desktop a popover beside the number.
  useLayoutEffect(() => {
    const el = root.current
    const modal = phone()
    if (modal) {
      el.showModal()
      const at = anchor()?.getBoundingClientRect()
      const bottom = el.getBoundingClientRect().top - 24
      const top = document.querySelector('.top').getBoundingClientRect().bottom + 24
      if (at && (at.bottom > bottom || at.top < top)) window.scrollBy(0, at.top - (top + bottom) / 2)
    } else {
      el.popover = 'auto'
      el.showPopover()
    }
    const close = (e) => {
      if (e.type === 'toggle' && e.newState !== 'closed') return
      const a = document.activeElement
      if (a === document.body || el.contains(a)) anchor()?.focus()
      latest.current.onClose()
    }
    el.addEventListener('close', close)
    el.addEventListener('toggle', close)
    // It closes on a press outside, but says so only after the click: save before what was clicked runs.
    const flush = (e) => e.newState === 'closed' && latest.current.save()
    el.addEventListener('beforetoggle', flush)
    const field = el.querySelector('input')
    field.focus({ preventScroll: true })
    field.select()
    return () => {
      el.removeEventListener('beforetoggle', flush)
      el.removeEventListener('close', close)
      el.removeEventListener('toggle', close)
      latest.current.save()
    }
  }, [])

  // Beside its number, wherever that moves to.
  useLayoutEffect(() => {
    const place = () => {
      const el = root.current
      const at = anchor()?.getBoundingClientRect()
      if (!at || !el.popover) return
      const { width, height } = el.getBoundingClientRect()
      const below = at.bottom + 8
      el.style.left = `${Math.max(8, Math.min(at.left, document.documentElement.clientWidth - width - 8))}px`
      el.style.top = `${below + height <= window.innerHeight - 8 ? below : Math.max(8, at.top - height - 8)}px`
    }
    place()
    window.addEventListener('scroll', place)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place)
      window.removeEventListener('resize', place)
    }
  })

  const dismiss = () => (root.current.popover ? root.current.hidePopover() : root.current.close())
  const by = number.step || 1
  const step = (n) => type(shown(plus(typed ?? now, n * by), number.sign))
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
    <dialog ref={root} className="number" aria-labelledby="number-name" onClick={(e) => e.target === root.current && dismiss()}>
      <div className="number-body">
        <div className="number-head">
          <h2 id="number-name">{number.name}</h2>
          <button type="button" aria-label="Close" onClick={dismiss}>×</button>
        </div>
        <div className="stepper">
          <button type="button" aria-label={`Lower ${number.name}`} onClick={() => step(-1)}>−</button>
          <input
            autoComplete="off"
            aria-label={number.name}
            aria-invalid={typed === null}
            aria-describedby="number-hint"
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
      </div>
    </dialog>
  )
}
