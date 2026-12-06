import { useCallback, useEffect, useState, type MouseEvent } from "react";
import { noteContextMenuItems } from "./noteContextMenu";

export interface NoteMenuState {
  x: number;
  y: number;
  noteId: string;
}

export function useNoteContextMenu(onHoverNote: (noteId: string) => void) {
  const [noteMenu, setNoteMenu] = useState<NoteMenuState | null>(null);
  const [noteMenuClosing, setNoteMenuClosing] = useState(false);

  useEffect(() => {
    function closeNoteMenu() {
      setNoteMenuClosing(true);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeNoteMenu();
    }

    document.addEventListener("mousedown", closeNoteMenu);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", closeNoteMenu);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!noteMenuClosing || !noteMenu) return;
    const timer = window.setTimeout(() => {
      setNoteMenu(null);
      setNoteMenuClosing(false);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [noteMenuClosing, noteMenu]);

  const handleOpenNoteMenu = useCallback(
    (event: MouseEvent<HTMLElement>, noteId: string) => {
      event.preventDefault();
      event.stopPropagation();

      const menuWidth = 168;
      const menuHeight = noteContextMenuItems.length * 30 + 20;
      const x = Math.min(event.clientX, window.innerWidth - menuWidth - 4);
      const y = Math.min(event.clientY, window.innerHeight - menuHeight - 4);

      setNoteMenuClosing(false);
      onHoverNote(noteId);
      setNoteMenu({
        x: Math.max(4, x),
        y: Math.max(4, y),
        noteId,
      });
    },
    [onHoverNote],
  );

  const closeNoteMenu = useCallback(() => {
    setNoteMenuClosing(true);
  }, []);

  return {
    noteMenu,
    noteMenuClosing,
    handleOpenNoteMenu,
    closeNoteMenu,
  };
}
