# Wave 1 data/application handoff

The data builder wrote the bounded ingestion/storage/query section against lead-approved contracts, then hit the account usage limit before its final handoff report. The lead completed integration and focused repairs. This document records the implemented design, not independent approval.

| Class / pure boundary | Single responsibility |
|---|---|
| JournalCommandService | Create personal entries and revise notes through the repository port; recover known durable writes and preserve optimistic revision semantics |
| LocalDataReader | Validate and execute bounded typed session reads through the repository port |
| GpxImportService | Own one expiring preview, confirmation and normalized activity deduplication through injected adapters/hash/clock/IDs |
| GpxSourceAdapter | Validate the narrowly supported XML source format and declare actual capabilities; uses a trusted parser after resource preflight |
| ExpoSourcePicker | Read one explicitly selected, size-bounded local GPX file using native picker/filesystem APIs |
| ExpoCryptoHasher | Adapt native SHA-256 content hashing |
| SystemClock / RandomIdGenerator | Adapt current UTC time / native UUID generation respectively |
| FileSessionRepository | Own immutable canonical revisions, write serialization, optimistic conflicts and projection recovery |
| SQLiteSessionIndex / ExpoDatabase / ExpoFileStore | Maintain the disposable index / adapt database transactions / constrain app-owned revision file writes respectively |
| Domain pure functions | Strict UTF-8 decoding, calendar/instant normalization, within-segment distance, query validation/filtering/revision selection, entry validation and display transformations |

New dependencies are deliberately scoped: Expo document picker provides native user-selected files, Expo crypto supplies hashing/UUIDs, and fast-xml-parser provides XML grammar validation/parsing. There is no arbitrary SQL, script engine, executable recipe, remote runtime service or added DI framework. Platform APIs remain infrastructure implementations; only composition wires them. Relevant primary API references: [Expo DocumentPicker](https://docs.expo.dev/versions/latest/sdk/document-picker/), [Expo Crypto](https://docs.expo.dev/versions/latest/sdk/crypto/), [fast-xml-parser](https://github.com/NaturalIntelligence/fast-xml-parser).

GPX source is bounded before XML parsing: valid UTF-8, at most 2 MiB, depth 32, 100,000 nodes and 20,000 trackpoints. DTD/entity declarations are rejected and entity processing is disabled. The supported unprefixed GPX 1.1 namespace must remain valid on consumed track/segment/point elements. Coordinates are finite decimal values in range, times are qualified/normalized and strictly ordered. Segments preserve gaps; distance is only observed within segments and null when no eligible edge exists. Duration is explicitly elapsed, not a fabricated moving time. HR/power/extensions are unsupported and stay null.

The normalized observation/segment fingerprint reconciles formatting-only duplicates, with the first accepted source/metadata retained and shown in duplicate preview. Different segmentation or observations are not claimed to be the same activity. V2 canonical revisions embed original UTF-8 GPX content plus source metadata; recoverable `.gpx`/Markdown/SQLite projections follow the JSON commit point. V1 source records remain valid without rewriting or retroactively imposing new text limits. No SQL migration is necessary for the existing payload schema.

See WAVE1_REPORT.md for executed checks, independent QA coverage, limits and incomplete review/native gates. Node disk/SQLite evidence does not prove the Expo native bridge, OS crash durability, target-device performance or a running installable app.
