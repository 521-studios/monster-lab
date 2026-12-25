import { useState } from 'react'
import { lab } from '../api/lab.js'
import { errorMessage } from '../api/errors.js'
import Editor from './Editor.jsx'
import Sharing from './Sharing.jsx'

const toSharing = () => {
  const heading = document.getElementById('sharing')
  heading.scrollIntoView({ block: 'center' })
  heading.focus({ preventScroll: true })
}

// One of your creatures: the editor, and what only this site does with a creature.
export default function Creature({ id, titleActions, onChanged, onDeleted, onOpenShared }) {
  return (
    <Editor api={lab} {...{ id, titleActions, onChanged, toSharing }}>
      {({ creature, edition, fix, quietly, onError }) => (
        <>
          <Sharing creature={creature} edition={edition} onFix={fix} onShare={(author) => quietly(() => lab.share(id, author))} onStop={() => quietly(() => lab.stopSharing(id))} onOpen={() => onOpenShared(id)} />
          <DeleteCreature name={creature.name} onDelete={() => lab.remove(id).catch((e) => { if (e.status !== 404) throw e }).then(() => onDeleted(id), (e) => onError(`Couldn't delete it: ${errorMessage(e)}`))} />
        </>
      )}
    </Editor>
  )
}

function DeleteCreature({ name, onDelete }) {
  const [asking, setAsking] = useState(false)
  if (!asking) return <button type="button" className="quiet" onClick={() => setAsking(true)}>Delete this creature</button>
  return (
    <div className="notice" role="group" aria-label="Delete this creature">
      <p>Delete {name}? This can't be undone.</p>
      <div className="row">
        <button type="button" className="danger" onClick={onDelete}>Delete it</button>
        <button type="button" autoFocus onClick={() => setAsking(false)}>Keep it</button>
      </div>
    </div>
  )
}
