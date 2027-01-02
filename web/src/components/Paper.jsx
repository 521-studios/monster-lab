import { memo, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { CreatureStatBlock } from '@521studios/pfsrd2-display'
import Guard from './Guard.jsx'
import { Licence } from './UnderEach.jsx'

const WIDTH = '7.3in' // Letter's, inside the margins
const THIRD = 310 // px, a third of a page: what's taller may break

// The finished creature as it prints, and the button that opens the print window, where it can be
// saved as a PDF. The sheet is always on the page, out of sight, so the browser's own Print has it too.
// block: what the stat block shows, or null while licence may be of another change. behind: whether the server has yet to
// work out the last one, and again: what to do then. from: whether it started from a published creature. changed: whether a change is switched on.
export default function Paper({ block, name, licence, from, changed, author, behind, again }) {
  return (
    <div className="export">
      <button type="button" disabled={!block} aria-describedby="export-how" onClick={() => window.print()}>Export as PDF</button>
      <p id="export-how" className="mute">{behind ? `Your last change isn't finished. ${again ?? 'Reload the page'}, then export.` : 'Choose Save as PDF.'}</p>
      {block ? <Sheet {...{ block, name, licence, from, changed, author }} /> : null}
    </div>
  )
}

const Sheet = memo(function Sheet({ block, name, licence, from, changed, author }) {
  const page = useRef(null)
  // Only this sheet uses these fonts, and it's hidden until it prints, which is too late to fetch them.
  useEffect(() => {
    for (const font of ['400 1em Roboto', '700 1em Roboto', '700 1em "Roboto Condensed"']) document.fonts?.load(font, page.current.textContent).catch(() => {})
  }, [block, licence])
  useEffect(() => {
    let title = null
    const before = () => {
      title ??= document.title
      document.title = name // the file's name
      const { style } = page.current
      style.cssText = `display: block; position: absolute; width: ${WIDTH}` // it has no height until it's laid out
      page.current.querySelectorAll('.Monster__abilities > div, .Monster__offense > div, .Monster__sidebar').forEach((e) => e.classList.toggle('long', e.offsetHeight > THIRD))
      style.cssText = ''
    }
    const after = () => {
      if (title !== null) document.title = title
      title = null
    }
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => {
      after()
      window.removeEventListener('beforeprint', before)
      window.removeEventListener('afterprint', after)
    }
  }, [name])
  return createPortal(
    <div className="paper" data-pf-theme="light" aria-hidden="true" ref={page}>
      <Guard block={block} message="This stat block can't be drawn.">
        <CreatureStatBlock data={{ ...block, name, alternate_link: null }} openSections />
      </Guard>
      <p className="made">{name}, {!from ? 'built in' : changed ? 'changed in' : 'from'} Monster Lab{author ? ` by ${author}` : ''}</p>
      {licence ? <Guard block={licence} message="The license can't be drawn."><div className="terms"><Licence licence={licence} /></div></Guard> : null}
    </div>,
    document.body,
  )
})
