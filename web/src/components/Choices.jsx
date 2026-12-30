import { useId, useState } from 'react'
import { Markdown } from '@521studios/pfsrd2-display'
import { answered, choiceKind, cleared, howMany, onlyOne, optionName, picked, pickedSkill, pickedSwaps, toggled, uneven } from '../choices.js'
import SpellSwaps from './SpellSwaps.jsx'

const SKILLS = ['Arcana', 'Crafting', 'Deception', 'Diplomacy', 'Intimidation', 'Medicine', 'Nature', 'Occultism', 'Performance', 'Religion', 'Society', 'Survival']

// The choices a template leaves to the GM. Each answer saves as it's made. row is what
// the step did: the creature before it, and what its template asks for. already(option) names another of the book's options that has it on.
export default function Choices({ step, row, edition, already, onAnswer }) {
  const at = useId() // a printed option's choices are shown twice, and radio buttons of one name are one set
  const list = row?.choices || row?.patches?.selections || []
  // It isn't listed once it's cleared, so the focus goes to the change it's in.
  const clear = (e, c) => {
    e.currentTarget.closest('li:has(> .step)')?.querySelector('.step').focus()
    onAnswer((params) => cleared(params, c))
  }
  return list.map((c) => {
    const kind = choiceKind(c)
    const said = c.selection.description || '' // a printed option's choice has none
    const text = <Markdown text={said.replace(/^- /, '')} />
    if (!kind)
      return (
        <div className="choice" key={c.id}>
          <p>{text}</p>
          <p className="mute">You can't do this one here yet.</p>
        </div>
      )
    const ticks = kind === 'options' && !onlyOne(c.selection) // so it can be unticked
    const odds = uneven(step.params, list, c)
    // Water's text is only "choose one of: Amphibious, Aquatic", which the options already say.
    const bare = !said || /^(- )?choose one of:/i.test(said)
    return (
      <fieldset className="choice" key={c.id}>
        <legend>{bare ? howMany(c.selection) : text}</legend>
        {c.conditional ? <p className="breaks" role="status">{c.unmet ? "The creature no longer meets the book's condition for this. The pick still counts." : ''}</p> : null}
        {c.unmet && !ticks ? <button type="button" onClick={(e) => clear(e, c)}>Clear it</button> : null}
        {kind === 'skill' ? (
          <Skill key={pickedSkill(step.params, c)} value={pickedSkill(step.params, c)} onSave={(skill) => onAnswer((params) => answered(params, c.id, { skill }))} />
        ) : kind === 'spells' ? (
          <SpellSwaps creature={row.before} trait={c.selection.constraint} edition={edition} value={pickedSwaps(step.params, c)} onSave={(change) => onAnswer((params) => answered(params, c.id, { spell_swaps: change(pickedSwaps(params, c)) }))} />
        ) : (
          <Options already={already} bare={bare} name={`${at} ${c.id}`} selection={c.selection} value={picked(step.params, c)} onPick={(i, e) => (c.unmet && ticks && picked(step.params, c).join() === String(i) ? clear(e, c) : onAnswer((params) => toggled(params, c, i)))} />
        )}
        {c.selection.same_count ? <p className="breaks" role="status">{odds ? `${odds.here || 'None'} picked here, ${odds.other || 'none'} in the other list: the book swaps them one for one.` : ''}</p> : null}
      </fieldset>
    )
  })
}

function Options({ already, bare, name, selection, value, onPick }) {
  const one = onlyOne(selection)
  const { max } = selection
  const full = max > 1 && value.length >= max && max < selection.options.length // then the rest are off, with why
  return (
    <div className="options">
      {bare ? null : <p className="mute">{howMany(selection)}</p>}
      {max > 1 ? <p className="mute" role="status">{full ? `${value.length} of ${max} picked: untick one to pick another.` : ''}</p> : null}
      {selection.options.map((o, i) => {
        const on = value.includes(i)
        const from = already?.(o)
        const brings = (o.templates ?? []).map((t) => t.name).join(' and ')
        return (
          <label key={i}>
            <input
              type={one ? 'radio' : 'checkbox'}
              name={name}
              checked={on}
              disabled={!on && full}
              onChange={(e) => onPick(i, e)}
            />
            <span>
              {optionName(o)}
              {o.default ? <span className="mute"> (usual)</span> : null}
              {brings ? <span className="mute"> (with {brings})</span> : null}
              {from ? <span className="mute"> (already on from {from})</span> : null}
            </span>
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
