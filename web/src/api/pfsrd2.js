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

  // The first traits that match q in one edition, each with the first line of its rules.
  async traits(q, edition) {
    const results = (await get(`/search?${new URLSearchParams({ type: 'traits', q, edition, limit: '40' })}`)).results || [] // null when nothing matches
    const starts = (r) => r.name.toLowerCase().startsWith(q.toLowerCase())
    const rows = [...results.filter(starts), ...results.filter((r) => !starts(r))].slice(0, 8)
    return Promise.all(rows.map(async ({ entry_id, game_id, aonid, name }) => {
      const { text = '' } = await this.entry({ entry_id, game_id }).catch(() => ({}))
      return { entry_id, game_id, aonid, name, edition, about: /^.*?[.!?](?=\s|$)/s.exec(text)?.[0] || text }
    }))
  },

  // The first spells that match q in one edition, nearest names first. Their traditions are
  // only in the full entries (bd 1qyn), so without one a spell has no note of them.
  async spells(q, edition) {
    const results = (await get(`/search?${new URLSearchParams({ type: 'spells', q, edition, limit: '100' })}`)).results || []
    const near = ({ name }) => { const at = name.toLowerCase().indexOf(q.toLowerCase()); return at < 0 ? 2 : at && 1 }
    const rows = results.sort((a, b) => near(a) - near(b) || a.name.length - b.name.length || a.name.localeCompare(b.name)).slice(0, 8)
    return Promise.all(rows.map(async ({ entry_id, game_id, aonid, name, level, attrs, current_schema_version: version }) => {
      const { spell } = await this.item({ entry_id, game_id, version }).catch(() => ({}))
      const traditions = (spell?.spell_access || []).filter((a) => a.access_type === 'tradition').map((a) => a.name)
      return { entry_id, game_id, aonid, name, level, cantrip: attrs?.spell_type === 'cantrip' || Boolean(attrs?.traits?.includes('Cantrip')), focus: attrs?.spell_type === 'focus', traditions }
    }))
  },

  // The first weapons that match q in one edition, nearest names first, each with its entry.
  async weapons(q, edition) {
    const results = (await get(`/search?${new URLSearchParams({ type: 'weapons', q, edition, limit: '100' })}`)).results || []
    const near = ({ name }) => { const at = name.toLowerCase().indexOf(q.toLowerCase()); return at < 0 ? 2 : at && 1 }
    const rows = results.sort((a, b) => near(a) - near(b) || a.name.length - b.name.length || a.name.localeCompare(b.name)).slice(0, 12)
    const all = await Promise.all(rows.map(async ({ entry_id, game_id, name, current_schema_version: version }) => ({ entry_id, game_id, name, version, item: await this.item({ entry_id, game_id, version }).catch((e) => ({ error: e })) })))
    const failed = all.filter(({ item }) => item.error)
    if (failed.length && failed.length === all.length) throw failed[0].item.error
    return all.filter(({ item }) => item.stat_block?.offense?.weapon_modes?.length).slice(0, 8) // not ammunition
  },

  // The first armor and shields that match q in one edition, nearest names first, each with
  // its entry; and the name of a weapon that starts with q, if nothing else does.
  async gear(q, edition) {
    const find = async (type, limit) => (await get(`/search?${new URLSearchParams({ type, q, edition, limit })}`)).results || []
    const [armor, shields, weapons] = await Promise.all([find('armor', '50'), find('shields', '50'), find('weapons', '100').catch(() => [])]) // the hint can be missed
    const at = ({ name }) => { const i = name.toLowerCase().indexOf(q.toLowerCase()); return i < 0 ? 2 : i && 1 }
    const near = (rows) => rows.sort((a, b) => at(a) - at(b) || a.name.length - b.name.length || a.name.localeCompare(b.name))
    const rows = near([...armor, ...shields]).slice(0, 8)
    const all = await Promise.all(rows.map(async ({ entry_id, game_id, name, current_schema_version: version }) => ({ entry_id, game_id, name, version, item: await this.item({ entry_id, game_id, version }).catch((e) => ({ error: e })) })))
    const failed = all.filter(({ item }) => item.error)
    if (failed.length && failed.length === all.length) throw failed[0].item.error
    const [weapon] = near(weapons)
    return { gear: all.filter(({ item }) => !item.error), weapon: weapon && at(weapon) === 0 && !(rows[0] && at(rows[0]) === 0) ? weapon.name : null }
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

  // The first creatures that match q in one edition, nearest names first.
  async creatures(q, edition) {
    const all = await Promise.all(['monsters', 'npcs'].map(async (type) => (await get(`/search?${new URLSearchParams({ type, q, edition, limit: '50' })}`)).results || []))
    const at = ({ name }) => { const i = name.toLowerCase().indexOf(q.toLowerCase()); return i < 0 ? 2 : i && 1 }
    return all.flat().sort((a, b) => at(a) - at(b) || a.name.length - b.name.length || a.name.localeCompare(b.name)).slice(0, 12)
      .map(({ entry_id, game_id, name, level, source, current_schema_version: version }) => ({ entry_id, game_id, name, level, source, version, edition }))
  },

  // Creatures to start from, and how many matched in all. NPC Core comes first: its people are made to be adapted.
  async startingPoints(q) {
    const find = async (params) => {
      const r = await get(`/search?${new URLSearchParams({ ...(q ? { q } : {}), limit: '100', ...params })}`)
      return { total: r.total, rows: r.results || [] }
    }
    const none = { total: 0, rows: [] }
    const [core, npcs, monsters] = await Promise.all([
      find({ type: 'npcs', source: 'NPC Core', limit: '500' }), // all of them: 265 in 0.3 s
      q ? find({ type: 'npcs' }) : none,
      q ? find({ type: 'monsters' }) : none,
    ])
    const seen = new Set(core.rows.map(idOf))
    return {
      core,
      // npcs counts the NPC Core matches too.
      rest: { total: npcs.total + monsters.total - core.total, rows: [...npcs.rows, ...monsters.rows].filter((r) => !seen.has(idOf(r))) },
    }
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
