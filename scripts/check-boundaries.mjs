import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const normalize = (value) => value.replaceAll("\\", "/");
function layer(file) {
  if (file.startsWith("app/")) return "routes";
  if (file.startsWith("backend/")) return "backend";
  return file.split("/")[1];
}
const feature = (file) =>
  layer(file) === "features" ? file.split("/")[2] : null;

/** Check an in-memory source graph, also used by deliberately invalid regression fixtures. */
export function checkGraph(sources) {
  const files = new Map(
    Object.entries(sources).map(([name, body]) => [normalize(name), body]),
  );
  const errors = [];
  const edges = new Map([...files.keys()].map((name) => [name, []]));
  for (const [file, body] of files) {
    const ast = ts.createSourceFile(file, body, ts.ScriptTarget.Latest, true);
    const references = [];
    function visit(node) {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier
      )
        references.push(node.moduleSpecifier);
      if (
        ts.isImportEqualsDeclaration(node) &&
        ts.isExternalModuleReference(node.moduleReference) &&
        node.moduleReference.expression
      )
        references.push(node.moduleReference.expression);
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
        references.push(node.argument.literal);
      if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) &&
            node.expression.text === "require"))
      ) {
        if (node.arguments[0]) references.push(node.arguments[0]);
        else errors.push(`${file}: missing import target`);
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
    for (const reference of references) {
      if (!ts.isStringLiteralLike(reference)) {
        errors.push(`${file}: computed imports are forbidden`);
        continue;
      }
      const specifier = reference.text;
      if (!specifier.startsWith(".")) {
        if (["domain", "contracts", "application"].includes(layer(file)))
          errors.push(
            `${file}: ${layer(file)} cannot import external dependency ${specifier}`,
          );
        if (specifier.startsWith("@/") || specifier.startsWith("src/"))
          errors.push(
            `${file}: use relative imports so boundaries remain explicit: ${specifier}`,
          );
        continue;
      }
      const base = normalize(
        path.posix.normalize(
          path.posix.join(path.posix.dirname(file), specifier),
        ),
      );
      const target = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}/index.ts`,
        `${base}/index.tsx`,
      ].find((candidate) => files.has(candidate));
      if (!target) {
        errors.push(`${file}: unresolved local import ${specifier}`);
        continue;
      }
      if (file.startsWith("backend/") !== target.startsWith("backend/")) {
        errors.push(`${file}: mobile and backend source must remain independent`);
        continue;
      }
      edges.get(file).push(target);
      const from = layer(file),
        to = layer(target);
      if (
        from === "routes" &&
        ![
          "routes",
          "presentation",
          "design-system",
          "composition",
          "features",
        ].includes(to)
      )
        errors.push(`${file}: routes cannot depend on ${to}`);
      if (from === "contracts" && to !== "contracts")
        errors.push(`${file}: contracts cannot depend on ${to}`);
      if (from === "domain" && !["domain", "contracts"].includes(to))
        errors.push(`${file}: domain cannot depend on ${to}`);
      if (
        from === "application" &&
        !["application", "domain", "contracts"].includes(to)
      )
        errors.push(`${file}: application cannot depend on ${to}`);
      if (
        from === "infrastructure" &&
        !["infrastructure", "domain", "contracts"].includes(to)
      )
        errors.push(`${file}: infrastructure cannot depend on ${to}`);
      if (
        to === "infrastructure" &&
        !["infrastructure", "composition"].includes(from)
      )
        errors.push(
          `${file}: only composition may import concrete infrastructure`,
        );
      if (from === "design-system" && !["design-system"].includes(to))
        errors.push(`${file}: design system cannot depend on ${to}`);
      if (
        to === "features" &&
        feature(file) !== feature(target) &&
        !/^src\/features\/[^/]+\/index\.tsx?$/.test(target)
      )
        errors.push(
          `${file}: cross-feature imports must use public index: ${target}`,
        );
      if (["features", "presentation"].includes(from) && to === "composition")
        errors.push(
          `${file}: presentation must receive dependencies through ports`,
        );
    }
  }
  const state = new Map();
  function detect(file, chain) {
    if (state.get(file) === 1) {
      errors.push(
        `Dependency cycle: ${[...chain.slice(chain.indexOf(file)), file].join(" -> ")}`,
      );
      return;
    }
    if (state.get(file) === 2) return;
    state.set(file, 1);
    for (const target of edges.get(file)) detect(target, [...chain, file]);
    state.set(file, 2);
  }
  for (const file of files.keys()) detect(file, []);
  return [...new Set(errors)];
}

export function checkDirectory(root) {
  const sources = {};
  function walk(directory) {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, item.name);
      if (item.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(item.name))
        sources[normalize(path.relative(root, full))] = fs.readFileSync(
          full,
          "utf8",
        );
    }
  }
  walk(path.join(root, "src"));
  if (fs.existsSync(path.join(root, "app"))) walk(path.join(root, "app"));
  if (fs.existsSync(path.join(root, "backend"))) walk(path.join(root, "backend"));
  return checkGraph(sources);
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const errors = checkDirectory(process.cwd());
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else console.log("Architecture boundaries passed.");
}
