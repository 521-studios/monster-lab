import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { CreatureStatBlock, creatureLevel, mergePatches } from '@521studios/pfsrd2-display'
import { pfsrd2 } from '../api/pfsrd2.js'
import { untagItems } from '../engine.js'
import { errorMessage } from '../api/errors.js'
import { AGAINST, actions, changesOf, createHistory, levelStep, templateOn } from '../history.js'
import { focusTitle } from '../focus.js'
import { marksOn } from '../marks.js'
import { changeLabel, replay, replayWorn, ruledOut, stepLabel } from '../replay.js'
import { EDITIONS, editionOf } from '../roadmaps.js'
import { OTHER, carried, moved, nameOn, withParams } from '../edition.js'
import { GEAR, lineOf, takeOff, wornSteps, wornText } from '../gear.js'
import { ACTIONS } from '../strikes.js'
import { takesWords } from '../hpline.js'
import { ALIGNMENT, endAt, itemAt, removeParams, writtenBy } from '../items.js'
import { uncheckedAt } from '../borrow.js'
import { asksOf, brought, choicesOf, placesOf, stepOf, templatesOf } from '../options.js'
import { isLore, rankOf, skillAt, skillIdAt, skillPath } from '../skills.js'
import { LEVEL, abilityDamage, changedNumbers, creatureUnder, diceOf, difference, drift, levelChoice, levelOf, numberAt, readLevel, shown as text, pathAt, spanAt, targetAt, valueAt, valueUnder } from '../numbers.js'
import { idOf, published, refOf } from '../ids.js'
import { basedOn } from '../store.js'
import Borrow from './Borrow.jsx'
import AddDialog, { AlignmentDialog } from './AddDialog.jsx'
import Changes from './Changes.jsx'
import { Words } from './HPLine.jsx'
import ItemDialog, { Checked, RemoveItem } from './ItemDialog.jsx'
import EditionDialog from './EditionDialog.jsx'
import NumberDialog from './NumberDialog.jsx'
import { DamageKind } from './StrikeParts.jsx'
import Guard from './Guard.jsx'
import LevelMode from './LevelMode.jsx'
import NameField from './NameField.jsx'
import { headers, pane } from './Popup.jsx'
import PrintedOption from './PrintedOption.jsx'
import Rank, { LoreName } from './Rank.jsx'
import SkillPicker from './SkillPicker.jsx'
import TemplatePicker from './TemplatePicker.jsx'

const templateStep = (t) => ({ kind: 'template', params: { ...refOf({ ...t, version: t.current_schema_version }), type: t.type } })
const minus = (n) => String(n).replace('-', '−')

let lastUsed = null // the editor that was, if an app has several in rows: Ctrl+Z is for that one

const TAP = 'Tap anything in the stat block to change or remove it.'

