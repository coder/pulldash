import { test, expect } from "bun:test";
import {
  extractHtmlPreviewSegments,
  extractHtmlPreviewBlocks,
  parsePreviewTitleFromMeta,
  buildHtmlPreviewSrcDoc,
  clampPreviewHeight,
  HTML_PREVIEW_SANDBOX,
  HTML_PREVIEW_CSP,
  HTML_PREVIEW_MIN_HEIGHT,
  HTML_PREVIEW_MAX_HEIGHT,
  HTML_PREVIEW_RESIZE_EVENT,
  HTML_PREVIEW_THEME_EVENT,
} from "./html-preview";

test("extractHtmlPreviewSegments returns plain markdown unchanged when no preview blocks exist", () => {
  const md = [
    "## Summary",
    "Hello @aidan",
    "",
    "```html",
    "<div class='plain'>Not a preview</div>",
    "```",
  ].join("\n");

  const segments = extractHtmlPreviewSegments(md);
  expect(segments).toEqual([{ type: "markdown", content: md }]);
  expect(extractHtmlPreviewBlocks(md)).toEqual([]);
});

test("extractHtmlPreviewSegments extracts html-preview and pr-html blocks mixed with markdown", () => {
  const md = [
    "Intro by @aidan",
    "",
    '```html-preview title="ARCTIC Card"',
    "<style>.box { color: red; }</style>",
    '<div class="box">Hello</div>',
    "```",
    "",
    "Middle notes with ![img](https://example.com/a.png)",
    "",
    "~~~PR-HTML title='SVG Chart'",
    '<svg width="20" height="20"><circle cx="10" cy="10" r="8" /></svg>',
    "~~~",
    "",
    "Outro paragraph.",
  ].join("\n");

  const segments = extractHtmlPreviewSegments(md);
  expect(segments).toHaveLength(5);
  expect(segments[0]).toEqual({
    type: "markdown",
    content: "Intro by @aidan\n",
  });
  expect(segments[1]).toEqual({
    type: "html-preview",
    lang: "html-preview",
    html: '<style>.box { color: red; }</style>\n<div class="box">Hello</div>',
    title: "ARCTIC Card",
    wrappedInDetails: false,
  });
  expect(segments[2]).toEqual({
    type: "markdown",
    content: "\nMiddle notes with ![img](https://example.com/a.png)\n",
  });
  expect(segments[3]).toEqual({
    type: "html-preview",
    lang: "pr-html",
    html: '<svg width="20" height="20"><circle cx="10" cy="10" r="8" /></svg>',
    title: "SVG Chart",
    wrappedInDetails: false,
  });
  expect(segments[4]).toEqual({
    type: "markdown",
    content: "\nOutro paragraph.",
  });
});

test("extractHtmlPreviewSegments unwraps <details> wrapping a single preview block and preserves summary title", () => {
  const md = [
    "Before",
    "",
    "<details>",
    "<summary>Visual Walkthrough (HTML Preview)</summary>",
    "",
    "```html-preview",
    "<section>Walkthrough</section>",
    "```",
    "",
    "</details>",
    "",
    "After",
  ].join("\n");

  const segments = extractHtmlPreviewSegments(md);
  expect(segments).toHaveLength(3);
  expect(segments[0]).toEqual({ type: "markdown", content: "Before\n" });
  expect(segments[1]).toEqual({
    type: "html-preview",
    lang: "html-preview",
    html: "<section>Walkthrough</section>",
    title: "Visual Walkthrough (HTML Preview)",
    wrappedInDetails: true,
  });
  expect(segments[2]).toEqual({ type: "markdown", content: "\nAfter" });
});

test("extractHtmlPreviewSegments handles inline <details><summary> and strips inline HTML tags from summary", () => {
  const md = [
    "<details open><summary><strong>Interactive</strong> Diff</summary>",
    "```pr-html",
    "<div>Body</div>",
    "```",
    "</details>",
  ].join("\n");

  const blocks = extractHtmlPreviewBlocks(md);
  expect(blocks).toEqual([
    {
      lang: "pr-html",
      html: "<div>Body</div>",
      title: "Interactive Diff",
      wrappedInDetails: true,
    },
  ]);
});

test("extractHtmlPreviewSegments keeps outer <details> when it contains extra prose alongside the preview", () => {
  const md = [
    "<details>",
    "<summary>Extra Context</summary>",
    "",
    "Some explanatory prose.",
    "",
    "```html-preview",
    "<div>Inside</div>",
    "```",
    "",
    "</details>",
  ].join("\n");

  const segments = extractHtmlPreviewSegments(md);
  expect(segments).toHaveLength(3);
  expect(segments[0].type).toBe("markdown");
  expect(segments[1]).toEqual({
    type: "html-preview",
    lang: "html-preview",
    html: "<div>Inside</div>",
    title: undefined,
    wrappedInDetails: false,
  });
  expect(segments[2]).toEqual({
    type: "markdown",
    content: "\n</details>",
  });
});

