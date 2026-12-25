import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readCanvasGrid,
  saveCanvasGrid,
} from "../apps/desktop/src/lib/canvas-grid.ts";
import {
  readThemeChoice,
  resolveTheme,
  saveThemeChoice,
  systemPrefersDark,
  watchSystemTheme,
} from "../apps/desktop/src/lib/theme.ts";

function withGlobal(name, value, run) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  try {
    run();
  } finally {
    if (original) Object.defineProperty(globalThis, name, original);
    else delete globalThis[name];
  }
}

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    values,
  };
}

/** A matchMedia stand-in whose dark setting can be flipped like the OS's. */
function fakeSystem(dark) {
  const listeners = new Set();
  const query = {
    get matches() {
      return dark;
    },
    addEventListener: (type, listener) => {
      if (type === "change") listeners.add(listener);
    },
    removeEventListener: (type, listener) => {
      if (type === "change") listeners.delete(listener);
    },
  };
  return {
    matchMedia: (media) => {
      assert.equal(media, "(prefers-color-scheme: dark)");
      return query;
    },
    flip(next) {
      dark = next;
      for (const listener of listeners) listener({ matches: next });
    },
    listeners,
  };
}

test("theme follows the system without a saved choice", () => {
  withGlobal("localStorage", memoryStorage(), () =>
    assert.equal(readThemeChoice(), "system"),
  );
});

test("theme keeps a Light or Dark saved by the old Dark mode switch", () => {
  for (const saved of ["light", "dark"]) {
    const storage = memoryStorage();
    storage.values.set("agentica.theme", saved);
    withGlobal("localStorage", storage, () =>
      assert.equal(readThemeChoice(), saved),
    );
  }
});

test("theme saves each choice under agentica.theme and reads it back", () => {
  const storage = memoryStorage();
  withGlobal("localStorage", storage, () => {
    for (const choice of ["system", "light", "dark"]) {
      assert.equal(saveThemeChoice(choice), true);
      assert.equal(storage.values.get("agentica.theme"), choice);
      assert.equal(readThemeChoice(), choice);
    }
  });
});

test("theme ignores unknown stored values", () => {
  const storage = memoryStorage();
  storage.values.set("agentica.theme", "sepia");
  withGlobal("localStorage", storage, () =>
    assert.equal(readThemeChoice(), "system"),
  );
});

test("theme falls back when storage cannot be read or written", () => {
  const failing = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("quota");
    },
  };
  withGlobal("localStorage", failing, () => {
    assert.equal(readThemeChoice(), "system");
    assert.equal(saveThemeChoice("dark"), false);
  });
});

test("Light and Dark ignore the system; System follows it", () => {
  for (const systemDark of [false, true]) {
    assert.equal(resolveTheme("light", systemDark), "light");
    assert.equal(resolveTheme("dark", systemDark), "dark");
    assert.equal(
      resolveTheme("system", systemDark),
      systemDark ? "dark" : "light",
    );
  }
});

test("System reads the operating system's current setting", () => {
  const system = fakeSystem(true);
  withGlobal("matchMedia", system.matchMedia, () => {
    assert.equal(systemPrefersDark(), true);
    assert.equal(resolveTheme("system"), "dark");
    system.flip(false);
    assert.equal(resolveTheme("system"), "light");
  });
});

test("theme hears the system switch and stops listening when asked", () => {
  const system = fakeSystem(false);
  withGlobal("matchMedia", system.matchMedia, () => {
    const seen = [];
    const stop = watchSystemTheme((dark) => seen.push(dark));
    system.flip(true);
    system.flip(false);
    assert.deepEqual(seen, [true, false]);
    stop();
    assert.equal(system.listeners.size, 0);
    system.flip(true);
    assert.deepEqual(seen, [true, false]);
  });
});

test("theme treats a missing matchMedia as light and watches nothing", () => {
  withGlobal("matchMedia", undefined, () => {
    assert.equal(systemPrefersDark(), false);
    assert.equal(resolveTheme("system"), "light");
    const stop = watchSystemTheme(() => assert.fail("no system to watch"));
    stop();
  });
});

test("canvas background defaults to dots and saves all three choices", () => {
  const storage = memoryStorage();
  withGlobal("localStorage", storage, () => {
    assert.equal(readCanvasGrid(), "dots");
    storage.values.set("agentica.canvasGrid", "unknown");
    assert.equal(readCanvasGrid(), "dots");
    for (const grid of ["lines", "blank", "dots"]) {
      assert.equal(saveCanvasGrid(grid), true);
      assert.equal(storage.values.get("agentica.canvasGrid"), grid);
      assert.equal(readCanvasGrid(), grid);
    }
  });
});

test("canvas background still works without local storage", () => {
  withGlobal("localStorage", undefined, () => {
    assert.equal(readCanvasGrid(), "dots");
    assert.equal(saveCanvasGrid("blank"), false);
  });
});
