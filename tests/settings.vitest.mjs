import assert from "node:assert/strict";
import { render } from "svelte/server";
import { afterEach, test, vi } from "vitest";
import Settings from "../apps/desktop/src/lib/components/Settings.svelte";

afterEach(() => vi.unstubAllGlobals());

// Whitespace collapsed, so source line wrapping cannot break the assertions.
const view = (saved) => {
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
      layout: "classic",
      onLayoutChange: () => true,
      onClose: () => {},
    },
  }).body.replace(/\s+/g, " ");
};
const field = (body) =>
  body.match(/<textarea[^>]*id="custom-instructions"[^>]*>(.*?)<\/textarea>/);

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
