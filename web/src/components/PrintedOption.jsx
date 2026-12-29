import { alreadyIn, choicesOf, stepOf } from '../options.js'
import Choices from './Choices.jsx'

// The end of a section that prints an option: puts it on, and has its choices, beside what the book says of them. printed: all the creature's options.
export default function PrintedOption({ option, printed, on, steps, onPress, onEdit }) {
  const step = stepOf(steps, option)
  return (
    <div className="printed-option" data-option={option.id}>
      <button type="button" className="toggle" aria-pressed={on} onClick={onPress}>Use {option.name}</button>
      {on && step ? <Choices step={step} row={{ choices: choicesOf(option) }} already={alreadyIn(printed, steps, step)} onAnswer={(change) => onEdit(step, change)} /> : null}
    </div>
  )
}
