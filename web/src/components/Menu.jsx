import { useEffect, useRef, useState } from 'react'

// A dropdown for the brand band and title bar (okpe): the app switcher, the account
// menu and the campaign switcher. A button that opens a list of links or buttons;
// it closes on Escape (focus back on the button), a click outside, or a pick.
// Phones get full-width rows (styles.css .menu-list).
// heading (e.g. 'h1') wraps the button, so the app or campaign name stays a heading.
export default function Menu({ label, trigger, heading: Heading, className = '', align = 'left', children }) {
  const [open, setOpen] = useState(false)
  const root = useRef(null)
  const button = useRef(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e) => root.current && !root.current.contains(e.target) && setOpen(false)
    // Tabbing out closes it too, so two menus are never open at once.
    const onFocusOut = (e) => e.relatedTarget && root.current && !root.current.contains(e.relatedTarget) && setOpen(false)
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    const el = root.current
    document.addEventListener('pointerdown', onDown)
    el.addEventListener('keydown', onKey)
    el.addEventListener('focusout', onFocusOut)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      el.removeEventListener('keydown', onKey)
      el.removeEventListener('focusout', onFocusOut)
    }
  }, [open])
  const btn = (
    <button ref={button} type="button" className="menu-trigger" aria-label={label} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
      <span className="label">{trigger}</span>
      <span className="caret" aria-hidden="true">▼</span>
    </button>
  )
  return (
    <div className={`menu ${className}`} ref={root}>
      {Heading ? <Heading className="menu-heading">{btn}</Heading> : btn}
      {open ? (
        // A pick (any link or button inside) closes the menu; a button pick keeps focus on the trigger.
        <div
          className={`menu-list ${align}`}
          onClick={(e) => {
            const picked = e.target.closest('a, button')
            if (!picked) return
            setOpen(false)
            if (picked.tagName === 'BUTTON') button.current?.focus()
          }}
        >
          {children}
        </div>
      ) : null}
    </div>
  )
}
