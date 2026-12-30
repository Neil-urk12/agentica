import type { CanvasDocument } from "./editor";
import { groupMembers } from "./node-groups";
import {
  boxPath,
  cssFont,
  ellipsePath,
  linePath,
  paintPicture,
  parsePaint,
  pictureSvg,
  pngScale,
  textMarks,
  type CanvasPicture,
  type GroupMark,
  type Mark,
  type Rect,
  type TextMark,
} from "./canvas-image";

/** Space left around the content, in canvas units. */
const MARGIN = 32;

/** Controls, live status, and editing aids: on screen, but not content. */
const SKIPPED = [
  "button:not(.task-assignee button)",
  "form",
  "input:not(.task-check)",
  "textarea",
  ".material-icons",
  ".sr-only",
  ".svelte-flow__handle",
  ".svelte-flow__resize-control",
  ".card-placeholder",
  ".card-error",
  ".task-status",
  ".task-attention",
  ".select__list",
  ".file__pager",
].join(",");

/** What is shown of a live tile; its content can be private and changes. */
const LIVE = [
  [".session", ".session-title strong", "Terminal output is not included"],
  [".changes-tile", ".title strong", "Changes are not included"],
  [".web-preview", ".web-preview__title", "The live page is not included"],
] as const;

export type ImageFormat = "png" | "svg";

export interface CaptureOptions {
  /** The rendered canvas. */
  surface: HTMLElement;
  document: CanvasDocument;
  /** Everything drawn between objects, task wires included. */
  edges: { id: string; source: string; target: string }[];
  /** Only these objects and what connects them; everything when absent. */
  only?: string[];
  transparent: boolean;
  /** A PNG paints pictures as they are; an SVG carries them inside the file. */
  format: ImageFormat;
}

/** Page positions to canvas units. */
interface Space {
  left: number;
  top: number;
  scale: number;
  x: number;
  y: number;
}

/** The visible part of the text box being read. */
interface Limit {
  /** Set once the box is scrolled: what is above it no longer shows. */
  top?: number;
  right: number;
  bottom: number;
  last?: TextMark;
  cut: boolean;
}

interface Decoration {
  line: "underline" | "line-through";
  dotted: boolean;
  color: string;
}

interface Context {
  space: Space;
  out: Mark[];
  limit?: Limit;
  /** Right edge past which a single line ends in an ellipsis. */
  ellipsis?: number;
  /** Left edge of a box scrolled sideways. */
  left?: number;
  /** What the boxes around this content let through. */
  visible?: Rect;
  format: ImageFormat;
  decorations: Decoration[];
}

/** The app's own font, which comes in weights up to 700. */
const isPoppins = (family: string) => /^"?Poppins/.test(family);

const viewOf = (element: Element) => element.ownerDocument.defaultView!;
const styleOf = (element: Element, pseudo?: string) =>
  viewOf(element).getComputedStyle(element, pseudo);
const px = (value: string) => Number.parseFloat(value) || 0;

let ruler: CanvasRenderingContext2D | null | undefined;
type Font = Pick<TextMark, "italic" | "weight" | "size" | "family">;

function measure(font: Font, text: string): TextMetrics {
  ruler ??= document.createElement("canvas").getContext("2d");
  if (!ruler) throw new Error("This browser cannot measure text.");
  ruler.font = cssFont(font);
  return ruler.measureText(text);
}

/** Shorten a line so that it ends in an ellipsis within the given width. */
function ellipsize(mark: TextMark, width: number): void {
  const characters = Array.from(mark.text.trimEnd());
  const fits = () => {
    const text = `${characters.join("").trimEnd()}…`;
    const size = measure(mark, text).width + mark.spacing * text.length;
    if (size > width && characters.length) return false;
    mark.text = text;
    mark.width = Math.min(size, width);
    return true;
  };
  while (!fits()) characters.pop();
}

const map = (space: Space, rect: DOMRect): Rect => ({
  x: space.x + (rect.left - space.left) / space.scale,
  y: space.y + (rect.top - space.top) / space.scale,
  width: rect.width / space.scale,
  height: rect.height / space.scale,
});

function radii(style: CSSStyleDeclaration, box: Rect, inset = 0): number[] {
  return [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ].map((value) =>
    Math.max(
      0,
      (value.includes("%") ? (px(value) / 100) * box.width : px(value)) - inset,
    ),
  );
}

const dashes = (style: string, width: number) =>
  style === "dashed"
    ? [width * 3, width * 2]
    : style === "dotted"
      ? [width, width * 2]
      : undefined;

