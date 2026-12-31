import { useEffect, useId, useRef, useState } from 'react'
import { Action, Markdown } from '@521studios/pfsrd2-display'
import { answered, choiceKind, cleared, howMany, notThere, onlyOne, optionName, picked, pickedSkill, pickedSwaps, readable, toggled, uneven } from '../choices.js'
import { decidedBy, decidedText, deityAt, recordIn, withDeity } from '../deities.js'
import { sameEntry } from '../ids.js'
import { givesUp } from '../options.js'
import { DeityPicker, DeityQuestions } from './Deity.jsx'
import { OtherEdition } from './form.jsx'
import SpellSwaps from './SpellSwaps.jsx'

const SKILLS = ['Arcana', 'Crafting', 'Deception', 'Diplomacy', 'Intimidation', 'Medicine', 'Nature', 'Occultism', 'Performance', 'Religion', 'Society', 'Survival']

// The choices a template leaves to the GM. Each answer saves as it's made. row is what
// the step did: the creature before it, and what its template asks for. already(option) names another of the book's options that has it on.
// givers(option) names those that give it up.
export default function Choices({ step, row, edition, already, givers, onAnswer }) {
  const at = useId() // a printed option's choices are shown twice, and radio buttons of one name are one set
  const list = row?.choices || row?.patches?.selections || []
  // It isn't listed once it's cleared, so the focus goes to the change it's in.
  const clear = (e, c) => {
    e.currentTarget.closest('li:has(> .step)')?.querySelector('.step').focus()
    onAnswer((params) => cleared(params, c))
  }
  // Whether what the rules say of a choice's deity is about the one it has now, not the one before.
  const workedOut = (id) => {
    const [now, then] = [step, row].map((x) => recordIn(x.params ?? {}, id))
    return Boolean(now && then && sameEntry(now, then))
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
    const by = decidedBy(step.params, list, c)
    if (by)
      return (
        <fieldset className="choice" key={c.id}>
          <legend>{said ? text : howMany(c.selection)}</legend>
          <p className="mute">{decidedText(by, workedOut(by.choice.id))}</p>
        </fieldset>
      )
    const ticks = kind === 'options' && !onlyOne(c.selection) // so it can be unticked
    const odds = uneven(step.params, list, c)
    const twice = kind === 'options' && givers ? picked(step.params, c).map((i) => c.selection.options[i]).filter((o) => givers(o).length > 1) : []
    const gone = twice.length ? '' : notThere(step.params, row.patches, c).join(' or ')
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
        ) : deityAt(c.selection) >= 0 ? (
          <WithDeity bare={bare} name={`${at} ${c.id}`} choice={c} params={step.params} workedOut={workedOut(c.id)} onAnswer={onAnswer} />
        ) : (
          <Options already={already} bare={bare} name={`${at} ${c.id}`} selection={c.selection} value={picked(step.params, c)} onPick={(i, e) => (c.unmet && ticks && picked(step.params, c).join() === String(i) ? clear(e, c) : onAnswer((params) => toggled(params, c, i)))} />
        )}
        {kind === 'options' ? <p className="mute gone" role="status">{gone ? `The creature has no ${gone} to take away. Everything else here still applies.` : ''}</p> : null}
        {givers ? <p className="breaks" role="status">{twice.map((o) => `${optionName(o)} is given up for ${new Intl.ListFormat('en-GB').format(givers(o))}: the book swaps them one for one.`).join(' ')}</p> : null}
        {c.selection.same_count ? <p className="breaks" role="status">{odds ? `${odds.here || 'None'} picked here, ${odds.other || 'none'} in the other list: the book swaps them one for one.` : ''}</p> : null}
      </fieldset>
    )
  })
}

