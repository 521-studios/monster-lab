// The creatures you've made, as a list of links. Also the title bar's switcher.
// reports is how many an admin has to look at; at is the page that's open.
export default function CreatureList({ creatures, current, at, reports, onOpen, onNew, onReports }) {
  return (
    <ul className="creature-list">
      {creatures.map((c) => (
        <li key={c.id}>
          <button type="button" aria-current={c.id === current ? 'page' : undefined} onClick={() => onOpen(c.id)}>
            <span className="check" aria-hidden="true">{c.id === current ? '✓' : ''}</span>
            <span>
              {c.name}
              {Number.isInteger(c.level) ? <small> · level {String(c.level).replace('-', '−')}</small> : null}
              {c.share?.on ? <small> · {c.share.hidden ? 'hidden' : 'shared'}</small> : null}
            </span>
          </button>
        </li>
      ))}
      <li className="divided">
        <button type="button" aria-current={at === 'new' ? 'page' : undefined} onClick={onNew}>
          <span className="check" aria-hidden="true">+</span>
          <span>New creature</span>
        </button>
      </li>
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
