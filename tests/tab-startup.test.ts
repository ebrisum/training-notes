import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { isValidElement } from "react";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";

test("Expo can call the tab bar renderer outside a component without invoking app hooks", () => {
  const source = readFileSync(new URL("../app/(tabs)/_layout.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
  });
  const Tabs = Object.assign(() => null, { Screen: () => null });
  const imports = new Map<string, unknown>([
    ["react", {}],
    ["react/jsx-runtime", jsxRuntime],
    ["expo-router", { Tabs }],
    ["../../src/features/recording", {}],
    ["../../src/presentation", { useApp: () => assert.fail("App hooks must run inside the component") }],
  ]);
  const exports = { default: undefined as undefined | (() => { props: { tabBar: (props: object) => unknown } }) };
  runInNewContext(outputText, { exports, require: (id: string) => {
    assert.ok(imports.has(id), `Unexpected tab layout dependency ${id}`);
    return imports.get(id);
  } });
  assert.ok(exports.default);
  const props = { state: { routes: [], index: 0 }, insets: { bottom: 0, left: 0, right: 0 } };
  const rendered = exports.default().props.tabBar(props);
  assert.ok(isValidElement(rendered));
  assert.equal(typeof rendered.type, "function");
  assert.equal((rendered.props as typeof props).state, props.state);
});
