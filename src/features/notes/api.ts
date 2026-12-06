import { invoke } from "@tauri-apps/api/core";
import type { CanvasContent } from "./types";
import type { EditorDocument } from "../markdown/documentModel";
import type { Note, NoteDropPosition, NoteGroupTarget, NoteIcon, NoteMetadata, NoteReorderEntry, SaveNoteRequest } from "./types";

export function listNotes(): Promise<NoteMetadata[]> {
  return invoke("notes_list");
}

export async function getNote(id: string): Promise<Note> {
  const note = await invoke<Note>("notes_get", { id });
  return note.kind === "canvas" ? note : { ...note, styleDocument: await getNoteStyles(id) };
}

export function reloadNoteTree(id: string): Promise<{
  note: Note;
  styleDocument: EditorDocument | null;
  notes: NoteMetadata[];
  refreshedCount: number;
  unreadCount: number;
}> {
  return invoke("notes_reload_tree", { id });
}

export function saveCanvas(id: string | null, request: CanvasContent & {
  title: string; revision?: number; parentId?: string | null;
}): Promise<Note> {
  return invoke("notes_save_canvas", { id, request });
}

export function createNote(request: SaveNoteRequest): Promise<Note> {
  return invoke("notes_create", { request });
}

export function updateNote(id: string, request: SaveNoteRequest, expectedUpdatedAt?: string): Promise<Note> {
  return invoke("notes_update", expectedUpdatedAt ? { id, request, expectedUpdatedAt } : { id, request });
}

export function saveGroupedNote(id: string | null, request: SaveNoteRequest, group: NoteGroupTarget, expectedUpdatedAt?: string): Promise<Note> {
  return invoke("notes_save_grouped", expectedUpdatedAt ? { id, request, group, expectedUpdatedAt } : { id, request, group });
}

export function deleteNote(id: string): Promise<void> {
  return invoke("notes_delete", { id });
}

export function readFileBase64(path: string): Promise<string> {
  return invoke("read_file", { path });
}

export function moveNote(
  id: string,
  targetId: string,
  position: NoteDropPosition,
): Promise<void> {
  return invoke("notes_move", { id, targetId, position });
}

export function setNoteIcon(id: string, icon: NoteIcon | null): Promise<void> {
  return invoke("notes_set_icon", { id, icon });
}

export function reorderNotes(orders: NoteReorderEntry[]): Promise<void> {
  return invoke("notes_reorder", { orders });
}

export function getErrorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return "操作失败";
}

/** The content snapshot lets callers detect a stale sidecar without dropping it. */
export function getNoteStyles(id: string): Promise<EditorDocument | null> {
  return invoke("notes_get_styles", { id });
}

export function saveNoteStyles(id: string, document: EditorDocument): Promise<void> {
  return invoke("notes_save_styles", { id, document });
}

export interface HistoryEntry {
  stamp: string;
  size: number;
  preview: string;
}

export interface TrashEntry {
  key: string;
  deletedAt: string;
  title: string;
  count: number;
}

export function listNoteHistory(id: string): Promise<HistoryEntry[]> {
  return invoke("notes_history_list", { id });
}

export function readNoteHistory(id: string, stamp: string): Promise<string> {
  return invoke("notes_history_read", { id, stamp });
}

export function restoreNoteHistory(id: string, stamp: string): Promise<Note> {
  return invoke("notes_history_restore", { id, stamp });
}

export function listTrash(): Promise<TrashEntry[]> {
  return invoke("notes_trash_list");
}

export function restoreTrash(key: string): Promise<Note> {
  return invoke("notes_trash_restore", { key });
}

export function purgeTrash(key?: string): Promise<void> {
  return invoke("notes_trash_purge", { key: key ?? null });
}

export interface SearchHit {
  id: string;
  snippet: string;
}

export function searchNotes(query: string): Promise<SearchHit[]> {
  return invoke("notes_search", { query });
}

export function backupLibrary(target: string): Promise<string> {
  return invoke("notes_backup_library", { target });
}
