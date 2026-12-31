// Creatures kept in this browser, for someone who isn't signed in (521-architect monster-lab.md section 5.1).
// One key each, so two tabs on two creatures don't overwrite each other:
// { format, id, name, base, steps, updated, rev, summary: { level, traits, size, mixed } or null }, and in format 2 credits and copied.
// What can't be read, or is from a newer release, is never overwritten or deleted.
import { hostStore } from './host.js'
import { came, ulid } from './store.js'

const PREFIX = 'monsterlab.creature.'
const COPYING = 'monsterlab.copying' // { copied: { id: when the one that is in an account was changed }, later: true once "Not now" was pressed }
const FORMAT = 2

const alike = (a, b) => JSON.stringify([a.name, a.base, a.steps]) === JSON.stringify([b.name, b.base, b.steps])
// Whether two are one save, or both nothing. rev isn't enough: two tabs can each have saved their own.
const same = (a, b) => (a && b ? !a.unreadable && !b.unreadable && a.rev === b.rev && alike(a, b) : !a && !b)

const parse = (id, text) => {
  try {
    const r = JSON.parse(text)
    if (r.id === id && r.format >= 1 && r.format <= FORMAT && typeof r.name === 'string' && Array.isArray(r.steps) && Number.isInteger(r.rev)) return r
  } catch {
    // The list says so.
  }
  return { id, unreadable: true }
}

const summaryOf = ({ level, mixed, json }) => {
  const { traits, size } = json?.stat_block?.creature_type ?? {}
  return { level: level ?? null, traits: (Array.isArray(traits) ? traits : []).map((t) => t?.name).filter(Boolean), size: typeof size === 'string' ? size : '', mixed: Boolean(mixed) }
}

export function localCreatures(storage = () => window.localStorage) {
  // What the browser wouldn't store, until the page closes: id: { record, over: the stored one it would replace, or null }.
  const loose = new Map()
  // Where storage is blocked, even reading the property throws.
  const tried = (call, otherwise) => {
    try {
      return call(storage())
    } catch {
      return otherwise
    }
  }
  const stored = (id) => {
    const text = tried((s) => s.getItem(PREFIX + id), null)
    return text === null ? null : parse(id, text)
  }
  const read = (id) => loose.get(id)?.record ?? stored(id)
  const copying = () => tried((s) => JSON.parse(s.getItem(COPYING)), null) ?? {}
  const setCopying = (more) => tried((s) => s.setItem(COPYING, JSON.stringify({ ...copying(), ...more }))) // else it's offered again

  return {
    opened: new Map(), // id: the `on` of the store that opened it last
    read,
    keeps: (id) => !loose.has(id),
    keepsAll: () => !loose.size,
    ids: () => [...new Set([...tried((s) => Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length)), []), ...loose.keys()])],

    // As the account's list has them, last changed first. unreadable: this release can't open it. copied: an account has it as it is now.
    list() {
      const { copied = {} } = copying()
      return this.ids().map(read).filter(Boolean)
        .map(({ id, name, updated, summary, unreadable }) => (unreadable ? { id, unreadable } : { id, name, updated, level: summary?.level ?? null, copied: copied[id] === updated }))
        .sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? ''))
    },

    // Saves { name, base, steps, credits?, copied? } over had, the record it was changed from (null: a new one), and returns the new record.
    // Throws if another has taken had's place. If the browser won't store it, it's kept until the page closes, and
    // keeps(id) is false.
    save(id, { name, base, steps, summary, ...r }, had) {
      const at = stored(id)
      const mine = loose.get(id)
      const ousted = mine && !same(at, mine.over)
      if (ousted) loose.delete(id) // another tab's stands
      if (ousted || !same(mine?.record ?? at, had)) throw new Error('it was changed in another tab')
      const more = came(r)
      const format = Object.keys(more).length ? FORMAT : 1 // the release before this one can still read what it can keep whole
      const record = { format, id, name, base, steps, ...more, updated: new Date().toISOString(), rev: (had?.rev ?? 0) + 1, summary: summary ?? read(id)?.summary ?? null }
      const ok = tried((s) => { s.setItem(PREFIX + id, JSON.stringify(record)); return true }, false)
      if (ok) loose.delete(id)
      else loose.set(id, { record, over: at })
      return record
    },

    // What the list says of it, once the server has worked had out. It isn't a change.
    summarise(id, made, had) {
      const now = read(id)
      if (!now || !same(now, had)) return
      const record = { ...now, summary: summaryOf(made) }
      if (loose.has(id)) loose.get(id).record = record
      else tried((s) => s.setItem(PREFIX + id, JSON.stringify(record)))
    },

    // Whether it went. With had, only if it's still that one.
    remove(id, had) {
      const now = read(id)
      if (!now || now.unreadable || (had && !same(now, had))) return false
      const mine = loose.get(id)
      loose.delete(id)
      if (!mine || same(stored(id), mine.over)) tried((s) => s.removeItem(PREFIX + id)) // else another tab has changed it since
      return true
    },

    later: () => Boolean(copying().later),
    askLater: () => setCopying({ later: true }),
    offerAgain: () => { if (copying().later) setCopying({ later: false }) }, // there's a new one
    copied: ({ id, updated }) => setCopying({ copied: { ...copying().copied, [id]: updated } }),
  }
}

export const local = localCreatures()

// The editor's store for one of them, from its record. Each change is saved before the server has worked it out, so
// closing the page loses nothing.
// on.changed(): one was, and is saved. on.made(record): the server's answer to the latest. on.behind(why, status): it
// isn't answering. on.reopen(record, why): this store is over; go on from record, or null if it's gone. A store
// left with a change on its way tells the one that has opened it since.
export function localStore({ record, kept, replay, on, wait }) {
  const { id } = record
  let had = record
  let status
  kept.opened.set(id, on)
  return hostStore({
    value: record,
    replay: (r) => replay(r).then((made) => { status = undefined; return made }, (e) => { status = e.status; throw e }),
    wait,
    onChange(r) {
      if (r.failing) on.behind(r.failing, status)
      if (!r.pending) {
        kept.summarise(id, r, had)
        on.made(r)
      } else if (!alike(r, had)) { // else it's only told again that the server isn't answering
        had = kept.save(id, r, had)
        on.changed()
      }
    },
    onRefused(last, why) {
      const now = kept.opened.get(id)
      try {
        kept.save(id, last, had) // the server refused a change: what it took last is what's kept
      } catch {
        // It was changed since, in another tab or after they came back to it, so that one stands.
        if (now !== on) return
      }
      now.reopen(kept.read(id), why)
    },
  })
}

// A new one's id. summary: what the list says of it until the server has worked it out.
export function newLocal(kept, { name, base = null, steps = [], level = null, ...r }) {
  const id = ulid()
  kept.offerAgain()
  kept.save(id, { name, base, steps, ...came(r), summary: { level, traits: [], size: '', mixed: false } }, null)
  return id
}
