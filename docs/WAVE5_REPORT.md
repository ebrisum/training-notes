# Wave 5 software evidence

The Library now opens a recipe workflow for a local JSON file or a pasted draft. A user can review its exact definitions, module bindings, layout, rule templates and parameter slots before making any change. An installed recipe is an immutable version with its own metric namespace. Its dashboard reuses the same renderer and evaluator as the personal dashboard and runs against current on-device records. Each version has independent inactive-by-default rule templates. Selecting a prior recipe version switches the Library's installed-dashboard shortcut and preserves every installation.

## Implementation decisions

- The validator accepts one bounded UTF-8 JSON package. It rejects duplicate keys, unknown fields, executable operations, unavailable capabilities, missing or unreachable pinned dependencies, incompatible units/grains, cycles and invalid widget placements. Current native definitions may be referenced only as exact copies of their registered versions.
- The export projects selected declarative configuration. Generic labels are the default. The review shows thresholds, template classifications, bounds, names and the layout before the native share sheet opens on a JSON file in the app cache. The user can explicitly include an unscheduled cycling template. Personal records, workout dates and executions, parameter values, notes, GPX, event or proposal history and input revisions are excluded.
- The package store writes a complete reviewed revision with a canonical SHA-256 digest, an operation ID and optional slot mappings. Exact retries replay, a changed payload or mapping under an existing version conflicts, and stale preview revisions are rejected. A signed identity or trust claim is outside the meaning of the digest. Normal training remains available with a missing mapping.
- Rule activation is a separate local confirmation. It checks the stored package digest, the current parameter version and range, the displayed local date/query context and the expected automation revision. It registers a namespaced pinned rule through the normal adjustment port. Previously activated rules retain consent bound to their exact installed version. A materially different package version starts inactive. The training store is only modified through the existing workout confirmation and proposal approval paths.
- Installed catalogs are scoped by package and use the same registry and evaluator implementation. The desktop process has no journal, dashboard, plan, installation or activation dependency. A provider-neutral child process reads bounded stdio requests and uses the same recipe validator. [Local MCP setup](WAVE5_MCP.md)

## Verification

| Acceptance | Software evidence |
|---|---|
| T04, T08, T11 | Pinned dependency closure, rule classification, read-free import preview and explicit separate activation, plus equivalent evaluator output on the same captured rows. |
| T12 | Strict parser and layout rejection, CAS conflict on a stale preview, immutable versions, disk reopen, exact install replay and an unchanged personal dashboard and training plan. |
| T13 | The real production subprocess and a protocol test client negotiate, list, validate and create drafts. Tests reject personal/GPS or activation operations, malformed and oversized frames and conflicting draft operation IDs. |
| T14 | Disk-backed package reopen and evaluation against a local data reader. Airplane mode, system file pickers/share sheets and device restart remain native checks. |

Technical review returned replay mapping conflicts, output size and activation digest verification. The service now compares normalized mappings on every replay, returns canonical compact JSON and verifies the digest before activation. Package export state and registration state are distinct stores. Mapping validity is rechecked for use, and rule registration checks the exact target version in the same automation write.

The UI source review corrected custom-widget labels and grid positions in review, pinned the displayed local target snapshot, gave install controls distinct accessibility labels, reloaded a stale dashboard selection and bounded the multiline import field. Native text resizing, assistive interaction, document selection and file-share acceptance remain open.

Key paths are `src/contracts/recipe*.ts`, `src/domain/recipe*.ts`, `src/application/RecipeService.ts`, `src/infrastructure/ExpoRecipeFiles.ts`, `src/features/recipes`, `scripts/mcp*.mts` and `tests/wave5-*.test.ts`. Native verification and the consolidated test results are recorded in [VALIDATION.md](VALIDATION.md).
