import { Markdown } from '@521studios/pfsrd2-display'
import { AbilityForm } from './AddDialog.jsx'
import Popup from './Popup.jsx'

export const Remove = ({ onRemove }) => <button type="button" className="quiet remove" onClick={onRemove}>Remove</button>

// One thing on the stat block that isn't a number. found is items.js's itemAt. step is the
// one that added it, if the GM wrote it here, so its words can be changed.
export default function ItemDialog({ found, step, drafts, onEdit, onRemove, onClose }) {
  const { item, name, what } = found
  const rules = item.universal_monster_ability
  const title = name[0].toUpperCase() + name.slice(1)
  return (
    <Popup name={what === 'Strike' ? `${title} Strike` : title} onClose={onClose}>
      {step ? <AbilityForm section={step.params.section} step={step} drafts={drafts} button="Save" onSave={({ params }, undo) => onEdit(step, params, undo)} /> : null}
      {rules?.text ? <div className="rules"><Markdown text={rules.text} links={rules.links} block /></div> : null}
      <Remove onRemove={onRemove} />
    </Popup>
  )
}
