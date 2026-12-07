import { fromMarkdown } from "mdast-util-from-markdown";
import { sourceLines } from "../notes/bookmarks";

export interface OutlineHeading {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
  offset: number;
  line: number;
}

export interface OutlineTreeNode extends OutlineHeading {
  children: OutlineTreeNode[];
}

type MdastNode = ReturnType<typeof fromMarkdown> | ReturnType<typeof fromMarkdown>["children"][number];

function headingPlainText(node: MdastNode): string {
  switch (node.type) {
    case "text":
    case "inlineCode":
      return node.value;
    case "image":
      return node.alt ?? "";
    case "break":
      return " ";
    default:
      if ("children" in node && Array.isArray(node.children)) {
        return node.children.map((child) => headingPlainText(child as MdastNode)).join("");
      }
      return "";
  }
}

export function extractOutline(content: string): OutlineHeading[] {
  if (!content.trim()) return [];
  const tree = fromMarkdown(content);
  const lines = sourceLines(content);
  const headings: OutlineHeading[] = [];

  for (const node of tree.children) {
    if (node.type !== "heading") continue;
    const text = headingPlainText(node).replace(/\s+/g, " ").trim();
    if (!text) continue;
    const line = node.position?.start.line ?? 1;
    const offset = lines[line - 1]?.offset ?? node.position?.start.offset ?? 0;
    const level = Math.min(6, Math.max(1, node.depth)) as OutlineHeading["level"];
    headings.push({ level, text, offset, line });
  }

  return headings;
}

export function buildOutlineTree(headings: OutlineHeading[]): OutlineTreeNode[] {
  const roots: OutlineTreeNode[] = [];
  const stack: OutlineTreeNode[] = [];

  for (const heading of headings) {
    const node: OutlineTreeNode = { ...heading, children: [] };
    while (stack.length > 0 && stack[stack.length - 1].level >= node.level) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].children.push(node);
    }
    stack.push(node);
  }

  return roots;
}

export function collectParentOffsets(nodes: OutlineTreeNode[]): number[] {
  const offsets: number[] = [];
  const visit = (items: OutlineTreeNode[]) => {
    for (const item of items) {
      if (item.children.length > 0) {
        offsets.push(item.offset);
        visit(item.children);
      }
    }
  };
  visit(nodes);
  return offsets;
}
