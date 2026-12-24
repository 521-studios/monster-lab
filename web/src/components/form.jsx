// What the boxes that add things share.
import { useEffect, useState } from 'react'
import { pfsrd2 } from '../api/pfsrd2.js'
import { errorMessage } from '../api/errors.js'

export const tidy = (s) => s.trim().replace(/\s+/g, ' ')
export const Field = ({ label, hint, children }) => <label className="item-field"><span>{label}{hint ? <small className="mute"> {hint}</small> : null}</span>{children}</label>
export const Send = ({ children, disabled }) => <button type="submit" className="primary" disabled={disabled}>{children}</button>
export const form = (send) => ({ className: 'item-form', autoComplete: 'off', onSubmit: (e) => { e.preventDefault(); send() } })

// Searches the published rules as the GM types. what is a search in api/pfsrd2.js.
// { found: { q: what rows are for, rows }, error }.
export function useSearch(what, text, edition) {
  const [found, setFound] = useState({ q: '', rows: [] })
  const [error, setError] = useState(null)
  useEffect(() => {
    setError(null)
    if (!text) return
    let alive = true
    const timer = setTimeout(() => {
      pfsrd2[what](text, edition).then(
        (rows) => alive && setFound({ q: text, rows }),
        (e) => alive && setError(`Couldn't search the ${what}: ${errorMessage(e)}. You can still ${what === 'traits' ? 'type' : 'write'} your own.`),
      )
    }, 250)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [what, text, edition])
  return { found, error }
}
