const minus = (n) => String(n).replace('-', '−')

// What a change of level does to the numbers. noTable is a level GM Core has no
// numbers for, when that stops them moving; a Move saved before then isn't applied.
// reads is the level they suggest, if it needs saying.
export default function LevelMode({ mode, noTable, reads, onChoose }) {
  const none = noTable !== undefined
  const option = (value, label) => (
    <label>
      <input type="radio" name="level-mode" checked={mode === value} disabled={value === 'move' && none} aria-describedby={value === 'move' && none ? 'no-table' : undefined} onChange={() => onChoose(value)} />
      {label}
    </label>
  )
  return (
    <fieldset className="level-mode">
      <legend>Its numbers</legend>
      {option('move', 'Move its numbers to match')}
      <p id="no-table" className="mute" role="status">
        {none ? `No book table for level ${minus(noTable)}; ${mode === 'move' ? 'keep the numbers to change the level' : 'numbers kept'}` : ''}
      </p>
      {option('keep', 'Keep its numbers as they are')}
      <p className="mute" role="status">
        {mode === 'keep' && !none && reads !== null ? `Its numbers read as level ${minus(reads)}` : ''}
      </p>
    </fieldset>
  )
}
