// The words in a change the API refused, for its person to copy: names, text and values, a line each.
const OURS = /^(id|kind|type|subtype|section|target|replaces|from|links|alt|html|version|schema_version|base|copy_of|copied|credits|edition)$|_type$|_id$|^aonid$|^game-/
export function wordsIn(body) {
  const found = []
  const walk = (v, key) => {
    if (typeof v === 'string' || (key === 'value' && typeof v === 'number')) found.push(String(v).trim())
    else if (Array.isArray(v)) v.forEach((x) => walk(x))
    else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => OURS.test(k) || walk(x, k))
  }
  walk(body)
  return [...new Set(found)].filter(Boolean)
}
