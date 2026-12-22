# Where the PF2 creature-building rules live

Gathered 2026-12-22. Pointers only; the book markdown is private, so read it but don't publish it.

- `MD` = `~/pfsrd2-corpus-data/full/<CODE>/<CODE>.md` (line numbers may shift if a book is reconverted; page markers are `<!-- page pdf=N printed=P -->`)
- `AoN` = `~/MasterworkTools/pfsrd2/pfsrd2-web/2e.aonprd.com/Rules/Rules.aspx.ID_<n>.html`
- `data` = `pfsrd2-data`, checked in the `~/521Studios` clone on `main`

## Core process and by-level tables

| Source | MD | AoN |
|---|---|---|
| GM Core pp. 112–130 (remaster, use this one) | PZO12002, lines 5229–6260 | 2874 (whole chapter), 2875–2922 (sections) |
| Gamemastery Guide (legacy) | PZO2103, lines 2167–3154 | 995 (whole chapter), 996–1042 (sections) |

Tables, levels –1 to 24: attribute modifiers, Perception, skills, safe items, AC, saves, HP,
weakness/resistance, Strike attack, Strike damage, spell DC/attack, area damage.
Also base road maps (brute, sniper, spellcaster...), class road maps, trait abilities, NPCs and non-combat level.

Table check: AoN and MD were compared row by row (numeric-level rows only for Safe Items). Differences:
- PZO2103 Table 2–10 Strike Damage: levels 10–24 lost column separators in the MD. Filed as pfsrd2-kmzk.
- Attribute modifiers, Extreme, levels 22 and 23: use +12. corpus checked the GM Core PDF (printed p. 115); AoN's GM Core page and the GMG say +11. Book wins over AoN (Devon's rule, via corpus).

## Changing level

- Elite/weak: Monster Core pp. 6–7 (AoN 3262). Level ±1 only, shouldn't be applied more than once, poor fit for casters. `data`: `monster_templates/{bestiary,monster_core}`.
- Bigger changes: NPC Core p. 228 (AoN 3412). Look up the new level on the tables and add the difference between the two levels; add abilities, spells and items to suit; consider more extreme stats from 11th.
- Legacy version of the same advice: GMG p. 203 (AoN 1398).
- Setting a level: GM Core p. 114. Level is chosen first, from the party and similar creatures. No formula in these sections derives level from finished stats.

## Special creature types

| Topic | Where |
|---|---|
| Troops | Battlecry! pp. 170–171, PZO12008 line 9799, AoN 3427 |
| Mythic | War of Immortals pp. 169–170, PZO12006 line 8188; the four role templates are in `data` |
| Megafauna | Pathfinder #176 pp. 72–73, AoN 1677 |
| Organization theme templates | Character Guide pp. 116–117, AoN 797; `NPCThemeTemplates` in pfsrd2-web |
| Hazards | GM Core, PZO12002 line 5059 |

## Adjustments and "creating a X"

- Structured in `data/monster_templates` (55 files): elite, weak, undead (Book of the Dead), cryptids, Howl of the Wild, elements, mythic roles, NPC Core ancestries and roles.
- `data/monster_families`: 41 files matched a text search for "Creating X" (ghost, lich, vampire, graveknight...). Only ghost was opened. Some overlap a template above.
- In the books but with no matching file in `monster_templates`:
  - Secrets of Magic arcane/divine/occult/primal adjustments (PZO2108 line 11828)
  - Feybound fey adjustments (PZO12015 line 4461)
  - Dark Archive secret society member (PZO12012 line 4175)
- Hellbound (PZO12009 line 4052) has a family file, `monster_core_2/hellbound_creature.json`, not opened.
- No file by that name in `data`: Shadowbound (PZO13010 line 7744), Path Maiden (PZO14008 line 13338).

## Known gaps

- The sweep matched on headings, so guidance under an unusual heading could be missed. Pathfinder Society scenarios (PZOPFS*) were not swept.
- Rulebook-type products listed in the corpus manifest but not converted or owned: Legacy of the Forge (PZO12016), the "Monster and Hazard Creation" free supplement, and the PF1-to-PF2 Conversion Guide.
