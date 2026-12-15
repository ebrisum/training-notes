# Offline post-workout rules and proposals

Open **Settings → Adjustment rules**. Create a rule that uses a measurement from the completed session or an existing metric over a date range. Map it to a power target used by a future workout and set the maximum change, allowed watts and last eligible date. Optionally restrict which sport or completion source triggers it.

Manual journal sessions, finished recordings and completed scheduled workouts queue local checks. Opening Adjustment rules processes the queue and shows the evidence, proposed watts and affected future workout blocks. Saved journal session details also offer **Check adjustment rules** to retry queueing if the first attempt failed.

| Choice | Effect |
| --- | --- |
| **Accept** | Confirm the shown target and future workout changes. |
| **Keep current target** | Close the proposal and record the decision while preserving the plan. |
| **Override with my target** | Enter watts within the rule's limits, preview the affected workouts and confirm the revised changes. |

Off-day, sick and fatigued completions suppress increases. A decrease takes priority over a conflicting increase. Among rules triggered by the same workout, matching sport or completion-source restrictions win over broader rules. Equally specific increases stay visible as alternatives. Applying a change invalidates pending previews based on the prior plan revision. **Edit rule** from a proposal saves a new rule version and expires pending proposals from the old version. The user can preview a rollback for an accepted change or an override.

Current-workout rules use the saved workout's average HR, average power, duration or pace. Pace requires positive recorded distance and duration. A missing measurement produces an insufficient-evidence result. Live Bluetooth readings are available in the recorder, while this build stores duration and GPS distance for a finished recording. Enter a manual session with average HR or power to test those rules with persisted measurements. A scheduled completion can trigger a date-range check. Current-workout checks require actual journal measurements.

The app uses its existing local adjustment ledger and versioned training plan. Evaluation and preview write no prescriptions. Accept and confirmed override validate the pinned rule, available evidence, plan revision, target bounds and reviewed workout blocks. The plan and audit are committed together, and operation IDs make confirmation retries idempotent. One canonical session can queue only one completion. Explicit retry can refresh an unevaluated event in place. If a session changes after processing, its old proposal can no longer apply. A failed follow-up check leaves the journal record saved.

Phase 2 supports proposals against planned cycling power targets. Pace and other measurements can trigger a power proposal. Pace targets, alert-only proposals, remote jobs, the hosted proposal API and HTTP MCP remain separate work.

## Android acceptance

1. In **Settings → Training**, create a 200 W power target. Schedule a future workout with one block linked to that target.
2. In **Settings → Adjustment rules**, create a completed-session duration rule. Set the threshold to at least 60 seconds, the proposed increase to 5 W, the maximum change to 10 W and the workout window to include the scheduled workout.
3. With airplane mode on, save a manual cycling session lasting at least 60 seconds. Open its detail and then **Adjustment rules**. Verify the 205 W proposal and check that the plan still shows 200 W.
4. Choose **Keep current target** for one proposal and verify the plan still shows 200 W. Repeat with a new eligible session to test **Accept** or **Override with my target**. Use a zero cooldown during this test if you want consecutive proposals. Verify that previewing an override preserves the plan, then confirm and check the applied value after restarting the app.
5. Save another eligible workout marked `off_day` and check that the increase is suppressed. For an accepted or overridden proposal, verify that rollback offers a preview before restoring the prior target.