/** Background and borders of one box. Shadows and focus rings are left out. */
function readBox(
  style: CSSStyleDeclaration,
  box: Rect,
  out: Mark[],
  /** Replaces a border color that shows a live state. */
  border?: string,
): void {
  if (box.width <= 0 || box.height <= 0) return;
  const fill = parsePaint(style.backgroundColor);
  if (fill)
    out.push({ kind: "path", d: boxPath(box, radii(style, box)), fill });
  const sides = (["Top", "Right", "Bottom", "Left"] as const).map((side) => {
    const kind = style[`border${side}Style`];
    return {
      kind,
      width:
        kind === "none" || kind === "hidden"
          ? 0
          : px(style[`border${side}Width`]),
      color: border ?? style[`border${side}Color`],
    };
  });
  const [top] = sides as [(typeof sides)[number]];
  if (
    sides.every(
      (side) =>
        side.width === top.width &&
        side.color === top.color &&
        side.kind === top.kind,
    )
  ) {
    const stroke = parsePaint(top.color);
    if (!top.width || !stroke) return;
    const half = top.width / 2;
    const inner = {
      x: box.x + half,
      y: box.y + half,
      width: Math.max(0, box.width - top.width),
      height: Math.max(0, box.height - top.width),
    };
    out.push({
      kind: "path",
      d: boxPath(inner, radii(style, box, half)),
      stroke,
      width: top.width,
      dash: dashes(top.kind, top.width),
    });
    return;
  }
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  sides.forEach(({ width, color, kind }, index) => {
    const stroke = parsePaint(color);
    if (!width || !stroke) return;
    const half = width / 2;
    const points = [
      [
        [box.x, box.y + half],
        [right, box.y + half],
      ],
      [
        [right - half, box.y],
        [right - half, bottom],
      ],
      [
        [box.x, bottom - half],
        [right, bottom - half],
      ],
      [
        [box.x + half, box.y],
        [box.x + half, bottom],
      ],
    ][index]!;
    out.push({
      kind: "path",
      d: linePath(points),
      stroke,
      width,
      dash: dashes(kind, width),
    });
  });
}

function fontOf(style: CSSStyleDeclaration): Font {
  const poppins = isPoppins(style.fontFamily);
  return {
    // The app turns off slanted stand-ins for fonts without an italic.
    italic:
      style.fontStyle !== "normal" &&
      style.getPropertyValue("font-synthesis-style") !== "none",
    // Bold inside a heading asks for more than the app's boldest cut.
    weight:
      poppins && Number(style.fontWeight) > 700 ? "700" : style.fontWeight,
    size: px(style.fontSize),
    family: style.fontFamily,
  };
}

function baselineOf(font: Font, box: Rect): number {
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } =
    measure(font, "x");
  return box.y + (box.height * ascent) / (ascent + descent);
}

function addText(
  context: Context,
  style: CSSStyleDeclaration,
  text: string,
  box: Rect,
): void {
  const fill = parsePaint(style.color);
  if (!fill || !text || box.width <= 0) return;
  const font = fontOf(style);
  const mark: TextMark = {
    kind: "text",
    ...box,
    ...font,
    text:
      style.textTransform === "uppercase"
        ? text.toUpperCase()
        : style.textTransform === "lowercase"
          ? text.toLowerCase()
          : text,
    baseline: baselineOf(font, box),
    spacing: px(style.letterSpacing),
    fill,
  };
  const edge = context.ellipsis;
  if (edge !== undefined && mark.x + mark.width > edge + 0.5) {
    if (mark.x >= edge) return;
    ellipsize(mark, edge - mark.x);
  }
  context.out.push(mark);
  if (context.limit) context.limit.last = mark;
  for (const { line, dotted, color } of context.decorations) {
    const stroke = parsePaint(color);
    const y = mark.baseline + font.size * (line === "underline" ? 0.12 : -0.28);
    const width = Math.max(1, font.size / 14);
    if (stroke)
      context.out.push({
        kind: "path",
        d: linePath([
          [mark.x, y],
          [mark.x + mark.width, y],
        ]),
        stroke,
        width,
        dash: dotted ? dashes("dotted", width) : undefined,
      });
  }
}

