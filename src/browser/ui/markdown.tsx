import {
  memo,
  useState,
  useCallback,
  useRef,
  useEffect,
  useMemo,
  useId,
  createContext,
  useContext,
  createElement,
  type ReactNode,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkGemoji from "remark-gemoji";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import rehypeHighlight from "rehype-highlight";
import { cn } from "../cn";
import { isMac } from "./keycap";
import { Popover, PopoverContent, PopoverAnchor } from "./popover";
import { useGitHubStore, useGitHubSelector } from "../contexts/github";
import { UserHoverCard } from "./user-hover-card";
import {
  Loader2,
  Bold,
  Italic,
  Code,
  Link,
  List,
  ListOrdered,
  Quote,
  Heading2,
  Smile,
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ChevronDown,
  ChevronRight,
  Sun,
  Moon,
  Eye,
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";
import { Dialog, DialogContent, DialogTitle } from "./dialog";
import {
  buildHtmlPreviewSrcDoc,
  clampPreviewHeight,
  extractHtmlPreviewBlocks,
  extractHtmlPreviewSegments,
  HTML_PREVIEW_RESIZE_EVENT,
  HTML_PREVIEW_SANDBOX,
  HTML_PREVIEW_THEME_EVENT,
  isHtmlPreviewLang,
  parsePreviewTitleFromMeta,
  type ExtractedHtmlPreviewBlock,
  type PreviewTheme,
} from "../lib/html-preview";

interface MarkdownProps {
  children: string;
  className?: string;
  emptyState?: React.ReactNode;
  /**
   * Pre-rendered HTML from GitHub's API (via Accept: application/vnd.github.full+json).
   * When provided, this will be rendered instead of parsing markdown.
   * This is needed for private user-attachments which have signed URLs in the HTML.
   */
  html?: string;
  /**
   * Opt-in support for rendering fenced ```html-preview / ```pr-html blocks
   * inside a strictly sandboxed iframe (used for PR descriptions).
   */
  allowHtmlPreview?: boolean;
}

// Pattern to match @mentions (GitHub-style: @username)
const MENTION_REGEX = /@([a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38})/g;

// ============================================================================
// Image Preview Context & Modal
// ============================================================================

interface ImagePreviewContextValue {
  openPreview: (src: string, alt?: string) => void;
}

const ImagePreviewContext = createContext<ImagePreviewContextValue | null>(
  null
);

function useImagePreview() {
  return useContext(ImagePreviewContext);
}

function ImagePreviewProvider({ children }: { children: ReactNode }) {
  const [previewImage, setPreviewImage] = useState<{
    src: string;
    alt?: string;
  } | null>(null);
  const [zoom, setZoom] = useState(1);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [scrollStart, setScrollStart] = useState({ x: 0, y: 0 });

  const openPreview = useCallback((src: string, alt?: string) => {
    setPreviewImage({ src, alt });
    setZoom(1);
  }, []);

  const closePreview = useCallback(() => {
    setPreviewImage(null);
    setZoom(1);
  }, []);

  // Pan/drag handlers
  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (zoom <= 1 || !containerRef.current) return;
      e.preventDefault();
      setIsDragging(true);
      setDragStart({ x: e.clientX, y: e.clientY });
      setScrollStart({
        x: containerRef.current.scrollLeft,
        y: containerRef.current.scrollTop,
      });
    },
    [zoom]
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!isDragging || !containerRef.current) return;
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      containerRef.current.scrollLeft = scrollStart.x - dx;
      containerRef.current.scrollTop = scrollStart.y - dy;
    },
    [isDragging, dragStart, scrollStart]
  );

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
  }, []);

  const handleZoomIn = useCallback(() => {
    setZoom((z) => Math.min(z + 0.25, 4));
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoom((z) => Math.max(z - 0.25, 0.25));
  }, []);

  const handleResetZoom = useCallback(() => {
    setZoom(1);
  }, []);

  // Handle keyboard shortcuts
  useEffect(() => {
    if (!previewImage) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closePreview();
      } else if (e.key === "+" || e.key === "=") {
        handleZoomIn();
      } else if (e.key === "-") {
        handleZoomOut();
      } else if (e.key === "0") {
        handleResetZoom();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    previewImage,
    closePreview,
    handleZoomIn,
    handleZoomOut,
    handleResetZoom,
  ]);

  const contextValue = useMemo(() => ({ openPreview }), [openPreview]);

  return (
    <ImagePreviewContext.Provider value={contextValue}>
      {children}
      <Dialog open={!!previewImage} onOpenChange={() => closePreview()}>
        <DialogContent
          className="!max-w-[90vw] max-h-[90vh] w-auto h-auto p-0 bg-black/95 border-border/50 overflow-hidden flex flex-col gap-0 sm:!max-w-[90vw]"
          showCloseButton={false}
        >
          <DialogTitle className="sr-only">
            {previewImage?.alt || "Image preview"}
          </DialogTitle>
          {previewImage && (
            <>
              {/* Toolbar */}
              <div className="flex items-center justify-between px-3 py-2 bg-black/50 border-b border-white/10">
                <div className="flex items-center gap-1">
                  <button
                    onClick={handleZoomOut}
                    className="p-1.5 rounded bg-white/10 hover:bg-white/20 text-white/80 hover:text-white transition-colors"
                    title="Zoom out (-)"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <span className="text-xs text-white/70 font-mono min-w-[4ch] text-center px-1">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    onClick={handleZoomIn}
                    className="p-1.5 rounded bg-white/10 hover:bg-white/20 text-white/80 hover:text-white transition-colors"
                    title="Zoom in (+)"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                  <button
                    onClick={handleResetZoom}
                    className="p-1.5 rounded bg-white/10 hover:bg-white/20 text-white/80 hover:text-white transition-colors ml-1"
                    title="Reset zoom (0)"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                </div>
                {previewImage.alt && (
                  <span className="text-xs text-white/60 truncate max-w-[40%] px-2">
                    {previewImage.alt}
                  </span>
                )}
                <button
                  onClick={closePreview}
                  className="p-1.5 rounded bg-white/10 hover:bg-white/20 text-white/80 hover:text-white transition-colors"
                  title="Close (Esc)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Image container */}
              <div
                ref={containerRef}
                className={cn(
                  "overflow-auto flex-1 flex items-center justify-center p-4 min-h-0",
                  zoom > 1 && (isDragging ? "cursor-grabbing" : "cursor-grab")
                )}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
              >
                <img
                  src={previewImage.src}
                  alt={previewImage.alt || "Preview"}
                  className={cn(
                    "max-w-[85vw] max-h-[80vh] object-contain transition-transform duration-150 select-none",
                    zoom > 1 && "pointer-events-none"
                  )}
                  style={{
                    transform: `scale(${zoom})`,
                    transformOrigin: "center center",
                  }}
                  draggable={false}
                />
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </ImagePreviewContext.Provider>
  );
}

// ============================================================================
// Sandboxed Rich HTML Preview Frame
// ============================================================================

function getDocumentTheme(): PreviewTheme {
  if (typeof document === "undefined") return "dark";
  const root = document.documentElement;
  const dataTheme = root.getAttribute("data-theme")?.toLowerCase();
  if (dataTheme === "light" || dataTheme === "dark") return dataTheme;
  if (root.classList.contains("light")) return "light";
  if (root.classList.contains("dark")) return "dark";
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches
  ) {
    return "light";
  }
  return "dark";
}

