import { creatureLevel } from '@521studios/pfsrd2-display'
import { toCheck } from '../borrow.js'
import { errorMessage } from '../api/errors.js'
import { needsChoice } from '../choices.js'
import { parseFormula, shown, targetOf, valueAt } from '../numbers.js'
import { numberOf } from '../skills.js'
import { stepLabel } from '../replay.js'
import Choices from './Choices.jsx'
import RoadMap from './RoadMap.jsx'

const NEEDS = 'needs a choice'
const CHECK = 'check its numbers'

// Why a template refused the choices made in it.
function refused(step, error) {
  const skill = /invalid skill name/.test(errorMessage(error)) && step.params.selections.find((a) => a.skill)?.skill
  return skill ? `“${skill}” isn't a skill. Pick one from the list, or type a Lore such as Legal Lore.` : "One of the choices made here isn't one this template offers. Choose again, or clear them."
}

// What a step did, in a word or two for its row.
function effect(step, row, steps) {
  if (!step.on) return 'off'
  if (!row) return '…'
  if (row.error) return row.refused ? NEEDS : 'not applied'
  if (row.skipped) return 'not shown yet'
  if (row.waiting) return 'waiting'
  if (step.kind === 'roadmap') return ''
  if (step.kind === 'training') {
    const [was, now] = [row.before, row.after].map((c) => numberOf(c, step.params.skill))
    return was === undefined ? shown(now, true) : was === now ? '' : `${shown(was, true)} → ${shown(now, true)}`
  }
  if (step.kind === 'add' && toCheck(steps, step)) return CHECK
  if (['add', 'equip', 'unequip', 'remove'].includes(step.kind)) return ''
  if (step.kind !== 'template') {
    const [was, now] = [row.before, row.after].map((c) => valueAt(c, targetOf(step)))
    const plain = (v) => typeof v === 'number' || parseFormula(v) !== null
    return plain(was) && plain(now) && was !== now ? `${shown(was)} → ${shown(now)}` : ''
  }
  if (needsChoice(step.params, row.patches?.selections || [])) return NEEDS
  const d = creatureLevel(row.after) - creatureLevel(row.before)
  return d ? `level ${d > 0 ? '+' : '−'}${Math.abs(d)}` : 'same level'
}

// Applying a template twice is allowed; say so, so it doesn't look like a slip.
function repeat(steps, i) {
  if (!steps[i].on) return null
  const n = steps.slice(0, i + 1).filter((s) => s.on && s.kind === 'template' && s.params.game_id === steps[i].params.game_id).length
  return n > 1 ? <span className="mute"> (applied {n === 2 ? 'twice' : `${n} times`})</span> : null
}

// The change stack, newest first. rows is the replay's, or null while it runs.
// lastRow(step) is its row from the last replay that finished, so the choices its
// template asks for stay put while a new one runs.
export default function Changes({ steps, rows, origin, selected, edition, lastRow, onSelect, onToggle, onEdit, onMove, onRemove }) {
  const road = steps[0]?.kind === 'roadmap' ? 1 : 0 // where it starts, not a change
  const count = steps.length - road
  const off = steps.filter((s) => !s.on).length
  return (
    <section className="changes">
      <h2>
        {count} {count === 1 ? 'change' : 'changes'}
        {off ? `, ${off} off` : ''}
      </h2>
      <p className="mute">
        {count ? 'Newest first. Choose one to see what it did, or untick it to see the creature without it.' : 'None yet. Choose anything on the stat block, add a skill or a template, or borrow from a creature.'}
      </p>
      <ol reversed>
        {steps
          .map((s, i) => [s, i, effect(s, rows?.[i], steps)])
          .map(([s, i, did]) => (
            <li key={s.id} className={`${s.on ? '' : 'off'} ${rows?.[i]?.error || rows?.[i]?.waiting ? 'failed' : ''} ${s.id === selected ? 'selected' : ''}`}>
              {s.kind === 'roadmap' ? <span /> : (
                <label className="tick">
                  <input type="checkbox" checked={s.on} onChange={() => onToggle(s)} aria-label={`Use the ${stepLabel(s)}`} />
                </label>
              )}
              <button type="button" className="step" aria-expanded={s.id === selected} onClick={() => onSelect(s.id)}>
                <span className="step-name">
                  {stepLabel(s)}
                  {repeat(steps, i)}
                </span>
                <span className={`effect ${did === NEEDS ? 'todo' : did === CHECK ? 'to-check' : ''}`}>{did}</span>
              </button>
              {s.id === selected ? (
                <div className="step-more">
                  {rows?.[i]?.refused ? <p role="alert">{refused(s, rows[i].error)}</p> : rows?.[i]?.error ? <p>It couldn't be applied, so the creature is shown without it: {errorMessage(rows[i].error)}</p> : null}
                  {rows?.[i]?.waiting ? <p>{rows[i].waiting}. This applies again when it's back.</p> : null}
                  {!s.on ? <p>Off, so the creature is worked out without it.</p> : null}
                  <Choices step={s} row={lastRow(s)} edition={edition} onAnswer={(change) => onEdit(s, change)} />
                  {s.kind === 'roadmap' ? <RoadMap params={s.params} onEdit={(change) => onEdit(s, change)} /> : <div className="row">
                    {rows?.[i]?.choices ? (
                      <button type="button" onClick={() => onEdit(s, ({ selections, ...rest }) => rest)}>Clear its choices</button>
                    ) : null}
                    <button type="button" disabled={i === steps.length - 1} onClick={() => onMove(s, 1)}>Apply later</button>
                    <button type="button" disabled={i === road} onClick={() => onMove(s, -1)}>Apply earlier</button>
                    <button type="button" onClick={() => onRemove(s)}>Delete</button>
                  </div>}
                </div>
              ) : null}
            </li>
          ))
          .reverse()}
      </ol>
      {origin ? <p className="base">{origin}</p> : null}
    </section>
  )
}