/** One text node as the lines the browser laid out. */
function readText(node: Text, style: CSSStyleDeclaration, context: Context) {
  const source = node.data;
  const range = node.ownerDocument.createRange();
  const keepsBreaks = /pre|break-spaces/.test(style.whiteSpace);
  const keepsSpaces = keepsBreaks && style.whiteSpace !== "pre-line";
  const rects = (from: number, to: number) => {
    range.setStart(node, from);
    range.setEnd(node, to);
    return Array.from(range.getClientRects()).filter((rect) => rect.width > 0);
  };
  /** Whether the text between two offsets sits on one line. */
  const oneLine = (from: number, to: number) => {
    const all = rects(from, to);
    return all.every(
      (rect) => Math.abs(rect.top - all[0]!.top) < all[0]!.height / 2,
    );
  };
  // Tabs have no width of their own in an image, so text restarts after them.
  const segments = keepsBreaks
    ? source.matchAll(keepsSpaces ? /[^\n\r\t]+/g : /[^\n\r]+/g)
    : [{ 0: source, index: 0 }];
  for (const segment of segments) {
    const end = segment.index + segment[0].length;
    let from = segment.index;
    while (from < end) {
      from += /^\s*/.exec(source.slice(from, end))![0].length;
      if (from >= end) break;
      let to = end;
      if (!oneLine(from, end)) {
        // Longest run that still fits this line: gallop, then halve.
        let low = from + 1;
        let step = 64;
        while (low + step < end && oneLine(from, low + step)) {
          low += step;
          step *= 2;
        }
        let high = Math.min(end, low + step);
        while (high - low > 1) {
          const middle = (low + high) >> 1;
          if (oneLine(from, middle)) low = middle;
          else high = middle;
        }
        to = low;
        // Never split a surrogate pair.
        if (/[\ud800-\udbff]/.test(source[to - 1]!) && to < end) to += 1;
      }
      let start = from;
      let stop = from + source.slice(from, to).trimEnd().length;
      if (context.left !== undefined) {
        // Scrolled sideways: keep only the characters that show.
        const edge = context.left;
        const hidden = (at: number) =>
          rects(at, at + 1).every(
            (rect) => map(context.space, rect).x < edge - rect.width / 2,
          );
        while (start < stop && hidden(start)) start += 1;
        while (stop > start && hidden(stop - 1)) stop -= 1;
        if (start > from && /[\udc00-\udfff]/.test(source[start] ?? ""))
          start -= 1;
      }
      const line = source.slice(start, stop);
      const parts = rects(start, stop);
      if (parts.length) {
        const left = Math.min(...parts.map((rect) => rect.left));
        const right = Math.max(...parts.map((rect) => rect.right));
        const first = parts[0]!;
        const box = map(
          context.space,
          new DOMRect(left, first.top, right - left, first.height),
        );
        const { limit } = context;
        if (limit?.top !== undefined && box.y + box.height * 0.2 < limit.top) {
          from = to;
          continue;
        }
        // A line that is cut through is dropped rather than drawn in half.
        if (limit && box.y + box.height * 0.8 > limit.bottom) {
          limit.cut = true;
          return;
        }
        addText(
          context,
          style,
          keepsSpaces ? line : line.replace(/\s+/g, " "),
          box,
        );
      }
      from = to;
    }
  }
}

/** List bullets and numbers, which the page draws outside its own nodes. */
function readListMarker(
  item: Element,
  style: CSSStyleDeclaration,
  box: Rect,
  context: Context,
): void {
  const list = item.parentElement;
  const color = parsePaint(style.color);
  if (style.listStyleType === "none" || !list || !color) return;
  const font = fontOf(style);
  const lineHeight = px(style.lineHeight) || font.size * 1.5;
  const { limit } = context;
  if (limit && box.y + lineHeight * 0.8 > limit.bottom) return;
  if (limit?.top !== undefined && box.y + lineHeight * 0.2 < limit.top) return;
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } =
    measure(font, "x");
  const height = ascent + descent;
  const line = { x: box.x, y: box.y + (lineHeight - height) / 2, height };
  if (list.tagName === "OL") {
    const position = Array.from(list.children).indexOf(item);
    const text = `${(Number(list.getAttribute("start")) || (list.hasAttribute("start") ? 0 : 1)) + position}.`;
    const width = measure(font, text).width;
    const gap = measure(font, " ").width;
    addText({ ...context, decorations: [], ellipsis: undefined }, style, text, {
      ...line,
      x: box.x - gap - width,
      width,
    });
    return;
  }
  const radius = font.size * 0.17;
  context.out.push({
    kind: "path",
    d: ellipsePath(
      box.x - font.size * 0.75,
      line.y + ascent - font.size * 0.32,
      radius,
      radius,
    ),
    fill: color,
  });
}

/** Shapes, lines, and freehand strokes of an inline drawing. */
function readSvg(svg: Element, context: Context): void {
  const at = map(context.space, svg.getBoundingClientRect());
  const view = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  const scaleX = view[2] ? at.width / view[2] : 1;
  const scaleY = view[3] ? at.height / view[3] : 1;
  for (const shape of Array.from(svg.children)) {
    const n = (name: string) => Number(shape.getAttribute(name)) || 0;
    const x = (value: number) => at.x + value * scaleX;
    const y = (value: number) => at.y + value * scaleY;
    let d: string;
    if (shape.tagName === "rect")
      d = boxPath(
        {
          x: x(n("x")),
          y: y(n("y")),
          width: n("width") * scaleX,
          height: n("height") * scaleY,
        },
        Array(4).fill(n("rx")),
      );
    else if (shape.tagName === "ellipse")
      d = ellipsePath(
        x(n("cx")),
        y(n("cy")),
        n("rx") * scaleX,
        n("ry") * scaleY,
      );
    else if (shape.tagName === "polyline")
      d = linePath(
        (shape.getAttribute("points") ?? "")
          .trim()
          .split(/\s+/)
          .map((point) => point.split(",").map(Number))
          .map(([left = 0, top = 0]) => [x(left), y(top)]),
      );
    else continue;
    const style = styleOf(shape);
    context.out.push({
      kind: "path",
      d,
      fill: parsePaint(style.fill),
      stroke: parsePaint(style.stroke),
      width: px(style.strokeWidth),
      round: shape.tagName === "polyline",
    });
  }
}

