// When a creature was last changed: the time if that was today, or else the date too.
const when = (at) => new Date(at).toLocaleString(undefined, { ...(new Date(at).toDateString() === new Date().toDateString() ? {} : { dateStyle: 'medium' }), timeStyle: 'short' })

// The creatures you've made, as a list of links. Also the title bar's switcher.
// reports is how many an admin has to look at; at is the page that's open.
// Those with the same name and level also say when they were last changed, to tell them apart.
// inBrowser: how many this browser has that the account doesn't.
export default function CreatureList({ creatures, current, at, reports, inBrowser, onOpen, onNew, onReports, onCopy }) {
  const twin = (c) => creatures.some((x) => x.id !== c.id && x.name === c.name && x.level === c.level)
  return (
    <ul className="creature-list">
      {creatures.map((c) => (c.unreadable ? <li key={c.id} className="unreadable mute">A creature this version of Monster Lab can't open</li> :
        <li key={c.id}>
          <button type="button" aria-current={c.id === current ? 'page' : undefined} onClick={() => onOpen(c.id)}>
            <span className="check" aria-hidden="true">{c.id === current ? '✓' : ''}</span>
            <span>
              {c.name}
              {Number.isInteger(c.level) ? <small> · level {String(c.level).replace('-', '−')}</small> : null}
              {twin(c) ? <small> · changed {when(c.updated)}</small> : null}
              {c.share?.on ? <small> · {c.share.hidden ? 'hidden' : 'shared'}</small> : null}
            </span>
          </button>
        </li>
      ))}
      {onNew ? (
        <li className="divided">
          <button type="button" aria-current={at === 'new' ? 'page' : undefined} onClick={onNew}>
            <span className="check" aria-hidden="true">+</span>
            <span>New creature</span>
          </button>
        </li>
      ) : null}
      {inBrowser ? (
        <li>
          <button type="button" onClick={onCopy}>
            <span className="check" aria-hidden="true" />
            <span>{inBrowser} more in this browser · Copy</span>
          </button>
        </li>
      ) : null}
      {reports === undefined ? null : (
        <li>
          <button type="button" aria-current={at === 'reports' ? 'page' : undefined} onClick={onReports}>
            <span className="check" aria-hidden="true">{at === 'reports' ? '✓' : ''}</span>
            <span>Reports ({reports})</span>
          </button>
        </li>
      )}
    </ul>
  )
}
