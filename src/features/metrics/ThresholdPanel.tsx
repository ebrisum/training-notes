import React, { useState } from "react";
import type { MetricResult } from "../../contracts/metrics";
import type {
  ThresholdDecision,
  ThresholdOperator,
  ThresholdRulePort,
} from "../../contracts/thresholdRule";
import {
  Button,
  ChoiceGroup,
  Field,
  FormError,
  Input,
  Section,
  Text,
} from "../../design-system";
import { readableError } from "../../presentation/dateFields";

export function ThresholdPanel({
  ratio,
  rules,
}: {
  ratio: MetricResult;
  rules: ThresholdRulePort;
}) {
  const [threshold, setThreshold] = useState("");
  const [operator, setOperator] = useState<ThresholdOperator>("gte");
  const [result, setResult] = useState<ThresholdDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Section>
      <Text variant="heading" accessibilityRole="header">
        Check a threshold
      </Text>
      <Text variant="small" muted>
        Uses the displayed metric version and date window.
      </Text>
      <ChoiceGroup
        label="Comparison"
        value={operator}
        onChange={(value) => {
          setOperator(value);
          setResult(null);
        }}
        options={
          [
            { value: "gte", label: "At least" },
            { value: "lte", label: "At most" },
          ] as const
        }
        disabled={busy}
      />
      <Field label={`Threshold (${ratio.unit})`}>
        <Input
          accessibilityLabel="Threshold value"
          value={threshold}
          onChangeText={(value) => {
            setThreshold(value);
            setResult(null);
          }}
          keyboardType="decimal-pad"
          editable={!busy}
        />
      </Field>
      <Button
        label="Evaluate threshold"
        disabled={busy || !threshold.trim()}
        onPress={() => {
          if (!ratio.unit) return;
          setBusy(true);
          setError(null);
          setResult(null);
          void rules
            .evaluate({
              ref: ratio.ref,
              context: ratio.context,
              unit: ratio.unit,
              operator,
              threshold: Number(threshold.trim().replace(",", ".")),
              minimumEligibleRows: 2,
            })
            .then(setResult)
            .catch((failure) => setError(readableError(failure)))
            .finally(() => setBusy(false));
        }}
      />
      {result && (
        <Text accessibilityLiveRegion="polite">
          {result.status === "match"
            ? "Threshold met"
            : result.status === "no-match"
              ? "Threshold not met"
              : result.reason.replaceAll("-", " ")}{" "}
          · {result.eligibleSampleCount} contributing sessions
        </Text>
      )}
      <FormError message={error} />
    </Section>
  );
}
