// Single sign-on with auth-service (521-architect sso.md). Pure, so it's testable
// under node; src/auth/oidc.js does the redirects.

// This tab already tried a silent sign-in: don't again, or a signed-out user loops.
export const SSO_TRIED_KEY = 'ml.sso.tried'

// prompt=none answers these when there's no session to use (OIDC Core 3.1.2.6).
const NO_SESSION = new Set(['login_required', 'interaction_required', 'consent_required', 'account_selection_required'])

// Try a top-level prompt=none redirect on load: SSO is on for this build, no one is
// signed in here, we aren't mid-callback, and this tab hasn't tried yet.
export function shouldTrySilent({ enabled, signedIn, path, storage }) {
  return Boolean(enabled) && !signedIn && path !== '/auth/callback' && !storage.getItem(SSO_TRIED_KEY)
}

// A callback error that only means "no session": show the signed-out view, not an error.
export function isNoSession(err) {
  return NO_SESSION.has(err?.error)
}

// A refresh that failed because the SSO session ended (signed out from any app).
export function isSessionEnded(err) {
  return err?.error === 'invalid_grant'
}

// A page left while it refreshes loses the new refresh token, and the next one is refused as if
// the session had ended (bd 34y24). Only auth-service knows, so ask it once with a prompt=none
// redirect. Not within a minute of the last answer, or a page that is always refused loops.
export const RENEWED_KEY = 'ml.sso.renewed'
export function mayRenew({ storage, now = Date.now() }) {
  return Math.abs(now - Number(storage.getItem(RENEWED_KEY))) > 60_000
}

// Back from auth-service, now signed in as sub (undefined: no session). A sign-in's state is the
// query to go back to; a renewal's says whose it was too, and only they stay signed in.
export function landing(state, sub) {
  if (typeof state !== 'object' || !state) return { back: state || '', stays: true }
  return { back: state.back, stays: state.renewing === sub }
}

// Access tokens live 15 min. A stored token with more than this left was refreshed under 5 s ago:
// enough to absorb a duplicate trigger (tabs queued on the lock, load then focus), short enough
// that open the Lab, sign out in another app, come back still checks.
const FRESH_SECONDS = 15 * 60 - 5

// The one way this app refreshes (bd xhiy): a refresh_token grant inside a cross-tab lock.
// The refresh token is single use and every tab shares it, so two tabs refreshing at once
// would hand one of them invalid_grant and sign it out. Inside the lock the stored user is
// re-read: if another tab just refreshed, adopt its tokens (fresh) instead of refreshing again.
// invalid_grant means the SSO session ended (a sign-out in any 521 app) or our token was lost:
// renew(user) finds out which, and answers false if it can't. Then sign out here too.
// Any other error keeps the user and asks for a retry (a tab in view never fires a focus).
export function createSessionCheck({ getUser, refresh, removeUser, renew, fresh, retry, lock, now = () => Date.now() }) {
  return () =>
    lock(async () => {
      const u = await getUser()
      if (!u?.refresh_token) return // none: signinSilent would try an iframe, which we don't serve
      if (u.expires_at - now() / 1000 > FRESH_SECONDS) return fresh(u)
      try {
        await refresh()
      } catch (e) {
        if (!isSessionEnded(e)) return retry()
        const still = await getUser() // null: signed out here since, so don't sign back in
        if (still?.refresh_token !== u.refresh_token) return still && fresh(still) // signed in anew since
        if (!(await renew(still))) await removeUser()
      }
    })
}
