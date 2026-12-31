// The creature library (/api/ml, service/internal/api/openapi.yaml). Every write
// returns the whole creature.
import { request } from './client.js'

const at = (id, step) => `/api/ml/creatures/${encodeURIComponent(id)}` + (step === undefined ? '' : `/steps/${encodeURIComponent(step)}`)

export const lab = {
  list: async () => (await request('GET', '/api/ml/creatures')).creatures,
  get: (id) => request('GET', at(id)),
  // copy_of: the browser's id for it, so that sending it twice makes one.
  create: (body, options) => request('POST', '/api/ml/creatures', { body, ...options }),
  rename: (id, name) => request('PATCH', at(id), { body: { name } }),
  // To its base's other edition, in one write: { base, name?, params?: new ones for some steps, by id }.
  switchEdition: (id, body) => request('PATCH', at(id), { body }),
  remove: (id) => request('DELETE', at(id)),
  addStep: (id, step) => request('POST', `${at(id)}/steps`, { body: step }),
  // Several steps as one change: { steps, index }, or { steps, replaces: a step's id } to put them where its change is.
  addGroup: (id, body) => request('POST', `${at(id)}/groups`, { body }),
  // Switching, moving or removing a step does it to its whole group.
  editStep: (id, step, edit) => request('PATCH', at(id, step), { body: edit }),
  removeStep: (id, step) => request('DELETE', at(id, step)),

  share: (id, author) => request('PUT', `${at(id)}/share`, { body: { author_name: author } }),
  stopSharing: (id) => request('DELETE', `${at(id)}/share`),
  // Without signing in too:
  // What a record { name, base, steps } comes to. Nothing is kept.
  replay: (record, options) => request('POST', '/api/ml/replay', { body: record, ...options, tokenProvider: () => null }), // whose it is isn't sent
  community: (q, limit) => request('GET', `/api/ml/search?${new URLSearchParams({ scope: 'community', q, limit })}`),
  shared: (id) => request('GET', `${at(id)}/shared`),
  report: (id, reason) => request('POST', `${at(id)}/reports`, { body: { reason } }),

  me: () => request('GET', '/api/ml/me'),
  // For an admin:
  reports: async () => (await request('GET', '/api/ml/reports')).creatures,
  dismiss: (id, report) => request('DELETE', `${at(id)}/reports/${encodeURIComponent(report)}`),
  hide: (id, hidden) => request('PUT', `${at(id)}/hidden`, { body: { hidden } }),
}
