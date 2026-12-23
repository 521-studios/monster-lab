// The creatures you've made, as a list of links. Also the title bar's switcher.
export default function CreatureList({ creatures, current, onOpen, onNew }) {
  return (
    <ul className="creature-list">
      {creatures.map((c) => (
        <li key={c.id}>
          <button type="button" aria-current={c.id === current ? 'page' : undefined} onClick={() => onOpen(c.id)}>
            <span className="check" aria-hidden="true">{c.id === current ? '✓' : ''}</span>
            <span>{c.name}</span>
          </button>
        </li>
      ))}
      <li className="divided">
        <button type="button" aria-current={current ? undefined : 'page'} onClick={onNew}>
          <span className="check" aria-hidden="true">+</span>
          <span>New creature</span>
        </button>
      </li>
    </ul>
  )
}
