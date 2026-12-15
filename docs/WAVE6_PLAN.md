# Wave 6 plan

## 6A. Included recipe collection

The first increment is a small, working collection in Library → Recipes. Include two reviewed declarative templates that work without an account or connectivity. One shows cycling session power and heart rate with their named paired ratio. The other shows a simple single-metric dashboard. The templates contain configuration and known native metric definitions. Any displayed measurements come from the athlete's own local records after installation and calculation.

An application service reads an exact ID and version through a collection source interface. The source supplies bounded display metadata and bounded UTF-8 JSON. The service validates the manifest, verifies the canonical recipe digest and confirms ID, version, and title before requesting preview through the Wave 5 port. The digest checks content consistency. Distribution trust and publisher identity are separate concerns. Install, duplicate handling, inactive rules, and saved version selection retain the existing review and confirmation path. Opening the collection or a preview performs no install, rule activation, workout creation, record read, or network request.

The built-in source stays in infrastructure and is injected at the composition root. The collection application service depends on ports and the existing pure recipe validator. The Recipes feature depends on the injected read-only collection and uses its existing confirmation controls. The collection does not need a local database migration.

| Check | Acceptance |
|---|---|
| W6A-01 | Both included templates parse and bind exact versions through the shared registry. List metadata is consistent with the preview. |
| W6A-02 | Duplicate entries, invalid IDs or capabilities, malformed or oversized package text, and digest or identity mismatch cannot enter a preview. |
| W6A-03 | Listing and previewing never invoke installation. Confirmed installation follows the existing Wave 5 validator, consent and persistence contract. |
| W6A-04 | A source failure leaves file and paste import available. The included collection works offline and remains reachable from Library. |
| W6A-05 | TypeScript, lint, dependency boundaries, software tests and both platform exports pass. A device check is tracked separately. |

## 6B. Hosted distribution gate

Use the collection source boundary for an external read-only source after approving a host, operating cost, catalogue visibility, who may publish, and reporting/removal responsibilities. Begin with curated configuration-only recipes. Require HTTPS, request limits and timeouts, an explicit origin policy, immutable version digests, content/licence review, bounded caching, and separate review on the device before install. Offline access to the included collection, installed configurations and the journal remains independent. Account, unlisted/private delivery, and remote MCP draft delivery each need separately scoped authorization and policy tests. Billing belongs to its own gate.

## Wave 7. Coaching gate

Define invitations, mutually confirmed athlete/coach relationships and a server-enforced scope before selecting an identity or synchronization provider. Start with one shareable versioned workout assignment and no raw data access. Require scoped grants, revocation, stale-client checks and auditable approval. Accept T15 only after demonstrating on both sides that revoked access stops and expanded fields require renewed consent. Clarify who operates the service, which data may leave the device, and how consent and removal work before implementation.

The proposed request and permission flow is recorded in [Coaching scope](COACHING_SCOPE.md).
