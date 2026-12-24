import { Markdown } from '@521studios/pfsrd2-display'
import { useState } from 'react'
import { strikeWith } from '../gear.js'
import { swappable } from '../strikes.js'
import { AbilityForm } from './AddDialog.jsx'
import { GearItem } from './Gear.jsx'
import Popup from './Popup.jsx'
import { SenseForm } from './Senses.jsx'
import { EntryForm, Rules, SpellForm } from './Spells.jsx'
import { StrikeForm, WeaponSearch } from './Strike.jsx'

export const Remove = ({ onRemove }) => <button type="button" className="quiet remove" onClick={onRemove}>Remove</button>

// For a borrowed part whose numbers didn't all move to this creature's level.
// check: the numbers in words, or true from an older step.
export const Checked = ({ check, onChecked }) => <div><p>{Array.isArray(check) ? `Check against its level: ${check.join(', ')}.` : 'Some of its numbers may not fit its level.'}</p><button type="button" onClick={onChecked}>Numbers checked</button></div>

// One thing on the stat block that isn't a number. found is items.js's itemAt. step is the
// one that added it, if the GM wrote it here, so its words can be changed. onSwap(step) puts
// another weapon in a Strike's place, or armor in armor's. onTakeOff takes armor off.
// onStrike(path) goes to a Strike, for its weapon. path is where found is now. onSlots(steps)
// saves several at once.
export default function ItemDialog({ found, step, creature, edition, toSharing, settled, drafts, onEdit, onSwap, onTakeOff, onAC, onStrike, onSlots, path, check, onChecked, onRemove, onClose }) {
  const { item, name, what, entry } = found
  const [q, setQ] = useState(null) // the weapon to swap it for, as typed
  const Form = what === 'Strike' ? StrikeForm : AbilityForm
  const rules = item.universal_monster_ability
  const title = name[0].toUpperCase() + name.slice(1)
  const strike = what === 'item' && strikeWith(creature, entry)
  if (strike) return <Popup name={title} onClose={onClose}><p>Change it from its <button type="button" className="link" onClick={() => onStrike(strike)}>Strike</button>.</p></Popup>
  if (what === 'item') return <Popup name={title} onClose={onClose}><GearItem {...{ entry, creature, edition, toSharing, settled, onSwap, onTakeOff, onAC, onRemove }} /></Popup>
  return (
    <Popup name={what === 'Strike' ? `${title} Strike` : title} onClose={onClose}>
      {q !== null ? <div className="picker"><WeaponSearch creature={creature} edition={edition} toSharing={toSharing} settled={settled} replaces={entry} q={q} onType={setQ} onAdd={onSwap} /></div> : null}
      {step && q === null ? <Form creature={creature} section={step.params.section} step={step} drafts={drafts} button="Save" onSave={({ params }, undo) => onEdit(step, params, undo)} /> : null}
      {what === 'sense' || what === 'telepathy' ? <SenseForm found={found} settled={settled} onSave={onSwap} /> : null}
      {what === 'spell' ? <SpellForm key={path + JSON.stringify(item)} creature={creature} path={path} target={found.target} settled={settled} onSave={onSwap} /> : null}
      {what === 'spells' ? <EntryForm key={JSON.stringify(item)} creature={creature} section={`${found.target}/spells/spell_list`} settled={settled} onSave={onSlots} /> : null}
      {what === 'Strike' && q === null && swappable(entry) ? <button type="button" className="quiet swap" onClick={() => setQ('')}>Swap the weapon</button> : null}
      {onChecked ? <Checked check={check} onChecked={onChecked} /> : null}
      <Remove onRemove={onRemove} />
      {rules?.text ? <div className="rules"><Markdown text={rules.text} links={rules.links} block /></div> : null}
      {what === 'spell' ? <Rules spell={item} /> : null}
    </Popup>
  )
}
