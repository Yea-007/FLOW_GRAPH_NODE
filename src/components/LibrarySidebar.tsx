import type { MouseEvent } from "react";
import { NoteTree } from "../features/notes/NoteTree";
import type { NoteDropPosition, NoteKind, NoteMetadata, NoteTreeNode } from "../features/notes/types";

interface LibrarySidebarProps {
  collapsed: boolean;
  width: number;
  notes: NoteMetadata[];
  filteredNotes: NoteMetadata[];
  noteTree: NoteTreeNode[];
  selectedId: string | null;
  hoveredId: string | null;
  searchQuery: string;
  snippets?: ReadonlyMap<string, string>;
  isLoading: boolean;
  onSearchChange: (value: string) => void;
  onNewNote: (kind?: NoteKind) => void;
  onSelectNote: (id: string) => void;
  onHoverNote: (id: string | null) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>, noteId: string) => void;
  onChangeIcon: (noteId: string, button: HTMLElement) => void;
  onCreateChild: (parentId: string) => void;
  onMoveNote: (noteId: string, targetId: string, position: NoteDropPosition) => Promise<void>;
  onImportNote: (kind?: NoteKind) => void;
  onOpenSettings: () => void;
}

export function LibrarySidebar({
  collapsed,
  width,
  notes,
  filteredNotes,
  noteTree,
  selectedId,
  hoveredId,
  searchQuery,
  snippets,
  isLoading,
  onSearchChange,
  onNewNote,
  onSelectNote,
  onHoverNote,
  onContextMenu,
  onChangeIcon,
  onCreateChild,
  onMoveNote,
  onImportNote,
  onOpenSettings,
}: LibrarySidebarProps) {
  return (
    <div
      inert={collapsed}
      className={`border-r border-paper-deep/30 bg-paper/40 flex flex-col shrink-0 overflow-hidden ${
        collapsed ? "w-0" : ""
      }`}
      style={{
        width: collapsed ? 0 : width,
        transition: collapsed ? "width 600ms" : "none",
      }}
    >
      <div className="library-heading"><h2>笔记库</h2><span>{notes.length} 篇</span></div>
      <div className="library-create">
        <button onClick={() => onNewNote()} title="新建 Markdown 笔记"><b aria-hidden="true">＋</b> Markdown</button>
        <button onClick={() => onNewNote("canvas")} title="新建自由笔记"><b aria-hidden="true">▦</b> 自由笔记</button>
      </div>
      <div className="px-3 pt-3 pb-2 shrink-0">
        <div className="flex items-center gap-2 px-2.5 h-8 rounded-lg bg-paper-warm/80 border border-paper-deep/40 focus-within:border-bamboo/30 focus-within:bg-cloud transition-all">
          <svg
            aria-hidden="true"
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            className="text-ink-ghost shrink-0"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.35-4.35" />
          </svg>
          <input
            type="text"
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="搜索标题和正文"
            aria-label="搜索标题和正文"
            className="flex-1 text-[12px] font-body text-ink placeholder:text-ink-ghost/60 bg-transparent"
          />
          {searchQuery && (
            <button
              onClick={() => onSearchChange("")}
              className="text-ink-ghost hover:text-ink-faint transition-colors cursor-pointer"
              title="清空搜索"
              aria-label="清空搜索"
            >
              <svg
                aria-hidden="true"
                width="10"
                height="10"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              >
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {!isLoading && filteredNotes.length > 0 ? (
        <NoteTree
          notes={noteTree}
          allNotes={notes}
          selectedId={selectedId}
          hoveredId={hoveredId}
          snippets={snippets}
          searchQuery={searchQuery}
          onSelectNote={onSelectNote}
          onHoverNote={onHoverNote}
          onContextMenu={onContextMenu}
          onChangeIcon={onChangeIcon}
          onCreateChild={onCreateChild}
          onMoveNote={onMoveNote}
        />
      ) : !isLoading ? (
        <div className="px-3 py-8 text-center text-[12px] text-ink-ghost leading-relaxed">
          {searchQuery ? "没有匹配的笔记" : "还没有笔记"}
        </div>
      ) : null}
      <div className="library-footer">
        <details><summary>导入笔记</summary><div>
          <button onClick={e => { e.currentTarget.closest("details")!.open = false; onImportNote(); }}>导入 Markdown</button>
          <button onClick={e => { e.currentTarget.closest("details")!.open = false; onImportNote("canvas"); }}>导入自由笔记</button>
        </div></details>
        <button title="设置" onClick={onOpenSettings}>设置</button>
      </div>
    </div>
  );
}
