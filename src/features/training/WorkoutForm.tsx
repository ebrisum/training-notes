import React, { useRef, useState } from "react";
import { View } from "react-native";
import type {
  TrainingParameterVersion,
  TrainingPort,
  WorkoutInput,
  WorkoutPreview,
  WorkoutRevision,
} from "../../contracts/training";
import {
  Button,
  ChoiceGroup,
  Divider,
  Field,
  FormError,
  Input,
  Text,
  sharedStyles,
} from "../../design-system";
import { readableError } from "../../presentation/dateFields";

interface BlockField {
  readonly key: number;
  readonly seconds: string;
  readonly watts: string;
  readonly target: string;
  readonly scheduled?: {
    readonly id: string;
    readonly version: number;
    readonly watts: number;
  };
}

const fixed = "fixed";
const pinned = "pinned";
const parameterOption = (id: string) => `parameter:${id}`;

export function Prescription({
  blocks,
}: {
  blocks: WorkoutPreview["prescription"]["blocks"];
}) {
  return (
    <View style={sharedStyles.gap}>
      {blocks.map((block, index) => (
        <Text variant="small" key={index}>
          Block {index + 1} · {block.durationSeconds} s · {block.watts} W
          {block.parameter ? ` · target v${block.parameter.version}` : ""}
        </Text>
      ))}
    </View>
  );
}

export function WorkoutForm({
  current,
  initialDate,
  timeZone,
  parameters,
  service,
  busy,
  onCancel,
  onSave,
}: {
  current: WorkoutRevision | null;
  initialDate: string;
  timeZone: string;
  parameters: readonly TrainingParameterVersion[];
  service: TrainingPort;
  busy: boolean;
  onCancel: () => void;
  onSave: (preview: WorkoutPreview) => void;
}) {
  const [title, setTitle] = useState(current?.title ?? "");
  const [date, setDate] = useState(current?.localDate ?? initialDate);
  const [blocks, setBlocks] = useState<readonly BlockField[]>(
    () =>
      current?.prescription.blocks.map((block, key) => ({
        key,
        seconds: String(block.durationSeconds),
        watts: String(block.watts),
        target: block.parameter ? pinned : fixed,
        scheduled: block.parameter
          ? { ...block.parameter, watts: block.watts }
          : undefined,
      })) ?? [{ key: 0, seconds: "", watts: "", target: fixed }],
  );
  const blockNumber = useRef(blocks.length);
  const [review, setReview] = useState<WorkoutPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const disabled = busy || loading;
  const options = [
    { value: fixed, label: "Fixed watts" },
    ...parameters.map((target) => ({
      value: parameterOption(target.id),
      label: `${target.name} · ${target.valueWatts} W`,
    })),
  ];
  const updateBlock = (
    key: number,
    patch: Partial<Omit<BlockField, "key">>,
  ) => {
    setBlocks((all) =>
      all.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );
    setReview(null);
  };
  async function preview() {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    setLoading(true);
    setReview(null);
    try {
      const input: WorkoutInput = {
        title: title.trim(),
        localDate: date.trim(),
        timeZone: current?.timeZone ?? timeZone,
        blocks: blocks.map((block) => ({
          durationSeconds: Number(block.seconds),
          target:
            block.target === fixed
              ? {
                  kind: "fixed",
                  watts: Number(block.watts.trim().replace(",", ".")),
                }
              : block.target === pinned && block.scheduled
                ? {
                    kind: "pinned",
                    parameterId: block.scheduled.id,
                    version: block.scheduled.version,
                  }
                : {
                    kind: "parameter",
                    parameterId: block.target.slice("parameter:".length),
                  },
        })),
      };
      const edit = current
        ? { id: current.id, expectedRevision: current.revision }
        : undefined;
      setReview(await service.previewWorkout(input, edit));
    } catch (failure) {
      setError(readableError(failure));
    } finally {
      setLoading(false);
      inFlight.current = false;
    }
  }

  return (
    <View style={sharedStyles.gap}>
      <Divider />
      <Text variant="heading" accessibilityRole="header">
        {current ? "Revise workout" : "New workout"}
      </Text>
      <Text variant="small" muted>
        Set up a planned workout with duration and power targets, then review
        it before saving. This planning helper does not record an activity.
      </Text>
      {current && (
        <Text variant="small" muted>
          Scheduled targets stay pinned unless you choose a different target.
        </Text>
      )}
      <Field label="Workout name">
        <Input
          accessibilityLabel="Workout name"
          value={title}
          editable={!disabled}
          onChangeText={(value) => {
            setTitle(value);
            setReview(null);
          }}
          maxLength={80}
        />
      </Field>
      <Field label="Planned date">
        <Input
          accessibilityLabel="Planned date, year month day"
          value={date}
          editable={!disabled}
          placeholder="YYYY-MM-DD"
          onChangeText={(value) => {
            setDate(value);
            setReview(null);
          }}
        />
      </Field>
      {blocks.map((block, index) => (
        <View key={block.key} style={sharedStyles.gap}>
          <Field label={`Block ${index + 1} duration in seconds`}>
            <Input
              accessibilityLabel={`Block ${index + 1} duration in seconds`}
              value={block.seconds}
              editable={!disabled}
              keyboardType="number-pad"
              onChangeText={(value) =>
                updateBlock(block.key, { seconds: value })
              }
            />
          </Field>
          <ChoiceGroup
            label={`Block ${index + 1} power target`}
            value={block.target}
            options={
              block.scheduled
                ? [
                    {
                      value: pinned,
                      label: `Keep scheduled target · ${block.scheduled.watts} W · v${block.scheduled.version}`,
                    },
                    ...options,
                  ]
                : options
            }
            disabled={disabled}
            onChange={(value) => updateBlock(block.key, { target: value })}
          />
          {block.target === fixed && (
            <Field label={`Block ${index + 1} watts`}>
              <Input
                accessibilityLabel={`Block ${index + 1} watts`}
                value={block.watts}
                editable={!disabled}
                keyboardType="decimal-pad"
                onChangeText={(value) =>
                  updateBlock(block.key, { watts: value })
                }
              />
            </Field>
          )}
          {blocks.length > 1 && (
            <Button
              label={`Remove block ${index + 1}`}
              secondary
              disabled={disabled}
              onPress={() => {
                setBlocks((all) =>
                  all.filter((item) => item.key !== block.key),
                );
                setReview(null);
              }}
            />
          )}
        </View>
      ))}
      {blocks.length < 8 && (
        <Button
          label="Add block"
          secondary
          disabled={disabled}
          onPress={() => {
            const key = blockNumber.current++;
            setBlocks((all) => [
              ...all,
              { key, seconds: "", watts: "", target: fixed },
            ]);
            setReview(null);
          }}
        />
      )}
      <Button
        label={loading ? "Preparing preview…" : "Review workout"}
        secondary
        disabled={disabled}
        onPress={() => void preview()}
      />
      <FormError message={error} />
      {review && (
        <>
          <Text variant="heading" accessibilityRole="header">
            Workout preview
          </Text>
          <Text variant="small" muted>
            {review.input.localDate} · {review.input.timeZone}
          </Text>
          <Prescription blocks={review.prescription.blocks} />
          <Button
            label={
              busy
                ? "Saving…"
                : current
                  ? "Confirm revision"
                  : "Confirm workout"
            }
            disabled={disabled}
            onPress={() => onSave(review)}
          />
        </>
      )}
      <Button
        label="Cancel workout edit"
        secondary
        disabled={disabled}
        onPress={onCancel}
      />
    </View>
  );
}
