/** The look on screen. */
export type Theme = "light" | "dark";

/** What the user picked; `system` follows the operating system's setting. */
export type ThemeChoice = "system" | Theme;

const STORAGE_KEY = "agentica.theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

interface ThemeOption {
  id: ThemeChoice;
  label: string;
  hint: string;
}

/** Offered in Settings, in the order they are shown. */
export const THEME_CHOICES: ThemeOption[] = [
  {
    id: "system",
    label: "System",
    hint: "Match your computer's light or dark setting, and switch when it does.",
  },
  { id: "light", label: "Light", hint: "Always use the light look." },
  { id: "dark", label: "Dark", hint: "Always use the dark look." },
];

/**
 * The saved choice. A saved Light or Dark, including one from the old Dark
 * mode switch, is kept as it was; anything else follows the system.
 */
export function readThemeChoice(): ThemeChoice {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "system" || stored === "light" || stored === "dark")
      return stored;
  } catch {
    // Storage can be unavailable; following the system still works.
  }
  return "system";
}

/** Remember the choice for the next launch; false when storage rejected it. */
export function saveThemeChoice(choice: ThemeChoice): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, choice);
    return true;
  } catch {
    return false;
  }
}

/** Whether the operating system currently asks for a dark look. */
export function systemPrefersDark(): boolean {
  try {
    return matchMedia(DARK_QUERY).matches;
  } catch {
    return false;
  }
}

/** The look a choice produces, given the system's current setting. */
export function resolveTheme(
  choice: ThemeChoice,
  systemDark = systemPrefersDark(),
): Theme {
  if (choice !== "system") return choice;
  return systemDark ? "dark" : "light";
}

/**
 * Call `onChange` whenever the operating system switches between light and
 * dark. Returns a function that stops listening.
 */
export function watchSystemTheme(
  onChange: (systemDark: boolean) => void,
): () => void {
  let query: MediaQueryList;
  try {
    query = matchMedia(DARK_QUERY);
  } catch {
    return () => {};
  }
  const listener = (event: MediaQueryListEvent) => onChange(event.matches);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

/** Apply a look to the document, including the window colour. */
export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "dark" ? "#0d0f1e" : "#eef0fa");
}
