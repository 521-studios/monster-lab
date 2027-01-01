import { creatureLevel } from '@521studios/pfsrd2-display'
import { toCheck } from '../borrow.js'
import { STAYS, changesOf } from '../history.js'
import { errorMessage } from '../api/errors.js'
import { needsChoice, uneven } from '../choices.js'
import { deityOf } from '../deities.js'
import { isSigned, parseFormula, shown, targetOf, valueAt } from '../numbers.js'
import { numberOf } from '../skills.js'
import { alreadyIn, givenTwice, giversOf, picksIn } from '../options.js'
import { changeLabel, stepLabel } from '../replay.js'
import { published, sameEntry } from '../ids.js'
import Choices from './Choices.jsx'
import RoadMap from './RoadMap.jsx'

const NEEDS = 'needs a choice'
const UNMET = "condition isn't met"
const UNEVEN = "picks don't match"
const TWICE = 'given up twice'
const CHECK = 'check its numbers'

// Why a template refused the choices made in it.
function refused(step, error) {
  const deity = /deity .* not found/.test(errorMessage(error)) && deityOf(step.params)
  if (deity) return `The rules no longer have ${deity.name}. Choose another.`
  const skill = /invalid skill name/.test(errorMessage(error)) && step.params.selections?.find((a) => a.skill)?.skill
  return skill ? `“${skill}” isn't a skill. Pick one from the list, or type a Lore such as Legal Lore.` : `One of the choices made here isn't one this ${step.kind} offers. Choose again, or clear them.`
}

// What a step did, in a word or two for its row.
function effect(step, row, steps, printed) {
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
  if (!published(step)) {
    const [was, now] = [row.before, row.after].map((c) => valueAt(c, targetOf(step)))
    const plain = (v) => typeof v === 'number' || parseFormula(v) !== null
    const sign = isSigned(row.after, targetOf(step))
    return plain(was) && plain(now) && was !== now ? `${shown(was, sign)} → ${shown(now, sign)}` : ''
  }
  const asks = row.patches?.selections || []
  if (needsChoice(step.params, asks)) return NEEDS
  if (asks.some((c) => c.unmet)) return UNMET
  if (asks.some((c) => uneven(step.params, asks, c))) return UNEVEN
  if (step.kind === 'option' && givenTwice(printed, steps, step)) return TWICE
  const d = creatureLevel(row.after) - creatureLevel(row.before)
  return d ? `level ${d > 0 ? '+' : '−'}${Math.abs(d)}` : step.kind === 'option' ? '' : 'same level'
}

// The same for a change of several steps: whatever most needs a look.
const effectOf = (all) => [NEEDS, 'not applied', 'waiting', UNMET, UNEVEN, TWICE, CHECK].find((e) => all.includes(e)) ?? (all.length > 1 ? all.find((e) => ['off', '…', 'not shown yet'].includes(e)) ?? '' : all[0])

// Applying a template twice is allowed; say so, so it doesn't look like a slip.
function repeat(steps, i) {
  if (!steps[i].on) return null
  const n = steps.slice(0, i + 1).filter((s) => s.on && s.kind === 'template' && sameEntry(s.params, steps[i].params)).length
  return n > 1 ? <span className="mute"> (applied {n === 2 ? 'twice' : `${n} times`})</span> : null
}

// The change before this one that took what it changes off the creature, or undefined.
function takenBy(steps, rows, s) {
  const at = s.params.target?.match(/^.*@[^/]+/)?.[0]
  const i = at && rows ? rows.slice(0, steps.indexOf(s)).findLastIndex((r) => r.after && valueAt(r.before, at) !== undefined && valueAt(r.after, at) === undefined) : -1
  return steps[i]
}

