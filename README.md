# Monster Lab

**Start with [docs/LANE.md](docs/LANE.md):** how it works, what was decided, and what to check before a merge or a release.

A standalone 521 Studios app for altering Pathfinder 2e catalog creatures or building new ones. The design is 521-architect's `docs/architecture/monster-lab.md`.

- `docs/design.html`: the design page
- `docs/sketch.html`: the working sketch, one self-contained page. `prototype/sketch_data.py` and `sketch_templates.py` fill in its data; `node prototype/check_sketch.js` checks its maths
- `docs/rules-sources.md`: where the creature-building rules live
- `prototype/`: Python scripts for calculating level from a stat block. Run them from that folder with `python3`; they need numpy, a `pfsrd2-data` clone in `~/521Studios`, and (for `abilities_db.py`) `~/.pfsrd2/enrichment.db`. `ability_worth.py` can read a snapshot of it instead: pass the path as an argument.

## App

- `service/`: Go API on Lambda, under `/api/ml/*`. `cd service && go test ./...`; `go run ./cmd/local` serves it on localhost:8094, checking sign-ins against a local auth-service. It keeps creatures in DynamoDB Local, which loses them when it stops:

  ```bash
  docker run -d --rm -p 127.0.0.1:8000:8000 amazon/dynamodb-local
  AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local aws dynamodb create-table --endpoint-url http://localhost:8000 --region us-east-2 \
    --table-name monster-lab-local --billing-mode PAY_PER_REQUEST \
    --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S \
    --key-schema AttributeName=pk,KeyType=HASH AttributeName=sk,KeyType=RANGE
  ```
  It runs parts of [521-engine](https://github.com/521-studios/521-engine), a private repo, from a checked-in copy, and the web app runs the same code from `web/src/engine.js`: `scripts/bundle-engine.sh` updates both from a checkout next to this one. If a replay comes out differently with it, raise `version` in `internal/replay/replay.go`.
  `cmd/backfill` is a one-off: `entry_id` beside the `game_id`s in saved creatures (quck.6.4). It only reads unless it's given `-write`; its first comment says what must be true before that.
  `cmd/forget` lists everything kept of one person as JSON, and deletes it only when given `-delete` (oh8o9.3.7); its first comment says what must be true before that. A new kind of row that names a person must be found by `Store.Person`.
- `web/`: the web app (Vite, React). `cd web && npm ci && npm run dev` serves it on localhost:5175 against staging: staging sign-in, staging data. `npm test` runs its tests. Set `VITE_API_PROXY` to send `/api` somewhere else.
- `package.json`: what other 521 apps install, pinned by commit like pfsrd2-display. Installing it builds `dist/` (`web/build-package.mjs`). `web/` is still its own project.
  - `@521studios/monster-lab`: the editor, `<Lab value onChange onClose>…</Lab>`. What the app gets is in `web/src/host.js`. Its children go between the editor's bar and the stat block, and get the editor's styles for plain elements. It uses the app's own React and pfsrd2-display, and calls `/api/ml/replay` and `/api/pfsrd2/*` on the app's own address.
  - `start="template"` opens it on the search for a template, scrolled into view.
  - An app that made the creature some other way first can pass `was={json}`: the editor says which numbers differ.
  - An app that keeps the creature's equipment passes `gear={{ steps, onOpen }}`: its equip and unequip steps, which are drawn on the creature and never put in the record, and what opens its own list of items. See `web/src/components/Lab.jsx`.
  - `@521studios/monster-lab/style.css`: its styles, which only touch what's inside it. Import them after the app's own and pfsrd2-display's. To change its colours, set the variables at the top of `web/src/editor.css` on `.lab`; `--top` is the height of the app's sticky headers.
  - `value.base` can be a creature of the app's own, `{ json }`, if its stat block is whole. `missingNumbers(json)` from `@521studios/monster-lab/whole` names what it lacks (`['AC', 'saves']`, or `[]`), without loading the editor. The API refuses one that lacks any, or has no name, edition or schema_version. `ref` comes back as `{ json }`, with the templates in its name.
  - `@521studios/monster-lab/engine`: the engine by itself (`apply`, `tag`, `untagItems`, `diff`). It runs in plain Node.
- `terraform/`: Lambda, table and web bucket. The addresses (`monsterlab.staging.521studios.com` and `monsterlab.521studios.com`) live in infra-frontend, the deploy role in infra.
- Merging to `main` deploys staging. Production is started by hand, from the Deploy workflow with `environment: production`, and needs an approval on GitHub.

Turn on the formatting hook with `git config core.hooksPath .githooks`.
