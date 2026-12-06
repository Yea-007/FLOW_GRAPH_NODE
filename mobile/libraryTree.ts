import { getDisplayTitle } from "../src/features/notes/noteUtils";

export interface Entry {
  id: string;
  kind: "markdown" | "canvas";
  title: string;
  preview: string;
  updated: number;
  parentId?: string;
}

interface LibraryRow {
  note: Entry;
  depth: number;
  hasChildren: boolean;
  path?: string;
}

export function libraryRows(
  entries: Entry[],
  expanded: ReadonlySet<string>,
  search: string,
  matchedIds?: ReadonlySet<string>,
): LibraryRow[] {
  const notes = new Map(entries.map(note => [note.id, note]));
  const children = new Map<string, Entry[]>();
  const roots: Entry[] = [];
  for (const note of entries) {
    const parent = note.parentId;
    if (!parent || parent === note.id || !notes.has(parent)) {
      roots.push(note);
      continue;
    }
    const siblings = children.get(parent) ?? [];
    siblings.push(note);
    children.set(parent, siblings);
  }

  const query = search.trim().toLocaleLowerCase();
  if (query) {
    return entries.flatMap(note => {
      const path: string[] = [];
      const ancestors = new Set([note.id]);
      let parent = note.parentId;
      while (parent && !ancestors.has(parent)) {
        const group = notes.get(parent);
        if (!group) break;
        ancestors.add(parent);
        path.unshift(getDisplayTitle(group));
        parent = group.parentId;
      }
      const matches = matchedIds?.has(note.id) || [note.title, note.preview, ...path].join(" ").toLocaleLowerCase().includes(query);
      return matches ? [{ note, depth: 0, hasChildren: false, path: path.join(" / ") }] : [];
    });
  }

  const rows: LibraryRow[] = [];
  const visited = new Set<string>();
  function visit(note: Entry, depth: number, visible: boolean) {
    if (visited.has(note.id)) return;
    visited.add(note.id);
    const nested = children.get(note.id) ?? [];
    if (visible) rows.push({ note, depth, hasChildren: nested.length > 0 });
    for (const child of nested) visit(child, depth + 1, visible && expanded.has(note.id));
  }
  for (const root of roots) visit(root, 0, true);
  // A partial or inconsistent hierarchy must still leave every note reachable.
  for (const note of entries) visit(note, 0, true);
  return rows;
}
