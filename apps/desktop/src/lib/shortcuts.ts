import { TOOLS } from "./tools";

export interface Shortcut {
  label: string;
  /** When it works, for shortcuts that need more than the open canvas. */
  note?: string;
  /** Alternatives; each is the keys (or mouse action) used together. */
  keys: string[][];
}

export interface ShortcutSection {
  title: string;
  shortcuts: Shortcut[];
}

/** Spoken names for keys that screen readers skip or misread as symbols. */
export const KEY_NAMES: Record<string, string> = {
  "⌘": "Command",
  "⇧": "Shift",
  "⌃": "Control",
  "+": "Plus",
  "-": "Minus",
  "/": "Slash",
  "?": "Question mark",
};

/**
 * `?`, or Ctrl+/ (Cmd+/ on Apple platforms), opens the cheat sheet. Shift is
 * not checked: layouts differ on whether `?` and `/` need it.
 */
export function isCheatSheetShortcut(
  event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">,
  apple: boolean,
): boolean {
  if (event.altKey) return false;
  if (event.key === "?") return !event.ctrlKey && !event.metaKey;
  if (event.key !== "/") return false;
  return apple
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}

export const cheatSheetShortcutLabel = (apple: boolean) =>
  apple ? "⌘/" : "Ctrl+/";

/**
 * Every shortcut the canvas handles, for the cheat sheet. The handlers live in
 * App.svelte, TextNode, CanvasSearch, Composer, ChangesView, sessions.ts and Svelte Flow; add
 * a shortcut here when you add one there.
 */
export function shortcutSections(apple: boolean): ShortcutSection[] {
  const mod = (...keys: string[]) => [apple ? "⌘" : "Ctrl", ...keys];
  const modShift = (...keys: string[]) =>
    apple ? ["⇧", "⌘", ...keys] : ["Ctrl", "Shift", ...keys];
  const shift = apple ? "⇧" : "Shift";
  return [
    {
      title: "Tools",
      shortcuts: TOOLS.map(({ label, key }) => ({ label, keys: [[key]] })),
    },
    {
      title: "Canvas navigation",
      shortcuts: [
        {
          label: "Pan",
          note: "Not with a drawing tool",
          keys: [["Space", "Drag"], ["Scroll"]],
        },
        { label: "Zoom in", keys: [mod("+")] },
        { label: "Zoom out", keys: [mod("-")] },
        { label: "Reset zoom to 100%", keys: [mod("0")] },
        { label: "Zoom at the pointer", keys: [mod("Scroll")] },
        { label: "Search the canvas", keys: [mod("F")] },
        {
          label: "Next or previous match",
          note: "In the search bar",
          keys: [["Enter"], [shift, "Enter"]],
        },
      ],
    },
    {
      title: "AI and queue",
      shortcuts: [
        { label: "Send the prompt", keys: [["Enter"]] },
        { label: "New line in the prompt", keys: [[shift, "Enter"]] },
        {
          label: "Show waiting sessions",
          note: "With session tiles on the canvas",
          keys: [mod("J")],
        },
      ],
    },
    {
      title: "Editing",
      shortcuts: [
        { label: "Undo", keys: [mod("Z")] },
        {
          label: "Redo",
          keys: apple ? [modShift("Z")] : [mod("Y"), modShift("Z")],
        },
        {
          label: "Select with a box",
          note: "With the Select tool",
          keys: [["Drag"], [shift, "Drag"]],
        },
        { label: "Add to or remove from the selection", keys: [mod("Click")] },
        { label: "Clear the selection", keys: [["Esc"]] },
        {
          label: "Move the selection",
          note: "Hold Shift for bigger steps",
          keys: [["Arrow keys"]],
        },
        { label: "Group", keys: [mod("G")] },
        { label: "Ungroup", keys: [modShift("G")] },
        { label: "Delete the selection", keys: [["Delete"], ["Backspace"]] },
        { label: "Edit the focused text", keys: [["Enter"]] },
        { label: "Stop editing text", keys: [["Esc"], mod("Enter")] },
      ],
    },
    {
      title: "Terminal and review",
      shortcuts: [
        {
          label: "Leave the terminal",
          // Control on every platform: ⌘ combinations never reach this one.
          keys: [apple ? ["⌃", "⇧", "Esc"] : ["Ctrl", "Shift", "Esc"]],
        },
        { label: "Copy the terminal selection", keys: [modShift("C")] },
        { label: "Save a feedback comment", keys: [mod("Enter")] },
      ],
    },
  ];
}