/** Fit a picture into its box without stretching it. */
function contain(box: Rect, width: number, height: number): Rect {
  if (!width || !height) return box;
  const scale = Math.min(box.width / width, box.height / height);
  const shown = { width: width * scale, height: height * scale };
  return {
    x: box.x + (box.width - shown.width) / 2,
    y: box.y + (box.height - shown.height) / 2,
    ...shown,
  };
}

/** The part of a box that shows. */
function overlap(box: Rect, visible: Rect | undefined): Rect {
  if (!visible) return box;
  const x = Math.max(box.x, visible.x);
  const y = Math.max(box.y, visible.y);
  const right = Math.min(box.x + box.width, visible.x + visible.width);
  const bottom = Math.min(box.y + box.height, visible.y + visible.height);
  return {
    x,
    y,
    width: Math.max(0, right - x),
    height: Math.max(0, bottom - y),
  };
}

/** Picture pixels kept per canvas unit in an SVG, enough to zoom in on. */
const EMBED_SCALE = 4;

/**
 * A photo or a page. An SVG gets a fresh copy of the part that shows, so the
 * file carries no photo details such as the place it was taken, and nothing
 * that is cut off on the canvas.
 */
function addPicture(
  context: Context,
  source: HTMLImageElement | HTMLCanvasElement,
  size: { width: number; height: number },
  box: Rect,
  type: string,
): void {
  if (context.format === "png") {
    context.out.push({ kind: "image", ...box, source });
    return;
  }
  const shown = overlap(box, context.visible);
  if (!shown.width || !shown.height) return;
  const scaleX = size.width / box.width;
  const scaleY = size.height / box.height;
  const reduce = Math.min(1, EMBED_SCALE / Math.max(scaleX, scaleY));
  const copy = document.createElement("canvas");
  copy.width = Math.max(1, Math.round(shown.width * scaleX * reduce));
  copy.height = Math.max(1, Math.round(shown.height * scaleY * reduce));
  const pen = copy.getContext("2d");
  if (!pen) throw new Error("This browser cannot copy pictures.");
  pen.imageSmoothingQuality = "high";
  pen.drawImage(
    source,
    (shown.x - box.x) * scaleX,
    (shown.y - box.y) * scaleY,
    shown.width * scaleX,
    shown.height * scaleY,
    0,
    0,
    copy.width,
    copy.height,
  );
  context.out.push({
    kind: "image",
    ...shown,
    source: copy,
    href: copy.toDataURL(type, 0.92),
  });
}

function readImage(
  image: HTMLImageElement,
  style: CSSStyleDeclaration,
  box: Rect,
  context: Context,
): void {
  if (!image.complete || !image.src.startsWith("data:")) return;
  const size = { width: image.naturalWidth, height: image.naturalHeight };
  // A damaged file, or a type this browser cannot open. Painting it would fail.
  if (!size.width || !size.height) {
    centeredText(context, style, "This image can't be shown", box);
    return;
  }
  const at =
    style.objectFit === "contain" ? contain(box, size.width, size.height) : box;
  const type = /^data:([^;,]+)/.exec(image.src)?.[1];
  // A drawing stays a drawing, so it is sharp at any size.
  if (type === "image/svg+xml")
    context.out.push({
      kind: "image",
      ...at,
      source: image,
      href: image.src,
    });
  else
    addPicture(
      context,
      image,
      size,
      at,
      type === "image/jpeg" ? type : "image/png",
    );
}

function centeredText(
  context: Context,
  style: CSSStyleDeclaration,
  text: string,
  box: Rect,
): void {
  const font = { ...fontOf(style), size: 12, weight: "400" };
  const width = Math.min(measure(font, text).width, box.width);
  const color = parsePaint(style.color);
  if (!color || !width) return;
  const middle = box.y + box.height / 2;
  context.out.push({
    kind: "text",
    text,
    x: box.x + (box.width - width) / 2,
    y: middle - 8,
    width,
    height: 16,
    baseline: middle + 4,
    spacing: 0,
    fill: { ...color, alpha: color.alpha * 0.7 },
    ...font,
  });
}

