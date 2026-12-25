import assert from "node:assert/strict";
import { render } from "svelte/server";
import { afterEach, test, vi } from "vitest";
import { CustomInstructionsField } from "../apps/desktop/src/lib/custom-instructions.svelte.ts";
import {
  MAX_CUSTOM_INSTRUCTIONS,
  getCustomInstructions,
} from "../apps/desktop/src/lib/provider.ts";
import Settings from "../apps/desktop/src/lib/components/Settings.svelte";

afterEach(() => vi.unstubAllGlobals());

// Whitespace collapsed, so source line wrapping cannot break the assertions.
const view = (saved, canvasGrid = "dots") => {
  vi.stubGlobal("localStorage", {
    getItem: (key) => saved[key] ?? null,
    setItem: () => assert.fail("opening Settings must not save anything"),
  });
  return render(Settings, {
    props: {
      connectionKey: "key",
      connected: true,
      sessions: { agents: [], connected: true },
      themeChoice: "system",
      onThemeChange: () => true,
      canvasGrid,
      onCanvasGridChange: () => true,
      layout: "classic",
      onLayoutChange: () => true,
      onClose: () => {},
    },
  }).body.replace(/\s+/g, " ");
};
const field = (body) =>
  body.match(/<textarea[^>]*id="custom-instructions"[^>]*>(.*?)<\/textarea>/);

test("Appearance shows the selected canvas background without saving it", () => {
  const options = view({}, "lines").match(
    /<input[^>]*name="canvas-grid"[^>]*>/g,
  );
  assert.equal(options.length, 3);
  const checked = options.filter((option) => /\bchecked\b/.test(option));
  assert.equal(checked.length, 1);
  assert.match(checked[0], /value="lines"/);
});

test("AI assistant settings show the saved custom instructions and their length", () => {
  const body = view({ "agentica.customInstructions": "Be brief." });
  assert.equal(field(body)[1], "Be brief.");
  assert.match(field(body)[0], /aria-invalid="false"/);
  assert.match(body, /9 of 4,000 characters/);
});

test("custom instructions start empty", () => {
  const body = view({});
  assert.equal(field(body)[1], "");
  assert.match(body, /0 of 4,000 characters/);
});

/** An open field over working storage; `type` enters one character at a time. */
const openField = (saved = "") => {
  const storage = new Map([["agentica.customInstructions", saved]]);
  const disk = { full: false };
  vi.stubGlobal("localStorage", {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => {
      if (disk.full) throw new Error("quota");
      storage.set(key, value);
    },
  });
  const field = new CustomInstructionsField();
  field.startEdit();
  const type = (text) => {
    for (const character of text) field.edit(field.text + character);
  };
  return { field, type, disk };
};
const words = "Be brief. ".repeat(MAX_CUSTOM_INSTRUCTIONS / 10);

test("typing past the limit puts the earlier instructions back, not a cut-off text", () => {
  const { field, type } = openField("Answer in French.");
  field.edit("");
  type(words);
  assert.equal(getCustomInstructions(), words.trim());
  type("Never use tables.");
  assert.equal(field.result, "too-long");
  assert.equal(getCustomInstructions(), "Answer in French.");
  assert.equal(field.text, `${words}Never use tables.`, "the text stays");
  assert.match(field.hint, /still used: “Answer in French\.”/);

  // Coming back to the field while it is too long keeps the same way back.
  field.startEdit();
  type("!");
  assert.equal(getCustomInstructions(), "Answer in French.");
  assert.equal(field.edit("Never use tables."), true);
  assert.equal(getCustomInstructions(), "Never use tables.");
  assert.match(field.hint, /^Sent with every message/);
});

test("a refused text says when no instructions are used", () => {
  const { field, type } = openField();
  assert.equal(field.edit("a".repeat(MAX_CUSTOM_INSTRUCTIONS + 1)), false);
  assert.equal(getCustomInstructions(), "");
  assert.match(field.hint, /No custom instructions are used\./);
  assert.equal(field.count, "4,001 of 4,000 characters");
  field.edit("");
  type(`${words}more`);
  assert.equal(getCustomInstructions(), "");
});

test("a failed save names the instructions still in use, shortened", () => {
  const { field, disk } = openField(`Use\n${"long ".repeat(20)}`);
  disk.full = true;
  assert.equal(field.edit("Other"), false);
  assert.equal(field.result, "unavailable");
  assert.match(
    field.hint,
    /couldn't be saved.*still used: “Use long [^”]{1,52}…”/,
  );
});
