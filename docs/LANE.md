# Monster Lab: what you need to know to work on it

Written and last corrected 2027-01-02, the day the standing lane closed. It's for someone who has never seen this repo. Checked against:

| Repo | Commit |
|---|---|
| monster-lab `main` (also what staging runs) | `6aec3506` |
| monster-lab in production | `7b098869` |
| 521-engine, as bundled here | `26d06111` |
| pfsrd2-data-api in production | `8169763e` |
| pfsrd2-display, as pinned in `web/package.json` | `27962e26` |

Tickets are beads (`bd show bd_521Studios-<id>`), in a private store. This repo is **public**, so logins for testing, check scripts and facts that don't belong here are on **bd_521Studios-zca2f.2**.

## 1. What this is, and what it isn't

Monster Lab alters a published Pathfinder 2e creature or builds one from scratch, on its own stat block. It has been open to everyone since 2027-01-02. It works without an account (creatures stay in the browser), with one (they're stored), and inside other apps as a React package.

**Ours:** the web app, the Go API under `/api/ml/*`, its table, the editor package `@521studios/monster-lab`.

**Not ours:** change these in their own repos.

| What | Where |
|---|---|
| The rules for changing a creature (levels, Strikes, AC, Recall Knowledge) | 521-engine. We carry a generated copy |
| Published entries, search, applying templates and runes | pfsrd2-data-api (`/api/pfsrd2/*`) |
| How a stat block looks | pfsrd2-display |
| The data itself (a wrong number, a missing option or credit) | PFSRD2-Parser and pfsrd2-data |
| Sign-in, which apps a person may use, the Licenses page | auth-service |
| The header, the "isn't open yet" page, the shared colors | access (`@521studios/access`) |
| The Report a problem button and where reports go | report-service |
| The site's address, CloudFront, the visitor's address header, the deploy role | infra-frontend and infra |

**Designs**, in 521-architect `docs/architecture/`: `monster-lab.md` (the model, steps, level, licenses, browser storage, copies), `monster-lab-abilities.md`, `lab-creatures-elsewhere.md`, `labs.md` and `monster-lab-in-eb.md` (the package in other apps), `admin-app.md` (closing apps and features), `light-dark.md`, `delete-my-data.md`, `entry-ids.md`. `monster-lab.md` still says "not built yet" about things that are built: see section 8.

## 2. Build, test, release, go back

Local setup is in the [README](../README.md). The [deploy workflow](../.github/workflows/deploy.yml) is the truth about releases.

- **Staging:** every merge to `main` deploys it, a change to the docs too. Its address is in the README.
- **Production:** started by hand, always from `main`'s head, and only after Devon's yes. The PM does it. https://monsterlab.521studios.com
  `gh workflow run deploy.yml --ref main -f environment=production`
- **Which version is live:** the page's script holds the commit.
  `h=https://monsterlab.521studios.com; curl -s $h$(curl -s $h/ | grep -o '/assets/index-[^"]*\.js') | grep -c <full commit>` answers 1 or more.
- **The guard:** the deploy refuses a plan that deletes or replaces anything, because the table holds people's creatures. Don't weaken it.

**Going back.** Nobody has had to yet, so neither way is tried.

1. Re-run the last good production run: `gh run rerun <run id>`. It builds that run's own commit. GitHub allows it for 30 days. `7b098869` is run 53267415194, and `c4a66ec6` before it is 53262456423.
2. Or revert on `main` with a PR and deploy. Slower, but it leaves `main` and production the same.

**A re-run works only back to #176 (`6f6f848c`).** #176 added an IAM policy. Going back to an older commit means deleting it, so the guard refuses, and neither service nor page changes. To undo #176 itself, put only the old `PFSRD2_API_URL` line back (it's in `0ad796dc`'s `terraform/main.tf`) and leave the policy. A full revert needs `confirm_destroy=true` and someone who has read the plan.

Going back is safe for stored creatures: results are worked out again when the service's version differs. In the browser, a record with `format: 2` (a copy with credits) can't be read by a release from before #152, which lists it and leaves it alone.

## 3. How it works, where the code doesn't make it plain

- **A creature is a base plus steps.** The finished block is only a cache. Steps name what they change by `lab_id`, never by position. Ids exist only during a replay; stored blocks and `/ref` have none.
- **Two engines must agree.** The page runs `web/src/engine.js`, the service runs `service/internal/engine/engine.js` inside Go (goja). Both are generated from one 521-engine commit. Template steps go to the rules API instead.
- **A step that can't apply is kept,** as `waiting` (its target isn't there) or `failed` (with a reason). A write is never refused for it. If the rules API is down, the change is saved and the creature is `pending`.
- **When a stored result is worked out again.** It holds a key (`version` in `replay.go`, the engine's checksum, base, steps) and the build of the rules data it was made from. If either differs when someone opens the creature, it's replayed. The rules API's *code* isn't part of that until #177 (bd_521Studios-588g0).
- **The service keeps results in memory too,** up to 200 states per running copy. A creature another app sends whole (`base.json`) is never kept.
- **Tokens travel in `X-Access-Token`,** because CloudFront replaces `Authorization`. Every POST, PUT and PATCH through CloudFront needs `x-amz-content-sha256`, the hex SHA-256 of the body, or it's refused with a 403 before our code runs.
- **Who may call what.** `/replay`, `/healthz` and the OpenAPI file are open to all. A shared creature can be read, copied and reported without signing in. `/search` and `/ref` also take Encounter Builder's and the Rules Reference's sign-ins, and Let's Roll's server. Everything else needs our own sign-in or a personal token.
- **Closed or open (#173).** Our page's tokens and personal tokens must name `monster-lab` in their `apps` claim, or the API answers 403 `{"error":"not_open","app":"monster-lab"}`. A page that was open when the app closed keeps showing the creature, with a notice and a button that copies text that wasn't saved.
- **Three parts can be closed by themselves** (`admin-app.md` §5), by rows in the same list as the app: `monster-lab/community`, `monster-lab/scratch` and `monster-lab/report`. The page (`web/src/features.js`) leaves out what isn't listed. The API answers 403 `not_open` with the `feature`, for the same tokens as above (`auth.CheckFeature`).

  | Row | The page leaves out | The API refuses |
  |---|---|---|
  | `community` | The community's creatures on the start page, and the offer to share | Sharing a creature that isn't shared now. Not the community's list (`/search?scope=community`), which anyone can read without a token |
  | `scratch` | Build from scratch and its road maps | Making a creature with no base, unless it's a copy (`copy_of`) |
  | `report` | Report a problem in the header, and "Sign in to report a problem" | Nothing: reports go to report-service |

  What was made before keeps working. A creature built from scratch can be opened, changed, copied and deleted. A shared one can be read, copied and reported, and its owner can change it, its credit, or stop sharing it.
  If the list can't be read, the page says it couldn't check whether Monster Lab is open, and someone who already had it open keeps what they had. To the API, a token without a list has an empty one.
- **The three rows are open to everyone, in both environments** (`/apps.json` at the sign-in address lists what is). A missing row is a closed one: add a new part's row at least 15 minutes before its release, so that tokens have it. Merging to `main` releases to staging. Going back is the other way round.
- **Device, Dark or Light (#183)** is chosen on the account page. A cookie carries it, read before anything is drawn (`themeHead` in `web/vite.config.js`). A change made in another browser arrives when the sign-in is renewed: 14 minutes after signing in while a page is open, and when a page loads or comes back into view. Give `takeTheme` only the user a sign-in or renewal just returned: a stored one can bring an old choice back.
- **Only creatures made signed out go in the browser,** one `localStorage` key each, opened at `?local=`. An account's creatures never do. The Lab never deletes or overwrites a record it can't read.
- **The PDF** is the browser's print window. The sheet is always in the page, out of sight (`Paper.jsx`), black on white whatever the theme, in **Roboto**. That font is the PDF's own by Devon's choice: the page itself uses the system font, so it loads Roboto before anyone prints.
- **Credits** are in `json.license`. The Lab adds each book as it's used, both licenses whole when they mix, a list of what is under which, and the sharer's line. `service/internal/replay/licences/*.json` are copies of two records from pfsrd2-data: copy them again if those change.

### The two kinds of report

| | Report a problem | Report this creature |
|---|---|---|
| For | A fault in the app | A shared creature that shouldn't be public |
| Who | Anyone signed in. Signed out, the footer says "Sign in to report a problem" | Anyone, signed in or not |
| Where | The header, from `@521studios/report-a-problem`. Off without `VITE_REPORTS=1` | The shared creature's page |
| Goes to | report-service, `/api/report/*` | Our own table, at most 20 for each creature |
| Read at | Encounter Builder, `?view=reports`, by an admin | Monster Lab, `?reports`, by an admin, who can hide the creature or dismiss the report |
| Notice | report-service's own | An alarm, at most once in 15 minutes, in both environments (`reported` in `terraform/main.tf`) |

The alarm reads the request log line, so **changing the order of the fields in `requestLogger` breaks it**. Put `data-report-hide` on anything that shows an email or the account picture, or it ends up in the screenshot.

### The visitor count

Each request's log line ends with `visitor_total=N`: that address's weighted requests in this minute, in this running copy (`visitors.go`; a replay weighs 3, anything else 1). The address itself is never logged. CloudFront sets `X-Viewer-Ip` and overwrites one the visitor sends. Separately, `/replay` has its own limit (`throttle.go`), answered with 429 and `Retry-After`.

Our server calls the rules API directly, signed (#176), not through our site, so the rules API doesn't count those calls as a visitor's. bd_521Studios-4hhyd was waiting for that.

## 4. What other apps depend on

- **Encounter Builder** installs the editor from a commit of this repo (now `63313f2d`). Its props are in `web/src/components/Lab.jsx` and `web/src/host.js`. Escape inside our boxes must not reach the host. Styles stay inside `.lab`.
- **Every app that shows Lab creatures** reads `GET /search` and `GET /creatures/{id}/ref`. What it places is a copy: later edits, a withdrawal or hiding never reach it. `json.lab_credits` has to be kept and sent back in `credits`, or the author's line is lost.
- **Let's Roll** reads through its own server, with a service token and `on_behalf_of`. It takes a Lab creature's name and Hit Points from `json`.
- **The Rules Reference** has our search and stat blocks. Its "edit" is a link to us. No other app writes here.
- **The API contract** is `service/internal/api/openapi.yaml`. Change it in the same PR as the route.

**Order when something new crosses apps:** our service and page first, then Encounter Builder's pin straight after, then data that uses it. The other way round, a step's new field is ignored with no error, or an option shows that nobody can use.

## 5. When something else is released

| What changed | What Monster Lab needs |
|---|---|
| A new rules index (data only) | No release. Each creature is worked out again at its next opening. Check one saved creature. |
| Data with a field the Lab doesn't know yet | The Lab first, in production, then the data. |
| The rules API's code, if results change | Until #177 is live: raise `version` in `service/internal/replay/replay.go` and release **after** the rules API. Otherwise old results stay, in memory and on saved creatures. With #177: nothing. |
| A new 521-engine version | A PR: `ENGINE_REF=<commit> scripts/bundle-engine.sh ../521-engine`, never by hand. It changes both copies, and stored results follow by the checksum. If the rules API runs the same rule, release both close together. Then Encounter Builder's pin. |
| pfsrd2-display | Move the pin in `web/package.json`. npm rewrites the address to `github:…`: put `git+https://github.com/…` back in both package files. CI has no ssh key. |
| Any Lab change to the editor | Give Encounter Builder the merged commit. |

## 6. Devon's decisions

The words in quotes are Devon's. Everything from the alpha may be revisited: "since this is alpha, we don't need to consider the decisions binding, also, make sure you talk to the design claude for visuals and layout" (2026-12-22).

**How editing works**
- "a user using this app should be able to go straight from a book and make the thing they want to make, not have to adapt to our weird data" (2026-12-27). Every option the book prints is offered and applies as printed. A change that drops, merges or alters one goes to Devon.
- The stat block is the editor: tap what you want to change (2026-12-25). Changes save as they happen; no Save button.
- "we need to let people break the rules. We need to *note* where they broke the rules" (2026-12-27). Mark, never block. Red marks a break from the rules; orange means something is still to do.
- "Sometimes paizo cuts material for space, we don't have to (and shouldn't); our goal is to be complete." Strip only what a rule or a template's text removes.
- The printed book wins over Archives of Nethys (2026-12-22).

**Levels**
- Templates change the level as they're applied. The encounter budget uses the level on the stat block. What the numbers "read as" is advice and never blocks (2026-12-22).
- Level amounts come from data, never picked by hand (2026-12-22).
- Later: character class levels on a creature, as one more kind of step (2026-12-22; bd_521Studios-h1hn.10).

**Abilities** (2026-12-24; accepted, not scheduled, not built: bd_521Studios-h1hn.45 and .46)
- A GM can rename and re-flavor a published ability, change its numbers, write new ones, and give a creature a condition as part of its design. Writing an ability and its save DC is already built; changing a published ability's words isn't.
- Each has a rating of its effect on level, in seven steps (five if the data can't tell seven apart), calibrated from published creatures. It feeds the advice only. The GM may overrule it, and the calibrated rating stays visible. Written abilities may be shared.

**Editions and licenses**
- A creature built from scratch is remastered under the ORC License or legacy under the OGL (2026-12-23). Legacy ones follow the Gamemastery Guide.
- Pickers open on the creature's edition and never refuse the other. A mix may be shared, with both notices (2026-12-30). The license conditions are on bd_521Studios-0zatt: read them before changing who can use or share what.
- Notices say what applies and nothing else (2027-01-01; bd_521Studios-9z7eo).
- Search has a Remastered/Legacy toggle, remastered by default, one result for both, and "we should use both names" (2026-12-31). "probably we can reuse the same search code everywhere, but with specific filters."

**Sharing, accounts, looks**
- Anyone may copy any shared creature; the author's credit stays, also after the author's account is deleted: "Keep it, say so" (2026-12-31). Nothing is copied or deleted without asking.
- "you should also be able to use monsterlab without a sign in storing the data in your browser"; "monsterlab should be able to export the monster as a pdf" (2026-12-31).
- Light and dark: "follow computer with a switch at the account level to make them all sticky as dark or light". Colors: "Yes, use these". Font: "Match them", and the PDF keeps its own (2027-01-02). Each app's new look goes to Devon before production.
- There is no download button yet, but **"Download your work" must exist before Monster Lab is ever closed to the public**: people's creatures may be only in their browser (bd_521Studios-fbjnx).

**Building**
- "I don't want infrastructure in js because it's a security dumpster fire" (2026-12-31). No Node on servers. The engine inside Go is fine. Ask before adding a dependency to the service.
- Before 1.0, saved data may change without a migration (2026-12-24). Say so in the PR.
- Every kind of game object gets a Lab (2026-12-25): build nothing creature-only without a reason.

**Opening**
- Devon decides when Monster Lab is announced (bd_521Studios-mlpvx).

## 7. Before you merge, before you release

Everything goes through a PR. The PM merges, and asks Devon for production.

**Before asking for a merge**

```bash
(cd service && test -z "$(gofmt -l .)" && go vet ./... && go test ./...)
(cd web && npm ci && npm run build && npm test)
node web/build-package.mjs                           # the package other apps install, into dist/
gh pr checks <PR>                                    # three checks
```

On the shared dev box, put a memory cap in front of each test run: `systemd-run --user --scope -q -p MemoryMax=2G -p MemorySwapMax=0 …` (3G for Go, with `GOFLAGS=-p=4 GOMAXPROCS=4`), one suite at a time. In a ticket worker's sandbox `systemd-run --user` doesn't work; use `nice -n 19`. Send output to a file and read the exit code. Don't pipe a test into `tail`, which hides a failure.

- **Code review** has converged, and every finding has an answer on the PR.
- **Anything people see** has 521-Design's pass at the PR's head. Another commit needs another look. Check 1440 and 390 wide (and 320 for long names), light and dark, keyboard focus, and touch targets of 44 px.
- **The engine or a pin changed?** Try a creature with Elite, a family, a level step and a Strike with runes, with reload.
- **Package styles changed?** Look at the package in a page that isn't ours.
- **Words:** say License, not licence, in what people read. File names and addresses may stay.
- **Public repo:** for a fault that still works in production, keep the request, the numbers and the reason out of the PR, the commits, the review and code comments. They go on the ticket. Tell the reviewer too, because findings are posted on the PR.
- **Logs never hold a creature's name or text,** nor an address.

**On staging, after the merge**

- The commit is live (section 2), no errors in the page's console.
- Signed out: search, the edition toggle, make a creature, Elite, print, reload, delete. Signed in: the same, plus share and open the shared page signed out. Delete what you made.
- The log has no new `ERROR` or `WARN`: `aws logs tail /aws/lambda/monster-lab-staging --since 30m`.

**Production**

- Before: staging passed at that commit, `git log <production>..main` holds nothing unexpected, the way back is named (section 2), and what it depends on is live there already.
- After: read only, signed out. The same pages without saving, the live commit, the log, and the count of refused sign-ins in auth-service against the hours before (`login_required`, `invalid_grant`).

## 8. Traps and known faults

- **A refresh token works once.** A page left while it renews loses the answer. The page then tries one silent sign-in a minute (#138). Don't simplify `web/src/auth/`.
- **`/replay` in scripts:** each step needs `v: 1`, `on: true` and an id that is a ULID. Test scripts share the limit with everyone at the same address.
- **After an esbuild or Vite update,** compare `dist/` from `node web/build-package.mjs` before and after too: esbuild rewrites the nested CSS that other apps load. esbuild is pinned twice, in `package.json` (what other apps build with) and in `web/package.json`.
- **Two entries can share a `game_id`** (a spell and a creature). Send `entry_id` too. It's tried first.
- **A creature with two suits of armor** and an earlier armor change switched off: bd_521Studios-qumq.
- **Long names on phones** pushed Redo off the screen once. Try one with any header change.
- **iPhone and Safari are untested** (bd_521Studios-gs5ea). Don't claim they work.
- **The stat block's text buttons break lines oddly** on phones (bd_521Studios-8pw8, p7q0), in pfsrd2-display.
- **Headless screenshots draw native controls wrongly.** Check computed styles. Close browser sessions after each check.
- **Stacked PRs:** point the upper one at `main` before the lower one merges.
- **Comments marked `ponytail:` or `shortcut:`** name a limit and when to lift it, for example lists read whole until there are thousands.
- **Old documents.** `docs/design.html`, `docs/sketch.html` and `prototype/` are from before the app was built. They explain the level formula, but not the app.
- **The architect's design is behind the code:** `monster-lab.md` says "proposed" at the top and "not built" about copies of shared creatures, sharing mixed ones, marks for uneven picks, notes on choices, deities and templates going under Elite. All of those are built.
