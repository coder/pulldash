// ============================================================================
// Rich HTML Preview Block Extraction & Sandboxed srcDoc Builder
// ============================================================================
// Supports opt-in fenced ```html-preview and ```pr-html blocks in PR bodies
// (including when wrapped inside <details><summary>...</summary>...</details>
// so github.com stays tidy), rendered inside a strictly sandboxed iframe.

export type HtmlPreviewLang = "html-preview" | "pr-html";
export type PreviewTheme = "dark" | "light";

export type MarkdownSegment =
  | {
      type: "markdown";
      content: string;
    }
  | {
      type: "html-preview";
      lang: HtmlPreviewLang;
      html: string;
      title?: string;
      wrappedInDetails: boolean;
    };

export interface ExtractedHtmlPreviewBlock {
  lang: HtmlPreviewLang;
  html: string;
  title?: string;
  wrappedInDetails: boolean;
}

/**
 * Strict iframe sandbox policy:
 * NEVER combine "allow-same-origin" with "allow-scripts" — doing so would let
 * untrusted PR HTML access Pulldash's origin and localStorage GitHub tokens.
 */
export const HTML_PREVIEW_SANDBOX = "allow-scripts" as const;

export const HTML_PREVIEW_MIN_HEIGHT = 48;
export const HTML_PREVIEW_MAX_HEIGHT = 4000;
export const HTML_PREVIEW_RESIZE_EVENT =
  "pulldash:html-preview:resize" as const;
export const HTML_PREVIEW_THEME_EVENT = "pulldash:html-preview:theme" as const;

const PREVIEW_LANGS = new Set<string>(["html-preview", "pr-html"]);

export function isHtmlPreviewLang(
  lang: string | null | undefined
): lang is HtmlPreviewLang {
  if (!lang) return false;
  return PREVIEW_LANGS.has(lang.trim().toLowerCase());
}

/**
 * Parse an optional title from a fenced code block's info string metadata,
 * e.g. `html-preview title="ARCTIC Walkthrough"` or `pr-html title='Diagram'`.
 */
export function parsePreviewTitleFromMeta(
  meta: string | null | undefined
): string | undefined {
  if (!meta) return undefined;
  const trimmed = meta.trim();
  if (!trimmed) return undefined;

  const quotedMatch = trimmed.match(/title\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (quotedMatch) {
    const value = (quotedMatch[1] ?? quotedMatch[2] ?? "").trim();
    return value || undefined;
  }

  const unquotedMatch = trimmed.match(/title\s*=\s*([^\s]+)/i);
  if (unquotedMatch) {
    const value = unquotedMatch[1].trim();
    return value || undefined;
  }

  return undefined;
}

interface RawFenceBlock {
  startLine: number;
  endLine: number;
  lang: HtmlPreviewLang;
  meta: string;
  html: string;
}

/**
 * Scan markdown line-by-line for CommonMark fenced code blocks (backticks or
 * tildes) and return only top-level `html-preview` / `pr-html` blocks.
 * Properly skips fences nested inside outer non-preview code fences.
 */
function findPreviewFences(lines: string[]): RawFenceBlock[] {
  const blocks: RawFenceBlock[] = [];

  let activeFence: {
    char: "`" | "~";
    length: number;
    startLine: number;
    lang: HtmlPreviewLang | null;
    meta: string;
    contentLines: string[];
  } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (!activeFence) {
      const openMatch = line.match(/^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$/);
      if (!openMatch) continue;

      const fenceChars = openMatch[1];
      const fenceChar = fenceChars[0] as "`" | "~";
      const infoString = openMatch[2].trim();

      // CommonMark: backtick info strings cannot contain backticks
      if (fenceChar === "`" && infoString.includes("`")) {
        continue;
      }

      const [rawLang = "", ...rest] = infoString.split(/\s+/);
      const lang = isHtmlPreviewLang(rawLang)
        ? (rawLang.toLowerCase() as HtmlPreviewLang)
        : null;

      activeFence = {
        char: fenceChar,
        length: fenceChars.length,
        startLine: i,
        lang,
        meta: rest.join(" "),
        contentLines: [],
      };
      continue;
    }

    // Check for closing fence: same char, at least as long, only trailing spaces
    const closeRegex = new RegExp(
      `^[ \\t]{0,3}${activeFence.char}{${activeFence.length},}[ \\t]*$`
    );
    if (closeRegex.test(line)) {
      if (activeFence.lang) {
        blocks.push({
          startLine: activeFence.startLine,
          endLine: i,
          lang: activeFence.lang,
          meta: activeFence.meta,
          html: activeFence.contentLines.join("\n"),
        });
      }
      activeFence = null;
      continue;
    }

    if (activeFence.lang) {
      activeFence.contentLines.push(line);
    }
  }

  return blocks;
}

