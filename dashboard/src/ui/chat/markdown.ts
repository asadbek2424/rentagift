import { marked } from "marked";
import DOMPurify from "dompurify";

/** AI javobi: Markdown → xavfsiz HTML (DOMPurify). Havolalar yangi oynada, kod bloklari — nusxa tugmasi bilan (ChatOverlay). */
marked.setOptions({ gfm: true, breaks: true });

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    const href = node.getAttribute("href") ?? "";
    if (!/^(https?:|mailto:)/i.test(href)) node.removeAttribute("href");
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
});

export function renderMarkdown(src: string): string {
  const html = marked.parse(src, { async: false }) as string;
  return DOMPurify.sanitize(html, { FORBID_TAGS: ["style", "iframe", "form", "input", "img"], FORBID_ATTR: ["style"] });
}