/** A terminal, review, or web page tile: its frame and name only. */
function readLiveTile(element: Element, context: Context): boolean {
  const kind = LIVE.find(([selector]) => element.matches(selector));
  if (!kind) return false;
  const [, titleSelector, note] = kind;
  const box = map(context.space, element.getBoundingClientRect());
  const style = styleOf(element);
  // A tile that waits for the user or failed colors its own border.
  const border = style.getPropertyValue("--line-strong");
  readBox(style, box, context.out, border);
  const title = element.querySelector(titleSelector);
  const head = Math.min(36, box.height);
  if (title) {
    const titleStyle = styleOf(title);
    const font = fontOf(titleStyle);
    const text = title.textContent.trim();
    addText(
      { ...context, ellipsis: box.x + box.width - 12 },
      titleStyle,
      text,
      {
        x: box.x + 12,
        y: box.y + head / 2 - font.size * 0.75,
        width: measure(font, text).width,
        height: font.size * 1.5,
      },
    );
  }
  const line = parsePaint(border);
  if (line && box.height > head)
    context.out.push({
      kind: "path",
      d: linePath([
        [box.x, box.y + head],
        [box.x + box.width, box.y + head],
      ]),
      stroke: line,
      width: 1,
    });
  centeredText(context, style, note, {
    ...box,
    y: box.y + head,
    height: box.height - head,
  });
  return true;
}

/** A project's frame and name; its folder path and status stay private. */
function readProject(element: Element, context: Context): boolean {
  if (!element.matches(".project")) return false;
  const frame = element.querySelector(".project-frame");
  const name = element.querySelector(".legend strong");
  if (!frame || !name) return true;
  const frameBox = map(context.space, frame.getBoundingClientRect());
  readBox(styleOf(frame), frameBox, context.out);
  // With no buttons beside it, the name has the whole line.
  const style = styleOf(name);
  const font = fontOf(style);
  const text = name.textContent.trim();
  const shown = map(context.space, name.getBoundingClientRect());
  const room = frameBox.x + frameBox.width - 16 - shown.x;
  const width = Math.min(measure(font, text).width, room);
  // The frame's top line stops at the name, as on the canvas.
  const fill = parsePaint(style.getPropertyValue("--surface-soft"));
  if (fill && !element.matches(".collapsed"))
    context.out.push({
      kind: "path",
      d: boxPath({
        x: shown.x - 8,
        y: frameBox.y,
        width: width + 16,
        height: 2,
      }),
      fill,
    });
  addText({ ...context, ellipsis: shown.x + room }, style, text, {
    x: shown.x,
    y: shown.y + shown.height / 2 - font.size * 0.75,
    width: measure(font, text).width,
    height: font.size * 1.5,
  });
  return true;
}

function readFrame(element: HTMLIFrameElement, box: Rect, context: Context) {
  // Word previews are same-origin and inert, so their page can be read.
  const body = element.contentDocument?.body;
  if (!body) return;
  const scale =
    (element.getBoundingClientRect().width / element.offsetWidth || 1) /
    context.space.scale;
  context.out.push({
    kind: "path",
    d: boxPath(box),
    fill: parsePaint(styleOf(element).backgroundColor),
  });
  const inner: Context = {
    space: { left: 0, top: 0, scale: 1 / scale, x: box.x, y: box.y },
    out: [],
    decorations: [],
    format: context.format,
    visible: overlap(box, context.visible),
    limit: { right: box.x + box.width, bottom: box.y + box.height, cut: false },
  };
  walk(body, inner);
  context.out.push({
    kind: "group",
    clip: boxPath(box),
    alpha: 1,
    marks: inner.out,
  });
}

