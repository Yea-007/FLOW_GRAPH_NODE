import type { EditorDocument } from "../markdown/documentModel";

export type NoteIcon = { type: "emoji" | "image"; value: string };

export type NoteDropPosition = "before" | "after" | "inside";

export type NoteGroupTarget =
  | { type: "existing"; id: string }
  | { type: "named"; title: string }
  | { type: "root" };

export type NoteKind = "markdown" | "canvas";

export interface TextBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height?: number;
  layer?: number;
  text: string;
  html?: string;
}

export interface CanvasBackground {
  pattern: "plain" | "ruled" | "grid" | "dots";
  spacing?: number;
  lineColor?: string;
  color?: string;
  image?: string;
  fit?: "contain" | "cover" | "tile";
  opacity?: number;
}

export interface CanvasPoint { x: number; y: number }

export interface CanvasStroke {
  id: string;
  points: CanvasPoint[];
  color: string;
  width: number;
  highlighter: boolean;
}

export type CanvasItem = CanvasPoint & { id: string; width: number; height?: number; layer?: number } & (
  | { type: "image" | "printout"; name: string; data: string }
  | { type: "attachment"; name: string; data: string }
  | { type: "link"; name: string; url: string }
  | { type: "table"; cells: string[][] }
  | { type: "formula"; source: string }
);

export interface CanvasContent {
  boxes: TextBox[];
  background?: CanvasBackground;
  items?: CanvasItem[];
  strokes?: CanvasStroke[];
}

export interface CanvasFile extends CanvasContent {
  version: number;
  id: string;
  title: string;
  revision: number;
}

export interface NoteMetadata {
  kind?: NoteKind;
  id: string;
  title: string;
  fileName: string;
  createdAt: string;
  updatedAt: string;
  wordCount: number;
  preview: string;
  parentId: string | null;
  sortOrder: number;
  icon?: NoteIcon | null;
}

export interface Note extends Omit<NoteMetadata, "preview"> {
  content: string;
  canvas?: CanvasFile;
  styleDocument?: EditorDocument | null;
}

export interface SaveNoteRequest {
  title: string;
  content: string;
  parentId?: string | null;
}

export interface NoteTreeNode extends NoteMetadata {
  children: NoteTreeNode[];
}

export interface NoteReorderEntry {
  id: string;
  sortOrder: number;
}