// The book's sample or any published deity. Nothing is saved until a deity is picked: the rules refuse the option without
// one, which would take the whole family off the creature.
function WithDeity({ bare, name, choice, params, workedOut, onAnswer }) {
  const [finding, setFinding] = useState(false)
  const [changed, setChanged] = useState(false) // from one to another here, so say what the new one doesn't offer
  const root = useRef(null)
  const wanted = useRef(null) // the deity whose Change takes the focus
  const { selection } = choice
  const at = deityAt(selection)
  const spec = selection.options[at].choose_deity
  const value = picked(params, choice)
  const record = value.includes(at) ? recordIn(params, choice.id) : undefined
  useEffect(() => { // Change isn't there until the pick is saved
    if (finding || !wanted.current || !record || !sameEntry(record, wanted.current)) return
    wanted.current = null
    root.current.querySelector('.change-deity').focus()
  }, [finding, record?.entry_id, record?.game_id])
  const back = () => {
    setFinding(false)
    root.current.querySelectorAll('.options input')[value[0] ?? at]?.focus()
  }
  return (
    <div ref={root}>
      <Options bare={bare} name={name} selection={selection} value={finding ? [at] : value}
        nameOf={(o, i) => (i === at && record && !finding ? <>{optionName(o)}: <b>{record.name}</b> <OtherEdition own={spec.from?.edition} row={{ edition: record.edition ?? spec.from?.edition }} /></> : optionName(o))}
        onPick={(i) => {
          const on = value.includes(i)
          setFinding(i === at && !on && !finding)
          if (finding ? i !== at && !on : i !== at || on) onAnswer((p) => toggled(p, choice, i)) // pressed while finding, the old pick only comes back
        }} />
      {finding ? <DeityPicker spec={spec} onClose={back} onPick={(row) => {
        wanted.current = row
        back()
        if (record && sameEntry(record, row)) return
        setChanged(true)
        onAnswer((p) => withDeity(p, choice, row))
      }} /> : record ? (
        <>
          <button type="button" className="change-deity" aria-label={`Change ${record.name}`} onClick={() => { wanted.current = null; setFinding(true) }}>Change</button>
          <DeityQuestions params={params} choice={choice} workedOut={workedOut} dropped={changed} onAnswer={onAnswer} />
        </>
      ) : null}
    </div>
  )
}

function Options({ already, bare, name, selection, value, nameOf = optionName, onPick }) {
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
          <Option key={i} o={o}>
            <label>
              <input
                type={one ? 'radio' : 'checkbox'}
                name={name}
                checked={on}
                disabled={!on && full}
                onChange={(e) => onPick(i, e)}
              />
              <span>
                {nameOf(o, i)}
                {o.default ? <span className="mute"> (usual)</span> : null}
                {brings ? <span className="mute"> (with {brings})</span> : null}
                {from ? <span className="mute"> (already {givesUp(o) ? 'given up for' : 'on from'} {from})</span> : null}
              </span>
            </label>
          </Option>
        )
      })}
    </div>
  )
}

// An option, whose words can be read before it's picked. o.note is ours, not the book's.
function Option({ o, children }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const abilities = readable(o)
  if (!abilities.length && !o.note) return children
  return (
    <div className={open ? 'option open' : 'option'}>
      {children}
      <button type="button" className="link" aria-label={`Read ${optionName(o)}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>Read</button>
      <div id={id} hidden={!open} className="rules">
        {abilities.map((a, i) => <AbilityText key={i} a={a} named={a.name !== optionName(o)} />)}
        {o.note ? <p className="mute">Our note: {o.note}</p> : null}
      </div>
    </div>
  )
}

// In the order and with the punctuation of the stat block, whose own component would also show the DC and damage.
function AbilityText({ a, named }) {
  const words = [a.text, a.effect].filter(Boolean).join(' ')
  const range = a.range?.text && !words.includes(a.range.text)
  const parts = [['Frequency', words.includes(a.frequency) ? null : a.frequency], ['Trigger', a.trigger], ['Requirements', a.requirement], [null, a.text], ['Effect', a.effect]].filter(([, words]) => words)
  const results = [['Critical Success', a.critical_success], ['Success', a.success], ['Failure', a.failure], ['Critical Failure', a.critical_failure]].filter(([, words]) => words)
  const part = ([label, words]) => <>{label ? <><b>{label}</b> </> : null}<Markdown text={words} links={a.links} /></>
  return (
    <div>
      {named ? <b>{a.name} </b> : null}{a.action_type ? <><Action name={a.action_type.name} /> </> : null}{a.traits?.length ? `(${a.traits.map((t) => t.name).join(', ')}) ` : null}
      {range ? <><b>Range</b> {a.range.text}. </> : null}
      {parts.map((p, i) => <span key={i}>{i ? (/[.!?]\s*$/.test(parts[i - 1][1]) ? ' ' : '; ') : null}{part(p)}</span>)}
      {results.map((p) => <div key={p[0]}>{part(p)}</div>)}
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
