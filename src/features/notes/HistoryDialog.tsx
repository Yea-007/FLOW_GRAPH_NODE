import { useEffect, useState } from "react";
import {
  getErrorMessage,
  listNoteHistory,
  readNoteHistory,
  restoreNoteHistory,
  type HistoryEntry,
} from "./api";
import type { Note } from "./types";

interface HistoryDialogProps {
  noteId: string;
  noteTitle: string;
  canLeaveNote: () => Promise<boolean>;
  onRestored: (note: Note) => void;
  onClose: () => void;
}

function formatStamp(stamp: string): string {
  if (stamp.length < 15) return stamp;
  const iso = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return stamp;
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  const second = String(date.getSeconds()).padStart(2, "0");
  return `${month}-${day} ${hour}:${minute}:${second}`;
}

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`;
  return `${(size / 1024).toFixed(1)} KB`;
}

export function HistoryDialog({
  noteId,
  noteTitle,
  canLeaveNote,
  onRestored,
  onClose,
}: HistoryDialogProps) {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [selectedStamp, setSelectedStamp] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState("");
  const [loading, setLoading] = useState(true);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    listNoteHistory(noteId)
      .then((list) => {
        if (!active) return;
        setEntries(list);
        setSelectedStamp(list[0]?.stamp ?? null);
        if (list.length === 0) setPreviewText("");
      })
      .catch((err) => {
        if (active) setError(getErrorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [noteId]);

  useEffect(() => {
    if (!selectedStamp) return;
    let active = true;
    readNoteHistory(noteId, selectedStamp)
      .then((text) => {
        if (active) setPreviewText(text);
      })
      .catch((err) => {
        if (active) setError(getErrorMessage(err));
      });
    return () => {
      active = false;
    };
  }, [noteId, selectedStamp]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function handleRestore() {
    if (!selectedStamp || restoring) return;
    setRestoring(true);
    setError("");
    try {
      if (!(await canLeaveNote())) return;
      const restored = await restoreNoteHistory(noteId, selectedStamp);
      onRestored(restored);
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setRestoring(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="历史版本"
        className="flex h-[min(540px,82vh)] w-[min(760px,92vw)] flex-col overflow-hidden rounded-xl border border-paper-deep/60 bg-cloud shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-paper-deep/30 px-4 py-3">
          <h2 className="text-sm font-display font-medium text-ink">
            历史版本 · {noteTitle || "无标题笔记"}
          </h2>
          <button
            type="button"
            aria-label="关闭历史版本"
            onClick={onClose}
            className="rounded px-2 py-1 text-xs text-ink-faint hover:bg-paper-warm cursor-pointer"
          >
            关闭
          </button>
        </div>

        <div className="flex flex-1 min-h-0">
          <div className="w-60 shrink-0 overflow-y-auto border-r border-paper-deep/30 bg-paper/40 p-2 space-y-1">
            {loading ? (
              <p className="p-3 text-xs text-ink-faint">正在读取历史版本…</p>
            ) : entries.length === 0 ? (
              <p className="p-3 text-xs text-ink-faint">暂无历史快照（每次修改间隔满 10 分钟或恢复前会自动保存）。</p>
            ) : (
              entries.map((entry) => (
                <button
                  key={entry.stamp}
                  type="button"
                  onClick={() => setSelectedStamp(entry.stamp)}
                  aria-current={selectedStamp === entry.stamp ? "true" : undefined}
                  className={`w-full rounded-lg p-2 text-left transition-colors cursor-pointer ${
                    selectedStamp === entry.stamp
                      ? "bg-bamboo-mist text-bamboo"
                      : "text-ink-soft hover:bg-paper-warm/70"
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span>{formatStamp(entry.stamp)}</span>
                    <span className="text-ink-ghost">{formatSize(entry.size)}</span>
                  </div>
                  <div className="mt-1 truncate text-[11px] text-ink-faint">
                    {entry.preview || "（空内容）"}
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-4">
            {selectedStamp ? (
              <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-ink-soft">
                {previewText}
              </pre>
            ) : (
              <p className="text-xs text-ink-ghost">选择左侧版本查看内容</p>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-paper-deep/30 bg-paper/30 px-4 py-2.5">
          <span role="status" className="text-xs text-red-500 truncate">
            {error}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-paper-deep/50 px-3 py-1.5 text-xs text-ink-faint hover:bg-paper-warm cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!selectedStamp || restoring}
              onClick={() => void handleRestore()}
              className="rounded-md bg-bamboo-mist px-3 py-1.5 text-xs text-bamboo hover:opacity-90 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {restoring ? "正在恢复…" : "恢复此版本"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
