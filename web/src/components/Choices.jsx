import { useState } from 'react'
import { Markdown } from '@521studios/pfsrd2-display'
import { answered, choiceKind, howMany, onlyOne, optionName, picked, pickedSkill, toggled } from '../choices.js'

const SKILLS = ['Arcana', 'Crafting', 'Deception', 'Diplomacy', 'Intimidation', 'Medicine', 'Nature', 'Occultism', 'Performance', 'Religion', 'Society', 'Survival']

// The choices a template leaves to the GM. Each answer saves as it's made.
export default function Choices({ step, list, onAnswer }) {
  return list.map((c) => {
    const kind = choiceKind(c)
    const text = <Markdown text={c.selection.description.replace(/^- /, '')} />
    if (!kind)
      return (
        <div className="choice" key={c.id}>
          <p>{text}</p>
          <p className="mute">You can't do this one here yet.</p>
        </div>
      )
    // Water's text is only "choose one of: Amphibious, Aquatic", which the options already say.
    const bare = /^(- )?choose one of:/i.test(c.selection.description)
    return (
      <fieldset className="choice" key={c.id}>
        <legend>{bare ? howMany(c.selection) : text}</legend>
        {kind === 'skill' ? (
          <Skill key={pickedSkill(step.params, c)} value={pickedSkill(step.params, c)} onSave={(skill) => onAnswer((params) => answered(params, c.id, { skill }))} />
        ) : (
          <Options bare={bare} name={`${step.id} ${c.id}`} selection={c.selection} value={picked(step.params, c)} onPick={(i) => onAnswer((params) => toggled(params, c, i))} />
        )}
      </fieldset>
    )
  })
}

function Options({ bare, name, selection, value, onPick }) {
  const one = onlyOne(selection)
  const full = value.length >= selection.max
  return (
    <div className="options">
      {bare ? null : <p className="mute">{howMany(selection)}</p>}
      {selection.options.map((o, i) => {
        const on = value.includes(i)
        return (
          <label key={i}>
            <input
              type={one ? 'radio' : 'checkbox'}
              name={name}
              checked={on}
              disabled={!one && !on && full}
              onChange={() => onPick(i)}
            />
            {optionName(o)}
            {o.default ? <span className="mute"> (usual)</span> : null}
          </label>
        )
      })}
    </div>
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