interface DetailsWrapper {
  startLine: number;
  endLine: number;
  summary?: string;
}

/**
 * Check if a fence block is the sole content inside a `<details>...</details>`
 * wrapper (ignoring blank lines and an optional `<summary>...</summary>`).
 * When true, returns the outer line bounds and summary text so Pulldash can
 * unwrap the `<details>` and render the live preview card open with that title.
 */
function findEnclosingDetailsWrapper(
  lines: string[],
  fenceStart: number,
  fenceEnd: number,
  minStartLine: number
): DetailsWrapper | null {
  // Scan backwards for optional <summary>...</summary> and opening <details...>
  let cursor = fenceStart - 1;
  while (cursor >= minStartLine && lines[cursor].trim() === "") {
    cursor--;
  }

  let summary: string | undefined;
  let openDetailsLine = -1;

  // Check if `<details><summary>...</summary>` is on a single line, or across lines
  if (cursor >= minStartLine) {
    const trimmed = lines[cursor].trim();

    // Case 1: single line `<details ...><summary>Title</summary>`
    const combinedMatch = trimmed.match(
      /^<details(?:\s[^>]*)?>\s*<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary>$/i
    );
    if (combinedMatch) {
      openDetailsLine = cursor;
      summary = stripHtmlTags(combinedMatch[1]).trim() || undefined;
    } else if (/^<details(?:\s[^>]*)?>$/i.test(trimmed)) {
      // Case 2: `<details>` with no summary
      openDetailsLine = cursor;
    } else if (/<\/summary>$/i.test(trimmed)) {
      // Case 3: `<summary>...</summary>` (single or multi-line), preceded by `<details>`
      const summaryLines: string[] = [];
      let sCursor = cursor;
      let foundSummaryOpen = false;
      while (sCursor >= minStartLine) {
        const sLine = lines[sCursor].trim();
        summaryLines.unshift(sLine);
        if (/^<summary(?:\s[^>]*)?>/i.test(sLine)) {
          foundSummaryOpen = true;
          break;
        }
        // Handle `<details><summary>...` spanning multiple lines
        if (/^<details(?:\s[^>]*)?>\s*<summary(?:\s[^>]*)?>/i.test(sLine)) {
          openDetailsLine = sCursor;
          foundSummaryOpen = true;
          break;
        }
        sCursor--;
      }

      if (!foundSummaryOpen) return null;

      const joinedSummary = summaryLines.join(" ");
      const summaryMatch = joinedSummary.match(
        /<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary>/i
      );
      summary = summaryMatch
        ? stripHtmlTags(summaryMatch[1]).trim() || undefined
        : undefined;

      if (openDetailsLine === -1) {
        let dCursor = sCursor - 1;
        while (dCursor >= minStartLine && lines[dCursor].trim() === "") {
          dCursor--;
        }
        if (
          dCursor >= minStartLine &&
          /^<details(?:\s[^>]*)?>$/i.test(lines[dCursor].trim())
        ) {
          openDetailsLine = dCursor;
        }
      }
    }
  }

  if (openDetailsLine === -1) return null;

  // Scan forwards past blank lines for closing `</details>`
  let closeCursor = fenceEnd + 1;
  while (closeCursor < lines.length && lines[closeCursor].trim() === "") {
    closeCursor++;
  }

  if (
    closeCursor >= lines.length ||
    !/^<\/details>$/i.test(lines[closeCursor].trim())
  ) {
    return null;
  }

  return {
    startLine: openDetailsLine,
    endLine: closeCursor,
    summary,
  };
}

function stripHtmlTags(text: string): string {
  return text.replace(/<[^>]*>/g, "");
}

/**
 * Split raw markdown into ordered markdown and opt-in `html-preview` / `pr-html`
 * segments. Preserves all surrounding markdown intact and unwraps `<details>`
 * blocks that exist solely to hide a preview block on github.com.
 */
