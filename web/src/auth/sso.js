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

// Access tokens live 15 min. A stored token with more than this left was refreshed under 5 s ago:
// enough to absorb a duplicate trigger (tabs queued on the lock, load then focus), short enough
// that open the Lab, sign out in another app, come back still checks.
const FRESH_SECONDS = 15 * 60 - 5

// The one way this app refreshes (bd xhiy): a refresh_token grant inside a cross-tab lock.
// The refresh token is single use and every tab shares it, so two tabs refreshing at once
// would hand one of them invalid_grant and sign it out. Inside the lock the stored user is
// re-read: if another tab just refreshed, adopt its tokens (fresh) instead of refreshing again.
// invalid_grant means the SSO session ended (a sign-out in any 521 app): sign out here too.
// Any other error keeps the user and asks for a retry (a tab in view never fires a focus).
export function createSessionCheck({ getUser, refresh, removeUser, fresh, retry, lock, now = () => Date.now() }) {
  return () =>
    lock(async () => {
      const u = await getUser()
      if (!u?.refresh_token) return // none: signinSilent would try an iframe, which we don't serve
      if (u.expires_at - now() / 1000 > FRESH_SECONDS) return fresh(u)
      try {
        await refresh()
      } catch (e) {
        if (isSessionEnded(e)) await removeUser()
        else retry()
      }
    })
}
