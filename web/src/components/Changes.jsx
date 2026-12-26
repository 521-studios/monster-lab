import { creatureLevel } from '@521studios/pfsrd2-display'
import { toCheck } from '../borrow.js'
import { changesOf } from '../history.js'
import { errorMessage } from '../api/errors.js'
import { needsChoice } from '../choices.js'
import { isSigned, parseFormula, shown, targetOf, valueAt } from '../numbers.js'
import { numberOf } from '../skills.js'
import { changeLabel, stepLabel } from '../replay.js'
import { sameEntry } from '../ids.js'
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
    const sign = isSigned(row.after, targetOf(step))
    return plain(was) && plain(now) && was !== now ? `${shown(was, sign)} → ${shown(now, sign)}` : ''
  }
  if (needsChoice(step.params, row.patches?.selections || [])) return NEEDS
  const d = creatureLevel(row.after) - creatureLevel(row.before)
  return d ? `level ${d > 0 ? '+' : '−'}${Math.abs(d)}` : 'same level'
}

// The same for a change of several steps: whatever most needs a look.
const effectOf = (all) => [NEEDS, 'not applied', 'waiting', CHECK].find((e) => all.includes(e)) ?? (all.length > 1 ? all.find((e) => ['off', '…', 'not shown yet'].includes(e)) ?? '' : all[0])

// Applying a template twice is allowed; say so, so it doesn't look like a slip.
function repeat(steps, i) {
  if (!steps[i].on) return null
  const n = steps.slice(0, i + 1).filter((s) => s.on && s.kind === 'template' && sameEntry(s.params, steps[i].params)).length
  return n > 1 ? <span className="mute"> (applied {n === 2 ? 'twice' : `${n} times`})</span> : null
}

// What became of one step, and what it still asks for.
function Detail({ step: s, row, lastRow, edition, onEdit }) {
  return (
    <>
      {row?.refused ? <p role="alert">{refused(s, row.error)}</p> : row?.error ? <p>It couldn't be applied, so the creature is shown without it: {errorMessage(row.error)}</p> : null}
      {row?.waiting ? <p>{row.waiting}. This applies again when it's back.</p> : null}
      <Choices step={s} row={lastRow(s)} edition={edition} onAnswer={(change) => onEdit(s, change)} />
      {s.kind === 'roadmap' ? <RoadMap params={s.params} onEdit={(change) => onEdit(s, change)} /> : null}
      {row?.choices ? <button type="button" onClick={() => onEdit(s, ({ selections, ...rest }) => rest)}>Clear its choices</button> : null}
    </>
  )
}

// The change stack, newest first. after: a sentence on what an app puts on the creature after them. rows is the replay's, or null while it runs.
// doing: a sentence on a change that's being saved, if that can take long.
// lastRow(step) is its row from the last replay that finished, so the choices its
// template asks for stay put while a new one runs.
export default function Changes({ steps, rows, origin, after, doing, selected, edition, lastRow, onSelect, onToggle, onEdit, onMove, onRemove }) {
  const changes = changesOf(steps)
  const road = steps[0]?.kind === 'roadmap' ? 1 : 0 // where it starts, not a change
  const count = changes.length - road
  const off = changes.filter(([s]) => !s.on).length
  const placeOf = (s) => steps.indexOf(s)
  return (
    <section className="changes">
      <h2>
        {count} {count === 1 ? 'change' : 'changes'}
        {off ? `, ${off} off` : ''}
      </h2>
      <div role="status">{doing ? <p className="doing">{doing}</p> : null}</div>
      {doing && !count ? null : <p className="mute">
        {count ? 'Newest first. Choose one to see what it did, or untick it to see the creature without it.' : 'None yet. Choose anything on the stat block, add a skill or a template, or borrow from a creature.'}
      </p>}
      <ol reversed>
        {changes
          .map((group, n) => {
            const [s] = group
            const did = group.map((x) => effect(x, rows?.[placeOf(x)], steps))
            const all = effectOf(did)
            const open = group.some((x) => x.id === selected)
            const bad = group.some((x) => rows?.[placeOf(x)]?.error || rows?.[placeOf(x)]?.waiting)
            const label = changeLabel(group)
            return (
              <li key={s.id} className={`${s.on ? '' : 'off'} ${bad ? 'failed' : ''} ${open ? 'selected' : ''}`}>
                {s.kind === 'roadmap' ? <span /> : (
                  <label className="tick">
                    <input type="checkbox" checked={s.on} onChange={() => onToggle(s)} aria-label={`Use the ${label}`} />
                  </label>
                )}
                <button type="button" className="step" aria-expanded={open} onClick={() => onSelect(open ? null : group.at(-1).id)}>
                  <span className="step-name">
                    {label}
                    {group.length === 1 ? repeat(steps, placeOf(s)) : null}
                  </span>
                  <span className={`effect ${all === NEEDS ? 'todo' : all === CHECK ? 'to-check' : ''}`}>{all}</span>
                </button>
                {open ? (
                  <div className="step-more">
                    {group.length > 1 ? (
                      <ul className="parts">{group.map((x, k) => <li key={x.id}>{stepLabel(x).replace(/^Borrowed (.*) from .*$/, '$1')}{did[k] && s.on ? <span className="mute"> · {did[k]}</span> : null}<Detail step={x} row={rows?.[placeOf(x)]} {...{ lastRow, edition, onEdit }} /></li>)}</ul>
                    ) : <Detail step={s} row={rows?.[placeOf(s)]} {...{ lastRow, edition, onEdit }} />}
                    {!s.on ? <p>Off, so the creature is worked out without {group.length > 1 ? 'them' : 'it'}.</p> : null}
                    {s.kind === 'roadmap' ? null : (
                      <div className="row">
                        <button type="button" disabled={n === changes.length - 1} onClick={() => onMove(s, 1)}>Apply later</button>
                        <button type="button" disabled={n === road} onClick={() => onMove(s, -1)}>Apply earlier</button>
                        <button type="button" onClick={() => onRemove(s)}>Delete</button>
                      </div>
                    )}
                  </div>
                ) : null}
              </li>
            )
          })
          .reverse()}
      </ol>
      {after ? <p className="mute">{after}</p> : null}
      {origin ? <p className="base">{origin}</p> : null}
    </section>
  )
}