export function extractHtmlPreviewSegments(
  markdown: string
): MarkdownSegment[] {
  if (!markdown) return [];

  const normalized = markdown.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const fences = findPreviewFences(lines);

  if (fences.length === 0) {
    return [{ type: "markdown", content: markdown }];
  }

  const segments: MarkdownSegment[] = [];
  let cursorLine = 0;

  for (const fence of fences) {
    const detailsWrapper = findEnclosingDetailsWrapper(
      lines,
      fence.startLine,
      fence.endLine,
      cursorLine
    );

    const blockStart = detailsWrapper
      ? detailsWrapper.startLine
      : fence.startLine;
    const blockEnd = detailsWrapper ? detailsWrapper.endLine : fence.endLine;

    if (blockStart > cursorLine) {
      const mdChunk = lines.slice(cursorLine, blockStart).join("\n");
      if (mdChunk.trim().length > 0) {
        segments.push({ type: "markdown", content: mdChunk });
      }
    }

    const metaTitle = parsePreviewTitleFromMeta(fence.meta);
    const title = metaTitle ?? detailsWrapper?.summary;

    segments.push({
      type: "html-preview",
      lang: fence.lang,
      html: fence.html,
      title,
      wrappedInDetails: detailsWrapper !== null,
    });

    cursorLine = blockEnd + 1;
  }

  if (cursorLine < lines.length) {
    const remaining = lines.slice(cursorLine).join("\n");
    if (remaining.trim().length > 0) {
      segments.push({ type: "markdown", content: remaining });
    }
  }

  return segments;
}

/**
 * Convenience helper returning only the extracted preview blocks in order.
 */
export function extractHtmlPreviewBlocks(
  markdown: string
): ExtractedHtmlPreviewBlock[] {
  return extractHtmlPreviewSegments(markdown)
    .filter(
      (seg): seg is Extract<MarkdownSegment, { type: "html-preview" }> =>
        seg.type === "html-preview"
    )
    .map(({ lang, html, title, wrappedInDetails }) => ({
      lang,
      html,
      title,
      wrappedInDetails,
    }));
}

export function clampPreviewHeight(height: number): number {
  if (!Number.isFinite(height)) return HTML_PREVIEW_MIN_HEIGHT;
  return Math.min(
    HTML_PREVIEW_MAX_HEIGHT,
    Math.max(HTML_PREVIEW_MIN_HEIGHT, Math.ceil(height))
  );
}

/**
 * Defensive CSP for sandboxed PR HTML previews.
 * Allows self-contained inline styles, inline scripts, inline SVG, canvas,
 * and data:/https: images/fonts while blocking network exfiltration (fetch,
 * XHR, WebSockets, form submission, external scripts).
 */
export const HTML_PREVIEW_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "script-src 'unsafe-inline'",
  "img-src data: https: blob:",
  "font-src data: https:",
  "media-src data: https:",
].join("; ");

function buildBaseThemeStyles(): string {
  return `<style data-pulldash-base>
:root,
:root[data-theme="dark"] {
  color-scheme: dark;
  --pd-bg: #171717;
  --pd-surface: #212121;
  --pd-fg: #f5f5f5;
  --pd-muted: #a3a3a3;
  --pd-border: rgba(255, 255, 255, 0.12);
  --pd-accent: #60a5fa;
  --bg: var(--pd-bg);
  --surface: var(--pd-surface);
  --fg: var(--pd-fg);
  --muted: var(--pd-muted);
  --border: var(--pd-border);
  --accent: var(--pd-accent);
}
:root[data-theme="light"] {
  color-scheme: light;
  --pd-bg: #ffffff;
  --pd-surface: #f6f8fa;
  --pd-fg: #1f2328;
  --pd-muted: #59636e;
  --pd-border: rgba(31, 35, 40, 0.15);
  --pd-accent: #0969da;
  --bg: var(--pd-bg);
  --surface: var(--pd-surface);
  --fg: var(--pd-fg);
  --muted: var(--pd-muted);
  --border: var(--pd-border);
  --accent: var(--pd-accent);
}
*, *::before, *::after {
  box-sizing: border-box;
}
html {
  margin: 0;
  padding: 0;
  height: auto;
  background: var(--pd-bg);
  color: var(--pd-fg);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif;
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
body {
  margin: 0;
  padding: 16px;
  height: auto;
  background: transparent;
  color: inherit;
  overflow-x: auto;
  overflow-y: hidden;
}
#__pulldash_preview_root__ {
  display: flow-root;
}
img, svg, canvas, video {
  max-width: 100%;
}
</style>`;
}

