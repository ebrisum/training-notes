import { RevisionConflictError } from "../contracts";
import type { Clock, IdGenerator, SessionRepository } from "../contracts";
import type {
  AutomationAudit, AutomationEvaluation, AutomationEvent, AutomationPort, AutomationProposal,
  AutomationOverridePreview, AutomationRollbackPreview, AutomationRule, AutomationRuleRef, AutomationSnapshot, AutomationStore,
} from "../contracts/automation";
import type { ThresholdDecision, ThresholdRulePort } from "../contracts/thresholdRule";
import type { PlanSnapshot, PlanSnapshotStore } from "../contracts/training";
import { automationLimits as limits, parseAutomationRule } from "../domain/automationRule";
import {
  applyReviewedPlanAdjustment, applyReviewedPlanRollback,
  previewPlanAdjustment, previewPlanRollback,
} from "../domain/proposalPlan";
import { compareThreshold, parseThresholdRule } from "../domain/thresholdRule";
import { changesOverlap, evaluateWorkoutThreshold, workoutRuleExclusion, workoutRulePriority } from "../domain/postWorkoutRules";
import type { CompletedWorkoutContext } from "../domain/postWorkoutRules";
import { validateReviewedOverride } from "../domain/automationSnapshot";
import {
  emptyPlanSnapshot, validatePlanSnapshot, validateTrainingId,
  validateTrainingInstant, validateTrainingRevision,
} from "../domain/training";

