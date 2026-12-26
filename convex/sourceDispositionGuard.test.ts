import { readdirSync, readFileSync } from "node:fs";
import { parseSync } from "vite-plus";
import { expect, test } from "vite-plus/test";

// Source Disposition writes that still bypass sourceDisposition.ts. A count may
// only go down: move the write into the module instead of raising it here.
// Blind spot: a patch that names neither the table nor a Source and writes only
// `status`, such as db.patch(row._id, { status }).
const REMAINING_WRITES = {
  "externalSource.ts": 1,
  "extractInternal.ts": 7,
  "pdfCapture.ts": 3,
  "sources.ts": 5,
  "transcriptCapture.ts": 2,
  // Permanent: a vocabulary entry held in a variable named `source`.
  "vocabulary.ts": 1,
};
const OWNERS = new Set(["sourceDisposition.ts", "sourceTextStore.ts"]);

// No other table has these fields.
const SOURCE_ONLY_FIELDS = new Set([
  "blockedReason",
  "blockedDetails",
  "activeExtractionAttemptId",
  "lastExtractionAttemptId",
]);

type Node = { type: string; start: number; end: number } & Record<string, any>;

function* walk(value: unknown): Generator<Node> {
  if (Array.isArray(value)) for (const item of value) yield* walk(item);
  else if (value && typeof value === "object") {
    if ("type" in value) yield value as Node;
    yield* walk(Object.values(value));
  }
}

/** Top-level field names an expression writes; "?" stands for ones it hides. */
function writtenFields(node: Node): string[] {
  switch (node.type) {
    case "ObjectExpression":
      return node.properties.flatMap((property: Node) =>
        property.type === "SpreadElement"
          ? writtenFields(property.argument)
          : property.computed
            ? ["?"]
            : [property.key.name ?? property.key.value],
      );
    case "ConditionalExpression":
      return [
        ...writtenFields(node.consequent),
        ...writtenFields(node.alternate),
      ];
    case "LogicalExpression":
      return writtenFields(node.right);
    case "ParenthesizedExpression":
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
      return writtenFields(node.expression);
    default:
      return ["?"];
  }
}

function writesDisposition(call: Node, code: string): boolean {
  const { callee } = call;
  if (callee.type === "Identifier") return callee.name === "patchSourceText";
  if (
    callee.type !== "MemberExpression" ||
    !["patch", "replace"].includes(callee.property.name) ||
    (callee.object.property ?? callee.object).name !== "db"
  )
    return false;
  const named = typeof call.arguments[0]?.value === "string";
  const table = named ? call.arguments[0].value : undefined;
  if (named && table !== "sources") return false;
  const [id, value] = named ? call.arguments.slice(1) : call.arguments;
  const fields = writtenFields(value);
  if (fields.some((field) => SOURCE_ONLY_FIELDS.has(field))) return true;
  const isSource =
    table === "sources" || /source/i.test(code.slice(id.start, id.end));
  return isSource && (fields.includes("status") || fields.includes("?"));
}

function dispositionWrites(code: string): number {
  const { program, errors } = parseSync("scanned.ts", code);
  if (errors.length > 0) throw new Error(errors[0]?.message);
  return [...walk(program)].filter(
    (node) => node.type === "CallExpression" && writesDisposition(node, code),
  ).length;
}

test("only sourceDisposition.ts writes a Source Disposition", () => {
  const found = readdirSync("convex", { recursive: true, encoding: "utf8" })
    .filter(
      (name) =>
        name.endsWith(".ts") &&
        !name.endsWith(".test.ts") &&
        !name.startsWith("_generated") &&
        !OWNERS.has(name),
    )
    .map((name): [string, number] => [
      name,
      dispositionWrites(readFileSync(`convex/${name}`, "utf8")),
    ])
    .filter(([, count]) => count > 0);
  expect(Object.fromEntries(found)).toEqual(REMAINING_WRITES);
});

test.each([
  `ctx.db.patch("sources", id, { status: "archived" })`,
  `ctx.db.patch("sources", id, { status, updatedAt })`,
  `ctx.db.patch("sources", id, { visibility, ...statusPatch })`,
  `ctx.db.patch("sources", id, patch)`,
  `ctx.db.patch(source._id, { status: "extracted" })`,
  `ctx.db.patch(row._id, { blockedReason: undefined })`,
  `ctx.db.patch("sources", id, { ...(x ? { status: "ingested" } : {}) })`,
  `ctx.db.patch("sources", id, { ...(x && { status: "ingested" }) })`,
  `ctx.db.patch("sources", id, { status: "archived" } as Patch)`,
  `ctx.db.replace("sources", id, { ...source, status: "archived" })`,
  `db.patch("sources", id, { status: "archived" })`,
  `patchSourceText(ctx, source, { rawText })`,
])("the scan finds %s", (code) => {
  expect(dispositionWrites(code)).toBe(1);
});

test.each([
  `ctx.db.patch("sources", id, { metadata: { ...old, status: "x" }, updatedAt })`,
  `ctx.db.patch("sources", id, { dedupeKey, updatedAt })`,
  `ctx.db.patch("vocabulary", source._id, { status: "deprecated" })`,
  `ctx.db.insert("sources", { status: "ingested" })`,
])("the scan ignores %s", (code) => {
  expect(dispositionWrites(code)).toBe(0);
});
