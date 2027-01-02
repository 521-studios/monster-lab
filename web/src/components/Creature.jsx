import { lab } from '../api/lab.js'
import { errorMessage } from '../api/errors.js'
import DeleteCreature from './DeleteCreature.jsx'
import Editor from './Editor.jsx'
import Paper from './Paper.jsx'
import Sharing from './Sharing.jsx'

// One of your creatures: the editor, and what only this site does with a creature. community: whether that's open to them.
export default function Creature({ id, community, titleActions, onChanged, onDeleted, onOpenShared }) {
  return (
    <Editor api={lab} {...{ id, titleActions, onChanged }}>
      {({ creature, block, settled, quietly, onError }) => (
        <>
          <Sharing creature={creature} community={community} onShare={(author) => quietly(() => lab.share(id, author))} onStop={() => quietly(() => lab.stopSharing(id))} onOpen={() => onOpenShared(id)} />
          <Paper block={settled && creature.replay === 'done' ? block : null} name={creature.name} licence={creature.json?.license} from={Boolean(creature.base)} changed={creature.steps.some((s) => s.on)} author={creature.share?.on ? creature.share.author_name : null} behind={creature.replay !== 'done'} />
          <DeleteCreature name={creature.name} onDelete={() => lab.remove(id).catch((e) => { if (e.status !== 404) throw e }).then(() => onDeleted(id), (e) => onError(`Couldn't delete it: ${errorMessage(e)}`))} />
        </>
      )}
    </Editor>
  )
}
