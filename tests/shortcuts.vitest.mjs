import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { render } from "svelte/server";
import { test } from "vitest";
import {
  getZoomShortcutFactor,
  isZoomResetShortcut,
} from "../apps/desktop/src/lib/canvas-view.ts";
import { isSearchShortcut } from "../apps/desktop/src/lib/canvas-search.ts";
import CanvasNavigation from "../apps/desktop/src/lib/components/CanvasNavigation.svelte";
import ShortcutsDialog from "../apps/desktop/src/lib/components/ShortcutsDialog.svelte";
import { isQueueShortcut } from "../apps/desktop/src/lib/session-attention.ts";
import {
  isCheatSheetShortcut,
  shortcutSections,
} from "../apps/desktop/src/lib/shortcuts.ts";
import { TOOLS, TOOL_KEYS } from "../apps/desktop/src/lib/tools.ts";

const key = (value, modifiers = {}) => ({
  key: value,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...modifiers,
});
const platforms = [
  { name: "Apple", apple: true, mod: { metaKey: true } },
  { name: "other", apple: false, mod: { ctrlKey: true } },
];
const keysOf = (apple, title, label) =>
  shortcutSections(apple)
    .find((section) => section.title === title)
    .shortcuts.find((shortcut) => shortcut.label === label).keys;

test("? and Ctrl+/ or Cmd+/ open the cheat sheet", () => {
  for (const { apple, mod } of platforms) {
    const other = apple ? { ctrlKey: true } : { metaKey: true };
    const opens = (event) => isCheatSheetShortcut(event, apple);
    assert.equal(opens(key("?", { shiftKey: true })), true);
    assert.equal(opens(key("/", mod)), true);
    // Layouts such as German type "/" with Shift.
    assert.equal(opens(key("/", { ...mod, shiftKey: true })), true);
    assert.equal(opens(key("/")), false);
    assert.equal(opens(key("/", other)), false);
    // Cmd+Shift+/ on a US keyboard is the macOS Help menu.
    assert.equal(opens(key("?", { ...mod, shiftKey: true })), false);
    assert.equal(opens(key("/", { ...mod, altKey: true })), false);
    assert.equal(opens(key("?", { altKey: true })), false);
  }
});

/** The app's own key handler, with everything around it recorded. */
function appHandler(apple, overrides = {}) {
  const source = readFileSync(
    new URL("../apps/desktop/src/App.svelte", import.meta.url),
    "utf8",
  ).match(/ {2}function onKeydown\([^)]*\) \{[\s\S]*?\n {2}\}\n/)?.[0];
  assert.ok(source, "the app's key handler exists");
  const calls = [];
  const record =
    (name) =>
    (...args) => {
      calls.push([name, ...args].join(" "));
    };
  const scope = {
    settingsOpen: false,
    shortcutsOpen: false,
    imageExportOpen: false,
    reader: null,
    projectDialog: null,
    removal: null,
    reviewTile: null,
    taskSend: null,
    creatingPreview: false,
    deleteConfirm: null,
    queueOpen: false,
    searchOpen: false,
    stage: "editor",
    editorState: { document: {}, busy: false },
    sessionTileCount: 1,
    connected: true,
    selectedIds: ["note"],
    viewport: { zoom: 1 },
    apple,
    editor: { undo: record("undo"), redo: record("redo") },
    backToWorkspaces: record("workspaces"),
    clearSelection: record("clear"),
    openSearch: record("search"),
    closeSearch: record("close search"),
    zoomBy: record("zoom"),
    groupSelection: record("group"),
    ungroupSelection: record("ungroup"),
    deleteSelection: record("delete"),
    selectTool: record("tool"),
    isTyping: (target) => !!target.typing,
    CONTROL_SELECTOR: "button",
    TOOL_KEYS,
    isCheatSheetShortcut,
    isQueueShortcut,
    isSearchShortcut,
    isZoomResetShortcut,
    getZoomShortcutFactor,
    ...overrides,
  };
  const handler = new Function(
    "scope",
    `with (scope) { ${stripTypeScriptTypes(source)}; return onKeydown; }`,
  )(scope);
  const press = (event, target = {}) => {
    calls.length = 0;
    let prevented = false;
    handler({
      ...event,
      target: { closest: () => null, ...target },
      preventDefault: () => (prevented = true),
    });
    return { calls: [...calls], prevented };
  };
  return { scope, press };
}

test("the canvas opens the cheat sheet, but not over a dialog, a text field or a terminal", () => {
  for (const { apple, mod } of platforms) {
    for (const event of [key("?", { shiftKey: true }), key("/", mod)]) {
      const canvas = appHandler(apple);
      assert.equal(canvas.press(event).prevented, true);
      assert.equal(canvas.scope.shortcutsOpen, true);
      // It is a dialog itself: canvas shortcuts stop behind it.
      assert.deepEqual(canvas.press(key("Delete")).calls, []);
      assert.deepEqual(canvas.press(key("v")).calls, []);

      const inside = (selector) => ({
        closest: (query) => (query.includes(selector) ? {} : null),
      });
      for (const [overrides, target, opens] of [
        [{}, { typing: true }, false],
        [{}, inside("[data-terminal]"), false],
        [{}, inside("[data-terminal-controls]"), true],
        [{ settingsOpen: true }, {}, false],
        [{ imageExportOpen: true }, {}, false],
        [{ deleteConfirm: ["note"] }, {}, false],
        [{ stage: "canvas" }, {}, false],
        [{ editorState: { document: null, busy: false } }, {}, false],
      ]) {
        const app = appHandler(apple, overrides);
        const { prevented } = app.press(event, target);
        assert.equal(app.scope.shortcutsOpen, opens);
        assert.equal(prevented, opens);
      }
    }
  }
});

