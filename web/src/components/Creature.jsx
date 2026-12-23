import { Component, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { CreatureStatBlock, creatureLevel, mergePatches } from '@521studios/pfsrd2-display'
import { lab } from '../api/lab.js'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'
import { actions, createHistory } from '../history.js'
import { replay, stepLabel } from '../replay.js'
import { diceOf, difference, numberAt, shown as text, spanAt, valueAt } from '../numbers.js'
import Changes from './Changes.jsx'
import NumberDialog from './NumberDialog.jsx'
import TemplatePicker from './TemplatePicker.jsx'

const minus = (n) => String(n).replace('-', '−')

// One creature: its stat block with the changes beside it. Mounted per creature.
export default function Creature({ id, titleActions, onChanged, onDeleted }) {
  const [creature, setCreature] = useState(null)
  const [base, setBase] = useState(null)
  const [shown, setShown] = useState(null) // { creature, rows, steps }: the last replay
  const [selected, setSelected] = useState(null) // a step's id
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState(null) // the path of the number being changed
  const [saving, setSaving] = useState(0) // changes to numbers on their way
  const [error, setError] = useState(null)
  const [baseError, setBaseError] = useState(null)
  const [fails, setFails] = useState(0) // failed saves: each resets the name field to what is saved
  const [tries, setTries] = useState(0) // of loading the stat block
  const [, redraw] = useState(0)
  const cache = useRef(new Map())
  const replayed = useRef(null) // shown, for a save that runs later
  replayed.current = shown
  const sent = useRef(new Map()) // totals saved but not shown yet, by target
  const changed = useRef(onChanged)
  changed.current = onChanged

  const latest = useRef(null)
  const show = (c) => {
    latest.current = c
    setCreature(c)
  }
  const act = useMemo(() => actions(lab, id, () => latest.current), [id])
  const history = useMemo(
    () =>
      createHistory({
        onCreature: (c) => {
          show(c)
          setError(null)
          changed.current(c)
        },
        onError: async (e) => {
          // No status: the reply was lost, so it may have been saved.
          const what = e.status ? `That wasn't saved: ${errorMessage(e)}.` : "The connection dropped, so that may not be saved."
          const now = await lab.get(id).then(
            (c) => {
              show(c)
              changed.current(c)
              return 'This is what is saved.'
            },
            () => "Couldn't reload it either, so what you see may be out of date.",
          )
          setError(`${what} ${now}`)
          setFails((n) => n + 1)
        },
        onChange: () => redraw((n) => n + 1),
      }),
    [id],
  )

  useEffect(() => {
    let alive = true
    lab
      .get(id)
      .then((c) => alive && show(c))
      .catch((e) => alive && setError(e.status === 404 ? "This creature doesn't exist, or it isn't yours." : `Couldn't open it: ${errorMessage(e)}`))
    return () => {
      alive = false
    }
  }, [id])

  const from = creature?.base
  useEffect(() => {
    if (!from) return
    let alive = true
    setBaseError(null)
    pfsrd2.entry(from.game_id, from.version).then(
      (b) => alive && setBase(b),
      (e) => alive && setBaseError(`Couldn't load the published creature this started from: ${errorMessage(e)}`),
    )
    return () => {
      alive = false
    }
  }, [from?.game_id, from?.version, tries])

  useEffect(() => {
    if (!base || !creature) return
    let alive = true
    replay(base, creature.steps, pfsrd2.applyTemplate, cache.current).then((r) => alive && setShown({ ...r, steps: creature.steps }))
    return () => {
      alive = false
    }
  }, [base, creature?.steps, tries])

  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.target.closest('input:not([type=checkbox], [type=radio]), textarea')) return
      e.preventDefault()
      e.shiftKey ? history.redo() : history.undo()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [history])

  if (!creature) return error ? <p className="error" role="alert">{error}</p> : <p className="mute">Loading…</p>

  // Choosing a step shows the creature just after it, with only its changes marked.
  const at = shown ? shown.steps.findIndex((s) => s.id === selected) : -1
  const row = at >= 0 ? shown.rows[at] : null
  const marks = shown && (row ? [[shown.steps[at], row]] : shown.steps.map((s, i) => [s, shown.rows[i]]))
  const patches = marks && mergePatches(marks.filter(([, r]) => r.patches).map(([s, r]) => ({ patches: r.patches, template: { name: s.kind === 'template' ? s.params.name : 'your change' } })))
  const block = row?.after || shown?.creature
  const failed = shown ? shown.steps.filter((_, i) => shown.rows[i].error && !shown.rows[i].refused) : []
  const refused = shown ? shown.steps.filter((_, i) => shown.rows[i].refused) : []
  const fix = (s) => {
    flushSync(() => setSelected(s.id))
    const li = document.querySelector('.changes .selected')
    ;(li?.querySelector('.choice input') || li?.querySelector('.step'))?.focus() // no li: the step was just deleted
  }
  const again = <button type="button" onClick={() => { setShown(null); setTries(tries + 1) }}>Try again</button>
  const waiting = shown?.steps !== creature.steps
  const settled = !saving && !waiting
  if (settled) sent.current.clear()
  const finished = shown && !row?.after
  const number = finished && editing ? numberAt(block, editing) : null
  // What the last step changed target from, if the replay on screen has these steps under it.
  const under = (target, steps) => {
    const r = replayed.current
    const same = r?.steps.length === steps.length && r.steps.at(-1).id === steps.at(-1).id && JSON.stringify(r.steps.slice(0, -1)) === JSON.stringify(steps.slice(0, -1))
    return same ? valueAt(r.rows.at(-1).before, target) : undefined
  }
  const change = (n, from, to) => {
    setSaving((k) => k + 1)
    const dice = n.formula && diceOf(from) !== diceOf(to)
    history.run(dice ? act.formula(n.target, n.name, to, (steps) => under(n.target, steps)) : act.number(n.target, n.name, difference(to, from))).finally(() => setSaving((k) => k - 1))
  }

  return (
    <div className="lab">
      {titleActions &&
        createPortal(
          <>
            <button type="button" disabled={!history.canUndo()} onClick={history.undo} title="Undo (Ctrl+Z)" aria-label="Undo">↶</button>
            <button type="button" disabled={!history.canRedo()} onClick={history.redo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">↷</button>
          </>,
          titleActions,
        )}
      <div className="sheet-side">
        <NameField key={`${fails} ${creature.name}`} name={creature.name} onRename={(to) => history.run(act.rename(to))} />
        {error ? <p className="error" role="alert">{error}</p> : null}
        {!creature.base ? (
          <p>This creature was started from scratch. The Lab can't show those yet.</p>
        ) : block ? (
          <>
            {row?.after ? (
              <p className="notice">
                Just after {shown.steps[at].kind === 'template' ? 'the ' : ''}{stepLabel(shown.steps[at])}.{' '}
                <button type="button" onClick={() => setSelected(null)}>Show the finished creature</button>
              </p>
            ) : null}
            {failed.length ? (
              <p className="notice" role="alert">
                Shown without {failed.length === 1 ? 'a change' : `${failed.length} changes`} that couldn't be applied: {failed.map(stepLabel).join(', ')}. {again}
              </p>
            ) : null}
            {refused.map((s) => (
              <p className="notice" role="alert" key={s.id}>
                {s.params.name} needs a different choice, so the creature is shown without it.{' '}
                <button type="button" onClick={() => fix(s)}>Change it</button>
              </p>
            ))}
            <div className="sheet" aria-busy={waiting}>
              <Guard block={block}>
                <CreatureStatBlock
                  data={{ ...block, name: creature.name }}
                  patches={patches}
                  editLabel={(path) => {
                    const n = finished && numberAt(block, path)
                    return n ? `${n.name} ${text(n.value, n.sign)}${n.unit || ''}, change` : null
                  }}
                  editSpan={(path) => (finished && numberAt(block, path) ? spanAt(block, path) : null)}
                  onEdit={setEditing}
                  editing={editing}
                />
              </Guard>
            </div>
            {number ? (
              <NumberDialog
                key={number.target}
                number={number}
                creature={shown.creature}
                base={shown.base}
                steps={shown.steps}
                rows={shown.rows}
                sent={sent.current}
                settled={settled}
                onChange={(from, to) => change(number, from, to)}
                onClose={() => setEditing((e) => (e === number.path ? null : e))}
              />
            ) : null}
          </>
        ) : baseError ? (
          <p className="error" role="alert">
            {baseError} {again}
          </p>
        ) : (
          <p className="mute">Loading the stat block…</p>
        )}
      </div>
      <aside className="panel">
        {shown ? (
          <p className="level-line">
            <b>Level {minus(creatureLevel(shown.creature) ?? '?')}</b>
            <span className="mute">
              {base.name} is level {minus(creatureLevel(base) ?? '?')} in the book
            </span>
          </p>
        ) : null}
        <button type="button" className="primary" aria-expanded={adding} disabled={!base} onClick={() => setAdding(!adding)}>
          Add a template
        </button>
        {adding ? (
          <TemplatePicker
            edition={base.edition}
            onClose={() => setAdding(false)}
            onPick={(t) => {
              setAdding(false)
              setSelected(null)
              history.run(act.add({ kind: 'template', params: { game_id: t.game_id, version: t.current_schema_version, name: t.name } }))
            }}
          />
        ) : null}
        <Changes
          steps={creature.steps}
          rows={waiting ? null : shown.rows}
          baseName={base?.name}
          selected={selected}
          onSelect={(s) => setSelected(s === selected ? null : s)}
          choicesOf={(s) => {
            const r = shown?.rows[shown.steps.findIndex((x) => x.id === s.id)]
            return r?.choices || r?.patches?.selections || []
          }}
          onEdit={(s, change) => history.run(act.edit(s, change))}
          onToggle={(s) => history.run(act.toggle(s))}
          onMove={(s, by) => history.run(act.move(s, by))}
          onRemove={(s) => history.run(act.remove(s))}
        />
        <DeleteCreature name={creature.name} onDelete={() => lab.remove(id).catch((e) => { if (e.status !== 404) throw e }).then(() => onDeleted(id), (e) => setError(`Couldn't delete it: ${errorMessage(e)}`))} />
      </aside>
    </div>
  )
}

