// OIDC Authorization Code + PKCE against the configured authority (auth-service).
// Copied from party-treasure-web, without impersonation: the Lab has no banner yet.
//
// The provider issues RS256 JWT *access tokens* with aud = the client_id,
// verifiable via the provider's JWKS — that is the
// token the cluster APIs (the Monster Lab API) verify. So the bearer we send
// to the API is `user.access_token`, not the id_token. Access tokens expire in
// 15 min and refresh tokens are issued, so checkSession() keeps a working
// session across a long sitting.
import { User, UserManager, WebStorageStateStore } from 'oidc-client-ts'
import { takeTheme } from '@521studios/access'
import { config } from '../config.js'
import { localStorage, persists, sessionStorage } from './storage.js'
import { RENEWED_KEY, SSO_TRIED_KEY, createSessionCheck, isNoSession, landing, mayRenew, shouldTrySilent } from './sso.js'

if (!config.authority) {
  // Fail loud: a missing authority silently breaks login otherwise.
  throw new Error('VITE_OIDC_AUTHORITY is required (the OIDC issuer URL)')
}

// Derived from the current origin so the same build works on localhost, staging,
// and prod — each origin's /auth/callback is a registered redirect on the provider.
const redirectUri = `${window.location.origin}/auth/callback`

const userManager = new UserManager({
  authority: config.authority, // discovery at ${authority}/.well-known/openid-configuration
  client_id: config.clientId,
  redirect_uri: redirectUri,
  response_type: 'code', // PKCE is applied automatically for the code flow
  scope: 'openid',
  automaticSilentRenew: false, // checkSession() below refreshes, one tab at a time
  userStore: new WebStorageStateStore({ store: localStorage }),
  stateStore: new WebStorageStateStore({ store: localStorage }),
  post_logout_redirect_uri: `${window.location.origin}/`,
})

// Refreshes (bd xhiy): no automaticSilentRenew; every refresh is checkSession(), on load,
// when the tab comes back into view, and a minute before the token expires. A sign-out in
// another app then shows here at the next focus, not up to 15 min later.
const userKey = `oidc.user:${config.authority}:${config.clientId}`
// No Web Locks (very old browsers): run unlocked, as before.
const lock = (fn) => (navigator.locks ? navigator.locks.request('oidc-refresh', fn) : fn())
// The stored user, read without userManager.getUser(): that arms the library's expiry timer,
// which on an expired token fires in 1 s and shows signed out mid-refresh.
const readUser = () => {
  const s = localStorage.getItem(userKey)
  return s ? User.fromStorageString(s) : null
}
// Unsaved work, which a redirect would lose: App says what that is, and shows that the sign-in needs renewing.
let unsaved = () => false
let onWaiting = () => {}
let waiting = false
const wait = (on) => onWaiting((waiting = on))
export function onRenewal(isUnsaved, cb) {
  unsaved = isUnsaved
  onWaiting = cb
}
// Leaves for auth-service, which sends us back signed in, or with login_required if the session ended.
// The stored user stays until then: other tabs are still using it.
export function renewSignIn(u = readUser()) {
  sessionStorage.setItem(SSO_TRIED_KEY, '1')
  return userManager.signinRedirect({ prompt: 'none', state: { back: window.location.search, renewing: u?.profile.sub } })
}
async function renew(u) {
  if (!config.sso) return false
  if (unsaved()) wait(true)
  else if (!mayRenew({ storage: sessionStorage })) return false
  else await Promise.race([renewSignIn(u), new Promise((r) => setTimeout(r, 10_000))]) // it never settles if they press Stop, and we hold the lock
  return true
}

export const checkSession = createSessionCheck({
  // Not on the callback page: the code there is about to replace a user whose token is used up.
  getUser: async () => (window.location.pathname === '/auth/callback' ? null : readUser()),
  refresh: () => userManager.signinSilent().then(takeTheme), // the refresh_token grant: one POST, no iframe or redirect
  removeUser: () => userManager.removeUser(),
  renew,
  fresh: (u) => userManager.events.load(u), // another tab's tokens: move this tab's expiry timer to them
  retry: () => scheduleRetry(),
  lock,
})

let timer
function scheduleRefresh(u) {
  clearTimeout(timer)
  if (u?.expires_at) timer = setTimeout(checkSession, Math.max(0, u.expires_at * 1000 - Date.now() - 60_000))
}
// A refresh that failed but didn't end the session (offline, 5xx): retry, backing off
// 30 s, 1 min, 2 min … up to 5 min. A refresh that lands resets it.
let backoff = 30_000
function scheduleRetry() {
  console.warn(`token refresh failed; retrying in ${backoff / 1000} s`)
  clearTimeout(timer)
  timer = setTimeout(checkSession, backoff)
  backoff = Math.min(backoff * 2, 5 * 60_000)
}
userManager.events.addUserLoaded((u) => {
  backoff = 30_000
  wait(false)
  scheduleRefresh(u)
})
userManager.events.addUserUnloaded(() => {
  wait(false)
  clearTimeout(timer)
})
scheduleRefresh(readUser())
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkSession()
})
// Another tab refreshed or signed out: follow it.
window.addEventListener('storage', async (e) => {
  if (e.key !== userKey && e.key !== null) return // null: storage cleared
  const u = readUser()
  if (u) userManager.events.load(u)
  else userManager.removeUser()
})