test("undo and delete leave the canvas alone behind the image dialog", () => {
  for (const { apple, mod } of platforms)
    for (const event of [key("z", mod), key("Delete"), key("v")]) {
      assert.notDeepEqual(appHandler(apple).press(event).calls, []);
      const app = appHandler(apple, { imageExportOpen: true });
      assert.deepEqual(app.press(event).calls, []);
    }
});

test("Ctrl+F or Cmd+F searches the canvas, but leaves text fields and terminals their own find", () => {
  const inside = (...selectors) => ({
    closest: (query) => (selectors.some((s) => query.includes(s)) ? {} : null),
  });
  for (const { apple, mod } of platforms) {
    for (const [overrides, target, opens] of [
      [{}, {}, true],
      [{}, inside("[data-terminal-controls]"), true],
      // From the search field itself, it selects the text again.
      [{}, { typing: true, ...inside(".canvas-search") }, true],
      [{}, { typing: true }, false],
      [{}, inside("[data-terminal]"), false],
      [{ settingsOpen: true }, {}, false],
      [{ imageExportOpen: true }, {}, false],
      [{ stage: "canvas" }, {}, false],
      [{ editorState: { document: null, busy: false } }, {}, false],
    ]) {
      const app = appHandler(apple, overrides);
      const { calls, prevented } = app.press(key("f", mod), target);
      assert.deepEqual(calls, opens ? ["search"] : []);
      assert.equal(prevented, opens);
    }
    // Escape closes search first; the selection outlives it.
    const open = appHandler(apple, { searchOpen: true });
    assert.deepEqual(open.press(key("Escape")).calls, ["close search"]);
  }
});

test("the app handles the canvas shortcuts the cheat sheet lists", () => {
  const modifiers = {
    "⌘": "metaKey",
    Ctrl: "ctrlKey",
    "⇧": "shiftKey",
    Shift: "shiftKey",
  };
  const event = (combo) => {
    const last = combo.at(-1);
    return key(
      last === "Esc" ? "Escape" : last,
      Object.fromEntries(combo.slice(0, -1).map((k) => [modifiers[k], true])),
    );
  };
  for (const { apple } of platforms) {
    const expected = [
      ...TOOLS.map(({ label, tool }) => ["Tools", label, `tool ${tool}`]),
      ["Canvas navigation", "Zoom in", "zoom 1.25"],
      ["Canvas navigation", "Zoom out", "zoom 0.8"],
      ["Canvas navigation", "Reset zoom to 100%", "zoom 0.5"],
      ["Canvas navigation", "Search the canvas", "search"],
      ["Editing", "Undo", "undo"],
      ["Editing", "Redo", "redo"],
      ["Editing", "Clear the selection", "clear"],
      ["Editing", "Group", "group"],
      ["Editing", "Ungroup", "ungroup"],
      ["Editing", "Delete the selection", "delete"],
    ];
    const app = appHandler(apple, { viewport: { zoom: 2 } });
    for (const [title, label, call] of expected)
      for (const combo of keysOf(apple, title, label))
        assert.deepEqual(app.press(event(combo)).calls, [call], label);
    for (const combo of keysOf(apple, "AI and queue", "Show waiting sessions"))
      app.press(event(combo));
    assert.equal(app.scope.queueOpen, true);
  }
});

// Whitespace collapsed, so source line wrapping cannot break the assertions.
const dialog = (apple) =>
  render(ShortcutsDialog, { props: { apple, onClose: () => {} } }).body.replace(
    /\s+/g,
    " ",
  );
const keysShown = (body) =>
  [...body.matchAll(/<kbd[^>]*>(.*?)<\/kbd>/g)].map(([, shown]) =>
    shown
      .replace(/<span class="sr-only">.*?<\/span>/g, "")
      .replace(/<[^>]*>/g, ""),
  );

test("the cheat sheet shows the platform's own modifier keys", () => {
  const mac = dialog(true);
  const other = dialog(false);
  for (const body of [mac, other]) {
    assert.match(body, /aria-label="Close keyboard shortcuts"/);
    for (const { title, shortcuts } of shortcutSections(body === mac)) {
      assert.match(body, new RegExp(`<h2[^>]*>${title}</h2>`));
      assert.ok(shortcuts.length);
    }
  }
  assert.ok(keysShown(mac).includes("⌘"));
  assert.ok(!keysShown(mac).includes("Ctrl"));
  assert.ok(keysShown(other).includes("Ctrl"));
  assert.ok(!keysShown(other).some((shown) => "⌘⇧⌃".includes(shown)));
  // Drawing tools take the drag and the wheel, so panning says so.
  assert.match(
    other.replace(/<!--.*?-->/g, ""),
    /Pan ?<small[^>]*>Not with a drawing tool</,
  );
  // Symbols are named for screen readers.
  assert.match(
    mac,
    /aria-hidden="true">⌘<\/span><span class="sr-only">Command</,
  );
  assert.match(mac, /Press \? or ⌘\/ on the canvas/);
  assert.match(other, /Press \? or Ctrl\+\/ on the canvas/);
});

test("the navigation bar offers the cheat sheet while the canvas is busy", () => {
  const { body } = render(CanvasNavigation, {
    props: {
      zoom: 1,
      canFocus: false,
      disabled: true,
      canUndo: false,
      canRedo: false,
      apple: false,
    },
  });
  const button = body.match(
    /<button[^>]*aria-label="Keyboard shortcuts"[^>]*>/,
  )?.[0];
  assert.match(button, /title="Keyboard shortcuts \(\? or Ctrl\+\/\)"/);
  assert.match(button, /aria-keyshortcuts="Control\+\/"/);
  assert.doesNotMatch(button, /disabled/);
});
