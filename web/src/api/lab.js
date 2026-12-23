// The creature library (/api/ml, service/internal/api/openapi.yaml). Every write
// returns the whole creature.
import { request } from './client.js'

const at = (id, step) => `/api/ml/creatures/${encodeURIComponent(id)}` + (step === undefined ? '' : `/steps/${encodeURIComponent(step)}`)

export const lab = {
  list: async () => (await request('GET', '/api/ml/creatures')).creatures,
  get: (id) => request('GET', at(id)),
  create: (body) => request('POST', '/api/ml/creatures', { body }),
  rename: (id, name) => request('PATCH', at(id), { body: { name } }),
  remove: (id) => request('DELETE', at(id)),
  addStep: (id, step) => request('POST', `${at(id)}/steps`, { body: step }),
  editStep: (id, step, edit) => request('PATCH', at(id, step), { body: edit }),
  removeStep: (id, step) => request('DELETE', at(id, step)),
}
