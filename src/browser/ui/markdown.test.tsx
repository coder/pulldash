import { test, expect, beforeEach, afterEach } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import * as parse5 from "parse5";
import { AuthProvider } from "../contexts/auth";
import { GitHubProvider } from "../contexts/github";
import { HtmlPreviewFrame, Markdown, parseHtmlToNodes } from "./markdown";
import {
  extractHtmlPreviewBlocks,
  HTML_PREVIEW_SANDBOX,
} from "../lib/html-preview";

// ============================================================================
// Minimal DOMParser shim backed by parse5 for testing GitHub body_html parsing
// ============================================================================

interface Parse5Attr {
  name: string;
  value: string;
}

interface Parse5Node {
  nodeName: string;
  tagName?: string;
  value?: string;
  attrs?: Parse5Attr[];
  childNodes?: Parse5Node[];
}

class MockElement {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly attributes: Array<{ name: string; value: string }>;
  readonly childNodes: Array<MockElement | MockText>;

  constructor(node: Parse5Node) {
    this.tagName = (node.tagName || node.nodeName).toUpperCase();
    this.attributes = (node.attrs || []).map((a) => ({
      name: a.name,
      value: a.value,
    }));
    this.childNodes = wrapNodes(node.childNodes || []);
  }

  get children(): MockElement[] {
    return this.childNodes.filter((n): n is MockElement => n.nodeType === 1);
  }

  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join("");
  }

  get classList() {
    const cls = this.getAttribute("class") || "";
    const parts = new Set(cls.split(/\s+/).filter(Boolean));
    return {
      contains: (name: string) => parts.has(name),
    };
  }

  getAttribute(name: string): string | null {
    const lower = name.toLowerCase();
    const found = this.attributes.find((a) => a.name.toLowerCase() === lower);
    return found ? found.value : null;
  }

  querySelector(selector: string): MockElement | null {
    const target = selector.toLowerCase();
    for (const child of this.children) {
      if (child.tagName.toLowerCase() === target) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }
}

class MockText {
  readonly nodeType = 3;
  readonly textContent: string;

  constructor(value: string) {
    this.textContent = value;
  }
}

function wrapNodes(nodes: Parse5Node[]): Array<MockElement | MockText> {
  const out: Array<MockElement | MockText> = [];
  for (const node of nodes) {
    if (node.nodeName === "#text") {
      out.push(new MockText(node.value || ""));
    } else if (node.tagName) {
      out.push(new MockElement(node));
    }
  }
  return out;
}

function findBody(node: Parse5Node): Parse5Node | null {
  if (node.tagName === "body") return node;
  for (const child of node.childNodes || []) {
    const found = findBody(child);
    if (found) return found;
  }
  return null;
}

class MockDOMParser {
  parseFromString(html: string) {
    const doc = parse5.parse(html) as unknown as Parse5Node;
    const bodyNode = findBody(doc);
    return {
      body: new MockElement(
        bodyNode || { nodeName: "body", tagName: "body", childNodes: [] }
      ),
    };
  }
}

const originalDOMParser = globalThis.DOMParser;

beforeEach(() => {
  globalThis.DOMParser = MockDOMParser as unknown as typeof DOMParser;
});

afterEach(() => {
  globalThis.DOMParser = originalDOMParser;
});

function renderWithProviders(element: React.ReactElement): string {
  return renderToStaticMarkup(
    <AuthProvider>
      <GitHubProvider>{element}</GitHubProvider>
    </AuthProvider>
  );
}

// ============================================================================
// Tests
// ============================================================================

test("HtmlPreviewFrame renders strictly sandboxed iframe without allow-same-origin", () => {
  const markup = renderToStaticMarkup(
    <HtmlPreviewFrame
      title="ARCTIC Summary"
      html={'<style>.card{padding:8px}</style><div class="card">OK</div>'}
    />
  );

  expect(markup).toContain("ARCTIC Summary");
  expect(markup).toContain("sandboxed");
  expect(markup).toContain(`sandbox="${HTML_PREVIEW_SANDBOX}"`);
  expect(markup.toLowerCase()).toContain('referrerpolicy="no-referrer"');
  expect(markup).not.toContain("allow-same-origin");
  expect(markup).not.toContain("allow-top-navigation");
  expect(markup.toLowerCase()).toContain("srcdoc=");
  expect(markup).toContain("Content-Security-Policy");
  expect(markup).toContain("card");
});

test("Markdown fallback renders mixed markdown and sandboxed HTML preview when opted in", () => {
  const md = [
    "## Summary",
    "",
    "Reviewed by @aidan.",
    "",
    "<details>",
    "<summary>Visual Diff</summary>",
    "",
    "```html-preview",
    '<svg width="10" height="10"><circle cx="5" cy="5" r="4"/></svg>',
    "```",
    "",
    "</details>",
    "",
    "```html",
    "<p>Plain HTML snippet</p>",
    "```",
  ].join("\n");

  const markup = renderWithProviders(
    <Markdown allowHtmlPreview>{md}</Markdown>
  );

  expect(markup).toContain("<h2>Summary</h2>");
  expect(markup).toContain("https://github.com/aidan");
  expect(markup).toContain("Visual Diff");
  expect(markup).toContain(
    '<iframe title="Visual Diff" sandbox="allow-scripts"'
  );
  expect(markup).not.toContain("allow-same-origin");
  // Plain ```html stays a normal code block, not a second iframe
  expect(markup.match(/<iframe\b/g)?.length).toBe(1);
  expect(markup).toContain("Plain HTML snippet");
});

