// Build-time config. Node-safe, so the API modules can be tested without Vite.
const env = import.meta.env ?? {}

export const config = {
  authority: env.VITE_OIDC_AUTHORITY,
  clientId: env.VITE_OIDC_CLIENT_ID,
  // The other 521 apps, for the app switcher. Unset (local dev): left out.
  letsRollURL: env.VITE_LETS_ROLL_URL,
  ebURL: env.VITE_EB_URL,
  ptURL: env.VITE_PT_URL,
  rulesURL: env.VITE_RULES_URL,
  apiBase: env.VITE_API_BASE || '', // same origin
  sso: env.VITE_OIDC_SSO === '1',
  reports: env.VITE_REPORTS === '1', // Report a problem: staging only until it's released everywhere (tpp4w)
  build: env.VITE_BUILD,
}