function walk(element: Element, parent: Context): void {
  if (element.matches(SKIPPED)) return;
  const style = styleOf(element);
  if (style.display === "none" || style.visibility !== "visible") return;
  const box = map(parent.space, element.getBoundingClientRect());
  if (parent.limit && box.y > parent.limit.bottom) {
    if (element.textContent.trim()) parent.limit.cut = true;
    return;
  }
  if (readLiveTile(element, parent) || readProject(element, parent)) return;
  const alpha = Number(style.opacity);
  const context: Context =
    alpha < 1 ? { ...parent, out: [] as Mark[] } : { ...parent };
  const finish = () => {
    if (context.out !== parent.out && context.out.length)
      parent.out.push({ kind: "group", alpha, marks: context.out });
  };
  const tag = element.tagName;
  if (tag.toLowerCase() === "svg") {
    readSvg(element, context);
    return finish();
  }
  // An inline box, such as code in a sentence, has one piece per line.
  const pieces =
    style.display === "inline"
      ? Array.from(element.getClientRects(), (rect) => map(parent.space, rect))
      : [box];
  const { limit: outer } = parent;
  for (const piece of pieces)
    // Its text is dropped with the cut line, so its box goes too.
    if (
      style.display !== "inline" ||
      !outer ||
      piece.y + piece.height * 0.8 <= outer.bottom
    )
      readBox(style, piece, context.out);
  if (tag === "IMG") {
    readImage(element as HTMLImageElement, style, box, context);
    return finish();
  }
  if (tag === "CANVAS") {
    const canvas = element as HTMLCanvasElement;
    if (canvas.width && canvas.height && box.width && box.height)
      addPicture(context, canvas, canvas, box, "image/png");
    return finish();
  }
  if (tag === "IFRAME") {
    readFrame(element as HTMLIFrameElement, box, context);
    return finish();
  }
  const ink = parsePaint(style.color);
  const checked = element.matches(".md-checked");
  if (tag === "INPUT" || checked) {
    const done = checked || (element as HTMLInputElement).checked;
    const line = parsePaint(tag === "INPUT" ? style.accentColor : style.color);
    if (tag === "INPUT")
      context.out.push({
        kind: "path",
        d: boxPath(
          {
            x: box.x + 1.5,
            y: box.y + 1.5,
            width: box.width - 3,
            height: box.height - 3,
          },
          Array(4).fill(3),
        ),
        stroke: done || !ink ? line : { ...ink, alpha: ink.alpha * 0.6 },
        width: 1.5,
      });
    if (done)
      context.out.push({
        kind: "path",
        d: linePath(
          [
            [0.27, 0.52],
            [0.44, 0.69],
            [0.74, 0.33],
          ].map(([x, y]) => [box.x + x! * box.width, box.y + y! * box.height]),
        ),
        stroke: line,
        width: box.width * 0.11,
        round: true,
      });
    return finish();
  }

  // The colored bar at the start of a card.
  const before = styleOf(element, "::before");
  if (before.content !== "none" && before.position === "absolute")
    readBox(
      before,
      {
        x: box.x + px(style.borderLeftWidth) + px(before.left),
        y: box.y + px(style.borderTopWidth) + px(before.top),
        width: px(before.width),
        height: px(before.height),
      },
      context.out,
    );
  if (style.display === "list-item")
    readListMarker(element, style, box, context);
  if (style.textDecorationLine !== "none")
    context.decorations = [
      ...context.decorations,
      ...(["underline", "line-through"] as const)
        .filter((line) => style.textDecorationLine.includes(line))
        .map((line) => ({
          line,
          dotted: style.textDecorationStyle === "dotted",
          color: style.textDecorationColor,
        })),
    ];
  // Icons are left out, so text beside one moves into its place. A file's head
  // has no padding of its own there; the gap keeps its name off the edge.
  const icon = element.firstElementChild;
  if (icon?.matches(".material-icons") && !element.closest(".file")) {
    const text = Array.from(element.childNodes).find(
      (node) => node !== icon && node.textContent?.trim(),
    );
    if (text) {
      const range = element.ownerDocument.createRange();
      range.selectNodeContents(text);
      const shift =
        range.getBoundingClientRect().left - icon.getBoundingClientRect().left;
      if (shift > 0)
        context.space = {
          ...context.space,
          left: context.space.left + shift,
        };
    }
  }

  const clips = style.overflowX !== "visible" || style.overflowY !== "visible";
  const taller = element.scrollHeight > element.clientHeight + 1;
  const wider = element.scrollWidth > element.clientWidth + 1;
  const rounded = radii(style, box, px(style.borderTopWidth));
  let group: GroupMark | undefined;
  if (clips && (taller || wider || rounded.some(Boolean))) {
    const inner = {
      x: box.x + px(style.borderLeftWidth),
      y: box.y + px(style.borderTopWidth),
      width: box.width - px(style.borderLeftWidth) - px(style.borderRightWidth),
      height:
        box.height - px(style.borderTopWidth) - px(style.borderBottomWidth),
    };
    group = {
      kind: "group",
      clip: boxPath(inner, rounded),
      alpha: 1,
      marks: [],
    };
    context.visible = overlap(inner, parent.visible);
    if (element.scrollLeft > 0)
      context.left = Math.max(inner.x, parent.left ?? -Infinity);
    if (taller)
      context.limit = {
        top:
          element.scrollTop > 0
            ? Math.max(inner.y, parent.limit?.top ?? -Infinity)
            : parent.limit?.top,
        right: inner.x + inner.width - px(style.paddingRight),
        bottom: Math.min(
          inner.y + inner.height,
          parent.limit?.bottom ?? Infinity,
        ),
        cut: false,
      };
    // A long line of code ends like a cut note, and the rest is left out.
    if (wider)
      context.ellipsis = Math.min(
        inner.x + inner.width,
        parent.ellipsis ?? Infinity,
      );
  }
  const inside = group ? { ...context, out: group.marks } : context;
  for (const child of Array.from(element.childNodes))
    if (child.nodeType === 3) readText(child as Text, style, inside);
    else if (child.nodeType === 1) walk(child as Element, inside);
  // Say that a clipped note goes on, as "Read more" does on the canvas.
  const { limit } = context;
  if (limit && limit !== parent.limit && limit.cut && limit.last)
    ellipsize(limit.last, limit.right - limit.last.x);
  if (group?.marks.length) context.out.push(group);
  finish();
}

