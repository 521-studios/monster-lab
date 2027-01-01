// The brand band's menus (TEAM.md "Design: common patterns"): fixed lists from
// build config. Apps whose address this build doesn't know are left out, and those that the person can't see:
// can(name), from @521studios/access. While someone is kept out of this one, it's left out too.
export function appLinks(c, can, here = true) {
  return [
    { id: 'lets-roll', name: "Let's Roll", href: c.letsRollURL },
    { id: 'encounter-builder', name: 'Encounter Builder', tag: '(Alpha)', href: c.ebURL },
    { id: 'party-treasure', name: 'Party Treasure', tag: '(Alpha)', href: c.ptURL },
    { name: 'Monster Lab', tag: '(Alpha)', href: '/', current: true },
    { id: 'rules-reference', name: 'Rules reference', tag: '(Beta)', href: c.rulesURL },
  ].filter((a) => (a.current ? here : a.href && can(a.id)))
}

export function accountLinks({ authority, clientId }, returnTo) {
  const url = `${authority}/account?${new URLSearchParams({ client_id: clientId, return_to: returnTo })}`
  return [
    { name: 'Account settings', href: url },
    { name: 'Password and sign-in', href: `${url}#security` },
    { name: 'API tokens', href: `${url}#tokens` },
  ]
}
