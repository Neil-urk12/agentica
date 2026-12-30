import assert from "node:assert/strict";
import { render } from "svelte/server";
import { test } from "vitest";
import {
  SEARCH_TYPES,
  findMatches,
  foldText,
  isSearchShortcut,
  searchItems,
  stepMatch,
} from "../apps/desktop/src/lib/canvas-search.ts";
import { glideView } from "../apps/desktop/src/lib/canvas-view.ts";
import CanvasSearch from "../apps/desktop/src/lib/components/CanvasSearch.svelte";

const artifacts = [
  { id: "a1", type: "text", text: "Fix the\n  Login   flow", revision: 1 },
  { id: "a2", type: "text", text: "Release notes", purpose: "instruction" },
  {
    id: "a3",
    type: "file",
    name: "Re\u0301sume\u0301.txt", // decomposed, as macOS stores names
    text: "function signIn() {}",
  },
  {
    id: "a4",
    type: "drawing",
    drawing: {
      shapes: [
        { kind: "path", points: [], label: "never shown" },
        { kind: "rectangle", label: "Login service" },
        { kind: "ellipse" },
      ],
    },
  },
  { id: "a5", type: "web-preview", url: "http://localhost:5173/" },
];
const canvas = {
  artifacts,
  nodes: artifacts.map(({ id }, index) => ({
    id: `n${index + 1}`,
    artifactId: id,
  })),
  projectGroups: [{ id: "p1", label: "Storefront" }],
  sessionTiles: [
    { id: "t1", projectId: "p1", kind: "shell", preset: null },
    { id: "t2", projectId: "p1", kind: "changes", preset: null },
  ],
};
const tileTexts = (tile) =>
  (tile.kind === "shell"
    ? ["Terminal", "$ npm test\nLogin test failed\n"]
    : ["Changes"]
  ).map(foldText);
const find = (query, type = "all", document = canvas) =>
  findMatches(searchItems(document, tileTexts), query, type);

test("search finds notes, shape labels, files, previews, projects and terminal output", () => {
  // Notes, shapes and terminals together, in the order of the Nodes list.
  assert.deepEqual(find("login"), ["n1", "n4", "t1"]);
  assert.deepEqual(find("release"), ["n2"]);
  assert.deepEqual(find("SIGNIN"), ["n3"]);
  assert.deepEqual(find("5173"), ["n5"]);
  assert.deepEqual(find("storefront"), ["p1"]);
  assert.deepEqual(find("changes"), ["t2"]);
  assert.deepEqual(find("never shown"), []);
});

test("search ignores case, spacing, line breaks and how accents are stored", () => {
  assert.deepEqual(find("  fix the login FLOW "), ["n1"]);
  assert.deepEqual(find("R\u00e9sum\u00e9"), ["n3"]);
  // Separate pieces of content are not read as one text.
  assert.deepEqual(find("txt function"), []);
});

test("search ignores case where it changes a letter's shape or length", () => {
  for (const [query, text] of [
    ["STRASSE", "Hauptstraße 5"],
    ["straße", "HAUPTSTRASSE 5"],
    ["istanbul", "İstanbul"],
    ["İSTANBUL", "istanbul"],
    // While typing, "ΘΕΣ" ends in a sigma that is not final in the text.
    ["ΘΕΣ", "Θεσσαλονίκη"],
    ["ΟΔΟΣ", "οδός".normalize("NFD").replace(/\u0301/g, "")],
  ])
    assert.deepEqual(
      find(query, "note", {
        ...canvas,
        artifacts: [{ id: "a1", type: "text", text }],
      }),
      ["n1"],
      `${query} in ${text}`,
    );
});

