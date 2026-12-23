// The brand band's menus (TEAM.md "Design: common patterns"): fixed lists from
// build config. Apps whose address this build doesn't know are left out.
export function appLinks(c) {
  return [
    { name: "Let's Roll", href: c.letsRollURL },
    { name: 'Encounter Builder', tag: '(Alpha)', href: c.ebURL },
    { name: 'Party Treasure', tag: '(Alpha)', href: c.ptURL },
    { name: 'Monster Lab', tag: '(Alpha)', href: '/', current: true },
    { name: 'Rules reference', tag: '(Beta)', href: c.rulesURL },
  ].filter((a) => a.href)
}

export function accountLinks({ authority, clientId }, returnTo) {
  const url = `${authority}/account?${new URLSearchParams({ client_id: clientId, return_to: returnTo })}`
  return [
    { name: 'Account settings', href: url },
    { name: 'Password and sign-in', href: `${url}#security` },
    { name: 'API tokens', href: `${url}#tokens` },
  ]
}
