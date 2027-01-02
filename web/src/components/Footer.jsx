// What's under the page: the links, then Paizo's notice. Each link that has an address follows the
// one before it with a "·" that screen readers skip, so a missing one leaves no loose separator.
// The two wrap together: a "·" never ends a line.
// `report`: signed out, the button that signs in to report a problem (the sign-in itself).
export default function Footer({ homeURL, authority, report }) {
  const links = [
    homeURL ? <a key="privacy" href={`${homeURL}/privacy`}>Privacy policy</a> : null,
    authority ? <a key="licenses" href={`${authority}/licenses`}>Licenses</a> : null, // the sign-in service's page
    report ? <button key="report" type="button" className="link" onClick={report}>Sign in to report a problem</button> : null,
  ].filter(Boolean)
  return (
    <footer className="foot">
      <div className="foot-links">
        {links.map((link, i) => (
          <span key={link.key} className="foot-link">
            {i ? <span aria-hidden="true">·</span> : null}
            {link}
          </span>
        ))}
      </div>
      <p className="foot-note">
        This website uses trademarks and/or copyrights owned by Paizo Inc., used under Paizo's Community Use Policy (<a href="https://paizo.com/licenses/communityuse">paizo.com/licenses/communityuse</a>). We are expressly prohibited from charging you to use or access this content. This website is not published, endorsed, or specifically approved by Paizo. For more information about Paizo Inc. and Paizo products, visit <a href="https://paizo.com">paizo.com</a>.
      </p>
    </footer>
  )
}
