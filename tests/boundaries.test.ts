import assert from "node:assert/strict";
import { test } from "node:test";
import { checkGraph, checkDirectory } from "../scripts/check-boundaries.mjs";

test("the complete source graph respects architectural boundaries", () => {
  assert.deepEqual(checkDirectory(process.cwd()), []);
});
test("mobile and backend source cannot import each other", () => {
  const errors: string[] = checkGraph({
    "src/composition/index.ts": "import '../../backend/contracts/controlFirst';",
    "backend/contracts/controlFirst.ts": "import '../../src/composition';",
  });
  assert.equal(errors.length, 2);
  assert.ok(errors.every((error) => error.includes("must remain independent")));
});
test("boundary checker catches reexports, dynamic imports, deep feature imports and cycles", () => {
  const errors: string[] = checkGraph({
    "src/contracts/index.ts": "export * from '../domain/value';",
    "src/domain/value.ts": "import '../contracts'; import('expo-sqlite');",
    "src/features/journal/index.ts": "export * from '../calendar/internal';",
    "src/features/calendar/internal.ts": "export const value = 1;",
    "src/features/library/index.ts": "import('../../infrastructure/Adapter');",
    "src/infrastructure/Adapter.ts": "import '../features/library';",
  });
  for (const expected of [
    "contracts cannot depend",
    "external dependency expo-sqlite",
    "cross-feature imports",
    "only composition",
    "infrastructure cannot depend",
    "Dependency cycle",
  ]) {
    assert.ok(
      errors.some((error) => error.includes(expected)),
      expected,
    );
  }
});
test("boundary checker rejects computed loading and recognizes type-only dependencies", () => {
  const errors: string[] = checkGraph({
    "src/domain/value.ts":
      "import(name); type T = import('../infrastructure/Adapter').T;",
    "src/infrastructure/Adapter.ts": "export type T = number;",
  });
  assert.ok(errors.some((error) => error.includes("computed imports")));
  assert.ok(errors.some((error) => error.includes("domain cannot depend")));
});
test("routes cannot bypass application ports or feature public APIs", () => {
  const errors: string[] = checkGraph({
    "app/index.tsx":
      "import '../src/infrastructure/Adapter'; import '../src/domain/value'; import '../src/application/Service'; export * from '../src/features/journal/Screen';",
    "src/infrastructure/Adapter.ts": "export const adapter = 1;",
    "src/domain/value.ts": "export const value = 1;",
    "src/application/Service.ts": "export const service = 1;",
    "src/features/journal/Screen.tsx": "export const Screen = 1;",
  });
  for (const expected of [
    "only composition",
    "routes cannot depend on domain",
    "routes cannot depend on application",
    "cross-feature imports",
  ])
    assert.ok(
      errors.some((error) => error.includes(expected)),
      expected,
    );
  assert.deepEqual(
    checkGraph({
      "app/(tabs)/index.tsx":
        "export { Screen as default } from '../../src/features/journal';",
      "app/_layout.tsx":
        "import '../src/composition'; import '../src/presentation'; import '../src/design-system';",
      "src/features/journal/index.ts": "export const Screen = 1;",
      "src/composition/index.ts": "export const runtime = 1;",
      "src/presentation/index.ts": "export const Provider = 1;",
      "src/design-system/index.ts": "export const Theme = 1;",
    }),
    [],
  );
});
