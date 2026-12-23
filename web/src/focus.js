// For a button that goes when it's pressed: the page's title takes the focus, or it would
// fall to the top of the page.
export function focusTitle() {
  const title = document.querySelector('.title-bar h2')
  if (!title) return
  title.tabIndex = -1
  title.focus()
}
