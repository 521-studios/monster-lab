import test from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import ItemDialog from './components/ItemDialog.jsx'

const dialog = (what, item) => renderToStaticMarkup(<ItemDialog found={{ what, item, entry: item, name: item.name, target: '/x' }} creature={{ stat_block: {} }} steps={[]} />)

test("an immunity's dialog offers the rules of the condition or spell it links to, and of nothing else", () => {
  const immunity = (type) => dialog('immunity', { name: 'paralyzed', link: { 'game-obj': type, aonid: 85, name: 'paralyzed' } })
  assert.match(immunity('Conditions'), /See its rules/)
  assert.match(immunity('Spells'), /See its rules/)
  assert.doesNotMatch(immunity('Traits'), /See its rules/)
  assert.doesNotMatch(dialog('immunity', { name: 'custom' }), /See its rules/)
})