test("extractHtmlPreviewSegments ignores html-preview fences nested inside outer non-preview code blocks", () => {
  const md = [
    "````markdown",
    "```html-preview",
    "<div>Documentation example</div>",
    "```",
    "````",
  ].join("\n");

  const segments = extractHtmlPreviewSegments(md);
  expect(segments).toEqual([{ type: "markdown", content: md }]);
  expect(extractHtmlPreviewBlocks(md)).toEqual([]);
});

test("extractHtmlPreviewSegments supports 4-backtick preview fences containing triple backticks", () => {
  const md = [
    "````html-preview",
    "<pre>```js\nconst x = 1;\n```</pre>",
    "````",
  ].join("\n");

  const blocks = extractHtmlPreviewBlocks(md);
  expect(blocks).toHaveLength(1);
  expect(blocks[0].html).toBe("<pre>```js\nconst x = 1;\n```</pre>");
});

test("parsePreviewTitleFromMeta parses quoted and unquoted titles", () => {
  expect(parsePreviewTitleFromMeta('title="Before & After"')).toBe(
    "Before & After"
  );
  expect(parsePreviewTitleFromMeta("title='Demo Card'")).toBe("Demo Card");
  expect(parsePreviewTitleFromMeta("title=Overview")).toBe("Overview");
  expect(parsePreviewTitleFromMeta("foo=bar")).toBeUndefined();
  expect(parsePreviewTitleFromMeta("")).toBeUndefined();
});

test("HTML_PREVIEW_SANDBOX allows scripts without allow-same-origin or top navigation", () => {
  const tokens = HTML_PREVIEW_SANDBOX.split(/\s+/);
  expect(tokens).toContain("allow-scripts");
  expect(tokens).not.toContain("allow-same-origin");
  expect(tokens).not.toContain("allow-top-navigation");
  expect(tokens).not.toContain("allow-forms");
  expect(tokens).not.toContain("allow-popups");
});

test("buildHtmlPreviewSrcDoc wraps HTML fragments with CSP, theme attributes, and resize bridge", () => {
  const doc = buildHtmlPreviewSrcDoc(
    "<style>.hi{color:red}</style><div class='hi'>Hi</div>",
    { frameId: "frame-1", theme: "dark" }
  );

  expect(doc).toContain("<!doctype html>");
  expect(doc).toContain('data-theme="dark"');
  expect(doc).toContain(`content="${HTML_PREVIEW_CSP}"`);
  expect(doc).toContain("default-src 'none'");
  expect(doc).toContain(
    "<div id=\"__pulldash_preview_root__\"><style>.hi{color:red}</style><div class='hi'>Hi</div></div>"
  );
  expect(doc).toContain(HTML_PREVIEW_RESIZE_EVENT);
  expect(doc).toContain(HTML_PREVIEW_THEME_EVENT);
  expect(doc).toContain('"frame-1"');
});

test("buildHtmlPreviewSrcDoc injects CSP, theme, and bridge into full HTML documents", () => {
  const fullHtml = [
    "<!DOCTYPE html>",
    "<html>",
    "<head><title>Walkthrough</title></head>",
    "<body><main>Report</main></body>",
    "</html>",
  ].join("\n");

  const doc = buildHtmlPreviewSrcDoc(fullHtml, {
    frameId: "frame-full",
    theme: "light",
  });

  expect(doc).toContain('<html data-theme="light" class="light">');
  expect(doc).toContain(`content="${HTML_PREVIEW_CSP}"`);
  expect(doc).toContain("<title>Walkthrough</title>");
  expect(doc).toContain("<main>Report</main>");
  expect(doc).toContain('"frame-full"');
  expect(doc.indexOf(HTML_PREVIEW_RESIZE_EVENT)).toBeLessThan(
    doc.indexOf("</body>")
  );
});

test("clampPreviewHeight clamps non-finite, small, and huge values", () => {
  expect(clampPreviewHeight(NaN)).toBe(HTML_PREVIEW_MIN_HEIGHT);
  expect(clampPreviewHeight(10)).toBe(HTML_PREVIEW_MIN_HEIGHT);
  expect(clampPreviewHeight(320.2)).toBe(321);
  expect(clampPreviewHeight(999999)).toBe(HTML_PREVIEW_MAX_HEIGHT);
});
