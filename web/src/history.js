import { GEAR } from './gear.js'
import { TRAITS } from './items.js'
import { newName } from './roadmaps.js'
import { movedIds, withIds } from './strikes.js'
import { ulid } from './store.js'

// Undo and redo for one creature, in memory only (monster-lab.md §1). An action is
// { do, undo }: async functions that each make one API call and return the creature.
// A do with nothing to change returns nothing, and leaves no trace.
// Calls run one at a time, in the order they were asked for. onPending gets 1 as each is
// asked for and -1 when it's over. doing() is what the running do says it's doing (its says), if it does.
// A save whose reply was lost may still be running on the server, and land after its undo. So recheck()
// is called once it must be over (the server gives it 12 s), and again if that fails, between open() and what it returns.
export function createHistory({ onCreature, onError, onChange = () => {}, onPending = () => {}, recheck }) {
  const past = []
  const future = []
  let queue = Promise.resolve()
  let doing
  let isOpen, timer

  const later = (e) => {
    if (!isOpen || e.status < 500) return
    clearTimeout(timer)
    timer = setTimeout(() => { queue = queue.then(recheck).catch(later) }, 15000)
  }

  const enqueue = (pick, settle) => {
    onPending(1)
    const work = async () => {
      const todo = pick()
      if (!todo) return
      doing = todo.says
      if (doing) onChange()
      try {
        const c = await todo.call()
        if (c) {
          settle(todo.action)
          onCreature(c)
        }
      } catch (e) {
        // Another tab changed the steps under it, so it can never work:
        // drop it, or it blocks everything under it.
        if (e.status === 404 || e.status === 400 || e.body?.error === 'step_exists') todo.drop?.()
        await onError(e)
        later(e)
      }
      doing = undefined
      onChange()
    }
    queue = queue.then(work).finally(() => onPending(-1))
    return queue
  }

  return {
    run: (action) =>
      enqueue(
        () => ({ action, call: action.do, says: action.says }),
        (a) => {
          past.push(a)
          future.length = 0
        },
      ),
    undo: () =>
      enqueue(
        () => past.length && { action: past.at(-1), call: past.at(-1).undo, drop: () => past.pop() },
        (a) => future.push(past.pop() && a),
      ),
    redo: () =>
      enqueue(
        () => future.length && { action: future.at(-1), call: future.at(-1).do, says: future.at(-1).says, drop: () => future.pop() },
        (a) => past.push(future.pop() && a),
      ),
    open: () => {
      isOpen = true
      return () => {
        isOpen = false
        clearTimeout(timer)
      }
    },
    doing: () => doing,
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
  }
}

// The steps as changes: a list for each, of one step or of a group's.
export const changesOf = (steps) => steps.reduce((all, s) => (s.group && all.at(-1)?.[0].group === s.group ? all.at(-1).push(s) : all.push([s]), all), [])

// A Strike's trait or effect that another took the place of.
const renamed = ([gone, come, ...more]) => !more.length && gone?.kind === 'remove' && come?.kind === 'add' && /\/attack\/(traits|damage)$/.test(come.params.section) && gone.params.target.startsWith(`${come.params.section}/@`)

// The parts of a change, without what comes with a borrowed part: a weapon's line among the items, and the
// removal of the trait that one took the place of. Naming a weapon's runes is the new name.
export function partsIn(steps) {
  const named = steps.find((s) => s.params.target?.startsWith(`${GEAR}/`) && s.params.target.endsWith('/name'))
  if (named) return [named]
  if (renamed(steps)) return [steps[1]]
  if (steps.length === 2 && steps[0].params.section?.endsWith('/attack/damage') && steps[1].params.item?.ability) return [steps[0]] // Grab, and its ability
  const borrowed = steps.some((s) => s.params.from && s.params.section === TRAITS)
  const parts = steps.filter((s) => !(s.params.section === GEAR && s.params.from) && !(borrowed && s.kind === 'remove' && s.params.target?.startsWith(`${TRAITS}/`)))
  return parts.length ? parts : steps
}

// A road map, or the options a creature's book prints, come before every other change.
export const STAYS = ['roadmap', 'option']

// The step that a change of level goes into. A group's is left as it is.
export const levelStep = (steps) => steps.findLast((s) => s.on && s.kind === 'level' && !s.group)

// Elite takes Weak off, and Weak Elite.
export const AGAINST = { Elite: 'Weak', Weak: 'Elite' }
const against = (templates) => templates?.map((t) => AGAINST[t.name]).find(Boolean)

