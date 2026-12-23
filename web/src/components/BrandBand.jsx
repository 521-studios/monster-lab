import Menu from './Menu.jsx'
import { config } from '../config.js'
import { accountLinks, appLinks } from '../links.js'

export default function BrandBand({ signedIn, email, onSignOut }) {
  const account = accountLinks(config, window.location.href)
  return (
    <header className="brand-band">
      <Menu
        heading="h1"
        className="apps"
        trigger={
          <>
            Monster Lab&nbsp;<span className="release-tag">(Alpha)</span>
          </>
        }
      >
        <ul>
          {appLinks(config).map((a) => (
            <li key={a.name}>
              <a href={a.href} aria-current={a.current ? 'page' : undefined}>
                <span className="check" aria-hidden="true">{a.current ? '✓' : ''}</span>
                <span>
                  {a.name}
                  {a.tag ? <span className="release-tag">&nbsp;{a.tag}</span> : null}
                </span>
              </a>
            </li>
          ))}
          <li className="divided">
            <a href={account[0].href}>
              <span className="check" aria-hidden="true" />
              <span>Your account</span>
            </a>
          </li>
        </ul>
      </Menu>
      {signedIn ? (
        <Menu
          className="account"
          align="right"
          label={`Account menu${email ? ` (${email})` : ''}`}
          trigger={
            <>
              {email ? <span className="email">{email}</span> : null}
              <span className="account-avatar" aria-hidden="true">{(email || '?')[0].toUpperCase()}</span>
            </>
          }
        >
          <ul>
            {account.map((a) => (
              <li key={a.name}>
                <a href={a.href}>{a.name}</a>
              </li>
            ))}
            <li className="divided">
              <button type="button" onClick={onSignOut}>
                <span>
                  Sign out
                  {config.sso ? <span className="note">of every 521 app in this browser</span> : null}
                </span>
              </button>
            </li>
          </ul>
        </Menu>
      ) : null}
    </header>
  )
}
