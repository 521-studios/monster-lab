# Monster Lab

A standalone 521 Studios app for altering Pathfinder 2e catalog creatures or building new ones. The design is 521-architect's `docs/architecture/monster-lab.md`.

- `docs/design.html`: the design page
- `docs/sketch.html`: the working sketch, one self-contained page. `prototype/sketch_data.py` and `sketch_templates.py` fill in its data; `node prototype/check_sketch.js` checks its maths
- `docs/rules-sources.md`: where the creature-building rules live
- `prototype/`: Python scripts for calculating level from a stat block. Run them from that folder with `python3`; they need numpy, a `pfsrd2-data` clone in `~/521Studios`, and (for `abilities_db.py`) `~/.pfsrd2/enrichment.db`. `ability_worth.py` can read a snapshot of it instead: pass the path as an argument.

## App

- `service/`: Go API on Lambda, under `/api/ml/*`. `cd service && go test ./...`; `go run ./cmd/local` serves it on localhost:8094, checking sign-ins against a local auth-service.
- `web/`: placeholder page. The web app will use dev port 5175.
- `terraform/`: Lambda, table and web bucket. The address (`monsterlab.staging.521studios.com`) lives in infra-frontend, the deploy role in infra.
- Merging to `main` deploys staging. Production isn't set up yet.

Turn on the formatting hook with `git config core.hooksPath .githooks`.