/** A user group's outline, without the selection highlight. */
function readGroup(element: Element, context: Context): void {
  const style = styleOf(element);
  const box = map(context.space, element.getBoundingClientRect());
  const width = px(style.borderTopWidth);
  context.out.push({
    kind: "path",
    d: boxPath(
      {
        x: box.x + width / 2,
        y: box.y + width / 2,
        width: box.width - width,
        height: box.height - width,
      },
      radii(style, box),
    ),
    stroke: parsePaint(style.getPropertyValue("--line-strong")),
    width,
    dash: dashes("dashed", width),
  });
  const label = element.querySelector(".node-group__label");
  if (!label) return;
  const start = context.out.length;
  walk(label, context);
  const soft = parsePaint(style.getPropertyValue("--ink-soft"));
  if (soft)
    for (const mark of textMarks(context.out.slice(start))) mark.fill = soft;
}

/** One connection with its arrowhead. */
function readEdge(edge: Element, out: Mark[]): Rect | undefined {
  const path = edge.querySelector<SVGPathElement>(".svelte-flow__edge-path");
  const d = path?.getAttribute("d");
  if (!path || !d) return undefined;
  const style = styleOf(path);
  // Selecting objects also darkens the connections between them.
  const stroke = parsePaint(
    edge.classList.contains("selected")
      ? style.getPropertyValue("--xy-edge-stroke") ||
          style.getPropertyValue("--xy-edge-stroke-default")
      : style.stroke,
  );
  const width = px(style.strokeWidth) || 1;
  const dash = style.strokeDasharray;
  out.push({
    kind: "path",
    d,
    stroke,
    width,
    dash: dash === "none" ? undefined : dash.split(/[\s,]+/).map(px),
  });
  if (path.getAttribute("marker-end")) {
    const length = path.getTotalLength();
    const tip = path.getPointAtLength(length);
    const back = path.getPointAtLength(Math.max(0, length - 1));
    const angle = Math.atan2(tip.y - back.y, tip.x - back.x);
    const at = (along: number, across: number) => [
      tip.x + along * Math.cos(angle) - across * Math.sin(angle),
      tip.y + along * Math.sin(angle) + across * Math.cos(angle),
    ];
    // Svelte Flow's closed arrow at its default size.
    out.push({
      kind: "path",
      d: `${linePath([at(-3.125, -2.5), at(0, 0), at(-3.125, 2.5)])}Z`,
      fill: stroke,
      stroke,
      width: 0.625,
      round: true,
    });
  }
  const box = path.getBBox();
  return {
    x: box.x - 5,
    y: box.y - 5,
    width: box.width + 10,
    height: box.height + 10,
  };
}

/** Which objects a capture shows. A selected project brings its tiles. */
function shownIn({
  document: source,
  only,
}: Pick<CaptureOptions, "document" | "only">): (id: string) => boolean {
  const chosen = only && new Set(only);
  if (chosen)
    for (const tile of source.sessionTiles)
      if (chosen.has(tile.projectId)) chosen.add(tile.id);
  return (id) => !id.startsWith("preview-") && (!chosen || chosen.has(id));
}

/** Whether a file's preview is drawn, or has failed for good. */
function isLoaded(file: Element): boolean {
  if (file.matches("[aria-busy='true']")) return false;
  const frames = Array.from(file.querySelectorAll("iframe"));
  const pages = frames.map((frame) => frame.contentDocument);
  return (
    pages.every(
      (page) => page?.URL === "about:srcdoc" && page.readyState === "complete",
    ) &&
    [file, ...pages].every((part) =>
      Array.from(part?.querySelectorAll("img") ?? []).every(
        (image) => image.complete,
      ),
    )
  );
}

/** How many files in a capture would show no preview yet. */
export function loadingFiles(
  options: Pick<CaptureOptions, "surface" | "document" | "only">,
): number {
  const shown = shownIn(options);
  return Array.from(
    options.surface.querySelectorAll<HTMLElement>(
      ".svelte-flow__node[data-id]",
    ),
  ).filter((node) => {
    const file = shown(node.dataset.id!) && node.querySelector(".file");
    return file && !isLoaded(file);
  }).length;
}

/**
 * Read the canvas as it is laid out now, wherever the view is: staged edits
 * included, proposals and anything private or live left out. Null when there
 * is nothing to show. Synchronous, so later edits cannot change the picture.
 */
