# Wave 7 coaching scope for review

The smallest connected coaching flow shares a versioned workout assignment and a reviewed athlete response. It starts with an athlete accepting an invitation, a coach sending a declarative assignment, and the athlete accepting or declining on their device. Acceptance can create a prospective local workout through the existing plan preview. Later changes are separate reviewed revisions.

| Action | Required permission | Verification |
|---|---|---|
| Issue an invitation | Authenticated issuer; bounded one-time invite for the intended recipient with expiry | Forwarded, expired and replayed invitations fail. |
| Accept or decline | Intended authenticated recipient; confirmation identifies the other party and the exact scope | A pending invitation grants zero access. Duplicate response is idempotent. |
| Send or read an assignment | Active grant between the authenticated parties with assignment scope | Server verifies relationship and object ownership even if a client supplies a different athlete ID. |
| Apply an assignment locally | Athlete reviews the pinned content, date, and target versions | Decline or stale confirmation leaves the plan unchanged. A confirmed latest review writes one local revision. |
| Expand scope | Fresh consent naming the additional data fields and purpose | Earlier consent and queued deliveries never grant the expanded scope. No GPS, source files, notes, or health readings in the first increment. |
| Revoke | Either participant can end the grant | Server rejects future access immediately. Clients clear cached protected items and fail closed for queued sends. Previously received copies cannot be recalled. |

Use synthetic accounts and fixtures for development. Keep the local journal, recipe installer, and workout planner usable without the service. Serve declarations and explicit decisions separately from any future data sync. Log consent, assignment and revocation without copying private journal content into logs. Deployed identity, retention periods, hosting, support ownership and data access require approval before connected implementation. Test the cross-athlete, revoked, stale-client, and scope expansion cases against both server and client before T15 is accepted.