function useResolvedTheme(): PreviewTheme {
  const [theme, setTheme] = useState<PreviewTheme>(() => getDocumentTheme());

  useEffect(() => {
    if (typeof document === "undefined") return;
    const sync = () => setTheme(getDocumentTheme());
    sync();

    const observer =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(sync)
        : null;
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });

    const media =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: light)")
        : null;
    media?.addEventListener("change", sync);

    return () => {
      observer?.disconnect();
      media?.removeEventListener("change", sync);
    };
  }, []);

  return theme;
}

export const HtmlPreviewFrame = memo(function HtmlPreviewFrame({
  html,
  title,
}: {
  html: string;
  title?: string;
}) {
  const reactId = useId();
  const frameId = `pd-html-preview-${reactId}`;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const hostTheme = useResolvedTheme();
  const [themeOverride, setThemeOverride] = useState<PreviewTheme | null>(null);
  const effectiveTheme = themeOverride ?? hostTheme;
  const initialThemeRef = useRef<PreviewTheme>(effectiveTheme);

  const [height, setHeight] = useState<number>(180);
  const [collapsed, setCollapsed] = useState(false);
  const [showSource, setShowSource] = useState(false);

  const srcDoc = useMemo(
    () =>
      buildHtmlPreviewSrcDoc(html, {
        frameId,
        theme: initialThemeRef.current,
      }),
    [html, frameId]
  );

  // Listen for height resize messages strictly from this iframe instance
  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data;
      if (
        !data ||
        typeof data !== "object" ||
        data.type !== HTML_PREVIEW_RESIZE_EVENT ||
        data.frameId !== frameId ||
        typeof data.height !== "number"
      ) {
        return;
      }
      setHeight(clampPreviewHeight(data.height));
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [frameId]);

  // Sync theme changes live without reloading iframe state
  useEffect(() => {
    const target = iframeRef.current?.contentWindow;
    if (!target) return;
    target.postMessage(
      {
        type: HTML_PREVIEW_THEME_EVENT,
        frameId,
        theme: effectiveTheme,
      },
      "*"
    );
  }, [effectiveTheme, frameId, showSource, collapsed]);

  const handleToggleTheme = useCallback(() => {
    setThemeOverride((prev) => {
      const current = prev ?? hostTheme;
      return current === "dark" ? "light" : "dark";
    });
  }, [hostTheme]);

  const label = title?.trim() || "HTML Preview";

  return (
    <div
      className="my-3 border border-border rounded-md overflow-hidden bg-card"
      data-html-preview="true"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs border-b border-border bg-muted/40">
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="flex items-center gap-1.5 min-w-0 text-left font-medium text-foreground/90 hover:text-foreground transition-colors"
          aria-expanded={!collapsed}
        >
          {collapsed ? (
            <ChevronRight className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate">{label}</span>
          <span className="px-1.5 py-0.5 text-[10px] font-normal rounded border border-border text-muted-foreground shrink-0">
            sandboxed
          </span>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {!collapsed && !showSource && (
            <button
              type="button"
              onClick={handleToggleTheme}
              className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              title={`Switch preview to ${effectiveTheme === "dark" ? "light" : "dark"} theme`}
              aria-label={`Switch preview to ${effectiveTheme === "dark" ? "light" : "dark"} theme`}
            >
              {effectiveTheme === "dark" ? (
                <Sun className="w-3.5 h-3.5" />
              ) : (
                <Moon className="w-3.5 h-3.5" />
              )}
            </button>
          )}
          {!collapsed && (
            <button
              type="button"
              onClick={() => setShowSource((s) => !s)}
              className={cn(
                "flex items-center gap-1 px-1.5 py-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors",
                showSource && "bg-accent text-foreground"
              )}
              title={showSource ? "Show rendered preview" : "View HTML source"}
            >
              {showSource ? (
                <>
                  <Eye className="w-3 h-3" />
                  <span>Preview</span>
                </>
              ) : (
                <>
                  <Code className="w-3 h-3" />
                  <span>Source</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {!collapsed &&
        (showSource ? (
          <pre className="!m-0 !rounded-none !border-0 overflow-x-auto p-3 text-xs bg-background">
            <code>{html}</code>
          </pre>
        ) : (
          <iframe
            ref={iframeRef}
            title={label}
            sandbox={HTML_PREVIEW_SANDBOX}
            referrerPolicy="no-referrer"
            srcDoc={srcDoc}
            className="block w-full border-0 bg-transparent"
            style={{ height: `${height}px` }}
          />
        ))}
    </div>
  );
});

// ============================================================================
// HTML with Mentions Component
// ============================================================================
// Parses GitHub's pre-rendered HTML and replaces user-mention links with our
// UserHoverCard component for a rich hover experience.

export interface HtmlNode {
  type: "text" | "element" | "mention" | "html-preview";
  content?: string;
  tag?: string;
  attributes?: Record<string, string>;
  children?: HtmlNode[];
  login?: string;
  title?: string;
}

// Convert CSS string like "color: red; margin-top: 10px" to React style object
function parseStyleString(styleStr: string): Record<string, string> {
  const style: Record<string, string> = {};
  if (!styleStr) return style;

  styleStr.split(";").forEach((declaration) => {
    const [property, value] = declaration.split(":").map((s) => s.trim());
    if (property && value) {
      // Convert kebab-case to camelCase (e.g., margin-top -> marginTop)
      const camelCase = property.replace(/-([a-z])/g, (_, letter) =>
        letter.toUpperCase()
      );
      style[camelCase] = value;
    }
  });

  return style;
}

function getPreviewFromPreElement(
  el: Element
): { html: string; title?: string } | null {
  if (el.tagName.toLowerCase() !== "pre") return null;

  const langAttr = el.getAttribute("lang");
  const codeEl = el.querySelector("code");
  let isPreview = isHtmlPreviewLang(langAttr);

  if (!isPreview && codeEl) {
    const className = codeEl.getAttribute("class") || "";
    const langMatch = className.match(/\blanguage-([a-z0-9_-]+)\b/i);
    if (langMatch && isHtmlPreviewLang(langMatch[1])) {
      isPreview = true;
    }
  }

  if (!isPreview) return null;

  const rawText = (codeEl ?? el).textContent ?? "";
  // GitHub's <pre><code> appends a trailing newline to fenced code blocks
  const html = rawText.endsWith("\n") ? rawText.slice(0, -1) : rawText;
  const title = parsePreviewTitleFromMeta(el.getAttribute("data-meta"));
  return { html, title };
}

function getPreviewFromElement(
  el: Element
): { html: string; title?: string } | null {
  const tag = el.tagName.toLowerCase();

  if (tag === "pre") {
    return getPreviewFromPreElement(el);
  }

  // Handle GitHub wrapper divs like <div class="snippet-clipboard-content"> or <div class="highlight ...">
  if (tag === "div") {
    const className = el.getAttribute("class") || "";
    const isCodeWrapper =
      className.includes("snippet-clipboard-content") ||
      className.includes("highlight-source-html-preview") ||
      className.includes("highlight-source-pr-html");

    if (isCodeWrapper) {
      const preEl = Array.from(el.children).find(
        (child) => child.tagName.toLowerCase() === "pre"
      );
      if (preEl) {
        const directPreview = getPreviewFromPreElement(preEl);
        if (directPreview) return directPreview;
        if (
          className.includes("highlight-source-html-preview") ||
          className.includes("highlight-source-pr-html")
        ) {
          const rawText = preEl.textContent ?? "";
          const html = rawText.endsWith("\n") ? rawText.slice(0, -1) : rawText;
          return {
            html,
            title: parsePreviewTitleFromMeta(preEl.getAttribute("data-meta")),
          };
        }
      }
    }
  }

  // Handle <details> wrapping ONLY an optional <summary> and a single preview block
  if (tag === "details") {
    let summaryText: string | undefined;
    let preview: { html: string; title?: string } | null = null;

    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 3) {
        if ((child.textContent || "").trim() === "") continue;
        return null;
      }
      if (child.nodeType === 1) {
        const childEl = child as Element;
        const childTag = childEl.tagName.toLowerCase();
        if (childTag === "summary" && summaryText === undefined) {
          summaryText = (childEl.textContent || "").trim() || undefined;
          continue;
        }
        const candidate = getPreviewFromElement(childEl);
        if (candidate && !preview) {
          preview = candidate;
          continue;
        }
        // Extra content inside <details> — keep <details> intact
        return null;
      }
    }

    if (preview) {
      return {
        html: preview.html,
        title: preview.title ?? summaryText,
      };
    }
  }

  return null;
}

export function parseHtmlToNodes(
  html: string,
  options?: {
    allowHtmlPreview?: boolean;
    rawBlocks?: ExtractedHtmlPreviewBlock[];
  }
): HtmlNode[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  const allowHtmlPreview = options?.allowHtmlPreview ?? false;
  const nodes = parseNodeList(doc.body.childNodes, allowHtmlPreview);

  if (allowHtmlPreview && options?.rawBlocks && options.rawBlocks.length > 0) {
    const previewNodes: HtmlNode[] = [];
    const collectPreviews = (list: HtmlNode[]) => {
      for (const n of list) {
        if (n.type === "html-preview") {
          previewNodes.push(n);
        } else if (n.children) {
          collectPreviews(n.children);
        }
      }
    };
    collectPreviews(nodes);

    if (previewNodes.length === options.rawBlocks.length) {
      previewNodes.forEach((node, idx) => {
        const raw = options.rawBlocks![idx];
        node.content = raw.html;
        if (raw.title) {
          node.title = raw.title;
        }
      });
    }
  }

  return nodes;
}

function parseNodeList(
  nodes: NodeListOf<ChildNode>,
  allowHtmlPreview: boolean
): HtmlNode[] {
  const result: HtmlNode[] = [];
  nodes.forEach((node) => {
    const parsed = parseNode(node, allowHtmlPreview);
    if (parsed) result.push(parsed);
  });
  return result;
}

function parseNode(node: Node, allowHtmlPreview: boolean): HtmlNode | null {
  if (node.nodeType === 3) {
    const text = node.textContent || "";
    if (!text) return null;
    return { type: "text", content: text };
  }

  if (node.nodeType === 1) {
    const el = node as Element;
    const tag = el.tagName.toLowerCase();

    if (allowHtmlPreview) {
      const preview = getPreviewFromElement(el);
      if (preview) {
        return {
          type: "html-preview",
          content: preview.html,
          title: preview.title,
        };
      }
    }

    // Check if this is a GitHub user-mention link
    if (tag === "a" && el.classList.contains("user-mention")) {
      const href = el.getAttribute("href") || "";
      // Extract username from href like "https://github.com/username"
      const match = href.match(/github\.com\/([a-zA-Z0-9-]+)$/);
      if (match) {
        return {
          type: "mention",
          login: match[1],
          content: el.textContent || `@${match[1]}`,
        };
      }
    }

    // Build attributes map
    const attributes: Record<string, string> = {};
    for (const attr of Array.from(el.attributes)) {
      attributes[attr.name] = attr.value;
    }

    return {
      type: "element",
      tag,
      attributes,
      children: parseNodeList(el.childNodes, allowHtmlPreview),
    };
  }

  return null;
}

function HtmlWithMentions({
  html,
  rawMarkdown,
  allowHtmlPreview = false,
}: {
  html: string;
  rawMarkdown?: string;
  allowHtmlPreview?: boolean;
}) {
  const rawBlocks = useMemo(
    () =>
      allowHtmlPreview && rawMarkdown
        ? extractHtmlPreviewBlocks(rawMarkdown)
        : undefined,
    [allowHtmlPreview, rawMarkdown]
  );

  const nodes = useMemo(
    () => parseHtmlToNodes(html, { allowHtmlPreview, rawBlocks }),
    [html, allowHtmlPreview, rawBlocks]
  );
  const imagePreview = useImagePreview();

  const rendered = useMemo(
    () => renderNodes(nodes, imagePreview?.openPreview),
    [nodes, imagePreview]
  );

  return <>{rendered}</>;
}

function renderNodes(
  nodes: HtmlNode[],
  openPreview?: (src: string, alt?: string) => void
): React.ReactNode {
  return nodes.map((node, index) => renderNode(node, index, openPreview));
}

function renderNode(
  node: HtmlNode,
  key: number,
  openPreview?: (src: string, alt?: string) => void
): React.ReactNode {
  if (node.type === "text") {
    return node.content;
  }

  if (node.type === "html-preview") {
    return (
      <HtmlPreviewFrame
        key={key}
        html={node.content ?? ""}
        title={node.title}
      />
    );
  }

  if (node.type === "mention" && node.login) {
    return (
      <UserHoverCard key={key} login={node.login}>
        <a
          href={`https://github.com/${node.login}`}
          target="_blank"
          rel="noopener noreferrer"
          className="user-mention text-blue-400 hover:underline font-medium"
          onClick={(e) => e.stopPropagation()}
        >
          {node.content}
        </a>
      </UserHoverCard>
    );
  }

  if (node.type === "element" && node.tag) {
    // Filter out problematic attributes that React doesn't like
    const safeAttributes: Record<string, unknown> = {};
    if (node.attributes) {
      for (const [attrName, attrValue] of Object.entries(node.attributes)) {
        // Skip data-* attributes that GitHub adds for their hovercard system
        if (
          attrName.startsWith("data-hovercard") ||
          attrName.startsWith("data-octo")
        ) {
          continue;
        }
        // Convert class to className
        if (attrName === "class") {
          safeAttributes.className = attrValue;
        } else if (attrName === "for") {
          safeAttributes.htmlFor = attrValue;
        } else if (attrName === "style") {
          // Convert CSS string to React style object
          safeAttributes.style = parseStyleString(attrValue);
        } else {
          safeAttributes[attrName] = attrValue;
        }
      }
    }

    // Handle void elements (self-closing) - they cannot have children
    const voidElements = new Set([
      "area",
      "base",
      "br",
      "col",
      "embed",
      "hr",
      "img",
      "input",
      "link",
      "meta",
      "param",
      "source",
      "track",
      "wbr",
    ]);

    // Special handling for images - make them clickable for preview
    if (node.tag === "img" && openPreview) {
      const src = node.attributes?.src;
      const alt = node.attributes?.alt;
      if (src) {
        return (
          <img
            key={key}
            {...(safeAttributes as React.ImgHTMLAttributes<HTMLImageElement>)}
            className={cn(
              safeAttributes.className as string,
              "cursor-pointer hover:opacity-90 transition-opacity"
            )}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openPreview(src, alt);
            }}
          />
        );
      }
    }

    if (voidElements.has(node.tag)) {
      return createElement(node.tag, { key, ...safeAttributes });
    }

    const children = node.children
      ? renderNodes(node.children, openPreview)
      : null;
    return createElement(node.tag, { key, ...safeAttributes }, children);
  }

  return null;
}

const MarkdownChunk = memo(function MarkdownChunk({
  content,
}: {
  content: string;
}) {
  const hasMentions = useMemo(() => {
    const regex = new RegExp(MENTION_REGEX);
    return regex.test(content);
  }, [content]);

  if (!hasMentions) {
    return (
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkGemoji]}
        rehypePlugins={[
          rehypeRaw,
          rehypeSanitize,
          [rehypeHighlight, { detect: true, ignoreMissing: true }],
        ]}
        components={{
          a: ({ href, children, ...props }) => {
            const isExternal = href?.startsWith("http");
            return (
              <a
                href={href}
                target={isExternal ? "_blank" : undefined}
                rel={isExternal ? "noopener noreferrer" : undefined}
                {...props}
              >
                {children}
              </a>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    );
  }

  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkGemoji]}
      rehypePlugins={[
        rehypeRaw,
        rehypeSanitize,
        [rehypeHighlight, { detect: true, ignoreMissing: true }],
      ]}
      components={{
        a: ({ href, children, ...props }) => {
          const isExternal = href?.startsWith("http");
          return (
            <a
              href={href}
              target={isExternal ? "_blank" : undefined}
              rel={isExternal ? "noopener noreferrer" : undefined}
              {...props}
            >
              {children}
            </a>
          );
        },
        p: ({ children, ...props }) => {
          return <p {...props}>{processChildren(children)}</p>;
        },
        li: ({ children, ...props }) => {
          return <li {...props}>{processChildren(children)}</li>;
        },
        td: ({ children, ...props }) => {
          return <td {...props}>{processChildren(children)}</td>;
        },
        th: ({ children, ...props }) => {
          return <th {...props}>{processChildren(children)}</th>;
        },
      }}
    >
      {content}
    </ReactMarkdown>
  );
});

