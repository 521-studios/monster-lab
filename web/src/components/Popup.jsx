import { useLayoutEffect, useRef } from 'react'

const phone = () => window.matchMedia('(max-width: 819px)').matches

// What was pressed to open el. Looked up each time: a change to the creature can replace it.
const anchor = (el) => el.closest('.lab').querySelector(':is(.Monster__edit, .Monster__alternateLink, .level-edit, .edition-switch, .borrow)[aria-expanded="true"]')

// The app's pane that el scrolls in, or undefined if the window scrolls. By its style alone, as how much is in it can
// depend on this. A box with only overflow-x would count too.
export const pane = (el) => {
  for (let p = el.closest('.lab').parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p
}

// Where the headers that stay on the screen end. In another app's row the editor's bar is
// one of them once it has scrolled up to the app's, and so is Monster Lab's notice to renew the sign-in. --top is from the top of what scrolls, inside its padding.
export const headers = (el) => {
  const buttons = el.closest('.lab').querySelector('.bar-buttons')
  const p = pane(el)
  const from = p ? p.getBoundingClientRect().top + parseFloat(getComputedStyle(p).paddingTop) : 0
  const top = from + (parseFloat(buttons ? getComputedStyle(buttons).top : getComputedStyle(el).getPropertyValue('--top')) || 0) // that app's --top can be a calc(), which only a real property gives in px
  const bar = (buttons ?? document.querySelector('.renew'))?.getBoundingClientRect()
  return bar ? Math.max(top, Math.min(bar.bottom, top + bar.height)) : top
}

// Closes the box el is in, as its × does.
export const dismiss = (el) => {
  const box = el.closest('dialog')
  box.popover ? box.hidePopover() : box.close()
}

// A box beside what opened it on the stat block, or a sheet on a phone. Closing it any
// way runs onFlush, to save what was typed, then onClose.
export default function Popup({ name, onFlush = () => {}, onClose, children }) {
  const root = useRef(null)
  const latest = useRef({})
  latest.current = { onFlush, onClose }

  // On a phone it is a modal sheet; on a desktop a popover beside its button.
  useLayoutEffect(() => {
    const el = root.current
    if (phone()) {
      el.showModal()
      const at = anchor(el)?.getBoundingClientRect()
      const bottom = el.getBoundingClientRect().top - 24
      const top = headers(el) + 24
      if (at && (at.bottom > bottom || at.top < top)) (pane(el) ?? window).scrollBy(0, at.top - (top + bottom) / 2)
    } else {
      el.popover = 'auto'
      el.showPopover()
    }
    const close = (e) => {
      if (e.type === 'toggle' && e.newState !== 'closed') return
      const a = document.activeElement
      if (a === document.body || el.contains(a)) anchor(el)?.focus()
      latest.current.onClose()
    }
    el.addEventListener('close', close)
    el.addEventListener('toggle', close)
    // It closes on a press outside, but says so only after the click: save before what was clicked runs.
    const flush = (e) => e.newState === 'closed' && latest.current.onFlush()
    el.addEventListener('beforetoggle', flush)
    const field = el.querySelector('input, select') || el.querySelector('button')
    field.focus({ preventScroll: true })
    field.select?.()
    return () => {
      el.removeEventListener('beforetoggle', flush)
      el.removeEventListener('close', close)
      el.removeEventListener('toggle', close)
      latest.current.onFlush()
    }
  }, [])

  // Beside its button, wherever that moves to.
  useLayoutEffect(() => {
    const place = () => {
      const el = root.current
      const at = anchor(el)?.getBoundingClientRect()
      if (!at || !el.popover) return
      const bar = headers(el) // a tall box covers its button before the title bar
      el.style.setProperty('--box-room', `${window.innerHeight - bar - 16}px`)
      const { width, height } = el.getBoundingClientRect()
      const below = at.bottom + 8
      el.style.left = `${Math.max(8, Math.min(at.left, document.documentElement.clientWidth - width - 8))}px`
      el.style.top = `${below + height <= window.innerHeight - 8 ? below : Math.max(bar + 8, Math.min(at.top, window.innerHeight) - height - 8)}px`
    }
    place() // before it's watched, as this can change its size
    const grown = new ResizeObserver(place) // as search results arrive
    grown.observe(root.current)
    window.addEventListener('scroll', place, true) // a pane's too
    window.addEventListener('resize', place)
    return () => {
      grown.disconnect()
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  })

  return (
    <dialog ref={root} className="number" aria-labelledby="number-name" onClick={(e) => e.target === root.current && dismiss(e.target)}>
      <div className="number-head">
        <h2 id="number-name">{name}</h2>
        <button type="button" aria-label="Close" onClick={(e) => dismiss(e.target)}>×</button>
      </div>
      <div className="number-body">{children}</div>
    </dialog>
  )
}
