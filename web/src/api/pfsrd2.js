// Public rules data (/api/pfsrd2).
import { listTemplates, parseMultipartResponse } from '@521studios/pfsrd2-display'
import { ApiError, bodyHash, buildHeaders, request } from './client.js'
import { config } from '../config.js'

const get = (path) => request('GET', `/api/pfsrd2${path}`)

export const pfsrd2 = {
  // A full entry. Ids can hold a colon, which the API only matches unencoded.
  entry: (gameId, version) =>
    get(`/entries/${encodeURIComponent(gameId).replace(/%3A/gi, ':')}/full${version ? `?version=${encodeURIComponent(version)}` : ''}`),

  templates: (edition) => listTemplates({ get, edition }),

  // Creatures to start from. NPC Core comes first: its people are made to be adapted.
  async startingPoints(q) {
    const find = async (params) => (await get(`/search?${new URLSearchParams({ ...(q ? { q } : {}), limit: '20', ...params })}`)).results || []
    const [core, npcs, monsters] = await Promise.all([
      find({ type: 'npcs', source: 'NPC Core', ...(q ? {} : { limit: '60' }) }),
      q ? find({ type: 'npcs' }) : [],
      q ? find({ type: 'monsters' }) : [],
    ])
    const seen = new Set(core.map((r) => r.game_id))
    return { core, rest: [...npcs, ...monsters].filter((r) => !seen.has(r.game_id)) }
  },

  // The creature with one template applied, and the patches that did it.
  async applyTemplate(creature, step) {
    const body = JSON.stringify({ creature, template_game_id: step.template_game_id, template_version: step.template_version, selections: step.selections })
    const headers = { ...buildHeaders(null, { json: true }), 'x-amz-content-sha256': await bodyHash(body) }
    const res = await fetch(`${config.apiBase}/api/pfsrd2/templates/apply`, { method: 'POST', headers, body })
    if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null))
    const out = await parseMultipartResponse(res)
    if (!out.creature) throw new Error('empty response from the template engine')
    return out
  },
}