test("Markdown keeps html-preview blocks as code when allowHtmlPreview is not enabled", () => {
  const md = ["```html-preview", "<div>Should stay code</div>", "```"].join(
    "\n"
  );

  const markup = renderWithProviders(<Markdown>{md}</Markdown>);
  expect(markup).not.toContain("<iframe");
  expect(markup).toContain("Should stay code");
});

test("parseHtmlToNodes preserves GitHub mentions, images, and regular code while converting html-preview and details-wrapped pr-html", () => {
  const rawBody = [
    "Intro @aidan",
    "",
    '```html-preview title="Coverage Ring"',
    "<style>.ring{stroke:green}</style>",
    '<svg><circle class="ring" r="10"/></svg>',
    "```",
    "",
    "<details>",
    "<summary>Before & After</summary>",
    "",
    "```pr-html",
    '<div data-demo="1">Updated</div>',
    "```",
    "",
    "</details>",
    "",
    "![shot](https://private-user-images.githubusercontent.com/1/shot.png?jwt=abc)",
  ].join("\n");

  const githubBodyHtml = [
    '<p>Intro <a class="user-mention notranslate" href="https://github.com/aidan">@aidan</a></p>',
    '<pre lang="html-preview" data-meta="title=&quot;Coverage Ring&quot;" class="notranslate"><code class="notranslate">&lt;style&gt;.ring{stroke:green}&lt;/style&gt;\n&lt;svg&gt;&lt;circle class="ring" r="10"/&gt;&lt;/svg&gt;\n</code></pre>',
    "<details>",
    "<summary>Before &amp; After</summary>",
    '<pre lang="pr-html" class="notranslate"><code class="notranslate">&lt;div data-demo="1"&gt;Updated&lt;/div&gt;\n</code></pre>',
    "</details>",
    '<div class="highlight highlight-text-html-basic"><pre class="notranslate"><span>&lt;b&gt;code&lt;/b&gt;</span></pre></div>',
    '<p><img src="https://private-user-images.githubusercontent.com/1/shot.png?jwt=abc" alt="shot"></p>',
  ].join("\n");

  const nodes = parseHtmlToNodes(githubBodyHtml, {
    allowHtmlPreview: true,
    rawBlocks: extractHtmlPreviewBlocks(rawBody),
  });

  // Paragraph with @mention preserved
  const introP = nodes.find((n) => n.type === "element" && n.tag === "p");
  expect(
    introP?.children?.some((c) => c.type === "mention" && c.login === "aidan")
  ).toBe(true);

  // Two html-preview blocks extracted with titles and untouched raw HTML
  const previews = nodes.filter((n) => n.type === "html-preview");
  expect(previews).toHaveLength(2);
  expect(previews[0]).toEqual({
    type: "html-preview",
    title: "Coverage Ring",
    content:
      '<style>.ring{stroke:green}</style>\n<svg><circle class="ring" r="10"/></svg>',
  });
  expect(previews[1]).toEqual({
    type: "html-preview",
    title: "Before & After",
    content: '<div data-demo="1">Updated</div>',
  });

  // Regular highlighted HTML code block preserved as element
  expect(
    nodes.some(
      (n) =>
        n.type === "element" &&
        n.tag === "div" &&
        n.attributes?.class?.includes("highlight-text-html-basic")
    )
  ).toBe(true);

  // Full render preserves @mention link, clickable private image, and sandboxed iframes
  const rendered = renderWithProviders(
    <Markdown html={githubBodyHtml} allowHtmlPreview>
      {rawBody}
    </Markdown>
  );

  expect(rendered).toContain("https://github.com/aidan");
  expect(rendered).toContain(
    "https://private-user-images.githubusercontent.com/1/shot.png?jwt=abc"
  );
  expect(rendered).toContain("cursor-pointer");
  expect(rendered.match(/<iframe\b/g)?.length).toBe(2);
  expect(rendered).toContain('sandbox="allow-scripts"');
  expect(rendered).not.toContain("allow-same-origin");
});

test("parseHtmlToNodes keeps <details> wrapper when extra prose accompanies an html-preview block", () => {
  const githubBodyHtml = [
    "<details>",
    "<summary>Notes &amp; Chart</summary>",
    "<p>Context paragraph</p>",
    '<pre lang="html-preview"><code>&lt;div&gt;Chart&lt;/div&gt;\n</code></pre>',
    "</details>",
  ].join("\n");

  const nodes = parseHtmlToNodes(githubBodyHtml, { allowHtmlPreview: true });
  expect(nodes).toHaveLength(1);
  expect(nodes[0].type).toBe("element");
  expect(nodes[0].tag).toBe("details");
  expect(
    nodes[0].children?.some((c) => c.type === "element" && c.tag === "p")
  ).toBe(true);
  expect(
    nodes[0].children?.some(
      (c) => c.type === "html-preview" && c.content === "<div>Chart</div>"
    )
  ).toBe(true);
});
