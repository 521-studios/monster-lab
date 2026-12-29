// Whether a creature that an app keeps has a whole stat block, which the editor and POST /api/ml/replay need of
// one that isn't published. An app can import this alone, without the editor.
// service/internal/lab/custom.go has the same list: both pass service/internal/api/testdata/whole.json.
const NUMBERS = [
  { level: (b) => b.creature_type?.level },
  { AC: (b) => b.defense?.ac?.value },
  { HP: (b) => b.defense?.hitpoints?.[0]?.hp },
  { Perception: (b) => b.senses?.perception?.value },
  { all: 'saves', ...Object.fromEntries(['Fort', 'Ref', 'Will'].map((n) => [n, (b) => b.defense?.saves?.[n.toLowerCase()]?.value])) },
  { all: 'attribute modifiers', ...Object.fromEntries(['Str', 'Dex', 'Con', 'Int', 'Wis', 'Cha'].map((n) => [n, (b) => b.statistics?.[n.toLowerCase()]])) },
]

// The numbers it lacks, in words and in the order to show them: ['AC', 'saves']. [] if it's whole.
// 0 and less are numbers too. The route also needs a name, an edition and a schema_version, which an app fills in itself.
export const missingNumbers = (creature) =>
  NUMBERS.flatMap(({ all, ...group }) => {
    const names = Object.keys(group)
    const gone = names.filter((n) => !Number.isSafeInteger(group[n](creature?.stat_block ?? {})))
    return all && gone.length === names.length ? [all] : gone
  })
