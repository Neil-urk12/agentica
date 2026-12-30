/**
 * A canvas picture as plain vector marks. One picture is written as SVG or
 * painted to a bitmap, so both formats show the same thing. It uses real text
 * and shapes, never embedded HTML, so other drawing tools can open the SVG.
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A color any SVG reader understands, with its opacity kept apart. */
export interface Paint {
  color: string;
  alpha: number;
}

export interface PathMark {
  kind: "path";
  d: string;
  fill?: Paint;
  stroke?: Paint;
  width?: number;
  dash?: number[];
  round?: boolean;
}

export interface TextMark extends Rect {
  kind: "text";
  text: string;
  /** Where the letters sit; `y` is the top of their box. */
  baseline: number;
  family: string;
  size: number;
  weight: string;
  italic: boolean;
  spacing: number;
  fill: Paint;
}

export interface ImageMark extends Rect {
  kind: "image";
  /** The picture as a data URL, for an SVG. A PNG paints `source`. */
  href?: string;
  source: CanvasImageSource;
}

export interface GroupMark {
  kind: "group";
  clip?: string;
  alpha: number;
  marks: Mark[];
}

export type Mark = PathMark | TextMark | ImageMark | GroupMark;

export interface CanvasPicture {
  title: string;
  /** The area shown, in canvas units. */
  bounds: Rect;
  background?: Paint;
  marks: Mark[];
}

/** Sharp on dense screens and in documents. */
const PNG_SCALE = 2;
/** Browsers refuse larger bitmaps, or return them blank. */
const MAX_PNG_SIDE = 16_000;
const MAX_PNG_PIXELS = 64_000_000;

const hex = (value: number) =>
  Math.round(Math.min(1, Math.max(0, value)) * 255)
    .toString(16)
    .padStart(2, "0");

/** A computed CSS color; undefined when nothing would be painted. */
export function parsePaint(css: string): Paint | undefined {
  const value = css.trim();
  if (!value || value === "none" || value === "transparent") return undefined;
  const rgb = /^rgba?\(([^)]+)\)$/.exec(value);
  const srgb = /^color\(srgb ([^)]+)\)$/.exec(value);
  const parts = (rgb ?? srgb)?.[1]!.split(/[\s,/]+/).filter(Boolean);
  if (!parts || parts.length < 3) return { color: value, alpha: 1 };
  const [red, green, blue, opacity = 1] = parts.map((part) =>
    part === "none"
      ? 0
      : part.endsWith("%")
        ? Number.parseFloat(part) / 100
        : Number(part),
  ) as [number, number, number, number?];
  if (!opacity) return undefined;
  const unit = rgb ? 255 : 1;
  return {
    color: `#${hex(red / unit)}${hex(green / unit)}${hex(blue / unit)}`,
    alpha: Math.min(1, opacity),
  };
}

/** Short enough to keep files small, precise enough for sharp zooming. */
export const round = (value: number) => Math.round(value * 100) / 100 || 0;

/** A rectangle with one radius per corner, clockwise from the top left. */
export function boxPath(
  { x, y, width, height }: Rect,
  radii: number[] = [0, 0, 0, 0],
): string {
  const n = round;
  const limit = Math.min(width, height) / 2;
  const [tl, tr, br, bl] = radii.map((radius) =>
    Math.max(0, Math.min(radius, limit)),
  ) as [number, number, number, number];
  const right = x + width;
  const bottom = y + height;
  if (!tl && !tr && !br && !bl)
    return `M${n(x)} ${n(y)}H${n(right)}V${n(bottom)}H${n(x)}Z`;
  const corner = (radius: number, toX: number, toY: number) =>
    radius
      ? `A${n(radius)} ${n(radius)} 0 0 1 ${n(toX)} ${n(toY)}`
      : `L${n(toX)} ${n(toY)}`;
  return [
    `M${n(x + tl)} ${n(y)}H${n(right - tr)}`,
    corner(tr, right, y + tr),
    `V${n(bottom - br)}`,
    corner(br, right - br, bottom),
    `H${n(x + bl)}`,
    corner(bl, x, bottom - bl),
    `V${n(y + tl)}`,
    corner(tl, x + tl, y),
    "Z",
  ].join("");
}

export function ellipsePath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): string {
  const n = round;
  const arc = `A${n(rx)} ${n(ry)} 0 0 1 `;
  return `M${n(cx - rx)} ${n(cy)}${arc}${n(cx + rx)} ${n(cy)}${arc}${n(cx - rx)} ${n(cy)}Z`;
}

export function linePath(points: readonly (readonly number[])[]): string {
  return points
    .map(([x, y], index) => `${index ? "L" : "M"}${round(x!)} ${round(y!)}`)
    .join("");
}

