import { Markdown } from '@521studios/pfsrd2-display'
import { useRef, useState } from 'react'
import { GEAR, lineOf } from '../gear.js'
import { swapLoses, weaponLink } from '../runes.js'
import { staysOf } from '../items.js'
import { stepLabel } from '../replay.js'
import { valueAt } from '../numbers.js'
import { swappable } from '../strikes.js'
import { AbilityForm } from './AddDialog.jsx'
import { GearItem } from './Gear.jsx'
import Popup from './Popup.jsx'
import { SenseForm } from './Senses.jsx'
import Runes from './Runes.jsx'
import { EntryForm, Rules, SpellForm } from './Spells.jsx'
import { StrikeForm, WeaponSearch } from './Strike.jsx'
import { EffectForm, TraitForm } from './StrikeParts.jsx'

export const Remove = ({ onRemove }) => <button type="button" className="quiet remove" onClick={onRemove}>Remove</button>

// Remove, what it leaves behind, and the rules of the thing. found is items.js's itemAt.
export function RemoveItem({ found, creature, onRemove }) {
  const stays = staysOf(creature, found)
  const rules = found.item.universal_monster_ability
  return (
    <>
      {stays ? <p className="mute">{stays}</p> : null}
      <Remove onRemove={onRemove} />
      {rules?.text ? <div className="rules"><Markdown text={rules.text} links={rules.links} block /></div> : null}
    </>
  )
}

// For a borrowed part whose numbers didn't all move to this creature's level.
// check: the numbers in words.
export const Checked = ({ check, onChecked }) => <div><p>Check against its level: {check.join(', ')}.</p><button type="button" onClick={onChecked}>Numbers checked</button></div>

// One thing on the stat block that isn't a number. found is items.js's itemAt. step is the
// one that added it, if the GM wrote it here, so its words can be changed. steps are all of them. onSwap(step) puts
// another weapon in a Strike's place, or armor in armor's. onTakeOff takes armor off.
// onGo(path) goes to a weapon's Strike, or to its line in the gear. onRunes is Runes's onSave. path is where found is now. onSlots(steps)
// saves several at once. onParts(steps) saves a change to one part of a Strike. canSwap: a Strike's weapon can be another.
export default function ItemDialog({ found, step, steps, creature, edition, settled, drafts, onEdit, onSwap, canSwap, onTakeOff, onAC, onGo, onRunes, onSlots, onParts, path, check, onChecked, onRemove, onClose, children }) {
  const { item, name, what, entry } = found
  const flush = useRef(null) // saves its runes, if they are open
  const [q, setQ] = useState(null) // the weapon to swap it for, as typed
  const Form = what === 'Strike' ? StrikeForm : AbilityForm
  const title = name[0].toUpperCase() + name.slice(1)
  if (what === 'item' && weaponLink(entry)) return <Runes {...{ entry, creature, settled, onGo, onSave: onRunes, onRemove, onClose }} />
  if (what === 'item') return <Popup name={title} onFlush={() => flush.current?.()} onClose={onClose}><GearItem {...{ entry, creature, edition, settled, flush, onRunes, onSwap, onTakeOff, onAC, onRemove }} /></Popup>
  if (found.on) {
    const Part = what === 'damage' ? EffectForm : TraitForm
    return (
      <Popup name={title} onClose={onClose}>
        <Part {...{ found, creature, settled, onSave: onParts }} />
        <Remove onRemove={onRemove} />
        {item.text ? <div className="rules"><Markdown text={item.text} links={item.links} block /></div> : null}
      </Popup>
    )
  }
  const line = canSwap && what === 'Strike' && lineOf(creature, entry)
  const loses = q === null ? [] : swapLoses(creature, steps, found.target, entry, stepLabel)
  return (
    <Popup name={what === 'Strike' ? `${title} Strike` : title} onClose={onClose}>
      {loses.length ? <p>Swapping the weapon loses {new Intl.ListFormat('en-GB').format(loses)}.</p> : null}
      {q !== null ? <div className="picker"><WeaponSearch creature={creature} edition={edition} settled={settled} replaces={entry} q={q} onType={setQ} onAdd={onSwap} /></div> : null}
      {step && q === null ? <Form creature={creature} section={step.params.section} step={step} drafts={drafts} button="Save" onSave={({ params }, undo) => onEdit(step, params, undo)} /> : null}
      {what === 'sense' || what === 'telepathy' ? <SenseForm found={found} settled={settled} onSave={onSwap} /> : null}
      {what === 'spell' ? <SpellForm key={path + JSON.stringify(item)} creature={creature} path={path} target={found.target} settled={settled} onSave={onSwap} /> : null}
      {what === 'spells' ? <EntryForm key={JSON.stringify(item)} creature={creature} section={`${found.target}/spells/spell_list`} settled={settled} onSave={onSlots} /> : null}
      {canSwap && what === 'Strike' && q === null && swappable(entry) ? <button type="button" className="quiet swap" onClick={() => setQ('')}>Swap the weapon</button> : null}
      {line && weaponLink(line) && q === null ? <button type="button" className="quiet swap" onClick={() => onGo(`${GEAR}/${valueAt(creature, GEAR).indexOf(line)}`)}>Runes and material</button> : null}
      {onChecked ? <Checked check={check} onChecked={onChecked} /> : null}
      {children}
      <RemoveItem {...{ found, creature, onRemove }} />
      <Rules link={what === 'spell' ? item.links?.find((l) => l['game-obj'] === 'Spells') : item.link} />
    </Popup>
  )
}
