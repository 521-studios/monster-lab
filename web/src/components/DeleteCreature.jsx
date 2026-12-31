import { useState } from 'react'
import { useBack } from '../focus.js'

export default function DeleteCreature({ name, also, onDelete }) {
  const [asking, setAsking] = useState(false)
  const back = useBack(asking)
  if (!asking) return <button type="button" ref={back} className="quiet" onClick={() => setAsking(true)}>Delete this creature</button>
  return (
    <div className="notice" role="group" aria-label="Delete this creature">
      <p>Delete {name}? {also ? `${also} ` : ''}This can't be undone.</p>
      <div className="row">
        <button type="button" className="danger" onClick={onDelete}>Delete it</button>
        <button type="button" autoFocus onClick={() => setAsking(false)}>Keep it</button>
      </div>
    </div>
  )
}
