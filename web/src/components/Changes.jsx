import { Markdown, creatureLevel } from '@521studios/pfsrd2-display'
import { errorMessage } from '../api/errors.js'
import { stepLabel } from '../replay.js'

// What a step did, in a word or two for its row.
function effect(step, row) {
  if (!step.on) return 'off'
  if (!row) return '…'
  if (row.error) return 'not applied'
  if (row.skipped) return 'not shown yet'
  const d = creatureLevel(row.after) - creatureLevel(row.before)
  return d ? `level ${d > 0 ? '+' : '−'}${Math.abs(d)}` : 'same level'
}

// Applying a template twice is allowed; say so, so it doesn't look like a slip.
function repeat(steps, i) {
  if (!steps[i].on) return null
  const n = steps.slice(0, i + 1).filter((s) => s.on && s.kind === 'template' && s.template_game_id === steps[i].template_game_id).length
  return n > 1 ? <span className="mute"> (applied {n === 2 ? 'twice' : `${n} times`})</span> : null
}

// The change stack, newest first. rows is the replay's, or null while it runs.
export default function Changes({ steps, rows, baseName, selected, onSelect, onToggle, onMove, onRemove }) {
  const off = steps.filter((s) => !s.on).length
  return (
    <section className="changes">
      <h2>
        {steps.length} {steps.length === 1 ? 'change' : 'changes'}
        {off ? `, ${off} off` : ''}
      </h2>
      <p className="mute">
        {steps.length ? 'Newest first. Choose one to see what it did, or untick it to see the creature without it.' : 'None yet. Add a template to change this creature.'}
      </p>
      <ol reversed>
        {steps
          .map((s, i) => (
            <li key={s.id} className={`${s.on ? '' : 'off'} ${rows?.[i]?.error ? 'failed' : ''} ${s.id === selected ? 'selected' : ''}`}>
              <label className="tick">
                <input type="checkbox" checked={s.on} onChange={() => onToggle(s)} aria-label={`Use the ${stepLabel(s)}`} />
              </label>
              <button type="button" className="step" aria-expanded={s.id === selected} onClick={() => onSelect(s.id)}>
                <span className="step-name">
                  {stepLabel(s)}
                  {repeat(steps, i)}
                </span>
                <span className="effect">{effect(s, rows?.[i])}</span>
              </button>
              {s.id === selected ? (
                <div className="step-more">
                  {rows?.[i]?.error ? <p>It couldn't be applied, so the creature is shown without it: {errorMessage(rows[i].error)}</p> : null}
                  {!s.on ? <p>Off, so the creature is worked out without it.</p> : null}
                  {rows?.[i]?.patches?.selections?.length ? (
                    <>
                      <p>This template leaves choices to you. You can't make them here yet, so it uses the default answer, or none:</p>
                      <ul>
                        {rows[i].patches.selections.map((c) => (
                          <li key={c.id}>
                            <Markdown text={c.selection.description.replace(/^- /, '')} />
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                  <div className="row">
                    <button type="button" disabled={i === steps.length - 1} onClick={() => onMove(s, i, i + 1)}>Apply later</button>
                    <button type="button" disabled={i === 0} onClick={() => onMove(s, i, i - 1)}>Apply earlier</button>
                    <button type="button" onClick={() => onRemove(s, i)}>Delete</button>
                  </div>
                </div>
              ) : null}
            </li>
          ))
          .reverse()}
      </ol>
      {baseName ? <p className="base">Started from {baseName}</p> : null}
    </section>
  )
}
