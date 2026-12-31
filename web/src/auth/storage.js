// The browser's storage, or where it's blocked, one that lasts until the page closes: the Lab works without a sign-in.
import { InMemoryWebStorage } from 'oidc-client-ts'

const open = (name) => {
  try {
    return window[name]
  } catch {
    return new InMemoryWebStorage()
  }
}
// Whether what's stored is still there after a redirect.
export const persists = () => ![localStorage, sessionStorage].some((s) => s instanceof InMemoryWebStorage)
export const localStorage = open('localStorage')
export const sessionStorage = open('sessionStorage')
