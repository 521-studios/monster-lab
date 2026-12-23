// What a change of level does to the numbers. noTable is a level GM Core has no
// numbers for, when that stops them moving. reads is the level they suggest, if it
// needs saying.
export default function LevelMode({ mode, noTable, reads, onChoose }) {
  const shown = noTable === undefined ? mode : 'keep'
  const option = (value, label) => (
    <label>
      <input type="radio" name="level-mode" checked={shown === value} disabled={value === 'move' && noTable !== undefined} onChange={() => onChoose(value)} />
      {label}
    </label>
  )
  return (
    <fieldset className="level-mode">
      <legend>Its numbers</legend>
      {option('move', 'Move its numbers to match')}
      {option('keep', 'Keep its numbers as they are')}
      <p className="mute" role="status">
        {noTable !== undefined ? `No book table for level ${String(noTable).replace('-', '−')}; numbers kept` : shown === 'keep' && reads !== null ? `Its numbers read as level ${String(reads).replace('-', '−')}` : ''}
      </p>
    </fieldset>
  )
}
