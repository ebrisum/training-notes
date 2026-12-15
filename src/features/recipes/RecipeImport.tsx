import React, { useState } from "react";
import { Keyboard, Modal, StyleSheet } from "react-native";
import type { RecipeParameterSlot } from "../../contracts/recipe";
import type { IncludedRecipePort } from "../../contracts/recipeCollection";
import type {
  RecipeFilePort,
  RecipePort,
  RecipePreview,
  RecipeSlotMapping,
} from "../../contracts/recipeInstallation";
import type { TrainingParameterVersion } from "../../contracts/training";
import { RECIPE_LIMITS } from "../../domain/recipe";
import {
  Button,
  Field,
  FormError,
  Header,
  Input,
  Screen,
  Section,
  Text,
  tokens,
} from "../../design-system";
import { ParameterChoice, RecipeSummary } from "./RecipeFields";
import { useRecipeAction } from "./useRecipeAction";
import { IncludedRecipes } from "./IncludedRecipes";

export function recipeMapping(
  slot: RecipeParameterSlot,
  parameter: TrainingParameterVersion,
): RecipeSlotMapping {
  return {
    slotId: slot.id,
    parameterId: parameter.id,
    parameterVersion: parameter.version,
  };
}

export function RecipeImport({
  service,
  files,
  collection,
  parameters,
  readOnly,
  onInstalled,
}: {
  service: RecipePort;
  files: RecipeFilePort;
  collection?: IncludedRecipePort;
  parameters: readonly TrainingParameterVersion[];
  readOnly: boolean;
  onInstalled: (title: string) => void;
}) {
  const [text, setText] = useState("");
  const [mappings, setMappings] = useState<
    Readonly<Record<string, RecipeSlotMapping>>
  >({});
  const [preview, setPreview] = useState<RecipePreview | null>(null);
  const [previewSource, setPreviewSource] = useState<
    "included" | "file" | "paste" | null
  >(null);
  const [actionSource, setActionSource] = useState<"included" | "import">(
    "import",
  );
  const { busy, error, run, clearError } = useRecipeAction();
  const staleIds = new Set(
    Object.values(mappings)
      .filter(
        (mapping) =>
          !parameters.some(
            ({ id, version }) =>
              id === mapping.parameterId &&
              version === mapping.parameterVersion,
          ),
      )
      .map(({ slotId }) => slotId),
  );

  async function openPreview(
    source: string | Uint8Array,
    origin: "file" | "paste",
  ) {
    setActionSource("import");
    const next = await service.preview(source);
    Keyboard.dismiss();
    setMappings({});
    setPreview(next);
    setPreviewSource(origin);
  }

  function closePreview() {
    if (busy) return;
    clearError();
    setPreview(null);
    setPreviewSource(null);
  }

  function mapSlot(slot: RecipeParameterSlot, parameterId: string) {
    const parameter = parameters.find(({ id }) => id === parameterId);
    setMappings((current) => {
      const next = { ...current };
      if (parameter) next[slot.id] = recipeMapping(slot, parameter);
      else delete next[slot.id];
      return next;
    });
  }

  return (
    <Section>
      <Text accessibilityRole="header" variant="heading">
        Import a recipe
      </Text>
      {preview ? (
        <Modal
          visible
          animationType="none"
          presentationStyle="fullScreen"
          onRequestClose={closePreview}
        >
          <Screen safeBottom keyboard>
            <Header title="Review recipe" />
            <Section>
              <RecipeSummary recipe={preview.recipe} />
              <Text muted>
                Review the labels, thresholds and templates above. Installing
                saves a dashboard copy on this device. Rules can be enabled
                separately.
              </Text>
              {preview.recipe.slots.map((slot) => (
                <React.Fragment key={slot.id}>
                  {staleIds.has(slot.id) ? (
                    <Text muted>
                      {slot.label} changed locally. Review its mapping again.
                    </Text>
                  ) : null}
                  <ParameterChoice
                    slot={slot}
                    parameters={parameters}
                    selected={
                      staleIds.has(slot.id)
                        ? ""
                        : (mappings[slot.id]?.parameterId ?? "")
                    }
                    onChange={(id) => mapSlot(slot, id)}
                    disabled={busy || readOnly}
                  />
                  {staleIds.has(slot.id) ? (
                    <Button
                      label={`Leave ${slot.label} unmapped`}
                      secondary
                      disabled={busy || readOnly}
                      onPress={() => mapSlot(slot, "")}
                    />
                  ) : null}
                </React.Fragment>
              ))}
              {readOnly ? (
                <Text muted>
                  Install is available with your own local journal.
                </Text>
              ) : (
                <Button
                  label="Confirm install"
                  disabled={busy || staleIds.size > 0}
                  onPress={() =>
                    void run(async () => {
                      setActionSource("import");
                      const installed = await service.install(
                        preview,
                        Object.values(mappings),
                      );
                      setPreview(null);
                      if (previewSource === "paste") setText("");
                      setPreviewSource(null);
                      onInstalled(installed.recipe.title);
                    })
                  }
                />
              )}
              <FormError message={error} />
              <Button
                label="Cancel preview"
                onPress={closePreview}
                disabled={busy}
                secondary
              />
            </Section>
          </Screen>
        </Modal>
      ) : (
        <>
          {collection ? (
            <IncludedRecipes
              collection={collection}
              disabled={busy}
              previewError={actionSource === "included" ? error : null}
              onPreview={(id, version, expectedDigest) =>
                void run(async () => {
                  setActionSource("included");
                  const next = await collection.preview(
                    id,
                    version,
                    expectedDigest,
                  );
                  Keyboard.dismiss();
                  setMappings({});
                  setPreview(next);
                  setPreviewSource("included");
                })
              }
            />
          ) : null}
          <Text muted>
            Choose a recipe file or paste a draft from another app. Review its
            settings here before you install.
          </Text>
          <Button
            label="Choose JSON file"
            onPress={() =>
              void run(async () => {
                setActionSource("import");
                const source = await files.pick();
                if (source) await openPreview(source, "file");
              })
            }
            disabled={busy}
            secondary
          />
          <Field label="Recipe JSON">
            <Input
              accessibilityLabel="Recipe JSON"
              placeholder="Paste a recipe draft"
              multiline
              scrollEnabled
              style={styles.paste}
              value={text}
              onChangeText={setText}
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={RECIPE_LIMITS.bytes + 1}
              editable={!busy}
            />
          </Field>
          <Button
            label="Preview pasted recipe"
            onPress={() => void run(() => openPreview(text, "paste"))}
            disabled={busy || !text.trim()}
          />
        </>
      )}
      <FormError
        message={!preview && actionSource !== "included" ? error : null}
      />
    </Section>
  );
}

const styles = StyleSheet.create({
  paste: {
    minHeight: tokens.space.spacious,
    maxHeight: tokens.space.spacious * 3,
    textAlignVertical: "top",
  },
});
