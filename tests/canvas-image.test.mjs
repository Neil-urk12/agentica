import assert from "node:assert/strict";
import { test } from "node:test";
import { exportFileName } from "../apps/desktop/src/lib/canvas-export.ts";
import {
  boxPath,
  linePath,
  parsePaint,
  pictureSvg,
  pngScale,
  textMarks,
} from "../apps/desktop/src/lib/canvas-image.ts";

const ink = { color: "#14162e", alpha: 1 };
const line = (text, over = {}) => ({
  kind: "text",
  text,
  x: 10,
  y: 20,
  width: 80,
  height: 21,
  baseline: 36,
  family: 'Poppins, "Segoe UI", sans-serif',
  size: 14,
  weight: "400",
  italic: false,
  spacing: 0,
  fill: ink,
  ...over,
});
const picture = (marks, over = {}) => ({
  title: "Board",
  bounds: { x: -32, y: -8.5, width: 300, height: 200 },
  marks,
  ...over,
});

test("computed colors become plain hex with separate opacity", () => {
  for (const [css, expected] of [
    ["rgb(20, 22, 46)", { color: "#14162e", alpha: 1 }],
    ["rgba(255, 0, 0, 0.5)", { color: "#ff0000", alpha: 0.5 }],
    ["rgb(255 0 0 / 50%)", { color: "#ff0000", alpha: 0.5 }],
    ["color(srgb 1 0.5 0 / 0.25)", { color: "#ff8000", alpha: 0.25 }],
    ["color(srgb none 1.2 -0.1)", { color: "#00ff00", alpha: 1 }],
    [" #f7f8fe", { color: "#f7f8fe", alpha: 1 }],
    ["rgba(0, 0, 0, 0)", undefined],
    ["transparent", undefined],
    ["none", undefined],
    ["", undefined],
  ])
    assert.deepEqual(parsePaint(css), expected, css);
});

test("corner radii never exceed half the box", () => {
  assert.equal(boxPath({ x: 0, y: 0, width: 10, height: 4 }), "M0 0H10V4H0Z");
  assert.equal(
    boxPath({ x: 0, y: 0, width: 10, height: 4 }, [99, 0, 0, 1]),
    "M2 0H10L10 0V4L10 4H1A1 1 0 0 1 0 3V2A2 2 0 0 1 2 0Z",
  );
});

test("the SVG holds real text and shapes, escaped, on its own bounds", () => {
  const svg = pictureSvg(
    picture(
      [
        {
          kind: "path",
          d: linePath([
            [0, 0],
            [10.123, 5],
          ]),
          stroke: { color: "#ff0000", alpha: 0.5 },
          width: 2,
          dash: [6, 4],
          round: true,
        },
        {
          kind: "group",
          clip: "M0 0H5V5H0Z",
          alpha: 0.75,
          marks: [line('</text><script>alert("x")</script> & 研究 🧭')],
        },
        {
          kind: "image",
          x: 1,
          y: 2,
          width: 3,
          height: 4,
          href: "data:image/png;base64,AAAA",
        },
      ],
      { title: "A < B", background: { color: "#eef0fa", alpha: 1 } },
    ),
  );
  assert.match(
    svg,
    /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="300" height="200" viewBox="-32 -8\.5 300 200">/,
  );
  assert.match(svg, /<title>A &lt; B<\/title>/);
  assert.match(svg, /<path d="M-32 -8\.5H268V191\.5H-32Z" fill="#eef0fa"\/>/);
  assert.match(
    svg,
    /d="M0 0L10\.12 5" fill="none" stroke="#ff0000" stroke-opacity="0\.5" stroke-width="2" stroke-dasharray="6 4" stroke-linecap="round"/,
  );
  assert.match(svg, /<clipPath id="clip-1"><path d="M0 0H5V5H0Z"\/>/);
  assert.match(svg, /<g clip-path="url\(#clip-1\)" opacity="0\.75">/);
  assert.match(
    svg,
    /&lt;\/text&gt;&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; &amp; 研究 🧭<\/text>/,
  );
  assert.match(svg, /<image [^>]*href="data:image\/png;base64,AAAA"\/>/);
  assert.doesNotMatch(svg, /<script|foreignObject/);
});

test("characters XML cannot hold do not break the file", () => {
  const svg = pictureSvg(picture([line("a\u0000b\u000bc\ud800d\uffff\te")]));
  assert.match(svg, />abc\ufffdd\te<\/text>/);
});

test("a transparent picture has no background shape, and fonts are embedded", () => {
  const svg = pictureSvg(picture([line("Hi")]), [
    { family: "Poppins", weight: "400", href: "data:font/woff2;base64,AA" },
  ]);
  assert.doesNotMatch(svg, /<path/);
  assert.match(
    svg,
    /<style>@font-face\{font-family:"Poppins";font-weight:400;src:url\(data:font\/woff2;base64,AA\) format\("woff2"\)\}<\/style>/,
  );
});

test("a PNG is twice the canvas size until the bitmap would be too large", () => {
  const scale = (width, height) => pngScale({ x: 0, y: 0, width, height });
  assert.equal(scale(800, 600), 2);
  assert.equal(scale(32_000, 100), 0.5);
  const big = scale(10_000, 10_000);
  assert.ok(big < 1 && (10_000 * big) ** 2 <= 64_000_001);
});

test("text marks are found inside nested groups", () => {
  const nested = {
    kind: "group",
    alpha: 1,
    marks: [line("one"), { kind: "group", alpha: 1, marks: [line("two")] }],
  };
  assert.deepEqual(
    textMarks([nested, line("three")]).map((mark) => mark.text),
    ["one", "two", "three"],
  );
});

test("image names are safe and end in the chosen format", () => {
  for (const [title, extension, expected] of [
    ["Research café 図", "png", "Research café 図.png"],
    ["Board.PNG", "png", "Board.png"],
    ["Board.png", "svg", "Board.png.svg"],
    ["../a/b:c", "svg", "abc.svg"],
    ["CON", "png", "_CON.png"],
    ["  ", "svg", "canvas.svg"],
  ])
    assert.equal(exportFileName(title, extension), expected, title);
});
