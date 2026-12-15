# Wave 6A software evidence

Library → Recipes offers two included dashboards. Cycling observations shows reported power and heart rate with their named paired ratio. Session power offers one reported-power view. Both use the local metric registry and use only the athlete's own data when calculating after installation. The app supplies no sample measurements or rules with these templates.

The included source exposes display metadata and exact versioned content. A dedicated service limits the metadata and JSON, verifies the version, title and pinned digest, and delegates to the existing recipe preview port. It has no install, network, or personal-data read dependency. Install remains a separate confirmation. The disk-backed integration test verifies that browsing and preview leave the collection and plan unchanged and that an explicit install retains the existing selected dashboard.

The collection UI keeps file and paste import available on collection failure. User-entered draft text survives preview, cancellation and installing a different recipe. The UI review moved import review into a full-screen native modal, put the review heading first and cleared stale errors on cancel. Recipe review and installation use the same paths for templates, files and pasted JSON.

Independent technical source review found no P1. The checked scenarios cover malformed metadata, size, duplicate versions, capability conflicts, stale selection, tampering and consistency between bundled definitions and the shared evaluator. The collection tests also assert preview does not install. Tests and device evidence are reported separately in [Validation](VALIDATION.md).

The product owner selected an offline catalogue. The prospective hosted catalogue and coaching designs are documented in [Wave 6 plan](WAVE6_PLAN.md) and [Coaching scope](COACHING_SCOPE.md). Current Android launch evidence belongs to the previously installed local MVP, which can import the cycling recipe as JSON.
