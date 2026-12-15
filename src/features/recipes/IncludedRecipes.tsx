import React, { useEffect, useState } from "react";
import { View } from "react-native";
import type { IncludedRecipePort } from "../../contracts/recipeCollection";
import { Button, Divider, FormError, Section, Text, sharedStyles } from "../../design-system";
import { readableError } from "../../presentation/dateFields";

type IncludedEntry = Awaited<ReturnType<IncludedRecipePort["list"]>>[number];
type Listing = { readonly source: IncludedRecipePort } & (
  { readonly entries: readonly IncludedEntry[]; readonly error?: never } |
  { readonly entries?: never; readonly error: string }
);

/** Local, bundled discovery only; selection always enters the existing import preview. */
export function IncludedRecipes({ collection, disabled, previewError, onPreview }: {
  collection: IncludedRecipePort;
  disabled: boolean;
  previewError?: string | null;
  onPreview: (id: string, version: number, expectedDigest: string) => void;
}) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void collection.list().then((entries) => {
      if (active) setListing({ source: collection, entries });
    }).catch((failure: unknown) => {
      if (active) setListing({ source: collection, error: readableError(failure) });
    });
    return () => { active = false; };
  }, [collection, attempt]);

  const current = listing?.source === collection ? listing : null;
  return (
    <Section>
      <Text accessibilityRole="header" variant="heading">Included templates</Text>
      <Text variant="small" muted>Starter recipes included with the app. Preview settings and parameter mappings before installing a local copy.</Text>
      <FormError message={previewError ?? null} />
      {!current ? <Text variant="small" muted>Loading included templates…</Text> : current.error !== undefined ? (
        <>
          <FormError message={current.error} />
          <Button label="Retry included templates" secondary disabled={disabled} onPress={() => {
            setListing(null);
            setAttempt((value) => value + 1);
          }} />
        </>
      ) : current.entries.length ? current.entries.map((entry) => (
        <View key={`${entry.id}@${entry.version}`} style={sharedStyles.gap}>
          <Divider />
          <Text>{entry.title}</Text>
          <Text variant="small" muted>Version {entry.version} · Included with the app</Text>
          <Text variant="small">{entry.description}</Text>
          <Button label={`Preview ${entry.title} v${entry.version}`} secondary disabled={disabled} onPress={() => onPreview(entry.id, entry.version, entry.digest)} />
        </View>
      )) : <Text variant="small" muted>No included templates are available. You can still choose a file or paste a recipe below.</Text>}
      <Divider />
    </Section>
  );
}