function buildBridgeScript(frameId: string): string {
  const safeFrameId = JSON.stringify(frameId);
  const resizeEvent = JSON.stringify(HTML_PREVIEW_RESIZE_EVENT);
  const themeEvent = JSON.stringify(HTML_PREVIEW_THEME_EVENT);

  return `<script data-pulldash-bridge>
(function () {
  var frameId = ${safeFrameId};
  var lastHeight = -1;

  function measureHeight() {
    var root = document.getElementById("__pulldash_preview_root__");
    var body = document.body;
    if (!body) return 0;

    if (root) {
      var style = window.getComputedStyle(body);
      var padTop = parseFloat(style.paddingTop) || 0;
      var padBottom = parseFloat(style.paddingBottom) || 0;
      var rect = root.getBoundingClientRect();
      return Math.ceil(Math.max(rect.height, root.scrollHeight) + padTop + padBottom);
    }

    var bodyRect = body.getBoundingClientRect();
    return Math.ceil(Math.max(bodyRect.height, body.scrollHeight, body.offsetHeight));
  }

  function postHeight() {
    var h = measureHeight();
    if (h > 0 && h !== lastHeight) {
      lastHeight = h;
      window.parent.postMessage({ type: ${resizeEvent}, frameId: frameId, height: h }, "*");
    }
  }

  window.addEventListener("message", function (event) {
    var data = event && event.data;
    if (!data || data.type !== ${themeEvent} || data.frameId !== frameId) return;
    var theme = data.theme === "light" ? "light" : "dark";
    var el = document.documentElement;
    el.setAttribute("data-theme", theme);
    el.classList.toggle("dark", theme === "dark");
    el.classList.toggle("light", theme === "light");
    postHeight();
  });

  if (typeof ResizeObserver !== "undefined") {
    var ro = new ResizeObserver(function () {
      postHeight();
    });
    if (document.body) ro.observe(document.body);
    var rootEl = document.getElementById("__pulldash_preview_root__");
    if (rootEl) ro.observe(rootEl);
  }

  if (typeof MutationObserver !== "undefined" && document.body) {
    var mo = new MutationObserver(function () {
      postHeight();
    });
    mo.observe(document.body, { childList: true, subtree: true, attributes: true });
  }

  window.addEventListener("load", postHeight);
  window.addEventListener("resize", postHeight);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(postHeight).catch(function () {});
  }
  requestAnimationFrame(postHeight);
  postHeight();
})();
</script>`;
}

/**
 * Build a complete, self-contained HTML document for `<iframe srcDoc>`.
 * Supports both HTML fragments and full `<!doctype html><html>...</html>` docs.
 */
export function buildHtmlPreviewSrcDoc(
  rawHtml: string,
  options: { frameId: string; theme: PreviewTheme }
): string {
  const { frameId, theme } = options;
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${HTML_PREVIEW_CSP}">`;
  const baseStyles = buildBaseThemeStyles();
  const bridgeScript = buildBridgeScript(frameId);

  const isFullDocument = /<!doctype\s+html|<html[\s>]/i.test(rawHtml);

  if (!isFullDocument) {
    return [
      "<!doctype html>",
      `<html lang="en" data-theme="${theme}" class="${theme}">`,
      "<head>",
      '<meta charset="UTF-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
      cspMeta,
      baseStyles,
      "</head>",
      "<body>",
      `<div id="__pulldash_preview_root__">${rawHtml}</div>`,
      bridgeScript,
      "</body>",
      "</html>",
    ].join("\n");
  }

  // Full HTML document: inject theme attributes on <html>, CSP + base styles in <head>,
  // and resize bridge right before </body>.
  let doc = rawHtml;

  if (/<html\b[^>]*>/i.test(doc)) {
    doc = doc.replace(/<html\b([^>]*)>/i, (_match, attrs: string) => {
      let nextAttrs = attrs;
      if (!/\bdata-theme\s*=/i.test(nextAttrs)) {
        nextAttrs += ` data-theme="${theme}"`;
      }
      if (!/\bclass\s*=/i.test(nextAttrs)) {
        nextAttrs += ` class="${theme}"`;
      }
      return `<html${nextAttrs}>`;
    });
  }

  const headInject = `${cspMeta}\n${baseStyles}`;
  if (/<head\b[^>]*>/i.test(doc)) {
    doc = doc.replace(/<head\b[^>]*>/i, (match) => `${match}\n${headInject}`);
  } else if (/<html\b[^>]*>/i.test(doc)) {
    doc = doc.replace(
      /<html\b[^>]*>/i,
      (match) => `${match}\n<head>\n${headInject}\n</head>`
    );
  } else {
    doc = `<head>\n${headInject}\n</head>\n${doc}`;
  }

  if (/<\/body>/i.test(doc)) {
    doc = doc.replace(/<\/body>/i, `${bridgeScript}\n</body>`);
  } else if (/<\/html>/i.test(doc)) {
    doc = doc.replace(/<\/html>/i, `${bridgeScript}\n</html>`);
  } else {
    doc = `${doc}\n${bridgeScript}`;
  }

  return doc;
}
