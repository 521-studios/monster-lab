// Public rules data (/api/pfsrd2).
import { listTemplates, parseMultipartResponse } from '@521studios/pfsrd2-display'
import { ApiError, answered, bodyHash, buildHeaders, request } from './client.js'
import { config } from '../config.js'
import { idOf, refOf } from '../ids.js'

const get = (path) => request('GET', `/api/pfsrd2${path}`)

const items = new Map()
const templates = new Map()

export const pfsrd2 = {
  get, // for the stat block, which opens linked rules itself

  // A full entry, of a ref or a row: { entry_id, game_id, version }. One not found by its entry id is looked up by its game_id.
  async entry({ version, ...ids }) {
    // Ids can hold a colon, which the API only matches unencoded.
    const full = (id) => get(`/entries/${encodeURIComponent(id).replace(/%3A/gi, ':')}/full${version ? `?version=${encodeURIComponent(version)}` : ''}`)
    try {
      return await full(idOf(ids))
    } catch (e) {
      if (!ids.entry_id || e.status !== 404) throw e
      return full(ids.game_id)
    }
  },

  // Every spell with a trait, in one edition: about 50 at most.
  spellsWith: async (trait, edition) => (await get(`/search?${new URLSearchParams({ type: 'spells', traits: trait, edition, limit: '500' })}`)).results || [],

  // Every deity of one edition, about 450 at most.
  deities: async (edition) => (await get(`/search?${new URLSearchParams({ type: 'deities', edition, limit: '500' })}`)).results || [],

  // The rows of some types that match q by either edition's name, nearest first. Each is in the edition asked for if it's
  // in that one, or else in the only one it has. also: its name in the other edition, if that's another.
  async named(types, q, edition) {
    const find = async (e) => (await get(`/search?${new URLSearchParams([...types.map((t) => ['type', t]), ['q', q], ['edition', e], ['limit', '100']])}`)).results || [] // null when nothing matches
    const [own, theirs] = await Promise.all([edition, edition === 'legacy' ? 'remastered' : 'legacy'].map(find))
    const have = new Set(own.map(idOf))
    const pairs = (r) => (r.alternates ?? []).filter((a) => a.edition !== r.edition) // one can stand for several
    const led = theirs.flatMap((r) => {
      const leads = pairs(r)
      const more = leads.filter((a) => !have.has(idOf(a)))
      more.forEach((a) => have.add(idOf(a)))
      return leads.length ? more.map((a) => ({ ...a, alternates: [r], types })) : r
    })
    const at = (name) => { const i = name?.toLowerCase().indexOf(q.toLowerCase()) ?? -1; return i < 0 ? 2 : i && 1 }
    return [...own, ...led].map((r) => {
      const { name } = pairs(r).sort((a, b) => at(a.name) - at(b.name))[0] ?? r
      return { ...r, also: name === r.name ? undefined : name, near: Math.min(at(r.name), at(name)) }
    }).sort((a, b) => a.near - b.near || (a.edition !== edition) - (b.edition !== edition) || a.name.length - b.name.length || a.name.localeCompare(b.name))
  },

  // All of a row: one found by its other name has only its ids and names. If that's another kind of thing, as the ritual
  // that replaced the spell Glyph of Warding is, the one found stays.
  async whole(row) {
    if (row.current_schema_version) return row
    const { entry } = await get(`/entries/${encodeURIComponent(row.entry_id)}`)
    return row.types.includes(entry.type) ? { ...entry, also: row.also } : row.alternates[0]
  },

  // The first of those rows, each as what(row) and its item make it. One that can't be loaded is left out, unless none can.
  async rows(all, what) {
    const got = await Promise.all(all.map(async (r) => {
      const row = await this.whole(r)
      const { entry_id, game_id, name, also, edition, current_schema_version: version } = row
      return { entry_id, game_id, name, also, edition, version, ...(await what(row, { entry_id, game_id, version })) }
    }).map((p) => p.catch((error) => ({ error }))))
    const good = got.filter((r) => !r.error)
    if (got.length && !good.length) throw got[0].error
    return good
  },

  // The first traits that match q, each with the first line of its rules.
  async traits(q, edition) {
    return this.rows((await this.named(['traits'], q, edition)).slice(0, 8), async ({ aonid }, ref) => {
      const { text = '' } = await this.item(ref).catch(() => ({}))
      return { aonid, about: /^.*?[.!?](?=\s|$)/s.exec(text)?.[0] || text }
    })
  },

  // The first spells that match q. Their traditions are only in the full entries (bd 1qyn), so without one a spell has
  // no note of them.
  async spells(q, edition) {
    return this.rows((await this.named(['spells'], q, edition)).slice(0, 8), async ({ aonid, level, attrs }, ref) => {
      const { spell } = await this.item(ref).catch(() => ({}))
      const traditions = (spell?.spell_access || []).filter((a) => a.access_type === 'tradition').map((a) => a.name)
      return { aonid, level, cantrip: attrs?.spell_type === 'cantrip' || Boolean(attrs?.traits?.includes('Cantrip')), focus: attrs?.spell_type === 'focus', traditions }
    })
  },

  // The first weapons that match q, each with its entry.
  async weapons(q, edition) {
    const all = await this.rows((await this.named(['weapons'], q, edition)).slice(0, 12), async (_, ref) => ({ item: await this.item(ref) }))
    return all.filter(({ item }) => item.stat_block?.offense?.weapon_modes?.length).slice(0, 8) // not ammunition
  },

  // The first armor and shields that match q, each with its entry; and the name of a weapon that starts with q, if
  // nothing else does.
  async gear(q, edition) {
    const [rows, weapons] = await Promise.all([this.named(['armor', 'shields'], q, edition), this.named(['weapons'], q, edition).catch(() => [])]) // the hint can be missed
    const [weapon] = weapons
    return { gear: await this.rows(rows.slice(0, 8), async (_, ref) => ({ item: await this.item(ref) })), weapon: weapon?.near === 0 && rows[0]?.near !== 0 ? weapon.name : null }
  },

  // The published entry that a stat block's link means, as a row with its item, or null.
  async linked({ 'game-obj': type, aonid }) {
    const { entry } = await get(`/entries/by-aonid/${encodeURIComponent(type)}/${aonid}`).catch((e) => { if (e.status === 404) return {}; throw e })
    if (!entry) return null
    const { entry_id, game_id, name, current_schema_version: version } = entry
    return { entry_id, game_id, name, version, item: await this.item({ entry_id, game_id, version }) }
  },

  // The same creature in the other edition, as a row with its item, or null. A few links go one way only, but the
  // search knows both.
  async otherEdition({ alternate_link: link, name, edition, 'entry-id': own }) {
    if (link?.aonid != null) return this.linked(link)
    const { results } = await get(`/search?${new URLSearchParams([['type', 'monsters'], ['type', 'npcs'], ['q', name], ['edition', edition], ['limit', '100']])}`)
    const [other] = results?.find((r) => r.entry_id === own)?.alternates ?? []
    if (!other) return null
    const { entry_id, game_id, name: there, current_schema_version: version } = (await get(`/entries/${encodeURIComponent(other.entry_id)}`)).entry
    return { entry_id, game_id, name: there, version, item: await this.item({ entry_id, game_id, version }) }
  },

  // A published item's entry, kept: the creature is worked out again at every change.
  item(ref) {
    const key = `${ref.entry_id}@${ref.game_id}@${ref.version}` // either id can have found it
    if (!items.has(key)) items.set(key, this.entry(refOf(ref)).catch((e) => { items.delete(key); throw e }))
    return items.get(key)
  },

  // The runes and materials that can go on the weapon a gear line is, or null if it isn't published. The line's own
  // entry_id goes before its link, which can name the other edition's weapon.
  async runes(link, entry_id) {
    const { entry } = entry_id ? { entry: { entry_id } } : await get(`/entries/by-aonid/${encodeURIComponent(link['game-obj'])}/${link.aonid}`).catch((e) => { if (e.status === 404) return {}; throw e })
    if (!entry) return null
    const { runes, materials } = await get(`/entries/${idOf(entry)}/eligible`)
    const byName = (all) => [...(all || [])].sort((a, b) => a.name.localeCompare(b.name))
    return { fundamental: runes?.fundamental || [], property: byName(runes?.property), material: byName(materials) }
  },

  // What an equip step names for the runes and material that ../fittings.js's fittingsOf gives.
  async fit({ runes, material }) {
    const named = async ({ row, ...more }) => {
      const { entry_id, game_id, current_schema_version: version } = (await get(`/entries/${encodeURIComponent(idOf(row))}`)).entry
      return { entry_id, game_id, version, ...more }
    }
    return { runes: await Promise.all(runes.map(named)), material: material && await named(material) }
  },

  // A published item's entry with a step's runes and then its material on it, as the Lab's service does it.
  async fitted({ runes = [], material, ...ref }) {
    let item = await this.item(ref)
    let key = `${idOf(ref)}@${ref.version}`
    for (const { grade, choices, ...on } of [...runes, ...(material ? [material] : [])]) {
      const query = new URLSearchParams({ ...(grade === undefined ? {} : { grade }), ...(choices ? { choices: JSON.stringify(choices) } : {}) })
      key += `/${idOf(on)}?${query}`
      const before = item
      if (!items.has(key)) items.set(key, request('POST', `/api/pfsrd2/entries/${encodeURIComponent(idOf(ref))}/apply/${encodeURIComponent(idOf(on))}?${query}`, { body: before, tokenProvider: () => null }).then((r) => r.item).catch((e) => { items.delete(key); throw e }))
      item = await items.get(key)
    }
    return item
  },

  // An item's row in the edition, or the row itself if it has none: stat blocks often link to the older one.
  async counterpart(row, edition) {
    const { edition: own, alternate_link: link } = row.item
    return (own !== edition && link && await this.linked(link)) || row
  },

  // A rune's or material's row as the edition has it, or the row itself if that has none: runes() gives the weapon's
  // edition, and some weapons are only in the other one.
  async inEdition(row, edition) {
    const { edition: own, alternate_link: link } = await this.item(row)
    const other = own !== edition && link ? await this.linked(link) : null
    if (!other) return row
    const grades = (other.item.stat_block?.variants || []).map(({ level }) => ({ level }))
    return { ...row, entry_id: other.entry_id, game_id: other.game_id, grades }
  },

  // The ability of one name that the rules give many monsters, such as Grab, as a row with its item, or null.
  async ability(name, edition) {
    const results = (await get(`/search?${new URLSearchParams({ type: 'monster_abilities', q: name, edition, limit: '40' })}`)).results || []
    const row = results.find((r) => r.name === name)
    if (!row) return null
    const { entry_id, game_id, current_schema_version: version } = row
    return { entry_id, game_id, name, version, item: await this.item({ entry_id, game_id, version }) }
  },

  // Every template for an edition, read afresh, so that new ones show.
  async templates(edition) {
    const all = await listTemplates({ get, edition, pageSize: 500 })
    templates.set(edition, all)
    return all
  },

  // The template of one name, such as Elite, from the list as last read: it's looked up at each press.
  template: async (name, edition) => (templates.get(edition) ?? await pfsrd2.templates(edition)).find((t) => t.name === name && t.edition === edition),

  // The first creatures that match q.
  async creatures(q, edition) {
    return this.rows((await this.named(['monsters', 'npcs'], q, edition)).slice(0, 12), ({ level, source }) => ({ level, source }))
  },

  // Creatures to start from, and how many matched in all. NPC Core comes first: its people are made to be adapted.
  // One printed in both editions is one row, found by either name, with the other edition's in alternates.
  async startingPoints(q) {
    const types = [['type', 'monsters'], ['type', 'npcs']] // always both: a few NPC Core rows, and some other editions of them, are monsters
    const find = async (params, offset = 0) => {
      const { total, results } = await get(`/search?${new URLSearchParams([...params, ...(q ? [['q', q]] : []), ['pairs', 'true'], ['limit', '100'], ['offset', offset]])}`)
      // Only the GM's own filters say which edition fits, and there are none here.
      return { total, rows: (results || []).map(({ fits, ...r }) => ({ ...r, alternates: (r.alternates || []).map(({ fits: _, ...a }) => a) })) }
    }
    const people = async () => { // all of them: 270, at 100 a page
      const params = [...types, ['source', 'NPC Core']]
      const first = await find(params)
      const more = await Promise.all(Array.from({ length: Math.max(0, Math.ceil(first.total / 100) - 1) }, (_, i) => find(params, 100 * (i + 1))))
      return { total: first.total, rows: [first, ...more].flatMap((f) => f.rows) }
    }
    const [core, all] = await Promise.all([people(), q ? find(types) : null])
    const seen = new Set(core.rows.map(idOf))
    return { core, rest: all ? { total: all.total - core.total, rows: all.rows.filter((r) => !seen.has(idOf(r))) } : { total: 0, rows: [] } }
  },

  // The creature with one template applied, and the patches that did it. An option the creature prints
  // comes with its template and selections, as ../engine.js's option gives them.
  async applyTemplate(creature, { params, template, selections = params.selections }) {
    const { entry_id, game_id, version } = params
    const body = JSON.stringify(template ? { creature, template, selections } : { creature, template_entry_id: entry_id, template_game_id: game_id, template_version: version, selections })
    const headers = { ...buildHeaders(null, { json: true }), 'x-amz-content-sha256': await bodyHash(body) }
    const res = await answered(fetch(`${config.apiBase}/api/pfsrd2/templates/apply`, { method: 'POST', headers, body }))
    if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null))
    const out = await parseMultipartResponse(res)
    if (!out.creature) throw new Error('empty response from the template engine')
    return out
  },
}
