import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";

const source = readFileSync(
  new URL("../apps/desktop/src/App.svelte", import.meta.url),
  "utf8",
);

/** The app's own condition for moving objects, with everything it reads given. */
function movable(state) {
  const condition = source.match(/nodesDraggable=\{([^}]*)\}/)?.[1];
  assert.ok(condition, "the canvas says when objects can move");
  const derived = Object.fromEntries(
    [
      ...source.matchAll(/ {2}const (\w+) = \$derived\(([\s\S]*?),?\s*\);\n/g),
    ].map(([, name, value]) => [name, value]),
  );
  const read = (expression) =>
    new Function("scope", `with (scope) { return (${expression}); }`)(scope);
  const scope = new Proxy(state, {
    has: (target, name) =>
      typeof name === "string" && (name in target || name in derived),
    get: (target, name) =>
      typeof name === "string" && !(name in target)
        ? read(derived[name])
        : target[name],
  });
  return Boolean(read(condition));
}

const saved = { busy: false, saving: false, dirty: false, error: "" };
const ready = {
  status: "connected",
  busy: false,
  tool: "select",
  editorState: saved,
};

test("objects keep moving while earlier moves save and the connection is checked", () => {
  assert.equal(movable(ready), true);
  for (const change of [
    { editorState: { ...saved, dirty: true } },
    { editorState: { ...saved, dirty: true, saving: true } },
    // The periodic connection check.
    { busy: true },
    // An earlier failure with nothing unsaved.
    { editorState: { ...saved, error: "Folder not found." } },
  ])
    assert.equal(
      movable({ ...ready, ...change }),
      true,
      JSON.stringify(change),
    );
});

test("objects stay put when a move could not be saved", () => {
  for (const change of [
    { status: "failed" },
    { tool: "draw" },
    { editorState: { ...saved, busy: true } },
    { editorState: { ...saved, dirty: true, error: "Conflict." } },
  ])
    assert.equal(
      movable({ ...ready, ...change }),
      false,
      JSON.stringify(change),
    );
});