// What became of one step, and what it still asks for. by: the change that took away what it changes.
function Detail({ step: s, row, by, lastRow, edition, printed, already, givers, onEdit }) {
  return (
    <>
      {row?.refused ? <p role="alert">{refused(s, row.error)}</p> : row?.error ? <p>It couldn't be applied, so the creature is shown without it: {errorMessage(row.error)}</p> : null}
      {row?.waiting ? <p>{by ? `Waiting because of ${stepLabel(by, printed)}, which takes that off the creature.` : `${row.waiting}.`} This applies again when it's back.</p> : null}
      {row?.notes?.map((note) => <p key={note}>{note[0].toUpperCase() + note.slice(1)}.</p>)}
      <Choices step={s} row={lastRow(s)} edition={edition} already={already} givers={givers} onAnswer={(change) => onEdit(s, change)} />
      {s.kind === 'roadmap' ? <RoadMap params={s.params} onEdit={(change) => onEdit(s, change)} /> : null}
      {row?.choices ? <button type="button" onClick={() => onEdit(s, ({ selections, picks, ...rest }) => rest)}>Clear its choices</button> : null}
    </>
  )
}

// The change stack, last applied first. after: a sentence on what an app puts on the creature after them. rows is the replay's, or null while it runs.
// doing: a sentence on a change that's being saved, if that can take long.
// printed: the options its book has for it.
// bringsOf(step) is the templates that the book has with a printed option, { name, on }; onBring(step, one of them) puts it on, or takes it off.
// lastRow(step) is its row from the last replay that finished, with the params it had then, so the choices its
// template asks for stay put while a new one runs.
export default function Changes({ steps, rows, source, origin, after, doing, selected, edition, lastRow, printed, bringsOf, onSelect, onToggle, onEdit, onMove, onRemove, onBring }) {
  const changes = changesOf(steps)
  const road = steps[0]?.kind === 'roadmap' ? 1 : 0 // where it starts, not a change
  const count = changes.length - road
  const off = changes.filter(([s]) => !s.on).length
  const placeOf = (s) => steps.indexOf(s)
  return (
    <section className="changes">
      <h2 tabIndex={-1}>
        {count} {count === 1 ? 'change' : 'changes'}
        {off ? `, ${off} off` : ''}
      </h2>
      <div role="status">{doing ? <p className="doing">{doing}</p> : null}</div>
      {doing && !count ? null : <p className="mute">
        {count ? 'Last applied first. Choose one to see what it did, or untick it to see the creature without it.' + (steps.some((s) => s.kind === 'option') ? ' Options from the book are at the bottom.' : '') : 'None yet. Choose anything on the stat block, add a skill or a template, or borrow from a creature.'}
      </p>}
      <ol reversed>
        {changes
          .map((group, n) => {
            const [s] = group
            const did = group.map((x) => effect(x, rows?.[placeOf(x)], steps, printed))
            const all = effectOf(did)
            const open = group.some((x) => x.id === selected)
            const bad = group.some((x) => rows?.[placeOf(x)]?.error || rows?.[placeOf(x)]?.waiting)
            const brings = bringsOf(s)
            const lacks = brings.filter((t) => !t.on).map((t) => t.name)
            const label = changeLabel(group, printed) + (lacks.length ? `, without ${lacks.join(' and ')}` : '')
            return (
              <li key={s.id} className={`${s.on ? '' : 'off'} ${bad ? 'failed' : ''} ${open ? 'selected' : ''}`}>
                {s.kind === 'roadmap' ? <span /> : (
                  <label className="tick">
                    <input type="checkbox" checked={s.on} onChange={() => onToggle(s)} aria-label={`Use the ${label}`} />
                  </label>
                )}
                <button type="button" className="step" aria-expanded={open} onClick={() => onSelect(open ? null : s.id)}>
                  <span className="step-name">
                    {label}
                    {group.length === 1 ? repeat(steps, placeOf(s)) : null}
                  </span>
                  <span className={`effect ${all === NEEDS ? 'todo' : [UNMET, UNEVEN, TWICE].includes(all) ? 'breaks' : all === CHECK ? 'to-check' : ''}`}>{group.some((x, k) => did[k] === NEEDS && x.kind === 'option' && picksIn(printed, x).length) ? 'needs another choice' : all}</span>
                </button>
                {open ? (
                  <div className="step-more">
                    {/* One step is drawn as a list too, so that a choice keeps the focus when it brings a template. */}
                    <ul className={group.length > 1 ? 'parts' : 'parts alone'} role={group.length > 1 ? undefined : 'presentation'}>
                      {group.map((x, k) => (
                        <li key={x.id}>
                          {group.length > 1 ? stepLabel(x, printed).replace(/^Borrowed (.*) from .*$/, '$1') : null}
                          {group.length > 1 && did[k] && s.on ? <span className="mute"> · {did[k]}</span> : null}
                          <Detail step={x} row={rows?.[placeOf(x)]} by={takenBy(steps, rows, x)} already={x.kind === 'option' ? alreadyIn(printed, steps, x) : undefined} givers={x.kind === 'option' ? giversOf(printed, steps) : undefined} {...{ lastRow, edition, printed, onEdit }} />
                        </li>
                      ))}
                    </ul>
                    {brings.map((t) => <p key={t.name}>The book adds {t.name} with this. <button type="button" onClick={() => onBring(s, t)}>{t.on ? `Take ${t.name} off` : `Add ${t.name}`}</button></p>)}
                    {!s.on ? <p>Off, so the creature is worked out without {group.length > 1 ? 'them' : 'it'}.</p> : null}
                    {s.kind === 'roadmap' ? null : (
                      <div className="row">
                        <button type="button" disabled={n === changes.length - 1 || s.kind === 'option'} onClick={() => onMove(s, 1)}>Apply later</button>
                        <button type="button" disabled={n === 0 || s.kind === 'option' || STAYS.includes(changes[n - 1][0].kind)} onClick={() => onMove(s, -1)}>Apply earlier</button>
                        <button type="button" onClick={(e) => {
                          const li = e.currentTarget.closest('li:has(> .step)') // it goes: the focus goes to the next one
                          ;((li.nextElementSibling ?? li.previousElementSibling)?.querySelector('.step') ?? li.closest('.changes').querySelector('h2')).focus()
                          onRemove(s)
                        }}>Delete</button>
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
      {source ? <p className="base">{source}</p> : null}
      {origin ? <p className="base">{origin}</p> : null}
    </section>
  )
}