// GitHub-style markdown rendering with @mention support
export const Markdown = memo(function Markdown({
  children,
  className,
  emptyState,
  html,
  allowHtmlPreview = false,
}: MarkdownProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isEmpty, setIsEmpty] = useState(false);

  const segments = useMemo(() => {
    if (html) return null;
    if (!allowHtmlPreview) {
      return [{ type: "markdown" as const, content: children }];
    }
    return extractHtmlPreviewSegments(children);
  }, [children, html, allowHtmlPreview]);

  // Check if rendered content is empty after mount
  useEffect(() => {
    if (containerRef.current && emptyState) {
      const text = containerRef.current.textContent?.trim() || "";
      const hasVisualContent =
        containerRef.current.querySelector(
          "iframe, img, svg, table, hr, [data-html-preview]"
        ) !== null;
      setIsEmpty(text.length === 0 && !hasVisualContent);
    }
  }, [children, html, emptyState, allowHtmlPreview]);

  // If pre-rendered HTML is provided (from GitHub's API with signed attachment URLs), use it
  if (html) {
    return (
      <ImagePreviewProvider>
        {isEmpty && emptyState}
        <div
          ref={containerRef}
          className={cn("markdown-body", className, isEmpty && "hidden")}
        >
          <HtmlWithMentions
            html={html}
            rawMarkdown={children}
            allowHtmlPreview={allowHtmlPreview}
          />
        </div>
      </ImagePreviewProvider>
    );
  }

  return (
    <>
      {isEmpty && emptyState}
      <div
        ref={containerRef}
        className={cn("markdown-body", className, isEmpty && "hidden")}
      >
        {(segments ?? []).map((segment, index) =>
          segment.type === "html-preview" ? (
            <HtmlPreviewFrame
              key={`preview-${index}`}
              html={segment.html}
              title={segment.title}
            />
          ) : (
            <MarkdownChunk key={`md-${index}`} content={segment.content} />
          )
        )}
      </div>
    </>
  );
});

