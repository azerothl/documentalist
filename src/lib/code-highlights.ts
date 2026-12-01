import { all, common, createLowlight } from "lowlight";
import type { TipTapDoc, TipTapNode } from "./types";

const lowlight = createLowlight({ ...common, powershell: all.powershell });
const maxBlockLength = 8_000;
const maxPageLength = 32_000;

type CodeSegment = [text: string, scopes: string[]];
type HighlightNode = ReturnType<typeof lowlight.highlight>["children"][number];

function collectSegments(
  nodes: HighlightNode[],
  scopes: string[],
  segments: CodeSegment[],
) {
  for (const node of nodes) {
    if (node.type === "text") {
      segments.push([node.value, scopes]);
    } else if (node.type === "element") {
      const className = node.properties.className;
      const classes = Array.isArray(className)
        ? className.filter((name): name is string => typeof name === "string")
        : [];
      collectSegments(node.children, [...scopes, ...classes], segments);
    }
  }
}

/** Code tokens keyed by each block's dotted path of zero-based child indices. */
export function highlightPublishedCode(doc: TipTapDoc) {
  const highlights: Record<string, CodeSegment[]> = {};
  let remaining = maxPageLength;

  function visit(nodes: TipTapNode[], parent: string) {
    for (const [index, node] of nodes.entries()) {
      if (!remaining) return;
      const path = parent ? `${parent}.${index}` : String(index);
      if (node.type !== "codeBlock") {
        visit(node.content ?? [], path);
        continue;
      }

      const language = node.attrs?.language;
      if (typeof language !== "string") continue;
      const grammar = language.trim().toLowerCase();
      if (!lowlight.registered(grammar)) continue;
      const source = (node.content ?? []).map((child) => child.text ?? "").join("");
      if (!source || source.length > maxBlockLength || source.length > remaining) continue;

      remaining -= source.length;
      try {
        const segments: CodeSegment[] = [];
        collectSegments(lowlight.highlight(grammar, source).children, [], segments);
        highlights[path] = segments;
      } catch {
        // The widget falls back to the original code when a grammar fails.
      }
    }
  }

  visit(doc.content ?? [], "");
  return highlights;
}