export function onUserChange(cb) {
  // Keep the exact handler references so the returned cleanup actually
  // unsubscribes (oidc-client-ts removes listeners by identity).
  const onLoaded = (u) => cb(u)
  const onGone = () => cb(null)
  // Expired (e.g. a tab waking from sleep): refresh first; signed out only if that didn't land.
  const onExpired = async () => {
    await checkSession()
    const u = readUser()
    if (!waiting && (!u || u.expired)) cb(null)
  }
  userManager.events.addUserLoaded(onLoaded)
  userManager.events.addUserUnloaded(onGone)
  userManager.events.addAccessTokenExpired(onExpired)
  return () => {
    userManager.events.removeUserLoaded(onLoaded)
    userManager.events.removeUserUnloaded(onGone)
    userManager.events.removeAccessTokenExpired(onExpired)
  }
}

// The current query (e.g. ?c=) rides along as OIDC state, so a link
// opened signed-out lands on the same creature after sign-in. prompt: 'login' asks who, even if
// someone is signed in.
export async function login(prompt) {
  if (!persists()) throw new Error('this browser is set to store nothing for this site') // we'd come back with no way to finish
  return userManager.signinRedirect({ prompt, state: window.location.search })
}

// On load with no one signed in: a top-level prompt=none redirect, once per tab.
// With an auth-service session it comes back signed in; without one, with
// login_required, which the callback turns into the signed-out view (sso.md).
// Resolves false when it didn't redirect.
export async function trySilentLogin() {
  if (!shouldTrySilent({ enabled: config.sso && persists(), signedIn: Boolean(await getUser()), path: window.location.pathname, storage: sessionStorage })) return false
  sessionStorage.setItem(SSO_TRIED_KEY, '1')
  await userManager.signinRedirect({ prompt: 'none', state: window.location.search })
  return true
}

// Called on /auth/callback: exchanges the code (+ PKCE verifier) for tokens. Resolves to the
// query to go back to. A renewal that finds no session, or someone else's, signs out.
export async function completeLogin() {
  const answer = await userManager.signinRedirectCallback().catch((e) => e)
  const { state, profile } = answer
  if (state?.renewing) sessionStorage.setItem(RENEWED_KEY, String(Date.now())) // now, not on leaving: a renewal cut short may try again
  if (answer instanceof Error && !isNoSession(answer)) throw answer
  const { back, stays } = landing(state, profile?.sub)
  if (stays) takeTheme(answer)
  else await userManager.removeUser()
  return back
}

// Sign out. With SSO, of every 521 app in this browser (Devon's choice, sso.md):
// clear our tokens, then auth-service's end_session with our ID token as the hint,
// back to '/'. Without it, only this app.
export async function logout() {
  if (config.sso) {
    sessionStorage.setItem(SSO_TRIED_KEY, '1') // the session is gone: don't try on the way back
    sessionStorage.setItem(SIGNED_OUT_KEY, '1') // the view we land on says what that ended
    // client_id explicitly: the library drops it whenever it sends id_token_hint.
    return userManager.signoutRedirect({ client_id: config.clientId })
  }
  await userManager.removeUser()
  window.location.assign('/')
}

// Just back from a sign-out of every 521 app: true once, then cleared (a later visit is a cold one).
const SIGNED_OUT_KEY = 'ml.sso.signedOut'
export function takeSignedOut() {
  const was = sessionStorage.getItem(SIGNED_OUT_KEY) === '1'
  sessionStorage.removeItem(SIGNED_OUT_KEY)
  return was
}

export async function getUser() {
  const user = await userManager.getUser()
  return user && !user.expired ? user : null
}

export async function getAccessToken() {
  return (await getUser())?.access_token ?? null
}

// A new token in place of was, for @521studios/access. Fails if there's none to be had.
export async function renewedToken(was) {
  await checkSession()
  const token = await getAccessToken()
  if (!token || token === was) throw new Error("the sign-in wasn't renewed")
  return token
}

// sub's token, or none if they have signed out or someone else is signed in now.
export async function tokenOf(sub) {
  const user = await getUser()
  return user?.profile.sub === sub ? user.access_token : null
}

// Who the browser has as signed in, read at once.
export const signedInAs = () => readUser()?.profile.sub

// For the band's account menu: the token has no email claim.
export async function userinfoEmail(token) {
  const res = await fetch(await userManager.metadataService.getUserInfoEndpoint(), {
    headers: { Authorization: `Bearer ${token}` },
  })
  return res.ok ? (await res.json()).email : null
}