// Helper to process children and wrap @mentions
function processChildren(children: React.ReactNode): React.ReactNode {
  if (!children) return children;

  if (typeof children === "string") {
    return processTextForMentions(children);
  }

  if (Array.isArray(children)) {
    return children.map((child, index) => {
      if (typeof child === "string") {
        return <span key={index}>{processTextForMentions(child)}</span>;
      }
      return child;
    });
  }

  return children;
}

// Process a text string and wrap @mentions with hover cards
function processTextForMentions(text: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  const regex = new RegExp(MENTION_REGEX);
  while ((match = regex.exec(text)) !== null) {
    // Add text before the mention
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    // Add the mention with hover card
    const username = match[1];
    parts.push(
      <UserHoverCard key={key++} login={username}>
        <a
          href={`https://github.com/${username}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-400 hover:underline font-medium"
          onClick={(e) => e.stopPropagation()}
        >
          @{username}
        </a>
      </UserHoverCard>
    );
    lastIndex = match.index + match[0].length;
  }

  // Add remaining text
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts.length === 1 ? parts[0] : parts;
}

// ============================================================================
// Mention Suggestions Context
// ============================================================================

export interface MentionUser {
  login: string;
  avatar_url: string;
  type?: string;
}

interface MentionSuggestionsContextValue {
  suggestedUsers: MentionUser[];
  owner?: string;
  repo?: string;
}

const MentionSuggestionsContext =
  createContext<MentionSuggestionsContextValue | null>(null);

/**
 * Provider for mention suggestions context.
 * Wrap your comment/review forms with this to provide contextual user suggestions.
 */
export function MentionSuggestionsProvider({
  children,
  suggestedUsers,
  owner,
  repo,
}: {
  children: ReactNode;
  suggestedUsers: MentionUser[];
  owner?: string;
  repo?: string;
}) {
  const value = useMemo(
    () => ({ suggestedUsers, owner, repo }),
    [suggestedUsers, owner, repo]
  );
  return (
    <MentionSuggestionsContext.Provider value={value}>
      {children}
    </MentionSuggestionsContext.Provider>
  );
}

function useMentionSuggestions() {
  return useContext(MentionSuggestionsContext);
}

// ============================================================================
// Markdown Editor with Write/Preview tabs (GitHub-style)
// ============================================================================

interface MarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  placeholder?: string;
  minHeight?: string;
  maxHeight?: string;
  autoFocus?: boolean;
  disabled?: boolean;
}

// GitHub-supported emoji reactions
const EMOJI_LIST = [
  { emoji: "😄", name: "smile" },
  { emoji: "😕", name: "confused" },
  { emoji: "❤️", name: "heart" },
  { emoji: "👀", name: "eyes" },
  { emoji: "🚀", name: "rocket" },
  { emoji: "👍", name: "+1" },
  { emoji: "👎", name: "-1" },
  { emoji: "🎉", name: "hooray" },
  { emoji: "🔥", name: "fire" },
  { emoji: "💯", name: "100" },
  { emoji: "✨", name: "sparkles" },
  { emoji: "⚡", name: "zap" },
  { emoji: "🐛", name: "bug" },
  { emoji: "🔧", name: "wrench" },
  { emoji: "📝", name: "memo" },
  { emoji: "✅", name: "check" },
];

export const MarkdownEditor = memo(function MarkdownEditor({
  value,
  onChange,
  onKeyDown,
  placeholder = "Leave a comment...",
  minHeight = "160px", // ~8 lines at default text-sm size
  maxHeight = "50vh",
  autoFocus = false,
  disabled = false,
}: MarkdownEditorProps) {
  const [activeTab, setActiveTab] = useState<"write" | "preview">("write");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);

  // Emoji picker state
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const emojiButtonRef = useRef<HTMLButtonElement>(null);
  const [emojiPickerPosition, setEmojiPickerPosition] = useState({
    top: 0,
    left: 0,
  });

  // Mention autocomplete state
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStart, setMentionStart] = useState<number>(0);
  const [mentionUsers, setMentionUsers] = useState<MentionUser[]>([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const [selectedMentionIndex, setSelectedMentionIndex] = useState(0);
  const [anchorPosition, setAnchorPosition] = useState({ top: 0, left: 0 });

  const github = useGitHubStore();
  const ready = useGitHubSelector((s) => s.ready);

  // Get contextual suggestions from context (if available)
  const mentionContext = useMentionSuggestions();
  const suggestedUsers = mentionContext?.suggestedUsers ?? [];

  useEffect(() => {
    if (autoFocus && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [autoFocus]);

  // Track if user has manually resized the textarea
  const userResizedRef = useRef(false);

  // Auto-resize textarea to fit content (fallback for browsers without field-sizing)
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    // Skip auto-resize if user has manually resized via drag handle
    if (userResizedRef.current) return;

    // Check if browser supports field-sizing (then CSS handles it)
    if (CSS.supports("field-sizing", "content")) return;

    // Reset height to auto to get the correct scrollHeight
    textarea.style.height = "auto";
    // Set height to scrollHeight to fit content
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [value]);

  // Detect manual resize via mouseup on textarea
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    let startHeight = textarea.offsetHeight;

    const handleMouseDown = () => {
      startHeight = textarea.offsetHeight;
    };

    const handleMouseUp = () => {
      // If height changed without value change, user manually resized
      if (textarea.offsetHeight !== startHeight) {
        userResizedRef.current = true;
      }
    };

    textarea.addEventListener("mousedown", handleMouseDown);
    textarea.addEventListener("mouseup", handleMouseUp);

    return () => {
      textarea.removeEventListener("mousedown", handleMouseDown);
      textarea.removeEventListener("mouseup", handleMouseUp);
    };
  }, []);

  // Switch back to write mode when content is cleared externally (like after submit)
  const prevValueRef = useRef(value);
  useEffect(() => {
    // Only switch if value was cleared (had content before, empty now)
    if (prevValueRef.current && !value && activeTab === "preview") {
      setActiveTab("write");
    }
    // Reset manual resize flag when content is cleared (new comment)
    if (prevValueRef.current && !value) {
      userResizedRef.current = false;
    }
    prevValueRef.current = value;
  }, [value, activeTab]);

  // Search for users when mention query changes
  useEffect(() => {
    if (mentionQuery === null || !ready) {
      setMentionUsers([]);
      return;
    }

    const query = mentionQuery.toLowerCase();

    // Filter suggested users first
    const filteredSuggestions = suggestedUsers.filter((u) =>
      u.login.toLowerCase().includes(query)
    );

    // If we have enough local matches or query is empty, use those
    if (filteredSuggestions.length >= 5 || query.length === 0) {
      setMentionUsers(filteredSuggestions.slice(0, 8));
      setMentionLoading(false);
      setSelectedMentionIndex(0);
      return;
    }

    // Show local results immediately while searching
    setMentionUsers(filteredSuggestions);
    setSelectedMentionIndex(0);

    // Only search GitHub if query is at least 1 character
    if (query.length < 1) {
      return;
    }

    const timeout = setTimeout(async () => {
      setMentionLoading(true);
      try {
        const results = await github.searchUsers(mentionQuery);
        const searchResults = results.items.map((u) => ({
          login: u.login,
          avatar_url: u.avatar_url,
          type: u.type,
        }));

        // Merge: suggested users first (filtered), then search results (deduplicated)
        const seen = new Set(
          filteredSuggestions.map((u) => u.login.toLowerCase())
        );
        const merged = [
          ...filteredSuggestions,
          ...searchResults.filter((u) => !seen.has(u.login.toLowerCase())),
        ].slice(0, 8);

        setMentionUsers(merged);
        setSelectedMentionIndex(0);
      } catch (e) {
        console.error("Failed to search users:", e);
        // Keep showing filtered suggestions on error
      } finally {
        setMentionLoading(false);
      }
    }, 150);

    return () => clearTimeout(timeout);
  }, [mentionQuery, ready, github, suggestedUsers]);

  const handleTabChange = useCallback((tab: "write" | "preview") => {
    setActiveTab(tab);
    if (tab === "write") {
      // Focus textarea when switching to write
      setTimeout(() => textareaRef.current?.focus(), 0);
    }
  }, []);

  // Calculate caret position for popover placement
  const updateAnchorPosition = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    // Create a mirror element to calculate position
    const mirror = document.createElement("div");
    const computed = window.getComputedStyle(textarea);

    // Copy styles
    mirror.style.position = "absolute";
    mirror.style.visibility = "hidden";
    mirror.style.whiteSpace = "pre-wrap";
    mirror.style.wordWrap = "break-word";
    mirror.style.font = computed.font;
    mirror.style.padding = computed.padding;
    mirror.style.width = `${textarea.clientWidth}px`;
    mirror.style.lineHeight = computed.lineHeight;

    // Get text up to cursor
    const textBeforeCursor = value.substring(0, textarea.selectionStart);
    mirror.textContent = textBeforeCursor;

    // Add a span to mark cursor position
    const marker = document.createElement("span");
    marker.textContent = "|";
    mirror.appendChild(marker);

    document.body.appendChild(mirror);

    // Get position relative to textarea
    const textareaRect = textarea.getBoundingClientRect();
    const markerRect = marker.getBoundingClientRect();
    const mirrorRect = mirror.getBoundingClientRect();

    const left = markerRect.left - mirrorRect.left;
    const top = markerRect.top - mirrorRect.top + parseInt(computed.lineHeight);

    document.body.removeChild(mirror);

    setAnchorPosition({ top, left });
  }, [value]);

  // Detect @ mentions while typing
  const handleInput = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const newValue = e.target.value;
      onChange(newValue);

      const cursorPos = e.target.selectionStart;
      const textBeforeCursor = newValue.substring(0, cursorPos);

      // Look for @ followed by word characters (including empty string right after @)
      const mentionMatch = textBeforeCursor.match(/@([a-zA-Z0-9-]*)$/);

      if (mentionMatch) {
        const query = mentionMatch[1];
        setMentionQuery(query);
        setMentionStart(cursorPos - query.length - 1); // -1 for @
        updateAnchorPosition();
      } else {
        setMentionQuery(null);
      }
    },
    [onChange, updateAnchorPosition]
  );

  const insertMention = useCallback(
    (username: string) => {
      const textarea = textareaRef.current;
      if (!textarea) return;

      // Replace @query with @username
      const before = value.substring(0, mentionStart);
      const after = value.substring(textarea.selectionStart);
      const newValue = `${before}@${username} ${after}`;

      onChange(newValue);
      setMentionQuery(null);

      // Set cursor after the mention
      const newCursorPos = mentionStart + username.length + 2; // +2 for @ and space
      setTimeout(() => {
        textarea.focus();
        textarea.setSelectionRange(newCursorPos, newCursorPos);
      }, 0);
    },
    [value, mentionStart, onChange]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      // Handle mention autocomplete navigation
      if (mentionQuery !== null && mentionUsers.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSelectedMentionIndex((prev) =>
            prev < mentionUsers.length - 1 ? prev + 1 : prev
          );
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSelectedMentionIndex((prev) => (prev > 0 ? prev - 1 : prev));
          return;
        }
        if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          insertMention(mentionUsers[selectedMentionIndex].login);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setMentionQuery(null);
          return;
        }
      }

      // Handle Tab key for indentation
      if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const textarea = textareaRef.current;
        if (textarea) {
          const start = textarea.selectionStart;
          const end = textarea.selectionEnd;
          const newValue =
            value.substring(0, start) + "  " + value.substring(end);
          onChange(newValue);
          // Restore cursor position after the spaces
          setTimeout(() => {
            textarea.selectionStart = textarea.selectionEnd = start + 2;
          }, 0);
        }
      }

      // Pass through other keyboard events
      onKeyDown?.(e);
    },
    [
      value,
      onChange,
      onKeyDown,
      mentionQuery,
      mentionUsers,
      selectedMentionIndex,
      insertMention,
    ]
  );

  // Close mention popup on blur (with delay to allow click)
  const handleBlur = useCallback(() => {
    setTimeout(() => {
      setMentionQuery(null);
    }, 200);
  }, []);

  const showMentionPopover =
    mentionQuery !== null &&
    (mentionUsers.length > 0 || mentionLoading || suggestedUsers.length > 0);

  // Formatting toolbar actions
  const wrapSelection = useCallback(
    (before: string, after: string) => {
      const textarea = textareaRef.current;
      if (!textarea) return;

      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const selectedText = value.substring(start, end);

      const newValue =
        value.substring(0, start) +
        before +
        selectedText +
        after +
        value.substring(end);

      onChange(newValue);

      // Set cursor position after the inserted text
      setTimeout(() => {
        const newCursorPos = selectedText
          ? start + before.length + selectedText.length + after.length
          : start + before.length;
        textarea.focus();
        textarea.setSelectionRange(
          selectedText ? start + before.length : newCursorPos,
          selectedText
            ? start + before.length + selectedText.length
            : newCursorPos
        );
      }, 0);
    },
    [value, onChange]
  );

  const insertAtLineStart = useCallback(
    (prefix: string) => {
      const textarea = textareaRef.current;
      if (!textarea) return;

      const start = textarea.selectionStart;
      // Find the start of the current line
      const lineStart = value.lastIndexOf("\n", start - 1) + 1;

      const newValue =
        value.substring(0, lineStart) + prefix + value.substring(lineStart);

      onChange(newValue);

      setTimeout(() => {
        const newCursorPos = start + prefix.length;
        textarea.focus();
        textarea.setSelectionRange(newCursorPos, newCursorPos);
      }, 0);
    },
    [value, onChange]
  );

  const insertLink = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selectedText = value.substring(start, end);

    if (selectedText) {
      // Wrap selected text as link text
      const newValue =
        value.substring(0, start) +
        `[${selectedText}](url)` +
        value.substring(end);
      onChange(newValue);
      setTimeout(() => {
        textarea.focus();
        // Select "url" for easy replacement
        const urlStart = start + selectedText.length + 3;
        textarea.setSelectionRange(urlStart, urlStart + 3);
      }, 0);
    } else {
      // Insert placeholder
      const newValue =
        value.substring(0, start) + "[text](url)" + value.substring(end);
      onChange(newValue);
      setTimeout(() => {
        textarea.focus();
        // Select "text" for easy replacement
        textarea.setSelectionRange(start + 1, start + 5);
      }, 0);
    }
  }, [value, onChange]);

  // Insert emoji at cursor position
  const insertEmoji = useCallback(
    (emoji: string) => {
      const textarea = textareaRef.current;
      if (!textarea) return;

      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;

      const newValue = value.substring(0, start) + emoji + value.substring(end);
      onChange(newValue);

      setShowEmojiPicker(false);

      setTimeout(() => {
        const newCursorPos = start + emoji.length;
        textarea.focus();
        textarea.setSelectionRange(newCursorPos, newCursorPos);
      }, 0);
    },
    [value, onChange]
  );

  const handleToggleEmojiPicker = useCallback(() => {
    if (!showEmojiPicker && emojiButtonRef.current) {
      const rect = emojiButtonRef.current.getBoundingClientRect();
      setEmojiPickerPosition({
        top: rect.bottom + 4,
        left: Math.max(8, rect.right - 200), // Align right edge, with min left margin
      });
    }
    setShowEmojiPicker(!showEmojiPicker);
  }, [showEmojiPicker]);

  const toolbarButtons = [
    {
      icon: Heading2,
      label: "Heading",
      shortcut: undefined,
      action: () => insertAtLineStart("## "),
    },
    {
      icon: Bold,
      label: "Bold",
      shortcut: `${isMac ? "⌘" : "Ctrl"}+B`,
      action: () => wrapSelection("**", "**"),
    },
    {
      icon: Italic,
      label: "Italic",
      shortcut: `${isMac ? "⌘" : "Ctrl"}+I`,
      action: () => wrapSelection("_", "_"),
    },
    { type: "separator" as const },
    {
      icon: Code,
      label: "Code",
      shortcut: undefined,
      action: () => wrapSelection("`", "`"),
    },
    {
      icon: Link,
      label: "Link",
      shortcut: `${isMac ? "⌘" : "Ctrl"}+K`,
      action: insertLink,
    },
    { type: "separator" as const },
    {
      icon: List,
      label: "Bulleted list",
      shortcut: undefined,
      action: () => insertAtLineStart("- "),
    },
    {
      icon: ListOrdered,
      label: "Numbered list",
      shortcut: undefined,
      action: () => insertAtLineStart("1. "),
    },
    {
      icon: Quote,
      label: "Quote",
      shortcut: undefined,
      action: () => insertAtLineStart("> "),
    },
  ];

  return (
    <div
      className="markdown-editor rounded-lg overflow-hidden bg-background border border-border focus-within:border-blue-500/50 focus-within:ring-1 focus-within:ring-blue-500/30 transition-all"
      style={{ fontFamily: "var(--font-sans)" }}
    >
      {/* Tab bar with toolbar */}
      <div className="flex items-center justify-between border-b border-border bg-muted/30 px-1">
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => handleTabChange("write")}
            className={cn(
              "px-3 py-2 text-sm font-medium transition-colors relative",
              activeTab === "write"
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
            style={{ fontFamily: "var(--font-sans)" }}
          >
            Write
            {activeTab === "write" && (
              <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-orange-500 rounded-t-full" />
            )}
          </button>
          <button
            type="button"
            onClick={() => handleTabChange("preview")}
            className={cn(
              "px-3 py-2 text-sm font-medium transition-colors relative",
              activeTab === "preview"
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
            style={{ fontFamily: "var(--font-sans)" }}
          >
            Preview
            {activeTab === "preview" && (
              <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-orange-500 rounded-t-full" />
            )}
          </button>
        </div>

        {/* Formatting toolbar - only visible in write mode */}
        {activeTab === "write" && (
          <div className="flex items-center gap-0.5 pr-1">
            {toolbarButtons.map((btn, idx) =>
              btn.type === "separator" ? (
                <div key={idx} className="w-px h-4 bg-border mx-1" />
              ) : (
                <Tooltip key={idx}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={btn.action}
                      className="p-1.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                    >
                      <btn.icon className="w-4 h-4" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="text-xs">
                    {btn.label}
                    {btn.shortcut && (
                      <span className="ml-2 text-muted-foreground">
                        {btn.shortcut}
                      </span>
                    )}
                  </TooltipContent>
                </Tooltip>
              )
            )}
            {/* Emoji picker button */}
            <div className="w-px h-4 bg-border mx-1" />
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  ref={emojiButtonRef}
                  type="button"
                  onClick={handleToggleEmojiPicker}
                  className="p-1.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                >
                  <Smile className="w-4 h-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="text-xs">
                Insert emoji
              </TooltipContent>
            </Tooltip>

            {/* Emoji picker dropdown */}
            {showEmojiPicker && (
              <>
                <div
                  className="fixed inset-0 z-[100]"
                  onClick={() => setShowEmojiPicker(false)}
                />
                <div
                  className="fixed p-2 bg-card border border-border rounded-lg shadow-xl z-[101] grid grid-cols-8 gap-1"
                  style={{
                    top: emojiPickerPosition.top,
                    left: emojiPickerPosition.left,
                  }}
                >
                  {EMOJI_LIST.map(({ emoji, name }) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => insertEmoji(emoji)}
                      className="w-8 h-8 flex items-center justify-center text-lg rounded hover:bg-muted transition-colors"
                      title={name}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Content area */}
      {activeTab === "write" ? (
        <Popover open={showMentionPopover}>
          <div className="relative">
            <PopoverAnchor asChild>
              <span
                ref={anchorRef}
                className="absolute pointer-events-none"
                style={{
                  top: anchorPosition.top,
                  left: anchorPosition.left + 12, // +12 for padding
                }}
              />
            </PopoverAnchor>
            <textarea
              ref={textareaRef}
              value={value}
              onChange={handleInput}
              onKeyDown={handleKeyDown}
              onBlur={handleBlur}
              placeholder={placeholder}
              disabled={disabled}
              className={cn(
                "w-full px-3 py-2 text-sm bg-transparent resize-vertical focus:outline-none",
                "placeholder:text-muted-foreground",
                disabled && "opacity-50 cursor-not-allowed"
              )}
              style={{
                minHeight,
                maxHeight,
                // Use field-sizing for browsers that support it (Chrome 123+, Safari 26.2+)
                // Falls back to JS auto-resize for others
                fieldSizing: "content",
                // overflow: auto is required for resize handle to appear
                overflowY: "auto",
              }}
            />
          </div>
          <PopoverContent
            side="bottom"
            align="start"
            className="w-64 p-1"
            onOpenAutoFocus={(e) => e.preventDefault()}
          >
            {mentionLoading && mentionUsers.length === 0 ? (
              <div className="flex items-center justify-center py-4">
                <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
              </div>
            ) : mentionUsers.length === 0 ? (
              <div className="px-2 py-3 text-sm text-muted-foreground text-center">
                No users found
              </div>
            ) : (
              <div className="max-h-48 overflow-y-auto">
                {mentionUsers.map((user, index) => (
                  <button
                    key={user.login}
                    type="button"
                    className={cn(
                      "w-full flex items-center gap-2 px-2 py-1.5 rounded text-sm text-left transition-colors",
                      index === selectedMentionIndex
                        ? "bg-accent text-accent-foreground"
                        : "hover:bg-muted"
                    )}
                    onClick={() => insertMention(user.login)}
                    onMouseEnter={() => setSelectedMentionIndex(index)}
                  >
                    <img
                      src={user.avatar_url}
                      alt={user.login}
                      className="w-5 h-5 rounded-full"
                    />
                    <span className="font-medium">{user.login}</span>
                    {user.type === "Organization" && (
                      <span className="text-xs text-muted-foreground">org</span>
                    )}
                  </button>
                ))}
                {mentionLoading && (
                  <div className="flex items-center justify-center py-2">
                    <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" />
                  </div>
                )}
              </div>
            )}
          </PopoverContent>
        </Popover>
      ) : (
        <div
          className="px-3 py-2 overflow-auto"
          style={{ minHeight, maxHeight }}
        >
          {value.trim() ? (
            <Markdown className="text-sm">{value}</Markdown>
          ) : (
            <p className="text-sm text-muted-foreground italic">
              Nothing to preview
            </p>
          )}
        </div>
      )}

      {/* Footer hint */}
      <div
        className="px-3 py-2 border-t border-border bg-muted/20"
        style={{ fontFamily: "var(--font-sans)" }}
      >
        <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
          <span>Supports Markdown</span>
          <span className="text-border">·</span>
          <span>
            Type <span className="text-foreground/70">@</span> to mention
          </span>
          <span className="text-border">·</span>
          <span className="inline-flex items-center gap-0.5">
            <kbd
              className="px-1 py-0.5 bg-muted border border-border/50 rounded text-[10px]"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              {isMac ? "⌘" : "Ctrl"}
            </kbd>
            <kbd
              className="px-1 py-0.5 bg-muted border border-border/50 rounded text-[10px]"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              ↵
            </kbd>
            <span className="ml-0.5">to submit</span>
          </span>
        </p>
      </div>
    </div>
  );
});
