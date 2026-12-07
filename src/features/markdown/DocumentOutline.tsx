import { useMemo, useState } from "react";
import {
  buildOutlineTree,
  collectParentOffsets,
  type OutlineHeading,
  type OutlineTreeNode,
} from "./outline";

interface DocumentOutlineProps {
  noteTitle: string;
  headings: OutlineHeading[];
  activeOffset: number | null;
  onSelectTop: () => void;
  onSelectHeading: (offset: number) => void;
  onClose: () => void;
}

function hasActiveDescendant(node: OutlineTreeNode, activeOffset: number | null): boolean {
  if (activeOffset === null) return false;
  return node.children.some(
    (child) => child.offset === activeOffset || hasActiveDescendant(child, activeOffset),
  );
}

export function DocumentOutline({
  noteTitle,
  headings,
  activeOffset,
  onSelectTop,
  onSelectHeading,
  onClose,
}: DocumentOutlineProps) {
  const displayTitle = noteTitle || "无标题笔记";
  const tree = useMemo(() => buildOutlineTree(headings), [headings]);
  const parentOffsets = useMemo(() => collectParentOffsets(tree), [tree]);
  const [collapsedOffsets, setCollapsedOffsets] = useState<Set<number>>(() => new Set());

  function toggleCollapse(offset: number) {
    setCollapsedOffsets((current) => {
      const next = new Set(current);
      if (next.has(offset)) next.delete(offset);
      else next.add(offset);
      return next;
    });
  }

  function renderNodes(nodes: OutlineTreeNode[], depth: number) {
    return nodes.map((node) => {
      const hasChildren = node.children.length > 0;
      const isCollapsed = collapsedOffsets.has(node.offset);
      const isActive = activeOffset === node.offset;
      const hasActiveChild = hasChildren && hasActiveDescendant(node, activeOffset);

      const typographyClass = depth === 0
        ? "text-[12px] font-medium"
        : depth === 1
          ? "text-[12px] font-normal"
          : "text-[11.5px] font-normal";
      const inactiveColorClass = depth === 0
        ? "text-ink"
        : depth === 1
          ? "text-ink-soft"
          : "text-ink-faint";
      const rowStateClass = isActive
        ? "text-bamboo bg-bamboo-mist/60 font-medium"
        : isCollapsed && hasActiveChild
          ? "text-bamboo bg-bamboo-mist/35"
          : `${inactiveColorClass} hover:bg-paper-warm/80 hover:text-bamboo`;

      return (
        <li key={`${node.line}-${node.offset}`}>
          <div
            data-outline-row
            data-outline-active-branch={!isActive && isCollapsed && hasActiveChild ? "true" : undefined}
            style={{ paddingLeft: `${4 + Math.min(depth, 5) * 12}px` }}
            className={`flex items-center gap-0.5 rounded-md transition-colors ${rowStateClass}`}
          >
            {hasChildren ? (
              <button
                type="button"
                data-outline-toggle
                aria-expanded={!isCollapsed}
                aria-label={`${isCollapsed ? "展开" : "折叠"} ${node.text}`}
                title={isCollapsed ? "展开子标题" : "折叠子标题"}
                onClick={() => toggleCollapse(node.offset)}
                className="flex h-5 w-4 shrink-0 items-center justify-center rounded text-ink-ghost hover:text-bamboo cursor-pointer"
              >
                <svg
                  aria-hidden="true"
                  width="10"
                  height="10"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={`transition-transform ${isCollapsed ? "" : "rotate-90"}`}
                >
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </button>
            ) : (
              <span aria-hidden="true" className="w-4 shrink-0" />
            )}
            <button
              type="button"
              data-outline-item
              title={node.text}
              aria-current={isActive ? "location" : undefined}
              onClick={() => onSelectHeading(node.offset)}
              className={`flex-1 min-w-0 text-left pr-2 py-1 leading-snug truncate cursor-pointer ${typographyClass}`}
            >
              {node.text}
            </button>
          </div>
          {hasChildren && !isCollapsed && (
            <ul className="mt-0.5 space-y-0.5">{renderNodes(node.children, depth + 1)}</ul>
          )}
        </li>
      );
    });
  }

  return (
    <aside
      aria-label="文档目录"
      className="animate-outline-enter w-[216px] shrink-0 border-r border-paper-deep/25 bg-paper/25 flex flex-col min-h-0 select-none"
    >
      <div className="flex items-center justify-between px-2.5 h-9 shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onClose}
            title="收起目录"
            aria-label="收起目录"
            className="w-6 h-6 flex items-center justify-center rounded text-ink-ghost hover:text-bamboo hover:bg-paper-warm transition-colors cursor-pointer"
          >
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m11 17-5-5 5-5" />
              <path d="m18 17-5-5 5-5" />
            </svg>
          </button>
          <span className="text-[11px] text-ink-ghost">目录</span>
        </div>

        {parentOffsets.length > 0 && (
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              title="全部展开"
              aria-label="全部展开"
              onClick={() => setCollapsedOffsets(new Set())}
              className="cursor-pointer px-1 py-0.5 text-[10px] text-ink-ghost transition-colors hover:text-ink-faint"
            >
              展开
            </button>
            <button
              type="button"
              title="全部折叠"
              aria-label="全部折叠"
              onClick={() => setCollapsedOffsets(new Set(parentOffsets))}
              className="cursor-pointer px-1 py-0.5 text-[10px] text-ink-ghost transition-colors hover:text-ink-faint"
            >
              折叠
            </button>
          </div>
        )}
      </div>

      <nav aria-label="标题目录" className="flex-1 overflow-y-auto px-2 pb-4">
        <button
          type="button"
          data-outline-item="top"
          title={displayTitle}
          aria-current={activeOffset === null ? "location" : undefined}
          onClick={onSelectTop}
          className={`w-full text-left px-2 py-1.5 rounded-md text-[12.5px] leading-snug truncate transition-colors cursor-pointer ${
            activeOffset === null
              ? "text-bamboo bg-bamboo-mist/60 font-semibold"
              : "text-ink font-semibold hover:bg-paper-warm/80 hover:text-bamboo"
          }`}
        >
          {displayTitle}
        </button>

        {tree.length > 0 ? (
          <ul className="mt-1 space-y-0.5">{renderNodes(tree, 0)}</ul>
        ) : (
          <p className="px-2 pt-2 text-[11px] text-ink-ghost/80 leading-relaxed">
            暂无标题，使用 # 添加标题后将在此显示目录
          </p>
        )}
      </nav>
    </aside>
  );
}