export function captureCanvas(options: CaptureOptions): CanvasPicture | null {
  const { surface, document: source, edges, transparent, format } = options;
  const viewport = surface.querySelector<HTMLElement>(".svelte-flow__viewport");
  if (!viewport) return null;
  const origin = viewport.getBoundingClientRect();
  const space: Space = {
    left: origin.left,
    top: origin.top,
    scale: origin.width / viewport.offsetWidth || 1,
    x: 0,
    y: 0,
  };
  const shown = shownIn(options);
  const boxes: Rect[] = [];
  const marks: Mark[] = [];
  const context = (out: Mark[]): Context => ({
    space,
    out,
    decorations: [],
    format,
  });

  const members = groupMembers(source.nodes);
  for (const element of Array.from(
    viewport.querySelectorAll<HTMLElement>(".node-group[data-group]"),
  )) {
    if (!members.get(element.dataset.group!)?.every(shown)) continue;
    readGroup(element, context(marks));
    const box = map(space, element.getBoundingClientRect());
    // Its label sits above the outline.
    boxes.push({ ...box, y: box.y - 22, height: box.height + 22 });
  }

  const layers: { order: number; marks: Mark[] }[] = [];
  const order = (element: Element | null) =>
    element ? Number.parseInt(styleOf(element).zIndex, 10) || 0 : 0;
  const ends = new Map(edges.map((edge) => [edge.id, edge]));
  for (const element of Array.from(
    viewport.querySelectorAll<SVGElement>(".svelte-flow__edge[data-id]"),
  )) {
    const edge = ends.get(element.dataset.id!);
    if (!edge || !shown(edge.source) || !shown(edge.target)) continue;
    const out: Mark[] = [];
    const box = readEdge(element, out);
    if (!box) continue;
    boxes.push(box);
    layers.push({ order: order(element.closest("svg")), marks: out });
  }
  for (const element of Array.from(
    viewport.querySelectorAll<HTMLElement>(".svelte-flow__node[data-id]"),
  )) {
    if (!shown(element.dataset.id!)) continue;
    if (styleOf(element).display === "none") continue;
    const out: Mark[] = [];
    for (const child of Array.from(element.children)) {
      walk(child, context(out));
      // A task card can grow past its node.
      if (!child.matches(SKIPPED))
        boxes.push(map(space, child.getBoundingClientRect()));
    }
    layers.push({ order: order(element), marks: out });
  }
  if (!boxes.length) return null;
  layers.sort((a, b) => a.order - b.order);
  for (const layer of layers) marks.push(...layer.marks);

  const left = Math.min(...boxes.map((box) => box.x)) - MARGIN;
  const top = Math.min(...boxes.map((box) => box.y)) - MARGIN;
  const right = Math.max(...boxes.map((box) => box.x + box.width)) + MARGIN;
  const bottom = Math.max(...boxes.map((box) => box.y + box.height)) + MARGIN;
  return {
    title: source.canvas.title,
    bounds: { x: left, y: top, width: right - left, height: bottom - top },
    background: transparent
      ? undefined
      : parsePaint(styleOf(surface).backgroundColor),
    marks,
  };
}

const POPPINS: Record<string, () => Promise<{ default: string }>> = {
  400: () =>
    import("@fontsource/poppins/files/poppins-latin-400-normal.woff2?inline"),
  500: () =>
    import("@fontsource/poppins/files/poppins-latin-500-normal.woff2?inline"),
  600: () =>
    import("@fontsource/poppins/files/poppins-latin-600-normal.woff2?inline"),
  700: () =>
    import("@fontsource/poppins/files/poppins-latin-700-normal.woff2?inline"),
};

/** The app's own font in the weights used, so the file looks the same anywhere. */
async function usedFonts(marks: Mark[]) {
  const weights = new Set(
    textMarks(marks)
      .filter((mark) => isPoppins(mark.family))
      .map((mark) => mark.weight),
  );
  return Promise.all(
    [...weights]
      .filter((weight) => POPPINS[weight])
      .sort()
      .map(async (weight) => ({
        family: "Poppins",
        weight,
        href: (await POPPINS[weight]!()).default,
      })),
  );
}

/** `reduced` is the share of full size a very large PNG was scaled to. */
export async function encodePicture(
  picture: CanvasPicture,
  format: ImageFormat,
): Promise<{ blob: Blob; reduced?: number }> {
  if (format === "svg")
    return {
      blob: new Blob([pictureSvg(picture, await usedFonts(picture.marks))], {
        type: "image/svg+xml",
      }),
    };
  const scale = pngScale(picture.bounds);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(picture.bounds.width * scale));
  canvas.height = Math.max(1, Math.floor(picture.bounds.height * scale));
  const context = canvas.getContext("2d");
  if (context) paintPicture(context, picture, scale);
  const blob =
    context &&
    (await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    ));
  if (!blob)
    throw new Error("This canvas is too large for a PNG. Use SVG instead");
  return { blob, reduced: scale < 1 ? scale : undefined };
}
