import { alreadyIn, choicesOf, giversOf, stepOf } from '../options.js'
import Choices from './Choices.jsx'

// The end of a section that prints an option: puts it on, and has the templates it brings and its choices, beside what the book says of them. printed: all the creature's options.
// bringsOf, onBring and lastRow are Changes's.
export default function PrintedOption({ option, printed, on, steps, lastRow, bringsOf, onPress, onBring, onEdit }) {
  const step = stepOf(steps, option)
  return (
    <div className="printed-option" data-option={option.id}>
      <div className="row">
        <button type="button" className="toggle" aria-pressed={on} onClick={onPress}>Use {option.name}</button>
        {on && step ? bringsOf(step).map((t) => <button type="button" key={t.name} className="toggle" aria-pressed={t.on} onClick={() => onBring(step, t)}>{t.name}</button>) : null}
      </div>
      {on && step ? <Choices step={step} row={{ choices: choicesOf(option), patches: lastRow(step)?.patches }} already={alreadyIn(printed, steps, step)} givers={giversOf(printed, steps)} onAnswer={(change) => onEdit(step, change)} /> : null}
    </div>
  )
}
