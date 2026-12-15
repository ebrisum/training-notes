import React from "react";
import { router } from "expo-router";
import { Button, Header, Screen, Section, Text } from "../../design-system";

const draftPrompt =
  "Help me draft a Training Notes recipe. Discover the installed capabilities through get_module_capabilities. Ask about my preferred metrics, units, time windows and target constraints. Use only supported declarative operations. If a workout or rule needs an unsupported trend or dependency, explain the gap rather than replacing it silently. Validate the recipe, then return the recipe JSON so I can review it in Training Notes. Use no personal records.";

export function AiRecipeGuideScreen() {
  return (
    <Screen safeBottom>
      <Header
        title="Build with AI"
        action={
          <Button
            label="Back"
            secondary
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace("/recipes")
            }
          />
        }
      />
      <Section>
        <Text variant="heading" accessibilityRole="header">
          Set up a desktop MCP client
        </Text>
        <Text>
          In a compatible MCP client, add a local server with this command. Run
          it from the Training Notes source folder with its dependencies
          installed.
        </Text>
        <Text selectable>node --import tsx scripts/mcp.mts --allow-drafts</Text>
        <Text muted>
          The local server can describe capabilities, validate recipe JSON and
          return a draft. It doesn’t read your journal or install anything.
        </Text>
      </Section>
      <Section>
        <Text variant="heading" accessibilityRole="header">
          Describe what you want to build
        </Text>
        <Text selectable>{draftPrompt}</Text>
      </Section>
      <Section>
        <Text variant="heading" accessibilityRole="header">
          Review on this device
        </Text>
        <Text>
          Copy the validated recipe JSON from your client and paste or import it
          here. Workout templates and rules need separate local review. A rule
          can propose a change for you to approve.
        </Text>
        <Button label="Open recipes" onPress={() => router.push("/recipes")} />
      </Section>
    </Screen>
  );
}
