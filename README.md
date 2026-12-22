# Monster Lab

A standalone 521 Studios app for altering Pathfinder 2e catalog creatures or building new ones. Design stage: there is no app code yet.

- `docs/design.html`: the design page
- `docs/rules-sources.md`: where the creature-building rules live
- `prototype/`: Python scripts for calculating level from a stat block. Run them from that folder with `python3`; they need numpy, a `pfsrd2-data` clone in `~/521Studios`, and (for `abilities_db.py`) `~/.pfsrd2/enrichment.db`. `ability_worth.py` can read a snapshot of it instead: pass the path as an argument.
