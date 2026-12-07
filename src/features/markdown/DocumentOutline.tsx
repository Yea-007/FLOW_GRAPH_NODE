import type { OutlineHeading } from "./outline";

interface DocumentOutlineProps {
  noteTitle: string;
  headings: OutlineHeading[];
  activeOffset: number | null;
  onSelectTop: () => void;
  onSelectHeading: (offset: number) => void;
  onClose: () => void;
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
  const minLevel = headings.length ? Math.min(...headings.map((h) => h.level)) : 1;

  return (
    <aside
      aria-label="文档目录"
      className="animate-outline-enter w-[216px] shrink-0 border-r border-paper-deep/25 bg-paper/25 flex flex-col min-h-0 select-none"
    >
      <div className="flex items-center justify-between px-3 h-9 shrink-0">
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

      <nav aria-label="标题目录" className="flex-1 overflow-y-auto px-2 pb-4">
        <button
          type="button"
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

        {headings.length > 0 ? (
          <ul className="mt-1 space-y-0.5">
            {headings.map((heading) => {
              const depth = Math.min(heading.level - minLevel, 5);
              const isActive = activeOffset === heading.offset;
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

              return (
                <li key={`${heading.line}-${heading.offset}`}>
                  <button
                    type="button"
                    title={heading.text}
                    aria-current={isActive ? "location" : undefined}
                    onClick={() => onSelectHeading(heading.offset)}
                    style={{ paddingLeft: `${8 + depth * 12}px` }}
                    className={`w-full text-left pr-2 py-1 rounded-md leading-snug truncate transition-colors cursor-pointer ${typographyClass} ${
                      isActive
                        ? "text-bamboo bg-bamboo-mist/60 font-medium"
                        : `${inactiveColorClass} hover:bg-paper-warm/80 hover:text-bamboo`
                    }`}
                  >
                    {heading.text}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-2 pt-2 text-[11px] text-ink-ghost/80 leading-relaxed">
            暂无标题，使用 # 添加标题后将在此显示目录
          </p>
        )}
      </nav>
    </aside>
  );
}