test("the type filter narrows a search, or lists a type on its own", () => {
  assert.deepEqual(find("login", "drawing"), ["n4"]);
  assert.deepEqual(find("login", "file"), []);
  assert.deepEqual(find("", "note"), ["n1", "n2"]);
  assert.deepEqual(find(" ", "session"), ["t1", "t2"]);
  // No text and no type is no search.
  assert.deepEqual(find(""), []);
  assert.deepEqual(find("  "), []);
  // Every object is reachable through one of the types.
  const types = SEARCH_TYPES.map(({ value }) => value).filter(
    (value) => value !== "all",
  );
  assert.deepEqual(types.flatMap((type) => find("", type)).sort(), [
    "n1",
    "n2",
    "n3",
    "n4",
    "n5",
    "p1",
    "t1",
    "t2",
  ]);
});

test("an edited note is searched with its new text", () => {
  assert.deepEqual(find("login", "note"), ["n1"]);
  const edited = {
    ...canvas,
    artifacts: artifacts.map((artifact) =>
      artifact.id === "a1" ? { ...artifact, text: "Done" } : artifact,
    ),
  };
  assert.deepEqual(find("login", "note", edited), []);
  assert.deepEqual(find("done", "note", edited), ["n1"]);
});

test("steps go through the matches both ways and wrap", () => {
  const matches = ["a", "b", "c"];
  assert.equal(stepMatch(matches, "", 1), "a");
  assert.equal(stepMatch(matches, "", -1), "c");
  assert.equal(stepMatch(matches, "a", 1), "b");
  assert.equal(stepMatch(matches, "c", 1), "a");
  assert.equal(stepMatch(matches, "a", -1), "c");
  // The object the view was on no longer matches.
  assert.equal(stepMatch(matches, "gone", 1), "a");
  assert.equal(stepMatch(["a"], "a", -1), "a");
  assert.equal(stepMatch([], "a", 1), undefined);
});

test("Ctrl+F or Cmd+F opens search, and nothing close to it does", () => {
  const press = (modifiers, key = "f") => ({
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
  });
  for (const apple of [true, false]) {
    const mod = apple ? { metaKey: true } : { ctrlKey: true };
    const other = apple ? { ctrlKey: true } : { metaKey: true };
    assert.equal(isSearchShortcut(press(mod), apple), true);
    // Caps Lock.
    assert.equal(isSearchShortcut(press(mod, "F"), apple), true);
    for (const event of [
      press({}),
      press(other),
      press({ ...mod, ...other }),
      press({ ...mod, shiftKey: true }),
      press({ ...mod, altKey: true }),
      press(mod, "g"),
    ])
      assert.equal(isSearchShortcut(event, apple), false);
  }
});

test("the view glides from where it is to exactly the target", () => {
  const from = { x: 0, y: 100, zoom: 0.5 };
  const to = { x: -400, y: 20, zoom: 1 };
  assert.deepEqual(glideView(from, to, 0), from);
  // A frame can be stamped just before the glide started.
  assert.deepEqual(glideView(from, to, -0.1), from);
  assert.deepEqual(glideView(from, to, 0.5), { x: -200, y: 60, zoom: 0.75 });
  assert.deepEqual(glideView(from, to, 1), to);
  assert.deepEqual(glideView(from, to, 1.4), to);
});

test("the search bar says what was found", () => {
  const status = (props) =>
    render(CanvasSearch, {
      props: {
        query: "login",
        type: "all",
        count: 0,
        position: 0,
        onStep: () => {},
        onClose: () => {},
        ...props,
      },
    }).body;
  const result = (props) =>
    status(props).match(/role="status"[^>]*>([^<]*)</)?.[1];
  assert.equal(result({ query: "" }), "");
  assert.equal(result({}), "No matches");
  assert.equal(result({ count: 1 }), "1 match");
  assert.equal(result({ count: 12 }), "12 matches");
  assert.equal(result({ count: 12, position: 3 }), "3 of 12");
  assert.equal(result({ query: "", type: "file", count: 2 }), "2 matches");
  const next = (props) =>
    status(props).match(/<button[^>]*aria-label="Next match"[^>]*>/)?.[0];
  assert.match(next({}), / disabled/);
  assert.doesNotMatch(next({ count: 1 }), / disabled/);
});
