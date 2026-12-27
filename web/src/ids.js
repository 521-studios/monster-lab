// Published entries, by their ids. An entry_id is permanent and one entry's own; a game_id
// can be shared by two of different types. What was saved before entry ids has only that.

// What to look an entry up by.
export const idOf = ({ entry_id, game_id }) => entry_id || game_id

// What a step or a creature keeps of a published entry, from a row or another such ref.
export const refOf = ({ entry_id, game_id, version, name }) => ({ ...(entry_id ? { entry_id } : {}), game_id, version, ...(name === undefined ? {} : { name }) })

// "Ghost family" or "Ghost template": both are applied as templates. A step keeps the type for this.
export const templateLabel = ({ name, type }) => `${name} ${type === 'monster_families' ? 'family' : 'template'}`

// Whether a step applies something published as it is: a template, or an option its creature prints.
export const published = (step) => ['template', 'option'].includes(step?.kind)

// Whether two name the same entry of one type.
export const sameEntry = (a, b) => (a.entry_id && b.entry_id ? a.entry_id === b.entry_id : a.game_id === b.game_id)