// A change made through the API can set any part of a creature to anything. If the
// stat block can't be drawn, the changes beside it still work.
class Guard extends Component {
  state = {}
  static getDerivedStateFromError = () => ({ broken: true })
  componentDidUpdate(was) {
    if (this.state.broken && was.block !== this.props.block) this.setState({ broken: false })
  }
  render() {
    return this.state.broken ? <p role="alert">This stat block can't be drawn. Switch off or delete the change that broke it.</p> : this.props.children
  }
}

// Saves on Enter or when you leave the field. A blank name goes back to the old one.
function NameField({ name, onRename }) {
  const [value, setValue] = useState(name)
  const save = () => {
    const to = value.trim()
    if (!to) setValue(name)
    else if (to !== name) onRename(to)
  }
  return (
    <label className="name-field">
      <span>Name</span>
      <input value={value} maxLength={200} onChange={(e) => setValue(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
    </label>
  )
}

function DeleteCreature({ name, onDelete }) {
  const [asking, setAsking] = useState(false)
  if (!asking) return <button type="button" className="quiet" onClick={() => setAsking(true)}>Delete this creature</button>
  return (
    <div className="notice" role="group" aria-label="Delete this creature">
      <p>Delete {name}? This can't be undone.</p>
      <div className="row">
        <button type="button" className="danger" onClick={onDelete}>Delete it</button>
        <button type="button" autoFocus onClick={() => setAsking(false)}>Keep it</button>
      </div>
    </div>
  )
}
