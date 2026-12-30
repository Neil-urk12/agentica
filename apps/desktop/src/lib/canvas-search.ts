import type { SessionTile } from "@agentica/protocol";
import type { CanvasDocument } from "./editor";

export type SearchType =
  | "all"
  | "note"
  | "drawing"
  | "file"
  | "preview"
  | "project"
  | "session";

/** The type filter's choices; every canvas object belongs to one of them. */
export const SEARCH_TYPES: { value: SearchType; label: string }[] = [
  { value: "all", label: "All types" },
  { value: "note", label: "Notes" },
  { value: "drawing", label: "Drawings" },
  { value: "file", label: "Files" },
  { value: "preview", label: "Web previews" },
  { value: "project", label: "Projects" },
  { value: "session", label: "Sessions" },
];

export interface SearchItem {
  id: string;
  type: Exclude<SearchType, "all">;
  /** Folded text to match, one entry per separate piece of content. */
  texts: string[];
}

/** Lowercase letters that still differ from the same word in capitals. */
const CASE_PAIRS: Record<string, string> = { ß: "ss", ς: "σ", "i\u0307": "i" };

/**
 * Text as search compares it: without case, and with any run of spaces or line
 * breaks as one space. NFC because macOS file names arrive decomposed.
 */
export const foldText = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .replace(/ß|ς|i\u0307/g, (letter) => CASE_PAIRS[letter]!)
    .replace(/\s+/g, " ");

type Artifact = CanvasDocument["artifacts"][number];

// Moving an object rebuilds the items, but its artifact stays the same object,
// so long files are folded once per version rather than on every step.
const folded = new WeakMap<
  Artifact,
  { type: SearchItem["type"]; texts: string[] }
>();

function artifactContent(artifact: Artifact) {
  let content = folded.get(artifact);
  if (!content) {
    content =
      artifact.type === "text"
        ? { type: "note", texts: [artifact.text] }
        : artifact.type === "file"
          ? { type: "file", texts: [artifact.name, artifact.text] }
          : artifact.type === "web-preview"
            ? { type: "preview", texts: [artifact.url] }
            : {
                type: "drawing",
                texts: artifact.drawing.shapes.flatMap((shape) =>
                  shape.kind !== "path" && shape.label ? [shape.label] : [],
                ),
              };
    content.texts = content.texts.map(foldText);
    folded.set(artifact, content);
  }
  return content;
}

/** Everything placed on a canvas, in the order of the Nodes list. */
export function searchItems(
  document: Pick<
    CanvasDocument,
    "nodes" | "artifacts" | "projectGroups" | "sessionTiles"
  >,
  /** The tile's name, and the text its terminal holds. */
  tileTexts: (tile: SessionTile) => string[],
): SearchItem[] {
  const artifacts = new Map(
    document.artifacts.map((artifact) => [artifact.id, artifact] as const),
  );
  return [
    ...document.nodes.flatMap((node): SearchItem[] => {
      const artifact = artifacts.get(node.artifactId);
      return artifact ? [{ id: node.id, ...artifactContent(artifact) }] : [];
    }),
    ...document.projectGroups.map((group): SearchItem => ({
      id: group.id,
      type: "project",
      texts: [foldText(group.label)],
    })),
    ...document.sessionTiles.map((tile): SearchItem => ({
      id: tile.id,
      type: "session",
      texts: tileTexts(tile).map(foldText),
    })),
  ];
}

/**
 * IDs of the objects that match. A type on its own matches all of that type;
 * no query and no type is no search, not a match on everything.
 */
export function findMatches(
  items: readonly SearchItem[],
  query: string,
  type: SearchType,
): string[] {
  const needle = foldText(query).trim();
  if (!needle && type === "all") return [];
  return items
    .filter(
      (item) =>
        (type === "all" || item.type === type) &&
        (!needle || item.texts.some((text) => text.includes(needle))),
    )
    .map((item) => item.id);
}

/** The next (1) or previous (-1) match, wrapping; the first or last to start. */
export function stepMatch(
  matches: readonly string[],
  current: string,
  direction: 1 | -1,
): string | undefined {
  const index = matches.indexOf(current);
  if (index < 0) return matches.at(direction > 0 ? 0 : -1);
  return matches.at((index + direction) % matches.length);
}

/** Ctrl+F, or Cmd+F on Apple platforms, opens canvas search. */
export function isSearchShortcut(
  event: Pick<
    KeyboardEvent,
    "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
  >,
  apple: boolean,
): boolean {
  if (event.key.toLowerCase() !== "f" || event.altKey || event.shiftKey)
    return false;
  return apple
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}

export const searchShortcutLabel = (apple: boolean) =>
  apple ? "⌘F" : "Ctrl+F";