/** Drop what XML cannot hold at all, then escape the rest. */
function escapeXml(text: string): string {
  return text
    .replace(/[^\P{Cc}\t\n\r]|[\ufffe\uffff]/gu, "")
    .replace(/\p{Cs}/gu, "\ufffd")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function attributes(values: Record<string, string | number | undefined>) {
  return Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(
      ([name, value]) =>
        ` ${name}="${typeof value === "number" ? round(value) : escapeXml(value!)}"`,
    )
    .join("");
}

const opacity = (alpha: number) => (alpha < 1 ? alpha : undefined);

/** Fonts are data URLs, so the file needs nothing from the network. */
export function pictureSvg(
  picture: CanvasPicture,
  fonts: { family: string; weight: string; href: string }[] = [],
): string {
  const { bounds, background } = picture;
  const lines: string[] = [];
  let clips = 0;
  const write = (mark: Mark): void => {
    if (mark.kind === "path")
      lines.push(
        `<path${attributes({
          d: mark.d,
          fill: mark.fill?.color ?? "none",
          "fill-opacity": mark.fill && opacity(mark.fill.alpha),
          stroke: mark.stroke?.color,
          "stroke-opacity": mark.stroke && opacity(mark.stroke.alpha),
          "stroke-width": mark.stroke && mark.width,
          "stroke-dasharray": mark.dash?.map(round).join(" "),
          "stroke-linecap": mark.round ? "round" : undefined,
          "stroke-linejoin": mark.round ? "round" : undefined,
        })}/>`,
      );
    else if (mark.kind === "text")
      lines.push(
        `<text${attributes({
          x: mark.x,
          y: mark.baseline,
          "font-family": mark.family,
          "font-size": mark.size,
          "font-weight": mark.weight,
          "font-style": mark.italic ? "italic" : undefined,
          "letter-spacing": mark.spacing || undefined,
          fill: mark.fill.color,
          "fill-opacity": opacity(mark.fill.alpha),
          // Keeps lines inside their boxes when a reader lacks the font.
          textLength: mark.width,
          lengthAdjust: "spacingAndGlyphs",
          "xml:space": "preserve",
        })}>${escapeXml(mark.text)}</text>`,
      );
    else if (mark.kind === "image")
      lines.push(
        `<image${attributes({
          x: mark.x,
          y: mark.y,
          width: mark.width,
          height: mark.height,
          href: mark.href,
        })}/>`,
      );
    else {
      const id = mark.clip === undefined ? undefined : `clip-${++clips}`;
      if (id)
        lines.push(
          `<clipPath id="${id}"><path${attributes({ d: mark.clip })}/></clipPath>`,
        );
      lines.push(
        `<g${attributes({
          "clip-path": id && `url(#${id})`,
          opacity: opacity(mark.alpha),
        })}>`,
      );
      mark.marks.forEach(write);
      lines.push("</g>");
    }
  };
  if (background) write({ kind: "path", d: boxPath(bounds), fill: background });
  picture.marks.forEach(write);
  const faces = fonts
    .map(
      ({ family, weight, href }) =>
        `@font-face{font-family:"${family}";font-weight:${weight};src:url(${href}) format("woff2")}`,
    )
    .join("");
  const size = `${round(bounds.width)} ${round(bounds.height)}`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg"${attributes({
      width: bounds.width,
      height: bounds.height,
      viewBox: `${round(bounds.x)} ${round(bounds.y)} ${size}`,
    })}>`,
    `<title>${escapeXml(picture.title)}</title>`,
    ...(faces ? [`<style>${faces}</style>`] : []),
    ...lines,
    "</svg>",
    "",
  ].join("\n");
}

/** Pixels per canvas unit: two, or less when the bitmap would be too large. */
export function pngScale({ width, height }: Rect): number {
  return Math.min(
    PNG_SCALE,
    MAX_PNG_SIDE / Math.max(width, height),
    Math.sqrt(MAX_PNG_PIXELS / (width * height)),
  );
}

export const cssFont = (
  mark: Pick<TextMark, "italic" | "weight" | "size" | "family">,
) =>
  `${mark.italic ? "italic " : ""}${mark.weight} ${mark.size}px ${mark.family}`;

export function paintPicture(
  context: CanvasRenderingContext2D,
  picture: CanvasPicture,
  scale: number,
): void {
  const { bounds, background } = picture;
  const draw = (mark: Mark, alpha: number): void => {
    if (mark.kind === "path") {
      const path = new Path2D(mark.d);
      if (mark.fill) {
        context.globalAlpha = alpha * mark.fill.alpha;
        context.fillStyle = mark.fill.color;
        context.fill(path);
      }
      if (mark.stroke && mark.width) {
        context.globalAlpha = alpha * mark.stroke.alpha;
        context.strokeStyle = mark.stroke.color;
        context.lineWidth = mark.width;
        context.lineCap = mark.round ? "round" : "butt";
        context.lineJoin = mark.round ? "round" : "miter";
        context.setLineDash(mark.dash ?? []);
        context.stroke(path);
      }
    } else if (mark.kind === "text") {
      context.globalAlpha = alpha * mark.fill.alpha;
      context.fillStyle = mark.fill.color;
      context.font = cssFont(mark);
      context.letterSpacing = `${mark.spacing}px`;
      context.fillText(mark.text, mark.x, mark.baseline);
    } else if (mark.kind === "image") {
      context.globalAlpha = alpha;
      context.drawImage(mark.source, mark.x, mark.y, mark.width, mark.height);
    } else {
      context.save();
      if (mark.clip !== undefined) context.clip(new Path2D(mark.clip));
      for (const child of mark.marks) draw(child, alpha * mark.alpha);
      context.restore();
    }
  };
  context.save();
  context.scale(scale, scale);
  context.translate(-bounds.x, -bounds.y);
  if (background)
    draw({ kind: "path", d: boxPath(bounds), fill: background }, 1);
  for (const mark of picture.marks) draw(mark, 1);
  context.restore();
}

/** Every text mark, clipped or not. */
export function textMarks(marks: Mark[]): TextMark[] {
  return marks.flatMap((mark) =>
    mark.kind === "text"
      ? [mark]
      : mark.kind === "group"
        ? textMarks(mark.marks)
        : [],
  );
}
