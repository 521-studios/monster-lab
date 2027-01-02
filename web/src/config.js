// Build-time config. Node-safe, so the API modules can be tested without Vite.
const env = import.meta.env ?? {}

export const config = {
  authority: env.VITE_OIDC_AUTHORITY,
  clientId: env.VITE_OIDC_CLIENT_ID,
  ebURL: env.VITE_EB_URL, // an admin reads the problem reports there
  homeURL: env.VITE_HOME_URL, // 521studios.com, for the privacy policy
  apiBase: env.VITE_API_BASE || '', // same origin
  sso: env.VITE_OIDC_SSO === '1',
  reports: env.VITE_REPORTS === '1', // Report a problem (tpp4w)
  build: env.VITE_BUILD,
}
