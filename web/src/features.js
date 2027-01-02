// The parts of Monster Lab that can be closed by themselves (521-architect admin-app.md §5). They're in the same list as the
// apps, as 'monster-lab/scratch'. The page leaves out what isn't in it, and the API refuses it.
// seen: what access.check() gave, or null. It lists no feature of an app that isn't open.
export const featuresOf = (seen) => {
  const can = (feature) => Boolean(seen?.can(`monster-lab/${feature}`))
  return { community: can('community'), scratch: can('scratch'), report: can('report') }
}
