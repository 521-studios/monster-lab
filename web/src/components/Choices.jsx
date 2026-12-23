import { useState } from 'react'
import { Markdown } from '@521studios/pfsrd2-display'
import { answered, choiceKind, howMany, optionName, picked, pickedSkill } from '../choices.js'

const SKILLS = ['Arcana', 'Crafting', 'Deception', 'Diplomacy', 'Intimidation', 'Medicine', 'Nature', 'Occultism', 'Performance', 'Religion', 'Society', 'Survival']

// The choices a template leaves to the GM. Each answer saves as it's made.
export default function Choices({ step, list, onAnswer }) {
  return list.map((c) => {
    const kind = choiceKind(c)
    const answer = (value) => onAnswer(answered(step.params, c.id, value))
    const text = <Markdown text={c.selection.description.replace(/^- /, '')} />
    if (!kind)
      return (
        <div className="choice" key={c.id}>
          <p>{text}</p>
          <p className="mute">You can't do this one here yet.</p>
        </div>
      )
    return (
      <fieldset className="choice" key={c.id}>
        <legend>{text}</legend>
        {kind === 'skill' ? (
          <Skill key={pickedSkill(step.params, c)} value={pickedSkill(step.params, c)} onSave={(skill) => answer({ skill })} />
        ) : (
          <Options name={`${step.id} ${c.id}`} selection={c.selection} value={picked(step.params, c)} onPick={(option_indices) => answer({ option_indices })} />
        )}
      </fieldset>
    )
  })
}

function Options({ name, selection, value, onPick }) {
  const one = selection.min === 1 && selection.max === 1
  const full = value.length >= selection.max
  return (
    <>
      <p className="mute">{howMany(selection)}</p>
      {selection.options.map((o, i) => {
        const on = value.includes(i)
        return (
          <label key={i}>
            <input
              type={one ? 'radio' : 'checkbox'}
              name={name}
              checked={on}
              disabled={!one && !on && full}
              onChange={() => onPick(one ? [i] : on ? value.filter((x) => x !== i) : [...value, i].sort((a, b) => a - b))}
            />
            {optionName(o)}
            {o.default ? <span className="mute"> (usual)</span> : null}
          </label>
        )
      })}
    </>
  )
}

// Any skill or Lore by name. Saves on Enter or when you leave the field.
function Skill({ value, onSave }) {
  const [text, setText] = useState(value)
  const save = () => text.trim() !== value && onSave(text.trim())
  return (
    <>
      <input aria-label="Skill" list="skills" placeholder="A skill, or a Lore such as Legal Lore" maxLength={60} value={text} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      <datalist id="skills">
        {SKILLS.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </>
  )
}
