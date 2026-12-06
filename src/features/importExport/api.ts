import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { Note } from "../notes/types";

const canvasFilters = [{ name: "花笺自由笔记", extensions: ["json"] }];

export async function importCanvasNote(): Promise<Note | null> {
  const path = await open({ multiple: false, directory: false, filters: canvasFilters });
  return typeof path === "string" ? invoke("notes_import_canvas", { path }) : null;
}

export async function exportCanvasNote(note: ExportableNote): Promise<boolean> {
  const path = await save({ defaultPath: (safeFileStem(note.title) || "自由笔记") + ".floral-canvas.json", filters: canvasFilters });
  if (typeof path !== "string") return false;
  await invoke("notes_export_canvas", { id: note.id, path });
  return true;
}

const markdownFilters = [{ name: "Markdown", extensions: ["md"] }];

interface ExportableNote {
  id: string;
  title: string;
}

export async function importMarkdownNote(): Promise<Note | null> {
  const path = await open({
    multiple: false,
    directory: false,
    filters: markdownFilters,
  });

  if (typeof path !== "string") {
    return null;
  }

  return invoke("notes_import_markdown", { path });
}

export async function exportMarkdownNote(note: ExportableNote): Promise<boolean> {
  const path = await save({
    defaultPath: markdownFileName(note.title),
    filters: markdownFilters,
  });

  if (typeof path !== "string") {
    return false;
  }

  await invoke("notes_export_markdown", { id: note.id, path });
  return true;
}

function markdownFileName(title: string): string {
  const safeTitle = safeFileStem(title) || "无标题笔记";
  return `${safeTitle}.md`;
}

function safeFileStem(value: string): string {
  return Array.from(value.trim(), (ch) => (ch.charCodeAt(0) < 32 ? "?" : ch))
    .join("")
    .replace(/[<>:"/\\|?*]+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
}