export const templateOn = (steps, name) => steps.some((s) => s.on && s.kind === 'template' && s.params.name === name)

// Where a new step goes, or undefined for the end. A template goes under an Elite or Weak, on or off, as they change the numbers of
// what it adds too. Not under one that came with a printed option, as options go first.
export function placeFor(steps, { kind, params }) {
  if (kind !== 'template' || AGAINST[params.name]) return undefined
  const i = steps.findIndex((s) => !s.group && s.kind === 'template' && AGAINST[s.params.name])
  return i < 0 ? undefined : i
}

// The actions, each with its opposite. api is ./api/lab.js. latest() is the creature
// as last saved: an action asked for while another is saving must build on that, not
// on what was on screen. ahead(steps) is told what a save that puts a template on will come to, before
// it's sent, so that the slow part of showing it can start.
export function actions(api, id, latest, ahead = () => {}) {
  const place = (step) => latest().steps.findIndex((s) => s.id === step.id)
  const alone = () => { const all = partsIn(changesOf(latest().steps).at(-1) ?? []); return all.length === 1 ? all[0] : undefined } // the last change, if more can go into it
  // What goes when templates come with a printed option: not one of its own, which another choice in it needs.
  const clash = (step, templates) => {
    const { steps } = latest()
    const other = against(templates)
    const { group } = steps[place(step)] ?? step
    return steps.some((s) => group && s.group === group && s.params.name === other) ? undefined : other
  }
  return {
    // Several steps as one change, at the end or at index. going: as in add.
    addGroup(steps, index, going = []) {
      let body = steps
      return {
        do: async () => {
          if (body.some((s) => s.kind === 'template')) ahead(latest().steps.toSpliced(index ?? Infinity, 0, ...body.map((s) => ({ on: true, ...s }))).filter((s) => !going.some((g) => g.id === s.id)))
          const c = await api.addGroup(id, { steps: body, index })
          body = c.steps.slice(index ?? -steps.length).slice(0, steps.length) // with their ids, as in add
          return c
        },
        undo: () => api.removeStep(id, body[0].id),
      }
    },
    // Steps that take asking to make: make() gives them, as one change, or none.
    made(make) {
      let action
      return {
        do: async () => {
          if (!action) {
            const steps = await make()
            if (!steps.length) return undefined
            action = steps.length > 1 ? this.addGroup(steps) : this.add(steps[0])
          }
          return action.do()
        },
        undo: () => action.undo(),
      }
    },
    // going: the steps that go right after it, as part of the same change.
    add(step, going = []) {
      const body = { ...step }
      if (body.kind === 'template') body.id ??= ulid()
      return {
        do: async () => {
          const index = body.index ?? placeFor(latest().steps, body)
          if (body.kind === 'template') ahead(latest().steps.toSpliced(index ?? Infinity, 0, { on: true, ...body }).filter((s) => !going.some((g) => g.id === s.id)))
          const c = await api.addStep(id, { ...body, index })
          body.id ??= c.steps.at(index ?? -1).id // so a redo brings back the same step
          return c
        },
        undo: () => api.removeStep(id, body.id),
      }
    },
    remove(step) {
      let was, index
      return {
        do: () => {
          const all = latest().steps
          const { group } = all[place(step)] ?? step
          was = group ? all.filter((s) => s.group === group) : [all[place(step)] ?? step]
          index = Math.max(place(was[0]), 0)
          return api.removeStep(id, step.id)
        },
        undo: () => (was.length > 1 ? api.addGroup(id, { steps: was, index }) : api.addStep(id, { ...was[0], index })),
      }
    },
    // Takes an item off. If adding it was the last change, that change goes instead. whole:
    // it's all that change added to its list, so a weapon goes from the gear too.
    // kind: 'unequip' for armor and shields, whose numbers go with them.
    drop(params, whole = true, kind = 'remove') {
      let action
      return {
        do: () => {
          const last = alone()
          const inside = last?.params.item?.spells?.spell_list && params.target.includes('/spell_list/') // of a whole entry it added
          const part = /^(.*\/attack\/(?:traits|damage))\/@[^/]+$/.exec(params.target)?.[1] // of a Strike, which more than this part can have come with
          const whence = part && (last?.group || last?.params.section !== part)
          const mine = !inside && !whence && !last?.params.replaces && (last?.kind === 'add' || last?.kind === 'training' || (last?.kind === 'equip' && whole)) && params.target.split('/@').at(-1).startsWith(`${last.id}.`)
          action ??= mine ? this.remove(last) : this.add({ kind, params })
          return action.do()
        },
        undo: () => action.undo(),
      }
    },
    // A printed option comes back on without a template that's on by now, as when it's added, and takes off an Elite
    // or Weak against the ones it brings, unless alone.
    toggle(step, alone = false) {
      let action
      const pick = () => {
        const { steps } = latest()
        const { group } = steps[place(step)] ?? step
        const all = steps.filter((s) => group && s.group === group)
        const others = steps.filter((s) => !all.includes(s))
        const comes = !step.on && all[0]?.kind === 'option'
        const twice = comes ? all.filter((s) => templateOn(others, s.params.name)) : []
        const other = comes && !alone && clash(step, all.filter((s) => !twice.includes(s)).map((s) => s.params))
        if (other) return this.press(() => false, other, async () => this.toggle(step, true))
        if (twice.length) return this.swap(step, (was) => was.filter((s) => !twice.some((t) => t.id === s.id)).map((s) => ({ ...s, on: true })))
        return {
          do: () => api.editStep(id, step.id, { on: !step.on }),
          undo: () => api.editStep(id, step.id, { on: step.on }),
        }
      }
      return {
        do: () => (action ??= pick()).do(),
        undo: () => action.undo(),
      }
    },
    // change(params) returns the new params.
    edit(step, change) {
      let before
      return {
        do: () => {
          before = latest().steps[place(step)]?.params ?? step.params
          return api.editStep(id, step.id, { params: change(before) })
        },
        undo: () => api.editStep(id, step.id, { params: before }),
      }
    },
    // Changes what a step adds. For a Strike, the later steps that name it or its parts follow, all or none.
    rewrite(step, change) {
      let all
      return {
        do: async () => {
          if (!all) {
            const { steps } = latest()
            const was = steps[place(step)]?.params ?? step.params
            const now = change(was)
            const moved = was.item?.attack && now.item?.attack ? movedIds(was.item, now.item, step.id) : []
            const follow = moved.length ? steps.filter((s) => s.id !== step.id && JSON.stringify(withIds(s.params, moved)) !== JSON.stringify(s.params)) : []
            all = [this.edit(step, () => now), ...follow.map((s) => this.edit(s, (p) => withIds(p, moved)))]
          }
          const tried = []
          try {
            let c
            for (const a of all) {
              tried.unshift(a)
              c = await a.do()
            }
            return c
          } catch (e) {
            for (const a of tried) await a.undo().catch(() => {})
            throw e
          }
        },
        undo: async () => {
          let c
          for (const a of [...all].reverse()) c = await a.undo()
          return c
        },
      }
    },
    // Adds by to a number. Several in a row to one number are one step, which goes
    // when they come to nothing (monster-lab.md §1).
    number(target, name, by) {
      let action
      return {
        do: () => {
          const last = alone()
          const p = last?.params
          const same = last?.kind === 'bonus' && last.on && p.target === target && p.on === 'value' && !p.note
          if (!same) action ??= this.add({ kind: 'bonus', params: { target, name, amount: by, on: 'value' } })
          else if (p.amount + by === 0) action ??= this.remove(last)
          else action ??= this.edit(last, (params) => ({ ...params, amount: params.amount + by }))
          return action.do()
        },
        undo: () => action.undo(),
      }
    },
    // Puts a template on, or takes it off if it's on. One that's switched off is switched on
    // again. find() gets the template's step. Putting it on takes the one named other off,
    // every time it's on.
    template(name, other, find) {
      return this.press((s) => s.kind === 'template' && s.params.name === name && (s.on || !s.group), other, async (going) => {
        const step = await find()
        const last = latest().steps.at(-1)
        if (going.length !== 1 || last.group || going[0].id !== last.id) return this.add(step, [...going])
        going.pop() // it goes in the same save, as this one takes its place
        return this.swap(last, () => [step])
      })
    },
    // Puts back the templates that a printed option should have with it, right after it.
    withTemplates(step, templates, find) {
      return this.press(() => false, clash(step, templates), async () => this.swap(step, async (was) => [...was, ...(await find())]))
    },
    // Changes a printed option's picks, and the templates that came with it, in one save. asks(was, now) says which templates
    // the new params need, and which to add: those of the choices just picked, so one that the GM took off stays off.
    picks(step, change, asks, find) {
      let action
      const pick = () => {
        const { steps } = latest()
        const mine = steps[place(step)] ?? step
        const { needs, adds } = asks(mine.params, change(mine.params))
        const has = (list, name) => list.some((t) => (t.params?.name ?? t.name) === name)
        const mates = steps.filter((s) => mine.group && s.group === mine.group && s.kind === 'template')
        const gone = mates.filter((s) => !has(needs, s.params.name))
        const come = adds.filter((t) => !templateOn(steps, t.name) && !has(mates, t.name))
        if (!gone.length && !come.length) return this.edit(step, change)
        return this.press(() => false, mine.on ? clash(step, come) : undefined, async () => this.swap(step, async ([s, ...rest]) => [
          { ...s, params: change(s.params) },
          ...rest.filter((x) => !gone.some((g) => g.id === x.id)),
          ...(await find(come.map((t) => t.name))).map((t) => ({ ...t, on: s.on })),
        ]))
      }
      return {
        do: () => (action ??= pick()).do(),
        undo: () => action.undo(),
      }
    },
    // Puts other steps where a change is, in one save: make(its steps) gives them.
    swap(step, make) {
      let was, now
      const put = (steps, [{ id: replaces }]) => api.addGroup(id, { steps, replaces })
      return {
        do: async () => {
          if (!now) {
            const mine = latest().steps[place(step)] ?? step
            was = mine.group ? latest().steps.filter((s) => s.group === mine.group) : [mine]
            if (!was.length) throw Object.assign(new Error('that change is gone'), { status: 404 })
            now = (await make(was)).map(({ group, ...s }) => ({ id: ulid(), on: true, ...s }))
          }
          const all = latest().steps
          const at = all.findIndex((s) => s.id === was[0].id)
          if (at >= 0) ahead(all.toSpliced(at, was.length, ...now))
          return put(now, was)
        },
        undo: async () => (now ? put(was, now) : undefined), // if make() failed there is nothing to undo
      }
    },
    // Takes a step off. A template that came with a printed option goes alone: the option stays.
    off(step) {
      const mates = step.group ? latest().steps.filter((s) => s.group === step.group) : []
      return step.kind === 'template' && mates[0]?.kind === 'option' ? this.swap(step, (was) => was.filter((s) => s.id !== step.id)) : this.remove(step)
    },
    // The same for an option its published creature prints. It goes first, as its numbers are printed for the unchanged creature.
    // find() gets the steps for the templates printed with it, as one change with it; one that's on already isn't added again.
    option({ id: option, name, templates }, find) {
      return this.press((s) => s.kind === 'option' && s.params.option === option, against(templates), async (going) => {
        const steps = [{ kind: 'option', id: ulid(), params: { option, name } }]
        for (const t of await find()) if (!templateOn(latest().steps, t.params.name)) steps.push({ id: ulid(), ...t })
        return steps.length > 1 ? this.addGroup(steps, 0, going) : this.add({ ...steps[0], index: 0 })
      })
    },
    // make(going) gives the action that adds what mine(step) finds none of. The templates named other go when it goes on:
    // going, but for those that make() takes out of it, as its action does that.
    press(mine, other, make) {
      let action
      let others = []
      return {
        do: async () => {
          if (!action) {
            const all = latest().steps.filter(mine)
            const [on, off] = [all.findLast((s) => s.on), all.at(-1)]
            const going = on || off?.kind === 'option' ? [] : latest().steps.filter((s) => s.on && s.kind === 'template' && s.params.name === other)
            action = on ? this.off(on) : off ? this.toggle(off) : await make(going) // with an id, it can be taken back if the reply is lost
            others = going.map((s) => this.off(s))
          }
          const tried = []
          try {
            let c
            for (const a of [action, ...others]) {
              tried.push(a)
              c = await a.do()
            }
            return c
          } catch (e) {
            // All or none. The one that failed too, as it may have saved and only the reply been lost.
            // But not if the server said no: undoing it could bring back what another tab deleted.
            if (e.status >= 400 && e.status < 500) tried.pop()
            for (const a of tried) await a.undo().catch(() => {}) // in the order that undo takes
            throw e
          }
        },
        undo: async () => {
          // The action first: the others' places are from before it. Then they go back in their order.
          // An undo that failed may have done some of it.
          const all = [action, ...others]
          for (const a of all.slice(0, -1)) await a.undo().catch((e) => { if (e.status !== 404 && e.body?.error !== 'step_exists') throw e })
          return all.at(-1).undo()
        },
      }
    },
    // Changes a damage formula's dice, which a bonus can't. Several in a row are one step.
    // under(steps) is the formula the last of them changed, or undefined if not known.
    formula(target, name, to, under) {
      return this.put({ target, name, value: to }, (last, steps) => under(steps) === to)
    },
    // Sets something else, in the words of was and now.
    change(params) {
      return this.put(params, (last) => last.was === params.now)
    },
    // Several in a row to one target are one step, which goes when back(its params, the steps) says it comes to nothing.
    put(params, back) {
      let action
      return {
        do: () => {
          const last = alone()
          const same = last?.kind === 'set' && last.on && last.params.target === params.target
          if (!same) action ??= this.add({ kind: 'set', params })
          else if (back(last.params, latest().steps)) action ??= this.remove(last)
          else action ??= this.edit(last, (was) => ({ ...was, ...params, ...(was.was ? { was: was.was } : {}) }))
          return action.do()
        },
        undo: () => action.undo(),
      }
    },
    // Sets the rank of a skill, or of Perception. Several in a row are one step.
    // under(steps) is its rank under the last of them, or undefined if not known.
    rank(skill, to, under) {
      let action
      return {
        do: () => {
          const last = alone()
          const same = last?.kind === 'training' && last.on && last.params.skill.toLowerCase() === skill.toLowerCase()
          if (!same) action ??= this.add({ kind: 'training', params: { skill, rank: to } })
          else if (under(latest().steps) === to) action ??= this.remove(last)
          else action ??= this.edit(last, (params) => ({ ...params, rank: to }))
          return action.do()
        },
        undo: () => action.undo(),
      }
    },
    // Changes the level by by. how(all) gives the mode for all of a step's change:
    // its last level step keeps growing, so that a Move reads the numbers under it.
    // stay adds to it only if it kept the numbers, so none of them moves now.
    level(by, how, stay) {
      let action
      return {
        do: () => {
          const step = levelStep(latest().steps)
          const all = by + (step?.params.by ?? 0)
          if (!step || (stay && step.params.mode !== 'keep')) action ??= this.add({ kind: 'level', params: { by, ...how(by) } })
          else if (all === 0) action ??= this.remove(step)
          else action ??= this.edit(step, () => ({ by: all, ...how(all) }))
          return action.do()
        },
        undo: () => action.undo(),
      }
    },
    // Changes what the level step does, if there is one by then.
    levelMode(how) {
      let action
      return {
        do: async () => {
          const step = levelStep(latest().steps)
          if (step) action ??= this.edit(step, ({ by }) => ({ by, ...how(by) }))
          return action?.do()
        },
        undo: () => action.undo(),
      }
    },
    // Changes the road map. The Lab's own name for the creature follows it; the GM's stays.
    roadMap(step, change) {
      let edit, name
      return {
        do: async () => {
          const { name: had, steps } = latest()
          const was = steps[place(step)].params
          const to = newName(change(was).road_map)
          edit ??= this.edit(step, change)
          name ??= had === newName(was.road_map) && had !== to ? this.rename(to) : null
          const c = await edit.do()
          if (!name) return c
          try {
            return await name.do()
          } catch (e) {
            // Both or neither. The name too: it may have saved and only the reply been lost.
            await name.undo().catch(() => {})
            await edit.undo().catch(() => {})
            throw e
          }
        },
        undo: async () => {
          await name?.undo()
          return edit.undo()
        },
      }
    },
    // by is 1 for one place later, -1 for one earlier.
    move(step, by) {
      let from
      return {
        do: () => {
          const all = changesOf(latest().steps)
          const i = all.findIndex((c) => c.some((s) => s.id === step.id))
          from = place(all[i][0])
          const past = all[i + by] // past the whole of the next change
          const to = !past || STAYS.includes(past[0].kind) ? from : from + by * past.length
          return api.editStep(id, step.id, { index: to })
        },
        undo: () => api.editStep(id, step.id, { index: from }),
      }
    },
    // To the base's other edition: { base, params: new ones for some steps, by id, name: if it follows }.
    switchEdition(to) {
      let from
      return {
        do: () => {
          const { base, name, steps } = latest()
          from ??= { base, name, params: Object.fromEntries(Object.keys(to.params).map((k) => [k, steps[place({ id: k })].params])) }
          if (!to.name) delete from.name // it stays, so undo leaves it alone too
          return api.switchEdition(id, to)
        },
        undo: () => api.switchEdition(id, from),
      }
    },
    rename(to) {
      let from
      return {
        do: () => {
          from = latest().name
          return api.rename(id, to)
        },
        undo: () => api.rename(id, from),
      }
    },
  }
}
