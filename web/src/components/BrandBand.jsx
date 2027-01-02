import { ReportButton } from '@521studios/report-a-problem'
import '@521studios/report-a-problem/style.css'
import { callReports } from '../api/reports.js'
import Menu from './Menu.jsx'
import { config } from '../config.js'
import { accountLinks, appLinks } from '../links.js'

// data-report-hide keeps an email out of a report's picture: mark anything else that shows one.
// onSignIn: null until it's known that no one is signed in. can(app): whether they can see it. closed: whether this one isn't open to them.
export default function BrandBand({ signedIn, email, can, closed, onSignIn, onSignOut }) {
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
          {appLinks(config, can, !closed).map((a) => (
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
          {can('admin') ? (
            <li>
              <a href={`${config.authority}/admin`}>
                <span className="check" aria-hidden="true" />
                <span>Admin</span>
              </a>
            </li>
          ) : null}
        </ul>
      </Menu>
      {signedIn ? (
        <div className="band-right">
          {email ? <span className="email" data-report-hide>{email}</span> : null}
          {config.reports ? <ReportButton app="monster-lab" version={config.build} call={callReports} adminHref={config.ebURL && can('encounter-builder') && `${config.ebURL}/?view=reports`} /> : null}
          <Menu
            className="account"
            align="right"
            label={`Account menu${email ? ` (${email})` : ''}`}
            trigger={<span className="account-avatar" aria-hidden="true">{(email || '?')[0].toUpperCase()}</span>}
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
        </div>
      ) : onSignIn ? (
        <button type="button" className="sign-in" onClick={onSignIn}>Sign in</button>
      ) : null}
    </header>
  )
}
