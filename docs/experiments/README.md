# Modelling experiments

Every 6 hours a run picks a real-world domain not modelled before, gathers public data from the
web, builds a metamodel and a model in Symlit, and writes down where Symlit gets in the way.
Over time the runs become a test bench for Symlit, built from real data.

- **[SHORTCOMINGS.md](SHORTCOMINGS.md)**: the running register. Read it before a run. Add new
  findings as new IDs, and add the run to **Seen in** for findings that recur.
- **runs/**: one folder per run with a README (domain, sources, results, findings), the
  generator script that writes the importable project file, and screenshots.

## How a run works

1. Pick a domain that differs from the earlier ones (see the table) and suits Symlit's
   strengths: structure, attributes, formulas, rules. Prefer domains that test something the
   earlier runs did not, such as behaviour and flows, variants, requirements, or many types.
2. Gather figures from public sources and note each one's source. Mark assumptions.
3. Write `build.py`, which writes a Symlit project file (metamodel + model, see
   `shared/project-file.ts`). Import it with `POST /api/projects/import` into a local Symlit
   (`SYMLIT_DATA_DIR=/tmp/x SYMLIT_SEED_DEMO=false npm run dev`).
4. Check it in the browser: diagram, table, rules panel, Validate. Read calculated values from
   the elements CSV export. Probe with deliberate faults.
5. Write the run README, update the register, and open a PR.

## Runs

| # | Date | Domain | Size | New findings |
|---|---|---|---|---|
| 1 | 2026-12-12 | [Offshore wind farm (Hornsea 2)](runs/2026-12-12-offshore-wind/README.md) | 15 types, 196 elements, 368 relationships | S-001 to S-012 |
| 2 | 2026-12-12 | [Hospital emergency department (Northgate ED, NHS figures)](runs/2026-12-12-emergency-department/README.md) | 2 metamodels, 22 types, 52 elements, 65 relationships, 3 diagrams | S-013 to S-022 |
