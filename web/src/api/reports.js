// report-service (/api/report/*), for the package that draws the Report a problem button: a
// signed-in fetch that answers the Response, whatever its status. No body hash: it isn't behind OAC.
import { config } from '../config.js'
import { buildHeaders } from './client.js'
import { getToken } from './token.js'

export async function callReports(path, init = {}) {
  const headers = { ...init.headers, ...buildHeaders(await getToken()) }
  return fetch(`${config.apiBase}/api/report${path}`, { ...init, headers })
}
