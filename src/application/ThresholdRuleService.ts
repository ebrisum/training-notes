import type { MetricPort, MetricResult } from "../contracts/metrics";
import type {
  ThresholdDecision,
  ThresholdRuleInput,
  ThresholdRulePort,
} from "../contracts/thresholdRule";
import { decideThreshold, parseThresholdRule } from "../domain/thresholdRule";

/** Evaluates one pinned threshold using only the metric read method. */
export class ThresholdRuleService implements ThresholdRulePort {
  constructor(private readonly reader: Pick<MetricPort, "evaluate">) {}

  async evaluate(input: ThresholdRuleInput): Promise<ThresholdDecision> {
    const rule = parseThresholdRule(input);
    let metric: MetricResult | null;
    try {
      // Hand the reader a detached copy so the decision's scope cannot change.
      const request = parseThresholdRule(rule);
      metric = await this.reader.evaluate(request.ref, request.context);
    } catch {
      metric = null;
    }
    return decideThreshold(rule, metric);
  }
}
