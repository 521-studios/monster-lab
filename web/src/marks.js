import { diff } from './engine.js'

const isObject = (v) => v !== null && typeof v === 'object'

// What a replay's row ({ before, after }) changed, as patches for the display library to
// highlight on block. That is a later creature than after, so a list's items are found by
// lab_id: one removed or added meanwhile moves the rest. What was removed has no mark.
export function marksOn(block, { before, after }) {
  // Its place on block, or null if it's gone.
  const place = (path) => {
    let [then, now] = [after, block]
    let out = ''
    for (let k of path.slice(1).split('/')) {
      const id = Array.isArray(then) && then[k]?.lab_id
      then = then?.[k]
      if (id) k = Array.isArray(now) ? now.findIndex((x) => x?.lab_id === id) : -1
      now = now?.[k]
      if (now === undefined) return null
      out += `/${k}`
    }
    return out
  }
  const operations = diff(before, after)
    .filter((o) => o.op !== 'remove')
    // A new list is marked by its items, not as a whole: more may be added to it.
    .flatMap((o) => (Array.isArray(o.value) && o.value.some(isObject) ? o.value.map((value, i) => ({ op: 'add', path: `${o.path}/${i}`, value })) : [o]))
    .map((o) => ({ ...o, path: place(o.path) }))
    .filter((o) => o.path)
  return { applied_patches: [{ change_category: 'changes', operations }] }
}