const retryLimit = 32;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function equal(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function sameRule(left: AutomationRuleRef, right: AutomationRuleRef): boolean {
  return left.id === right.id && left.version === right.version;
}

function ruleRef(rule: AutomationRule): AutomationRuleRef {
  return { id: rule.id, version: rule.version };
}

function elapsedMinutes(now: string, before: string): number {
  return (Date.parse(now) - Date.parse(before)) / 60_000;
}

function append<T>(entries: readonly T[], item: T, field: keyof typeof limits): readonly T[] {
  if (entries.length >= limits[field]) throw new Error(`Automation ${field} history is full`);
  return [...entries, item];
}

export function emptyAutomationSnapshot(plan: PlanSnapshot = emptyPlanSnapshot()): AutomationSnapshot {
  return { schemaVersion: 1, revision: 0, plan: clone(plan), rules: [], events: [], evaluations: [], proposals: [], audit: [] };
}

function latestRules(rules: readonly AutomationRule[]): readonly AutomationRule[] {
  const byId = new Map<string, AutomationRule>();
  for (const rule of rules) byId.set(rule.id, rule);
  return [...byId.values()].sort(compareRule);
}

function queueCapacity(
  state: AutomationSnapshot, newEvaluations: number,
): NonNullable<AutomationSnapshot["queueLimit"]>["reason"] | null {
  if (state.events.length >= limits.events) return "events";
  if (state.proposals.length >= limits.proposals) return "proposals";
  const reserved = state.events.reduce((count, event) => count + event.rules.length, 0);
  return reserved + newEvaluations > limits.evaluations ? "evaluations" : null;
}

function compareId(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareRule(left: AutomationRuleRef, right: AutomationRuleRef): number {
  return compareId(left.id, right.id) || left.version - right.version;
}

function pending(snapshot: AutomationSnapshot): { event: AutomationEvent; rule: AutomationRule } | undefined {
  const completed = new Set(snapshot.evaluations.map((evaluation) =>
    `${evaluation.eventId}:${evaluation.rule.id}@${evaluation.rule.version}`));
  const events = [...snapshot.events].sort((left, right) =>
    Date.parse(left.createdAt) - Date.parse(right.createdAt) || compareId(left.id, right.id));
  for (const event of events) {
    const rules = event.rules.map((ref) => {
      const rule = snapshot.rules.find((stored) => sameRule(stored, ref));
      if (!rule) throw new Error("Queued event points to an unavailable rule version");
      return rule;
    }).sort((left, right) => (event.kind === "manual" ? 0 : workoutRulePriority(left, right)) || compareRule(left, right));
    const rule = rules.find((candidate) => !completed.has(`${event.id}:${candidate.id}@${candidate.version}`));
    if (rule) return { event, rule };
  }
}

function withinEventWindow(now: string, event: AutomationEvent, rule: AutomationRule): boolean {
  const age = elapsedMinutes(now, event.createdAt);
  return age >= 0 && age <= rule.maxEventAgeMinutes;
}

function expireProposals(
  state: AutomationSnapshot, now: string, shouldExpire: (proposal: AutomationProposal) => boolean,
): Pick<AutomationSnapshot, "proposals" | "audit"> {
  let audit = state.audit;
  const proposals = state.proposals.map((proposal): AutomationProposal => {
    if (proposal.status !== "pending" || !shouldExpire(proposal)) return proposal;
    audit = append(audit, { proposalId: proposal.id, action: "stale", occurredAt: now, change: null }, "audit");
    return { ...proposal, status: "stale" };
  });
  return { proposals, audit };
}

function trustworthyMatch(decision: ThresholdDecision, rule: AutomationRule, event: AutomationEvent, now: string): boolean {
  return decision.status === "match" && typeof decision.inputRevision === "string" &&
    decision.inputRevision.length > 0 && decision.evaluatedAt !== null &&
    elapsedMinutes(decision.evaluatedAt, event.createdAt) >= 0 &&
    elapsedMinutes(now, decision.evaluatedAt) >= 0 &&
    Number.isFinite(decision.value) && Number.isSafeInteger(decision.eligibleSampleCount) &&
    Number.isSafeInteger(decision.evaluatedSampleCount) &&
    decision.eligibleSampleCount >= rule.threshold.minimumEligibleRows &&
    decision.evaluatedSampleCount >= decision.eligibleSampleCount &&
    compareThreshold(decision.value, rule.threshold.operator, rule.threshold.threshold) &&
    equal(parseThresholdRule(decision.rule), rule.threshold);
}

export class AutomationService implements AutomationPort {
  constructor(
    private readonly store: AutomationStore,
    private readonly reader: ThresholdRulePort,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly sessions?: Pick<SessionRepository, "getById">,
  ) {}

  async getState(): Promise<AutomationSnapshot> {
    return clone(await this.store.load() ?? emptyAutomationSnapshot());
  }

  createOperationId(): string {
    return this.nextId();
  }

  getPlanStore(): PlanSnapshotStore {
    return {
      load: async () => (await this.getState()).plan,
      commit: (revision, plan) => this.commitPlan(revision, plan),
    };
  }

  async registerRule(input: AutomationRule, expectedRevision: number, expectedParameterVersion?: number): Promise<void> {
    const rule = parseAutomationRule(input);
    const state = await this.requireRevision(expectedRevision);
    const prior = state.rules.findLast((candidate) => candidate.id === rule.id);
    if (rule.version !== (prior?.version ?? 0) + 1) throw new RevisionConflictError("Rule version changed");
    const parameter = state.plan.parameters.findLast((candidate) => candidate.id === rule.parameterId);
    if (!parameter) throw new Error("The rule target does not exist in this plan");
    if (expectedParameterVersion !== undefined && parameter.version !== expectedParameterVersion)
      throw new RevisionConflictError("The mapped training parameter changed");
    await this.persist(state, {
      rules: append(state.rules, rule, "rules"),
      ...expireProposals(state, this.instant(), (proposal) => proposal.rule.id === rule.id),
    });
  }

  async queueManual(ruleId: string, requestId?: string): Promise<string> {
    validateTrainingId(ruleId);
    const id = requestId ?? this.nextId();
    validateTrainingId(id);
    if (id.startsWith("completed-")) throw new Error("Reserved adjustment request ID");
    for (let attempt = 0; attempt < retryLimit; attempt++) {
      try {
        return await this.saveManual(ruleId, id);
      } catch (failure) {
        if (!(failure instanceof RevisionConflictError) || attempt === retryLimit - 1) throw failure;
      }
    }
    throw new RevisionConflictError("Adjustment queue is busy");
  }

  private async saveManual(ruleId: string, id: string): Promise<string> {
    const state = await this.getState();
    const prior = state.events.find((event) => event.id === id);
    if (prior) {
      if (prior.kind !== "manual" || prior.rules.length !== 1 || prior.rules[0]?.id !== ruleId)
        throw new Error("The request ID already names a different event");
      return id;
    }
    const rule = state.rules.findLast((candidate) => candidate.id === ruleId);
    if (!rule) throw new Error("This automation rule is unavailable");
    if (rule.threshold.ref.id.startsWith("workout.")) throw new Error("This rule needs a completed journal session");
    const capacity = queueCapacity(state, 1);
    if (capacity) throw new Error(`The adjustment ${capacity} history is full. No check was queued.`);
    const event: AutomationEvent = { kind: "manual", id, rules: [ruleRef(rule)], createdAt: this.instant() };
    await this.persist(state, { events: append(state.events, event, "events") });
    return id;
  }

  async queueSessionCompleted(sessionId: string, sessionRevision: number): Promise<void> {
    validateTrainingId(sessionId);
    validateTrainingRevision(sessionRevision);
    for (let attempt = 0; attempt < retryLimit; attempt++) {
      try {
        const state = await this.getState();
        const active = latestRules(state.rules);
        const prior = state.events.find((event): event is Extract<AutomationEvent, { kind: "session-completed" }> =>
          event.kind === "session-completed" && event.sessionId === sessionId);
        if (!active.length || (prior && (prior.sessionRevision >= sessionRevision ||
          state.evaluations.some((item) => item.eventId === prior.id)))) return;
        const source = await this.sessions?.getById(sessionId);
        if (source?.kind !== "session" || source.revision !== sessionRevision ||
            (source.provenance !== "manual" && source.provenance !== "recorded")) return;
        if (prior) {
          await this.persist(state, { events: state.events.map((event) =>
            event.id === prior.id ? { ...prior, sessionRevision } : event) });
          return;
        }
        const createdAt = this.instant();
        const capacity = queueCapacity(state, active.length);
        if (capacity) throw new Error(`The adjustment ${capacity} history is full. No check was queued.`);
        const event: AutomationEvent = {
          id: this.nextId(), kind: "session-completed", createdAt,
          sessionId, sessionRevision, rules: active.map(ruleRef),
        };
        if (state.events.some((item) => item.id === event.id)) throw new Error("Event ID already exists");
        await this.persist(state, { events: append(state.events, event, "events") });
        return;
      } catch (failure) {
        if (!(failure instanceof RevisionConflictError) || attempt === retryLimit - 1) throw failure;
      }
    }
  }

  private async workoutContext(state: AutomationSnapshot, event: AutomationEvent): Promise<CompletedWorkoutContext | null> {
    if (event.kind === "manual") return null;
    if (event.kind === "workout-completed") {
      const completed = state.plan.workouts.find((workout) => workout.id === event.workoutId &&
        workout.revision === event.workoutRevision && workout.status === "completed");
      if (completed?.status === "completed") return { sport: "bike", source: "planned", tags: completed.execution.tags ?? [] };
      return null;
    }
    const session = await this.sessions?.getById(event.sessionId);
    return session?.kind === "session" && session.revision === event.sessionRevision &&
      (session.provenance === "manual" || session.provenance === "recorded")
      ? { sport: session.sport, source: session.provenance, tags: session.tags, session }
      : null;
  }

  async evaluatePending(): Promise<void> {
    let conflicts = 0;
    for (;;) {
      const state = await this.getState();
      const started = this.instant();
      const expired = expireProposals(state, started, (proposal) => {
        const event = state.events.find((item) => item.id === proposal.eventId);
        const rule = state.rules.find((item) => sameRule(item, proposal.rule));
        return proposal.change.planRevision !== state.plan.revision ||
          !event || !rule || !withinEventWindow(started, event, rule);
      });
      if (expired.audit !== state.audit) {
        try {
          await this.persist(state, expired);
        } catch (failure) {
          if (!(failure instanceof RevisionConflictError) || ++conflicts >= retryLimit) throw failure;
        }
        continue;
      }
      const work = pending(state);
      if (!work) return;
      const { event, rule } = work;
      const context = withinEventWindow(started, event, rule) ? await this.workoutContext(state, event) : null;
      const latest = state.rules.findLast((candidate) => candidate.id === rule.id);
      const exclusion = latest?.version !== rule.version ? "stale-evidence" : event.kind === "manual" ? null
        : context ? workoutRuleExclusion(rule, context) : "stale-evidence";
      const decision = withinEventWindow(started, event, rule) && !exclusion
        ? await this.readDecision(rule, context) : null;
      const now = this.instant();
      const evaluation = this.evaluate(state, event, rule, decision, now, exclusion);
      try {
        const updates = evaluation.replaced?.length
          ? expireProposals(state, now, (proposal) => evaluation.replaced!.includes(proposal.id))
          : state;
        await this.persist(state, {
          evaluations: append(state.evaluations, evaluation.record, "evaluations"),
          ...(evaluation.proposal ? { proposals: append(updates.proposals, evaluation.proposal, "proposals"), audit: updates.audit } : {}),
        });
      } catch (failure) {
        if (!(failure instanceof RevisionConflictError) || ++conflicts >= retryLimit) throw failure;
        // A competing foreground action won. Reread without committing a duplicate.
      }
    }
  }

  async approve(id: string, expectedRevision: number, operationId = this.nextId()): Promise<void> {
    await this.runAction(id, "approved", operationId, () => this.applyApproval(id, expectedRevision, operationId));
  }

  private async applyApproval(id: string, expectedRevision: number, operationId: string): Promise<void> {
    const state = await this.requireRevision(expectedRevision);
    const proposal = this.requireProposal(state, id, "pending");
    const now = await this.reviewEvidence(state, proposal);
    const plan = applyReviewedPlanAdjustment(state.plan, proposal.change, now);
    await this.recordProposalAction(state, proposal, operationId, "approved", now, proposal.change, plan);
  }

  private async reviewEvidence(state: AutomationSnapshot, proposal: AutomationProposal): Promise<string> {
    const id = proposal.id;
    const event = state.events.find((candidate) => candidate.id === proposal.eventId);
    const rule = state.rules.find((candidate) => sameRule(candidate, proposal.rule));
    const original = state.evaluations.find((evaluation) => evaluation.proposalId === id)?.decision;
    const started = this.instant();
    if (!event || !rule || !original || !withinEventWindow(started, event, rule)) {
      await this.persist(state, expireProposals(state, started, (item) => item.id === id));
      throw new RevisionConflictError("The proposal evidence is no longer current. Run a fresh check.");
    }
    const context = await this.workoutContext(state, event);
    const reviewed = await this.readDecision(rule, context);
    const now = this.instant();
    if (!withinEventWindow(now, event, rule) || !trustworthyMatch(reviewed, rule, event, now) ||
        reviewed.inputRevision !== original.inputRevision ||
        (event.kind !== "manual" && (!context || workoutRuleExclusion(rule, context)))) {
      await this.persist(state, expireProposals(state, now, (item) => item.id === id));
      throw new RevisionConflictError("The proposal evidence changed. Run a fresh check.");
    }
    return now;
  }

  keep(id: string, expectedRevision: number, operationId?: string): Promise<void> {
    return this.decline(id, expectedRevision, operationId);
  }

  async decline(id: string, expectedRevision: number, operationId = this.nextId()): Promise<void> {
    await this.runAction(id, "declined", operationId, async () => {
      const state = await this.requireRevision(expectedRevision);
      const proposal = this.requireProposal(state, id, "pending");
      await this.recordProposalAction(state, proposal, operationId, "declined", this.instant(), null);
    });
  }

  async previewRollback(id: string): Promise<AutomationRollbackPreview> {
    const state = await this.getState();
    return {
      proposalId: id,
      expectedRevision: state.revision,
      change: previewPlanRollback(state.plan, this.appliedChange(state, id), this.instant()),
    };
  }

  async previewOverride(id: string, expectedRevision: number, targetWatts: number): Promise<AutomationOverridePreview> {
    const state = await this.requireRevision(expectedRevision);
    const proposal = this.requireProposal(state, id, "pending");
    const change = previewPlanAdjustment(state.plan, {
      ...proposal.change.request, deltaWatts: targetWatts - proposal.change.parameter.beforeWatts,
    }, this.instant());
    validateReviewedOverride(proposal.change, change);
    return { proposalId: id, expectedRevision, change };
  }

  async override(input: AutomationOverridePreview, operationId = this.nextId()): Promise<void> {
    const preview = clone(input);
    await this.runAction(preview.proposalId, "overridden", operationId, async () => {
      const state = await this.requireRevision(preview.expectedRevision);
      const proposal = this.requireProposal(state, preview.proposalId, "pending");
      validateReviewedOverride(proposal.change, preview.change);
      const now = await this.reviewEvidence(state, proposal);
      const plan = applyReviewedPlanAdjustment(state.plan, preview.change, now);
      await this.recordProposalAction(state, proposal, operationId, "overridden", now, preview.change, plan);
    }, preview.change);
  }

  async rollback(input: AutomationRollbackPreview, operationId = this.nextId()): Promise<void> {
    const preview = clone(input);
    await this.runAction(preview.proposalId, "rolled-back", operationId,
      () => this.applyRollback(preview, operationId), preview.change);
  }

  private async applyRollback(preview: AutomationRollbackPreview, operationId: string): Promise<void> {
    const state = await this.requireRevision(preview.expectedRevision);
    const applied = this.appliedChange(state, preview.proposalId);
    if (!equal(preview.change.original, applied))
      throw new RevisionConflictError("Rollback does not match the approved proposal");
    const now = this.instant();
    const plan = applyReviewedPlanRollback(state.plan, preview.change, now);
    await this.recordProposalAction(state, this.requireProposal(state, preview.proposalId, ["approved", "overridden"]),
      operationId, "rolled-back", now, preview.change, plan);
  }

  private appliedChange(state: AutomationSnapshot, id: string): AutomationProposal["change"] {
    const proposal = this.requireProposal(state, id, ["approved", "overridden"]);
    const applied = state.audit.find((entry) => entry.proposalId === id && entry.action === proposal.status)?.change;
    if (applied?.kind !== "adjustment") throw new Error("The applied proposal change is unavailable");
    return applied;
  }

  private evaluate(
    state: AutomationSnapshot, event: AutomationEvent, rule: AutomationRule,
    decision: ThresholdDecision | null, now: string, exclusion: AutomationEvaluation["outcome"] | null,
  ): { record: AutomationEvaluation; proposal?: AutomationProposal; replaced?: readonly string[] } {
    const base = { eventId: event.id, rule: ruleRef(rule), evaluatedAt: now, decision, proposalId: null };
    const skip = (outcome: AutomationEvaluation["outcome"], competingProposalId?: string) => ({
      record: { ...base, outcome, ...(competingProposalId === undefined ? {} : { competingProposalId }) },
    });
    if (!withinEventWindow(now, event, rule)) return skip("event-expired");
    if (exclusion) return skip(exclusion);
    if (decision?.status === "invalid") return skip("invalid-evidence");
    if (decision?.reason === "metric-stale") return skip("stale-evidence");
    if (decision?.status === "no-match" && equal(parseThresholdRule(decision.rule), rule.threshold))
      return skip("threshold-not-met");
    if (!decision || !trustworthyMatch(decision, rule, event, now)) return skip("insufficient-evidence");
    if (state.proposals.some((proposal) => proposal.rule.id === rule.id &&
        proposal.change.parameter.id === rule.parameterId &&
        elapsedMinutes(event.createdAt, proposal.createdAt) < rule.cooldownMinutes &&
        rule.cooldownMinutes > 0)) return skip("cooldown");
    let change: AutomationProposal["change"];
    try {
      change = previewPlanAdjustment(state.plan, {
        parameterId: rule.parameterId, deltaWatts: rule.deltaWatts, maxDeltaWatts: rule.maxDeltaWatts,
        minWatts: rule.minWatts, maxWatts: rule.maxWatts, throughLocalDate: rule.throughLocalDate,
      }, now);
    } catch {
      return skip("change-unavailable");
    }
    const replaced: string[] = [];
    for (const proposal of state.proposals) {
      if (proposal.status !== "pending" || !changesOverlap(proposal.change, change)) continue;
      const prior = state.rules.find((candidate) => sameRule(candidate, proposal.rule));
      if (prior && event.kind !== "manual") {
        if (rule.deltaWatts < 0 && prior.deltaWatts > 0) {
          replaced.push(proposal.id);
          continue;
        }
        if (rule.deltaWatts > 0 && prior.deltaWatts > 0 && proposal.eventId === event.id && workoutRulePriority(rule, prior) === 0)
          continue;
      }
      return skip("competing-proposal", proposal.id);
    }
    if (state.proposals.length >= limits.proposals) return skip("proposal-history-full");
    const id = `proposal-${state.events.indexOf(event)}-${state.rules.indexOf(rule)}`;
    if (state.proposals.some((proposal) => proposal.id === id)) throw new Error("Proposal ID already exists");
    const proposal: AutomationProposal = { id, eventId: event.id, rule: ruleRef(rule), createdAt: now, change, status: "pending" };
    return { proposal, replaced, record: { ...base, proposalId: id, outcome: "proposed" } };
  }

  private async commitPlan(expectedPlanRevision: number, input: PlanSnapshot): Promise<void> {
    const plan = clone(input);
    validatePlanSnapshot(plan);
    const state = await this.getState();
    if (state.plan.revision !== expectedPlanRevision || plan.revision !== expectedPlanRevision + 1 ||
        !equal(plan.parameters.slice(0, state.plan.parameters.length), state.plan.parameters) ||
        !equal(plan.workouts.slice(0, state.plan.workouts.length), state.plan.workouts) ||
        plan.parameters.length + plan.workouts.length !== state.plan.parameters.length + state.plan.workouts.length + 1) {
      throw new RevisionConflictError("The training plan changed");
    }
    const active = latestRules(state.rules);
    const completion = plan.workouts[state.plan.workouts.length];
    const expired = expireProposals(state, this.instant(), () => true);
    if (!active.length || !completion || completion.status !== "completed") {
      await this.persist(state, { plan, ...expired });
      return;
    }
    const capacity = queueCapacity(state, active.length);
    if (capacity) {
      await this.persist(state, {
        plan,
        ...expired,
        queueLimit: {
          reason: capacity,
          lastSkippedAt: completion.execution.completedAt,
          skippedCompletions: (state.queueLimit?.skippedCompletions ?? 0) + 1,
        },
      });
      return;
    }
    const id = `completed-${plan.revision}`;
    if (state.events.some((event) => event.id === id)) throw new Error("Event ID already exists");
    const event: AutomationEvent = {
      id, kind: "workout-completed", createdAt: completion.execution.completedAt,
      rules: active.map(ruleRef), workoutId: completion.id, workoutRevision: completion.revision,
    };
    await this.persist(state, { plan, ...expired, events: append(state.events, event, "events") });
  }

  private requireProposal(state: AutomationSnapshot, id: string, status: AutomationProposal["status"] | readonly AutomationProposal["status"][]): AutomationProposal {
    validateTrainingId(id);
    const proposal = state.proposals.find((item) => item.id === id);
    if (proposal?.status === "stale") throw new RevisionConflictError("The reviewed plan or evidence changed. Run a fresh check.");
    if (!proposal || (typeof status === "string" ? proposal.status !== status : !status.includes(proposal.status)))
      throw new RevisionConflictError("The proposal status changed");
    return proposal;
  }

  private async recordProposalAction(
    state: AutomationSnapshot, proposal: AutomationProposal, operationId: string,
    action: "approved" | "declined" | "overridden" | "rolled-back", now: string,
    change: AutomationSnapshot["audit"][number]["change"], plan = state.plan,
  ): Promise<void> {
    const updated = {
      ...state, proposals: state.proposals.map((item) =>
        item.id === proposal.id ? { ...item, status: action } : item),
      audit: append(state.audit, { proposalId: proposal.id, operationId, action, occurredAt: now, change }, "audit"),
    };
    await this.persist(state, {
      plan, ...expireProposals(updated, now, () => plan !== state.plan),
    });
  }

  private async runAction(
    proposalId: string, action: AutomationAudit["action"], operationId: string,
    write: () => Promise<void>, reviewedChange?: AutomationAudit["change"],
  ): Promise<void> {
    validateTrainingId(proposalId);
    validateTrainingId(operationId);
    const replay = async () => {
      const recorded = (await this.getState()).audit.find((entry) => entry.operationId === operationId);
      if (!recorded) return false;
      if (recorded.proposalId !== proposalId || recorded.action !== action ||
          (reviewedChange !== undefined && !equal(recorded.change, reviewedChange)))
        throw new RevisionConflictError("The operation ID already names a different adjustment action");
      return true;
    };
    if (await replay()) return;
    try {
      await write();
    } catch (failure) {
      if (failure instanceof RevisionConflictError && await replay()) return;
      throw failure;
    }
  }

  private async requireRevision(revision: number): Promise<AutomationSnapshot> {
    const state = await this.getState();
    if (state.revision !== revision) throw new RevisionConflictError("Automation data changed");
    return state;
  }

  private async readDecision(rule: AutomationRule, context: CompletedWorkoutContext | null): Promise<ThresholdDecision> {
    if (rule.threshold.ref.id.startsWith("workout."))
      return evaluateWorkoutThreshold(rule.threshold, context?.session, this.instant());
    const decision = await this.reader.evaluate(clone(rule.threshold));
    if (decision.reason === "metric-unavailable")
      throw new Error("The metric could not be read. Try the check again.");
    return decision;
  }

  private instant(): string {
    const now = this.clock.now();
    validateTrainingInstant(now);
    return now;
  }

  private nextId(): string {
    const id = this.ids.next();
    validateTrainingId(id);
    return id;
  }

  private async persist(state: AutomationSnapshot, changes: Partial<Omit<AutomationSnapshot, "revision" | "schemaVersion">>): Promise<void> {
    await this.store.save(clone({ ...state, ...changes, revision: state.revision + 1 }), state.revision);
  }
}