// One creature: its stat block with the changes beside it. Mounted per creature.
// api: where it's kept: get, rename, addStep, addGroup, editStep and removeStep, as in
// ../api/lab.js. onChanged gets each creature it saves. titleActions: where undo and redo go. note: goes over it all.
// children(tools) goes under the changes. Its block is the finished creature, once it's settled.
// refusal: why the app that keeps the creature wouldn't take a change. It comes with a new api,
// which has what the creature went back to.
// was: what an app had for the creature before it was opened here, and gear: { steps, onOpen } from an app that keeps the creature's equipment: see Lab.jsx.
// inRow: { onClose, slot, start } in another app: a bar of its own instead of titleActions, with the
// app's slot under it, and the changes folded up where there's no room beside the block. start: what is open at first, as adding has it.
export default function Editor({ api, id, was, gear, refusal, inRow, titleActions, note, exportSoon, onChanged = () => {}, children }) {
  const root = useRef(null)
  const [creature, setCreature] = useState(null)
  const [loaded, setLoaded] = useState(null) // { at: which base, entry }: the last one, until a switched creature's new one is here
  const [other, setOther] = useState(null) // { at, row }: the same creature in the other edition, or null
  const [switched, setSwitched] = useState(null) // { creature, says }: until its next change
  const [shown, setShown] = useState(null) // { creature, rows, steps, dressed, worn }: the last replay, and with the app's gear on
  const [selected, setSelected] = useState(null) // a step's id
  const [unfolded, setUnfolded] = useState(Boolean(inRow?.start)) // the changes, in a narrow row or on a phone
  useEffect(() => { if (exportSoon) setUnfolded(true) }, [exportSoon]) // the button for it is in there
  const [adding, setAdding] = useState(inRow?.start ?? null) // 'template', 'skill' or 'borrow'
  const adders = useRef(null)
  const shut = () => { // the picker holds the focus and goes, so the button that opened it takes it
    adders.current.querySelector('[aria-expanded=true]').focus()
    setAdding(null)
  }
  const [opened, setEditing] = useState(null) // what is being changed: { target: as a step names it }, { skill: its name or lab_id } (a skill's place can change), or { line: true } for the level above the changes
  const [chosen, setChosen] = useState('move') // for a level change that isn't saved yet
  const [saving, setSaving] = useState(0) // changes to numbers on their way
  const [pressed, setPressed] = useState({}) // Elite and Weak as they were pressed, until everything is saved
  const [error, setError] = useState(null)
  const [baseError, setBaseError] = useState(null)
  const [fails, setFails] = useState(0) // failed saves: each resets the name field to what is saved
  const errorLine = useRef(null)
  const unseen = useRef(false)
  const fail = (words) => {
    unseen.current = true
    setError(words)
    setFails((n) => n + 1)
  }
  const [tries, setTries] = useState(0) // of loading the stat block
  const [, redraw] = useState(0)
  const drafts = useRef(new Map()) // abilities being written
  const borrowing = useRef(null) // parts chosen in the borrow box, kept while it's closed
  const starting = useRef(inRow?.start) // until that is open
  const next = useRef(null) // where the focus goes once a list has changed: { list, i: a place in it, 'new', 'end', or the id of the step that made the item, plus: a list in that item, for its plus }
  const choosing = useRef(null) // an option whose first choice gets the focus, once it's on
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
  const ahead = useRef(null)
  const act = useMemo(() => actions(api, id, () => latest.current, (steps) => ahead.current(steps)), [api, id])
  const open = useRef(api)
  open.current = api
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
          const now = await api.get(id).then(
            (c) => {
              if (open.current !== api) return null // it was refused, and what it went back to is here already
              show(c)
              changed.current(c)
              return 'This is what is saved.'
            },
            (again) => (e.status === 401 && again.status === 401 ? '' : "Couldn't reload it either, so what you see may be out of date."),
          )
          if (now !== null) fail(`${what} ${now}`.trim())
        },
        onChange: () => redraw((n) => n + 1),
        onPending: (n) => setSaving((k) => k + n),
        recheck: async () => {
          const c = await api.get(id)
          if (c.updated === latest.current.updated) return
          show(c)
          changed.current(c)
          fail('Something was saved after the connection dropped. This is what is saved now.')
        },
      }),
    [api, id],
  )
  useEffect(() => history.open(), [history])

  useEffect(() => {
    let alive = true
    api
      .get(id)
      .then((c) => alive && show(c))
      .catch((e) => alive && setError(e.status === 404 ? "This creature doesn't exist, or it isn't yours." : `Couldn't open it: ${errorMessage(e)}`))
    return () => {
      alive = false
    }
  }, [api, id])

  useEffect(() => {
    if (!refusal) return
    fail(`That wasn't saved: ${refusal}. This is what is saved.`)
  }, [api, refusal])

  useEffect(() => {
    if (!saving) setPressed({})
  }, [saving])

  const from = creature?.base
  const baseAt = from && (from.json ?? `${idOf(from)}@${from.version}`)
  const base = loaded?.entry ?? null
  const behind = Boolean(from) && loaded?.at !== baseAt
  useEffect(() => {
    if (!from) return
    let alive = true
    setBaseError(null)
    const { options, ...json } = from.json ? untagItems(from.json) : {} // only a published creature has printed options
    ;(from.json ? Promise.resolve(json) : pfsrd2.item(from)).then(
      (entry) => alive && setLoaded({ at: baseAt, entry }),
      (e) => alive && setBaseError(`Couldn't load the published creature this started from: ${errorMessage(e)}`),
    )
    return () => {
      alive = false
    }
  }, [baseAt, tries])

  // Where the creature is kept has to be able to switch it. Without an answer there's no switch: it's offered next time.
  const switches = Boolean(api.switchEdition) && base?.edition in OTHER && !from?.json
  useEffect(() => {
    if (!switches || behind) return
    let alive = true
    pfsrd2.otherEdition(base).then((row) => alive && setOther(row && { at: baseAt, row }), () => alive && setOther(null))
    return () => {
      alive = false
    }
  }, [base, switches, behind])

  const wornKey = JSON.stringify(gear?.steps ?? []) // the app may make the list again each time it draws
  const worn = useMemo(() => wornSteps(JSON.parse(wornKey)), [wornKey])
  const work = (steps) => replayWorn(base, steps, worn, pfsrd2.applyTemplate, cache.current, (ref) => pfsrd2.fitted(ref))
  ahead.current = (steps) => { if (!behind) work(steps).catch(() => {}) } // for the cache
  useEffect(() => {
    if (!creature || behind) return
    let alive = true
    work(creature.steps).then((r) => alive && setShown({ ...r, steps: creature.steps, worn, from: base }))
    return () => {
      alive = false
    }
  }, [base, behind, creature?.steps, worn, tries])

  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.target.closest('input:not([type=checkbox], [type=radio]), textarea')) return
      if ([...document.querySelectorAll('dialog:modal')].some((d) => !d.contains(root.current) && !root.current?.contains(d))) return // the page behind a window of the app's, such as Report a problem
      if (root.current?.querySelector('dialog .runes')) return // its name isn't saved until it closes, and was read from what an undo would change
      if (inRow && (e.target === document.body ? lastUsed !== root.current : !root.current?.contains(e.target) || e.target.closest('.slot'))) return // the app's own undo
      e.preventDefault()
      holding(e.shiftKey ? history.redo : history.undo)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [history])

  const firstShown = (...all) => all.map((s) => root.current.querySelector(s)).find((el) => el?.offsetParent)

  // A button that was just pressed and is now off would drop the focus to the page: its change takes it, or Undo from Redo and back.
  const mover = useRef(null) // the button, as the focus can be gone before this runs: a moved row is put in again, and older browsers drop it at once
  const holding = (go) => { mover.current = document.activeElement; go() }
  useLayoutEffect(() => {
    const el = document.activeElement === document.body ? mover.current : document.activeElement
    if (!saving) mover.current = null // the move is over
    if (!el?.disabled) return
    const to = el.closest('.changes li:has(> .step)')?.querySelector('.step') ?? (el.matches('.undo-redo') ? el.parentNode.querySelector('.undo-redo:enabled') : null)
    to?.focus()
  })

  // Once, as it opens, when every change could be tried. Not if the GM has changed something by then.
  const opening = useRef(was)
  const [differs, setDiffers] = useState([])
  useEffect(() => {
    if (!opening.current || !shown?.creature || shown.rows.some((r) => r.error && !ruledOut(r.error))) return
    setDiffers(shown.steps === creature.steps && !saving && !history.canUndo() ? changedNumbers(opening.current, shown.creature) : [])
    opening.current = null
  }, [shown])

  useEffect(() => {
    if (!starting.current || !shown?.creature) return
    starting.current = null
    const find = (s) => root.current.querySelector(s)
    const [row, picker] = [find('.panel .row'), find('.picker')]
    if (!picker?.offsetParent) return // folded up by now
    const narrow = find('.fold').offsetParent
    const bar = () => find('.bar-buttons').getBoundingClientRect().bottom
    if (!narrow && row.getBoundingClientRect().top > bar() && picker.getBoundingClientRect().top < window.innerHeight / 2) return // it has room
    const el = narrow ? row : find('.both')
    const up = () => el.scrollIntoView({ block: 'start', behavior: 'instant' })
    up() // now the bars are where they stay
    el.style.scrollMarginTop = `${bar() + 8 - el.getBoundingClientRect().top}px`
    up()
    el.style.scrollMarginTop = ''
  }, [shown])

  useLayoutEffect(() => {
    const el = root.current?.querySelector('.Monster__alternateLink')
    el?.setAttribute('aria-haspopup', 'dialog')
    el?.setAttribute('aria-expanded', String(opened?.edition === 'sheet'))
  })

  const toTop = () => (inRow ? root.current.querySelector('.bar input').focus() : focusTitle())
  const still = !saving && !behind && shown && shown.steps === creature?.steps && shown.worn === worn && shown.from === base
  useEffect(() => {
    if (!still || !next.current) return
    const { list, i, plus } = next.current
    next.current = null
    const items = valueAt(shown.dressed.creature, list) || []
    const made = i === 'new' ? shown.steps.at(-1)?.id : i
    const at = i === 'end' ? '-' : typeof i === 'string' ? items.findIndex((x) => x.lab_id.startsWith(`${made}.`)) : i
    if (document.activeElement !== document.body) return
    if (i === 'alignment') return (root.current.querySelector(`.sheet [data-edit="${ALIGNMENT}"]`) || root.current.querySelector(`.sheet [data-edit="${list}/-"]`))?.focus()
    const find = (path) => root.current.querySelector(`.sheet [data-edit="${path}"]`)
    const el = (plus && find(`${list}/${at}${plus}/-`)) || find(`${list}/${at}`) || find(`${list}/${at}/ability`) || find(`${list}/${at}/value`) || find(`${list.replace('reactive', 'automatic').replace('communication_abilities', 'languages')}/-`) // reactions share a plus, and so does telepathy
    el ? el.focus() : toTop() // its only skill went
  }, [still])

  // In an app's pane, in-row.css counts from the pane and not the window.
  useEffect(() => {
    const el = root.current
    if (!inRow || !el) return
    let p
    const measure = () => { // looked up each time: at another width the window may scroll instead
      const was = p
      p = pane(el)
      if (p !== was) {
        if (was) sizes.unobserve(was)
        if (p) sizes.observe(p)
      }
      el.style.setProperty('--room', p ? `${p.clientHeight - parseFloat(getComputedStyle(p).paddingTop)}px` : '')
      el.style.setProperty('--under', p ? 'calc(max(var(--top), 0px) + 64px)' : '')
    }
    const sizes = new ResizeObserver(measure)
    sizes.observe(el)
    measure()
    return () => sizes.disconnect()
  }, [!creature]) // nothing is drawn before that

  // Again once it's settled: the focus has just moved, and the page with it.
  useEffect(() => {
    if (!unseen.current || !errorLine.current) return
    unseen.current = !still
    const show = () => {
      const line = errorLine.current
      if (!line) return
      const notice = document.querySelector('.access-notice')?.getBoundingClientRect() // Monster Lab's, that it has closed: it says more
      if (notice && notice.bottom > 0 && notice.top < window.innerHeight) return
      const { top, bottom } = line.getBoundingClientRect()
      const under = headers(line) + 8
      if (top < under || bottom > window.innerHeight) (pane(line) ?? window).scrollBy(0, top - under)
    }
    show()
    setTimeout(show, 250) // the app may say so too, in a header that grows with it. Not tied to this effect: a redraw would cancel it
  }, [fails, still])

  useEffect(() => {
    const o = choosing.current
    if (!still || !o) return
    choosing.current = null
    const step = stepOf(shown.steps, o)
    const choice = sectionOf(o)?.querySelector(`[data-option="${CSS.escape(o.id)}"] .choice input`)
    if (!step) return
    if (!choice) return void setTimeout(() => fix(step)) // it isn't in a section: the change has them too
    choice.focus({ preventScroll: true })
    choice.scrollIntoView({ block: 'center' })
  }, [still])

  if (!creature) return error ? <p className="error" role="alert">{error}</p> : <p className="mute">Loading…</p>

  const scratch = !creature.base
  const own = Boolean(creature.base?.json) // the app's, not a published one
  const edition = base ? base.edition : editionOf(creature.steps)
  const road = scratch && shown?.steps[0]?.kind === 'roadmap' ? shown.steps[0] : null
  const start = scratch ? shown?.rows[0]?.after : shown?.base // what the changes are made to

  // Choosing a change shows the creature just after it, with only its changes marked.
  const picked = (shown && changesOf(shown.steps).find((c) => c.some((s) => s.id === selected))) || []
  const pickedRows = picked.map((s) => [s, shown.rows[shown.steps.indexOf(s)]])
  const row = pickedRows.findLast(([, r]) => r.after)?.[1]
  const block = row?.after || shown?.dressed.creature
  const marks = shown && (row ? pickedRows : [...shown.steps.map((s, i) => [s, shown.rows[i]]), ...shown.worn.map((s, i) => [s, shown.dressed.rows[i]])])
  const patches = marks && mergePatches(marks.filter(([s, r]) => r.patches && s.kind !== 'roadmap').map(([s, r]) => ({ patches: marksOn(block, r), template: { name: published(s) ? s.params.name : shown.worn.includes(s) ? 'Equipment' : 'your change' } })))
  const errors = shown ? shown.steps.map((s, i) => ({ s, i, ...shown.rows[i] })).filter((r) => r.error && !r.refused) : []
  const wornErrors = shown?.worn.map((s, i) => ({ s, error: shown.dressed.rows[i].error })).filter((r) => r.error) ?? []
  const failed = [...errors, ...wornErrors].filter((r) => !ruledOut(r.error)).map((r) => r.s)
  const levelBelow = (i) => levelOf(shown.rows.slice(0, i).findLast((r) => r.after)?.after ?? start)
  const against = errors
    .filter((r) => ruledOut(r.error))
    .map(({ s, i, error }) => ({ s, error, noTable: s.kind === 'level' && s.params.mode === 'move' ? levelChoice(s.params, null, levelBelow(i), s.params.by).noTable : undefined }))
  const refused = shown ? shown.steps.filter((_, i) => shown.rows[i].refused) : []
  function fix(s) {
    flushSync(() => { setSelected(s.id); setUnfolded(true) })
    const li = root.current.querySelector('.changes .selected')
    ;(li?.querySelector('.stale button') || li?.querySelector('.choice :is(input, select)') || li?.querySelector('.step'))?.focus() // no li: the step was just deleted
  }
  const again = <button type="button" onClick={() => { toTop(); setShown(null); setTries(tries + 1) }}>Try again</button>
  const waiting = behind || shown?.steps !== creature.steps || shown.worn !== worn || shown.from !== base
  const settled = !saving && !waiting
  if (settled) sent.current.clear()
  const finished = shown && !row?.after
  const level = shown ? levelOf(shown.creature) : undefined
  const range = road && [-1, 24].map((l) => l + level - road.params.level) // the book's tables, under any other level change
  const editing = opened?.skill ? skillPath(block, opened.skill) : opened?.line ? LEVEL : opened?.target ? pathAt(block, opened.target) : null
  // Its item is gone: closed for good, or a redo would open it again.
  if (settled && shown && opened?.target && editing === null) setEditing(null)
  const levelLabel = `Level ${minus(level)}, change`
  const number = !finished || !editing ? null : editing === LEVEL ? { path: LEVEL, target: LEVEL, name: 'Level', value: level, range } : numberAt(block, editing)
  const end = finished && !number && editing ? endAt(block, editing) : null
  const found = finished && editing ? itemAt(block, opened.skill ? editing.replace(/\/value$/, '') : editing) : null
  // One just added was opened by its name, which can change.
  if (found?.what === 'skill' && opened.skill !== found.entry.lab_id) setEditing({ skill: found.entry.lab_id })
  const save = history.run
  const unchecked = found && uncheckedAt(creature.steps, found.target)
  const checked = unchecked ? () => { closed(); next.current = { list: found.list, i: valueAt(block, found.list).indexOf(found.entry) }; save(act.edit(unchecked, ({ check, ...rest }) => rest)) } : null
  const change = (n, from, to) => {
    if (n.target === LEVEL && road) return save(act.edit(road, (p) => ({ ...p, level: p.level + to - from })))
    if (n.target === LEVEL) {
      setChosen(want)
      return save(act.level(to - from, how(want)))
    }
    const dice = n.formula && diceOf(from) !== diceOf(to)
    save(dice ? act.formula(n.target, n.name, to, (steps) => valueUnder(replayed.current, steps, n.target)) : act.number(n.target, n.name, difference(to, from)))
  }

  // What the app changes instead, if it keeps the gear: { entry } for the thing at path, or null.
  const inGear = (path) => {
    if (!gear) return null
    if (path.endsWith('/-') && endAt(block, path)?.what === 'item') return { entry: null }
    const target = targetAt(block, path)
    const own = shown.worn.find((s) => target.includes(`/@${s.id}.`)) // it isn't in the record
    const [at] = /^\/stat_block\/(gear|offense\/offensive_actions)\/\d+/.exec(path) || []
    if (own) return { entry: (at ? valueAt(block, at) : valueAt(block, GEAR)?.find((e) => e.lab_id?.startsWith(`${own.id}.`))) ?? null } // a shield's, for Shield Block
    const it = itemAt(block, path)
    if (it?.what === 'item') return { entry: it.entry }
    const line = it?.what === 'Strike' && lineOf(shown.creature, it.entry)
    return line ? { entry: it.entry } : null
  }
  const openGear = (entry) => { closed(); gear.onOpen(entry) }
  // Closes the box first, so what was typed in it is saved before.
  const closed = () => flushSync(() => setEditing(null))
  // An action that calls undo if it can't be saved. A redo that fails doesn't.
  const orElse = (action, undo) => {
    let first = undo
    return { ...action, do: () => action.do().catch((e) => { first?.(); throw e }).finally(() => { first = null }) }
  }
  // all: several steps that are one change, of which step is the last.
  const add = (step, undo, all = [step], says) => {
    const target = step.params.target?.replace(/\/count_text$/, '')
    const list = target === ALIGNMENT ? '/stat_block/creature_type/traits' : target ? pathAt(block, target.replace(/\/@[^/]+$/, '')) : step.kind === 'equip' ? (step.params.slot ? GEAR : ACTIONS) : !end ? pathAt(block, step.params.section) : end.list.replace(/[^/]+$/, step.params.section.split('/').at(-1)) // a reaction has its own list
    closed()
    next.current = { list, i: target === ALIGNMENT ? 'alignment' : target ? valueAt(block, list).findIndex((t) => target.endsWith(`/@${t.lab_id}`)) : 'new', plus: step.params.item?.spells && '/spells/spell_list' }
    save({ ...orElse(all.length > 1 ? act.addGroup(all) : act.add(step), undo), says })
  }
  const borrow = {
    creature: shown?.creature, edition, settled, draft: borrowing, gear: Boolean(gear), // not the app's gear, which no step can replace
    onBorrow: (steps) => {
      const was = borrowing.current
      borrowing.current = null
      flushSync(() => setAdding(null))
      add(steps.at(-1), () => { borrowing.current ??= was }, steps, `${changeLabel(steps).replace(/^Borrowed/, 'Borrowing')}…`) // a big one takes seconds
    },
  }
  const rewrite = (step, params, undo) => {
    closed()
    next.current = { list: found.list.replace(/[^/]+$/, params.section.split('/').at(-1)), i: step.id }
    save(orElse(act.rewrite(step, (was) => ({ ...params, ...(was.from ? { from: was.from } : {}) })), undo))
  }
  // Opens another box from the one that's open.
  const goTo = (path, more) => {
    closed()
    root.current.querySelector(`.sheet [data-edit="${path}"]`)?.scrollIntoView({ block: 'center' })
    setEditing({ target: targetAt(block, path), ...more })
  }
  const toAC = () => goTo('/stat_block/defense/ac/value')
  const unequip = (worn, all) => {
    closed()
    next.current = { list: GEAR, i: 'end' }
    save(act.drop(takeOff(worn, all), true, 'unequip'))
  }
  const slots = (steps) => {
    closed()
    next.current = { list: found.list, i: valueAt(block, found.list).indexOf(found.entry) }
    steps.forEach((s) => save(act.add(s)))
  }
  // A change to one part of a Strike, of one step or two.
  const parts = (steps) => {
    closed()
    next.current = { list: found.list, i: steps.length > 1 ? 'new' : valueAt(block, found.list).indexOf(found.entry) }
    save(steps.length > 1 ? act.addGroup(steps) : act.change(steps[0].params))
  }
  const damage = number?.formula ? valueAt(block, editing) : null
  const ability = damage && abilityDamage(block, editing)
  const asPublished = found?.what === 'HP entry' ? valueAt(start, found.target) : undefined
  const words = found?.what === 'HP entry' && takesWords(found.item, asPublished) ? <Words key={found.target} item={found.item} was={asPublished} target={found.target} settled={settled} onChange={(params) => save(act.change(params))} /> : null
  const remove = () => {
    closed()
    const all = valueAt(block, found.list)
    // A spell's entry has the plus. Skills have none: to the one now in its place, or the last.
    next.current = { list: found.list.replace(/\/\d+\/spells$/, ''), i: found.what === 'skill' ? Math.min(all.indexOf(found.entry), all.length - 2) : 'end' }
    const by = (x) => x?.lab_id?.split('.')[0]
    save(act.drop(removeParams(found), all.filter((x) => by(x) === by(found.entry)).length === 1))
  }

  const skill = number ? skillAt(block, number.target) : null
  const step = levelStep(creature.steps)
  const stepAt = shown ? shown.steps.findIndex((s) => s.id === step?.id) : -1
  const levelUnder = stepAt < 0 ? level : levelBelow(stepAt)
  const { want, mode, noTable, how } = levelChoice(saving ? null : step?.params, chosen, levelUnder, step?.params.by ?? 0)
  const choose = (to) => {
    setChosen(to)
    if (step || saving) save(act.levelMode(how(to))) // saving: there may be a step by the time it runs
  }
  // In line with the other saves, but undo leaves it alone: it isn't a change to the creature.
  const quietly = async (call) => {
    let failed = null
    const work = async () => {
      try {
        const c = await call()
        show(c)
        setError(null)
        onChanged(c)
      } catch (e) {
        failed = e
      }
    }
    await history.run({ do: work })
    return failed
  }
  const reads = shown?.creature ? readLevel(shown.creature) : null
  const gap = reads !== null && Number.isInteger(level) && reads !== level && drift(shown.steps, shown.rows) !== 0

  const nameField = <NameField key={`${fails} ${creature.name}`} name={creature.name} onRename={(to) => history.run(act.rename(to))} />
  const undoRedo = (
    <>
      <button type="button" className="undo-redo" disabled={!history.canUndo()} onClick={() => holding(history.undo)} title="Undo (Ctrl+Z)" aria-label="Undo">↶</button>
      <button type="button" className="undo-redo" disabled={!history.canRedo()} onClick={() => holding(history.redo)} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">↷</button>
    </>
  )
  const findTemplate = async (name) => {
    const t = await pfsrd2.template(name, edition)
    if (!t) throw Object.assign(new Error(`there is no ${name} template for this edition`), { status: 404 })
    return templateStep(t)
  }
  const printed = base?.options ?? []
  const there = switches && other ? OTHER[base.edition] : null // still the last one's just after a switch: the button stays for the focus
  const checkSwitch = async () => {
    const { row } = other
    const { params, stays } = await moved(creature.steps, base.edition, pfsrd2.template)
    const { rows } = await replay(row.item, withParams(creature.steps, params), pfsrd2.applyTemplate, cache.current, (ref) => pfsrd2.fitted(ref))
    return { to: row.item, params, stays, ...carried(creature.steps, shown.rows, rows) }
  }
  const switchTo = ({ to, params, lost }) => {
    closed()
    setSelected(null)
    root.current.querySelector('.Monster__alternateLink')?.focus()
    const action = act.switchEdition({ base: refOf({ ...other.row, name: undefined }), params, name: nameOn(creature.name, base.name, to.name) })
    const says = `Now ${EDITIONS[there]}.${lost.length ? ` ${lost.length} ${lost.length === 1 ? "change doesn't" : "changes don't"} fit.` : ''}`
    save({ ...action, do: async () => { const c = await action.do(); setSwitched({ creature: c, says }); return c }, says: `Switching to ${EDITIONS[there]}…` })
  }
  const optionOn = (o) => (saving ? pressed[`option ${o.id}`] : undefined) ?? Boolean(stepOf(creature.steps, o))
  const findTemplates = (names) => Promise.all(names.map(findTemplate))
  // from the panel, choices are made in the sidebar that has the rules for them.
  const lastRow = (s) => {
    const i = shown ? shown.steps.findIndex((x) => x.id === s.id) : -1
    return shown?.rows[i] && { ...shown.rows[i], params: shown.steps[i].params }
  }
  const pressOption = (o, fromPanel) => {
    const on = !optionOn(o)
    setSelected(null)
    setPressed({ ...pressed, [`option ${o.id}`]: on })
    choosing.current = on && fromPanel && choicesOf(o).length ? o : null
    if (choosing.current) sectionOf(o)
    const templates = templatesOf(o, { option: o.id })
    save(act.option({ ...o, templates }, () => findTemplates(templates.map((t) => t.name))))
  }
  const editStep = (s, change) => {
    const o = s.kind === 'option' && printed.find((x) => x.id === s.params.option)
    if (!o) return history.run(s.kind === 'roadmap' ? act.roadMap(s, change) : act.edit(s, change))
    return history.run(act.picks(s, change, asksOf(o), findTemplates))
  }
  // The first section that prints it, unfolded, or null.
  function sectionOf(o) {
    const [path] = placesOf(block?.sections, o)
    return path ? path.reduce((at, { name }) => {
      const el = at?.querySelector(`[data-section="${CSS.escape(name)}"]`)
      const fold = el?.querySelector(':scope > .Monster__collapsible[aria-expanded=false]')
      if (fold) flushSync(() => fold.click())
      return el
    }, root.current.querySelector('.sheet')) : null
  }
  const isOn = (name) => (saving ? pressed[name] : undefined) ?? templateOn(creature.steps, name)
  const press = (name, other) => {
    setSelected(null)
    setPressed(isOn(name) ? { ...pressed, [name]: false } : { [name]: true, [other]: false })
    save(act.template(name, other, () => findTemplate(name)))
  }
  // The templates that the book has with an option's step, and whether each is on.
  const bringsOf = (s) => brought(printed, s).map((name) => ({ name, on: isOn(name) }))
  const bring = (s, { name, on }) => {
    const other = AGAINST[name]
    setPressed({ ...pressed, [name]: !on, ...(on ? {} : { [other]: false }) })
    save(on ? act.template(name, other, () => findTemplate(name)) : act.withTemplates(s, [{ name }], () => findTemplates([name])))
  }
  // The library draws this button, so what it opens is told to it here.
  const openSwitch = () => {
    root.current.querySelector('.Monster__alternateLink').setAttribute('aria-expanded', 'true')
    setEditing({ edition: 'sheet' })
  }
  const count = changesOf(creature.steps).length - (road ? 1 : 0)

  const used = () => { lastUsed = root.current }
  // Used while it's beside the block, the panel stays open when the row gets narrow: a box may be open in it.
  const fold = (
    <button type="button" className="fold" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>
      {history.doing() ?? (count || !inRow ? `${!inRow && Number.isInteger(level) ? `Level ${minus(level)} · ` : ''}${count} ${count === 1 ? 'change' : 'changes'}` : `Level, templates, ${printed.length ? 'options, ' : ''}skills and borrowing`)} <span aria-hidden="true">{unfolded ? '▲' : '▼'}</span>
    </button>
  )
  // On a phone, so the creature comes first.
  const tools = (
    <div className="tools">
      {fold}
      {unfolded ? null : <button type="button" className="primary" disabled={!shown?.creature} onClick={() => { setUnfolded(true); setAdding('template') }}>Add a template</button>}
    </div>
  )
  const panel = (
    <aside className="panel" onClick={() => setUnfolded(true)}>
      {shown?.creature ? <p className={`mute ${inRow || count ? '' : 'said'}`}>{TAP}</p> : null}
      {shown?.creature ? (
        <p className="level-line">
          {Number.isInteger(level) ? (
            <button type="button" className="level-edit" aria-label={levelLabel} aria-haspopup="dialog" aria-expanded={Boolean(opened?.line)} onClick={() => { setSelected(null); setChosen(want); setEditing({ line: true }) }}>
              Level {minus(level)}
            </button>
          ) : (
            <b>Level {minus(creatureLevel(shown.creature) ?? '?')}</b>
          )}
          {base ? <span className="mute">{base.name} {own ? 'started at' : 'is'} level {minus(creatureLevel(base) ?? '?')}{own ? '' : ' in the book'}</span> : null}
        </p>
      ) : null}
      {gap ? (
        <p className="reads">
          Its numbers read as level {minus(reads)}.{' '}
          <button type="button" disabled={!settled} onClick={() => sent.current.size || (sent.current.set(LEVEL, reads), save(act.level(reads - level, () => ({ mode: 'keep' }), true)))}>Set level to {minus(reads)}, numbers stay</button>
        </p>
      ) : null}
      <div className="row" ref={adders}>
        <button type="button" className="primary" aria-expanded={adding === 'template'} disabled={!shown?.creature} onClick={() => setAdding(adding === 'template' ? null : 'template')}>Add a template</button>
        <span className="toggles">
          {Object.entries(AGAINST).map(([name, other]) => (
            <button type="button" key={name} className="toggle" aria-pressed={isOn(name)} disabled={!shown?.creature} onClick={() => press(name, other)}>
              {name}
            </button>
          ))}
        </span>
        <button type="button" aria-expanded={adding === 'skill'} disabled={!shown?.creature} onClick={() => setAdding(adding === 'skill' ? null : 'skill')}>Add a skill</button>
        <button type="button" className="borrow" aria-haspopup="dialog" aria-expanded={adding === 'borrow'} disabled={!finished || !block} onClick={() => setAdding('borrow')}>Borrow from a creature</button>
      </div>
      {printed.length ? (
        <div className="row printed" role="group" aria-label="Options in its book">
          <span className="mute">Options in its book:</span>
          {printed.map((o) => <button type="button" key={o.id} className="toggle" aria-pressed={optionOn(o)} disabled={!shown?.creature} onClick={() => pressOption(o, true)}>{o.name}</button>)}
        </div>
      ) : null}
      {adding === 'skill' && shown?.creature ? (
        <SkillPicker
          creature={shown.creature}
          onClose={shut}
          onPick={(params) => {
            setAdding(null)
            setSelected(null)
            setEditing({ skill: params.skill }) // its box opens once it's there
            save(act.add({ kind: 'training', params }))
          }}
        />
      ) : null}
      {adding === 'borrow' && finished && block ? (
        <Borrow {...borrow} onClose={() => setAdding(null)} />
      ) : null}
      {adding === 'template' && (shown?.creature || !starting.current) ? (
        <TemplatePicker
          quiet={Boolean(starting.current) && window.matchMedia('(pointer: coarse)').matches}
          key={edition} // it starts on this one
          edition={edition}
          onClose={shut}
          onPick={(t) => {
            shut()
            setSelected(null)
            history.run(act.add(templateStep(t)))
          }}
        />
      ) : null}
      <Changes
        steps={creature.steps}
        rows={waiting ? null : shown.rows}
        after={shown ? wornText(shown.worn.filter((_, i) => shown.dressed.rows[i].after)) : ''}
        source={basedOn(creature.credits)}
        origin={scratch ? `Built from scratch, ${EDITIONS[edition] ?? edition}` : base && (there ? <>Started from {base.name} ({EDITIONS[base.edition]}) · <button type="button" className="link edition-switch" aria-haspopup="dialog" aria-expanded={opened?.edition === 'panel'} disabled={!finished} onClick={() => setEditing({ edition: 'panel' })}>Switch to {EDITIONS[there]}</button></> : `Started from ${base.name}`)}
        doing={history.doing()}
        selected={selected}
        onSelect={setSelected}
        edition={edition}
        lastRow={lastRow}
        onEdit={editStep}
        onToggle={(s) => history.run(act.toggle(s))}
        onMove={(s, by) => holding(() => history.run(act.move(s, by)))}
        onRemove={(s) => history.run(act.remove(s))}
        printed={printed}
        bringsOf={bringsOf}
        onBring={bring}
      />
      {children?.({ creature, block: shown?.creature, settled, quietly, onError: fail })}
    </aside>
  )

  const sheet = (
    <div className="sheet-side">
      {inRow ? null : nameField}
      {!inRow && !count && shown?.creature ? <p className="hint mute">{TAP}</p> : null}
      {error ? <p className="error" role="alert" ref={errorLine}>{error}</p> : null}
      {scratch && shown && !block ? (
        <p>{shown.rows[0]?.error ? `Its road map can't be used: ${errorMessage(shown.rows[0].error)}.` : 'It has no road map, so it has no numbers yet.'}</p>
      ) : block ? (
        <>
          {row?.after ? (
            <p className="notice">
              Just after {['template', 'roadmap'].includes(picked[0].kind) ? 'the ' : ''}{changeLabel(picked, printed)}.{' '}
              <button type="button" onClick={(e) => {
                // This button goes. A tap (detail > 0) leaves the page where the creature is.
                firstShown('.changes .selected > .step', '.fold')?.focus({ preventScroll: e.detail > 0 })
                setSelected(null)
              }}>Show the finished creature</button>
            </p>
          ) : null}
          {differs.length ? (
            <p className="notice" role="status">
              These numbers changed when it was opened here: {differs.join(', ')}. <button type="button" onClick={() => {
                const sheet = root.current.querySelector('.sheet') // not a field, which would open a phone's keyboard
                sheet.tabIndex = -1
                sheet.addEventListener('blur', () => sheet.removeAttribute('tabindex'), { once: true })
                sheet.focus()
                setDiffers([])
              }}>Hide this</button>
            </p>
          ) : null}
          {failed.length ? (
            <p className="notice" role="alert">
              Shown without {failed.length === 1 ? 'a change' : `${failed.length} changes`} that couldn't be applied: {failed.map((s) => stepLabel(s, printed)).join(', ')}. {again}
            </p>
          ) : null}
          {against.map(({ s, error, noTable }) => (
            <p className="notice" role="alert" key={s.id}>
              Shown without {s.kind === 'template' ? 'the ' : ''}{stepLabel(s, printed)}: {noTable === undefined ? errorMessage(error) : `no book table for level ${minus(noTable)}`}.{' '}
              {noTable === undefined ? (
                <button type="button" onClick={() => fix(s)}>See the change</button>
              ) : (
                <button type="button" disabled={!settled} onClick={() => { firstShown('.level-edit', '.fold')?.focus(); save(act.edit(s, ({ by }) => ({ by, mode: 'keep' }))) }}>Keep its numbers</button>
              )}
            </p>
          ))}
          {wornErrors.filter((r) => ruledOut(r.error)).map(({ s, error }) => (
            <p className="notice" role="alert" key={s.id}>{s.params.name} {s.kind === 'equip' ? "isn't shown on the creature" : "can't be taken off"}: {errorMessage(error)}.</p>
          ))}
          {refused.map((s) => (
            <p className="notice" role="alert" key={s.id}>
              {s.params.name} needs a different choice, so the creature is shown without it.{' '}
              <button type="button" onClick={() => fix(s)}>Change it</button>
            </p>
          ))}
          {behind && baseError ? <p className="error" role="alert">{baseError} {again}</p> : null}
          <p className="mute switched" role="status">{switched?.creature === creature ? switched.says : ''}</p>
          <div className="sheet" aria-busy={waiting}>
            <Guard block={block} message="This stat block can't be drawn. Switch off or delete the change that broke it.">
              <CreatureStatBlock
                data={{ ...block, name: creature.name, alternate_link: there && finished ? { aonid: 0, alternate_type: there } : null }}
                onLoadMonster={openSwitch}
                patches={patches}
                get={pfsrd2.get}
                editLabel={(path) => {
                  if (path === LEVEL) return finished && Number.isInteger(level) ? levelLabel : null
                  if (!finished) return null
                  if (path === ALIGNMENT) return 'Alignment, change'
                  const n = numberAt(block, path)
                  if (n) return `${n.name} ${text(n.value, n.sign)}${n.unit || ''}, change`
                  const it = itemAt(block, path)
                  return it ? `${it.name}${it.what === 'Strike' ? ' Strike' : it.what === 'Strike trait' ? ' trait' : ''}, change or remove` : endAt(block, path)?.label
                }}
                editSpan={(path) => (finished && numberAt(block, path) ? spanAt(block, path) : null)}
                editNote={(path) => { const it = finished && itemAt(block, path); return it && uncheckedAt(creature.steps, it.target) ? 'check its numbers' : null }}
                onEdit={(path) => { const item = inGear(path); if (item && !uncheckedAt(creature.steps, targetAt(block, path))) return openGear(item.entry); const skill = skillIdAt(block, path); if (path === LEVEL) setChosen(want); setEditing(skill ? { skill } : { target: targetAt(block, path) }) }}
                editing={opened?.line ? null : editing}
                sectionEnd={(section) => {
                  const here = finished ? printed.filter((x) => placesOf(block.sections, x).some((path) => path.at(-1) === section)) : []
                  return here.map((o) => <PrintedOption key={o.id} option={o} printed={printed} on={optionOn(o)} steps={creature.steps} lastRow={lastRow} bringsOf={bringsOf} onPress={() => pressOption(o)} onBring={bring} onEdit={editStep} />)
                }}
              />
            </Guard>
          </div>
          {opened?.edition && there ? (
            <EditionDialog
              key={baseAt}
              base={base}
              edition={there}
              printed={printed}
              ready={settled && other.at === baseAt}
              find={checkSwitch}
              onSwitch={switchTo}
              onClose={() => setEditing((e) => (e === opened ? null : e))}
            />
          ) : number ? (
            <NumberDialog
              key={opened.line ? 'line' : number.target} // the level's two buttons each get their own
              number={number}
              creature={block}
              base={start}
              from={scratch || own ? 'to start with' : undefined}
              steps={[...(road ? shown.steps.slice(1) : shown.steps), ...shown.worn]}
              rows={[...(road ? shown.rows.slice(1) : shown.rows), ...shown.dressed.rows]}
              sent={sent.current}
              settled={settled}
              onChange={(from, to) => change(number, from, to)}
              onClose={() => setEditing((e) => (e === opened ? null : e))}
            >
              {number.target !== LEVEL ? null : road ? <p className="mute">Road map numbers follow the level; your changes stay.</p> : <LevelMode mode={mode} noTable={noTable} reads={gap ? reads : null} onChoose={choose} />}
              {skill ? <Rank now={rankOf(block, skill)} settled={settled} onChoose={(to) => save(act.rank(skill, to, (steps) => { const c = creatureUnder(replayed.current, steps); return c && rankOf(c, skill)?.rank }))} /> : null}
              {found?.what === 'skill' && isLore(skill) ? <LoreName creature={block} now={skill} settled={settled} onChange={(to) => save(act.change({ target: `${found.target}/name`, name: 'skill', was: skill, now: to, value: to }))} /> : null}
              {damage ? <DamageKind item={damage} target={number.target.replace(/\/formula$/, '')} name={`${ability ? ability.name : found.on} damage`} fixed={ability && !ability.follows} edition={edition} settled={settled} onChange={(params) => save(act.change(params))} /> : null}
              {checked ? <Checked check={unchecked.params.check} onChecked={checked} /> : null}
              {words}
              {found ? <RemoveItem found={found} creature={block} onRemove={() => remove()} /> : null}
            </NumberDialog>
          ) : finished && editing === ALIGNMENT ? (
            <AlignmentDialog creature={block} settled={settled} onAdd={add} onClose={() => setEditing((e) => (e === opened ? null : e))} />
          ) : end && opened.borrow ? (
            <Borrow {...borrow} kind={end.what} at={end.list} onClose={() => setEditing((e) => (e === opened ? null : e))} />
          ) : end ? (
            <AddDialog key={opened.target} end={end} creature={block} edition={edition} settled={settled} drafts={drafts.current} start={opened.start} onGear={gear && (() => openGear(null))} onAC={toAC} onStrike={(start) => goTo(`${ACTIONS}/-/attack`, { start })} onAdd={add} onMake={(make) => { closed(); next.current = { list: end.list, i: 'new' }; save(act.made(make)) }} onBorrow={() => setEditing({ ...opened, borrow: true })} onClose={() => setEditing((e) => (e === opened ? null : e))} />
          ) : found ? (
            <ItemDialog
              key={found.target}
              found={found}
              step={writtenBy(creature.steps, found)}
              steps={creature.steps}
              creature={block}
              edition={edition}
              settled={settled}
              onSwap={add}
              canSwap={!gear}
              drafts={drafts.current}
              onEdit={rewrite}
              onTakeOff={unequip}
              onAC={toAC}
              onGo={(path) => goTo(path)}
              onRunes={(make) => { next.current = { list: GEAR, i: valueAt(block, GEAR).indexOf(found.entry) }; save(act.made(() => make(latest.current.steps))) }}
              onSlots={slots}
              onParts={parts}
              path={editing}
              check={unchecked?.params.check}
              onChecked={checked}
              onRemove={() => (inGear(editing) ? openGear(found.entry) : remove())}
              onClose={() => setEditing((e) => (e === opened ? null : e))}
            >{words}</ItemDialog>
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
  )

  return (
    <div className={`lab ${inRow ? 'in-row' : ''} ${unfolded ? 'unfolded' : ''}`} data-saving={saving ? '' : undefined} ref={root} onPointerDown={used} onFocus={used}>
      {titleActions && createPortal(undoRedo, titleActions)}
      {note}
      {inRow ? (
        <div className="bar">
          {nameField}
          <div className="bar-buttons">
            {undoRedo}
            <button type="button" className="primary" onClick={inRow.onClose}>Done</button>
          </div>
        </div>
      ) : null}
      {inRow?.slot ? <div className="slot">{inRow.slot}</div> : null}
      {inRow ? <div className="both">{fold}{panel}{sheet}</div> : <>{tools}{sheet}{panel}</>}
    </div>
  )
}
