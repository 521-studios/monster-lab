import { useEffect, useRef } from 'react'

// For a button that goes when it's pressed: the page's title takes the focus, or it would
// fall to the top of the page.
export function focusTitle() {
  const title = document.querySelector('.title-bar h2')
  if (!title) return
  title.tabIndex = -1
  title.focus()
}

// For the button that opened a question: it takes the focus again when the question goes.
export function useBack(asking) {
  const button = useRef(null)
  const was = useRef(false)
  useEffect(() => {
    if (was.current && !asking) button.current?.focus()
    was.current = asking
  }, [asking])
  return button
}
