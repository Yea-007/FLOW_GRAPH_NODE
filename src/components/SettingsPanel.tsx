import { useEffect, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { AppConfig, ThemeOption, TileColorMode, ViewMode } from "../features/settings/types";
import { supportedShortcuts } from "../features/settings/api";
import {
  DEFAULT_TILE_COLOR,
  normalizeTileColor,
} from "../features/settings/tileColor";
import { applyPalette, applyTheme, watchSystemTheme } from "../features/settings/theme";
import {
  backupLibrary,
  getErrorMessage,
  listTrash,
  purgeTrash,
  restoreTrash,
  type TrashEntry,
} from "../features/notes/api";
import { formatShortDate, formatTime } from "../features/notes/noteUtils";
import { SlidingButtonGroup } from "./SlidingButtonGroup";
import { LanSyncSettings } from "./LanSyncSettings";

const tileColorModes: Array<{ value: TileColorMode; label: string }> = [
  { value: "system", label: "跟随主题" },
  { value: "custom", label: "自定义" },
];

interface SettingsPanelProps {
  config: AppConfig;
  onChange: (config: AppConfig) => void;
  onChooseNotesDir: () => void;
  onClose: () => void;
  lanVisible?: boolean;
}

const themeOptions: Array<{ value: ThemeOption; label: string }> = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "system", label: "跟随系统" },
];

const viewModes: Array<{ value: ViewMode; label: string }> = [
  { value: "edit", label: "编辑" },
  { value: "split", label: "分栏" },
  { value: "preview", label: "预览" },
];

export function SettingsPanel({
  config,
  onChange,
  onChooseNotesDir,
  onClose,
  lanVisible,
}: SettingsPanelProps) {
  const [trash, setTrash] = useState<TrashEntry[]>([]);
  const [safetyBusy, setSafetyBusy] = useState(false);
  const [safetyStatus, setSafetyStatus] = useState("");

  useEffect(() => {
    if (!lanVisible) return;
    let active = true;
    listTrash()
      .then((entries) => {
        if (active) setTrash(entries);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [lanVisible, config.notesDir]);

  async function refreshTrash() {
    setTrash(await listTrash());
  }

  async function handleRestoreTrash(key: string) {
    setSafetyBusy(true);
    setSafetyStatus("");
    try {
      const note = await restoreTrash(key);
      await refreshTrash();
      setSafetyStatus(`已恢复「${note.title || "无标题笔记"}」`);
    } catch (error) {
      setSafetyStatus(getErrorMessage(error));
    } finally {
      setSafetyBusy(false);
    }
  }

  async function handlePurgeTrash(key?: string) {
    setSafetyBusy(true);
    setSafetyStatus("");
    try {
      await purgeTrash(key);
      await refreshTrash();
      setSafetyStatus(key ? "已永久删除" : "已清空最近删除");
    } catch (error) {
      setSafetyStatus(getErrorMessage(error));
    } finally {
      setSafetyBusy(false);
    }
  }

  async function handleBackupLibrary() {
    setSafetyBusy(true);
    setSafetyStatus("");
    try {
      const target = await openDialog({
        multiple: false,
        directory: true,
        title: "选择备份存放目录",
      });
      if (typeof target !== "string") return;
      const dest = await backupLibrary(target);
      setSafetyStatus(`备份已保存至：${dest}`);
    } catch (error) {
      setSafetyStatus(getErrorMessage(error));
    } finally {
      setSafetyBusy(false);
    }
  }

  const setConfigValue = <Key extends keyof AppConfig>(
    key: Key,
    value: AppConfig[Key],
  ) => {
    onChange({ ...config, [key]: value });
  };

  return (
    <aside className="w-[360px] h-full shrink-0 border-l border-paper-deep/30 bg-cloud/92 backdrop-blur-sm flex flex-col">
      <div className="flex items-center justify-between h-11 px-4 border-b border-paper-deep/25">
        <h2 className="text-[13px] font-display font-medium text-ink-soft">
          应用设置
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="w-7 h-7 flex items-center justify-center rounded-lg text-ink-ghost hover:text-ink-soft hover:bg-paper-warm transition-colors cursor-pointer"
          title="关闭设置"
          aria-label="关闭设置"
        >
          <svg
            aria-hidden="true"
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          >
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-hidden px-4 py-4 space-y-5">
        {lanVisible && <LanSyncSettings notesDir={config.notesDir} />}
        <section className="space-y-2">
          <label className="block text-[11px] font-body text-ink-faint">
            明暗模式
          </label>
          <SlidingButtonGroup
            options={themeOptions}
            value={config.theme}
            onChange={(v: ThemeOption) => {
              setConfigValue("theme", v);
              applyTheme(v);
              watchSystemTheme(v);
            }}
          />
        </section>

        <section className="space-y-2">
          <label className="block text-[11px] font-body text-ink-faint">
            主题配色
          </label>
          <div className="palette-options">
            {([["bamboo", "竹青"], ["sea", "海盐"], ["rouge", "胭脂"]] as const).map(([id, name]) => (
              <button key={id} type="button" data-swatch={id} aria-pressed={(config.paletteId ?? "bamboo") === id}
                onClick={() => { applyPalette(id); setConfigValue("paletteId", id); }}>
                <i aria-hidden="true" />{name}
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-2">
          <label className="block text-[11px] font-body text-ink-faint">
            笔记目录
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={config.notesDir}
              readOnly
              className="min-w-0 flex-1 h-8 px-2.5 rounded-lg bg-paper-warm/70 border border-paper-deep/40 text-[11px] font-mono text-ink-faint truncate"
            />
            <button
              type="button"
              onClick={onChooseNotesDir}
              className="h-8 px-3 rounded-lg border border-paper-deep/45 text-[11px] text-ink-faint hover:text-bamboo hover:bg-bamboo-mist/50 transition-colors cursor-pointer"
            >
              选择文件夹
            </button>
          </div>
        </section>

        <section className="space-y-2">
          <label className="block text-[11px] font-body text-ink-faint">
            快捷键
          </label>
          <ShortcutDropdown
            value={config.globalShortcut}
            options={[...supportedShortcuts]}
            onChange={(v) => setConfigValue("globalShortcut", v)}
          />
        </section>

        <section className="space-y-2">
          <ToggleRow
            label="关闭到托盘"
            checked={config.closeToTray}
            onChange={(checked) => setConfigValue("closeToTray", checked)}
          />
          <ToggleRow
            label="开机自启"
            checked={config.autostart}
            onChange={(checked) => setConfigValue("autostart", checked)}
          />
          <ToggleRow
            label="自动保存笔记"
            checked={config.noteAutoSave}
            onChange={(checked) => setConfigValue("noteAutoSave", checked)}
          />
          <ToggleRow
            label="小窗笔记自动保存"
            checked={config.noteSurfaceAutoSave}
            onChange={(checked) =>
              setConfigValue("noteSurfaceAutoSave", checked)
            }
          />
        </section>

        <section className="space-y-2">
          <label className="block text-[11px] font-body text-ink-faint">
            编辑器字号
          </label>
          <div className="flex items-center gap-3 h-9 rounded-lg px-2.5 bg-paper-warm/45 border border-paper-deep/25">
            <input
              type="range"
              min={8}
              max={30}
              step={1}
              value={config.fontSize ?? 14}
              onChange={(event) =>
                setConfigValue("fontSize", Number(event.target.value))
              }
              className="flex-1 h-1 accent-bamboo cursor-pointer appearance-none bg-transparent [&::-webkit-slider-runnable-track]:h-[3px] [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-paper-deep/50 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-bamboo [&::-webkit-slider-thumb]:-mt-[4.5px] [&::-webkit-slider-thumb]:shadow-[0_1px_3px_rgba(0,0,0,0.15)]"
            />
            <span className="text-[12px] font-mono text-ink-soft tabular-nums w-8 text-right">
              {config.fontSize ?? 14}px
            </span>
          </div>
        </section>

        <section className="space-y-2">
          <label className="block text-[11px] font-body text-ink-faint">
            小窗/磁贴字号
          </label>
          <div className="flex items-center gap-3 h-9 rounded-lg px-2.5 bg-paper-warm/45 border border-paper-deep/25">
            <input
              type="range"
              min={8}
              max={30}
              step={1}
              value={config.surfaceFontSize ?? 14}
              onChange={(event) =>
                setConfigValue("surfaceFontSize", Number(event.target.value))
              }
              className="flex-1 h-1 accent-bamboo cursor-pointer appearance-none bg-transparent [&::-webkit-slider-runnable-track]:h-[3px] [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-paper-deep/50 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-bamboo [&::-webkit-slider-thumb]:-mt-[4.5px] [&::-webkit-slider-thumb]:shadow-[0_1px_3px_rgba(0,0,0,0.15)]"
            />
            <span className="text-[12px] font-mono text-ink-soft tabular-nums w-8 text-right">
              {config.surfaceFontSize ?? 14}px
            </span>
          </div>
        </section>

        <section className="space-y-2">
          <label className="block text-[11px] font-body text-ink-faint">
            磁贴颜色
          </label>
          <SlidingButtonGroup
            options={tileColorModes}
            value={config.tileColorMode}
            onChange={(v: TileColorMode) => setConfigValue("tileColorMode", v)}
          />
          {config.tileColorMode === "custom" && (
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={normalizeTileColor(config.tileColor)}
                onChange={(event) =>
                  setConfigValue("tileColor", event.target.value)
                }
                className="w-10 h-8 rounded-lg border border-paper-deep/40 bg-paper-warm/70 cursor-pointer"
              />
              <input
                type="text"
                value={config.tileColor}
                onChange={(event) =>
                  setConfigValue("tileColor", event.target.value)
                }
                placeholder="#f6f3ec"
                spellCheck={false}
                className="min-w-0 flex-1 h-8 px-2.5 rounded-lg bg-paper-warm/70 border border-paper-deep/40 text-[12px] font-mono text-ink-soft outline-none"
              />
              <button
                type="button"
                onClick={() => setConfigValue("tileColor", DEFAULT_TILE_COLOR)}
                className="h-8 px-2.5 rounded-lg border border-paper-deep/45 text-[11px] text-ink-faint hover:text-bamboo hover:bg-bamboo-mist/50 transition-colors cursor-pointer whitespace-nowrap"
              >
                默认
              </button>
            </div>
          )}
        </section>

        <section className="space-y-2">
          <label className="block text-[11px] font-body text-ink-faint">
            默认视图
          </label>
          <SlidingButtonGroup
            options={viewModes}
            value={config.defaultViewMode}
            onChange={(v) => setConfigValue("defaultViewMode", v)}
          />
        </section>

        <section className="space-y-2 border-t border-paper-deep/40 pt-4 text-xs" aria-label="数据安全">
          <h3 className="font-medium text-ink-soft">数据安全</h3>
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-ink-faint">最近删除（保留 30 天）</span>
            {trash.length > 0 && (
              <button
                type="button"
                disabled={safetyBusy}
                onClick={() => void handlePurgeTrash()}
                className="text-[11px] text-red-400 hover:text-red-500 cursor-pointer disabled:opacity-40"
              >
                清空
              </button>
            )}
          </div>
          {trash.length === 0 ? (
            <p className="text-[11px] text-ink-ghost">最近删除为空</p>
          ) : (
            <ul className="space-y-1.5 max-h-40 overflow-y-auto">
              {trash.map((entry) => (
                <li
                  key={entry.key}
                  className="flex items-center justify-between gap-2 rounded-lg bg-paper-warm/50 border border-paper-deep/30 px-2.5 py-1.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-ink-soft">{entry.title}</div>
                    <div className="text-[10px] text-ink-ghost">
                      {formatShortDate(entry.deletedAt)} {formatTime(entry.deletedAt)}
                      {entry.count > 1 ? ` · 含 ${entry.count} 篇` : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safetyBusy}
                      onClick={() => void handleRestoreTrash(entry.key)}
                      className="rounded bg-bamboo-mist px-2 py-0.5 text-[11px] text-bamboo cursor-pointer disabled:opacity-40"
                    >
                      恢复
                    </button>
                    <button
                      type="button"
                      disabled={safetyBusy}
                      onClick={() => void handlePurgeTrash(entry.key)}
                      className="rounded px-1.5 py-0.5 text-[11px] text-red-400 hover:bg-danger-bg cursor-pointer disabled:opacity-40"
                    >
                      永久删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            disabled={safetyBusy}
            onClick={() => void handleBackupLibrary()}
            className="w-full h-8 rounded-lg border border-paper-deep/45 text-[11px] text-ink-soft hover:text-bamboo hover:bg-bamboo-mist/50 transition-colors cursor-pointer disabled:opacity-40"
          >
            备份整个笔记库…
          </button>
          {safetyStatus && (
            <p role="status" className="break-all text-[11px] text-ink-faint">
              {safetyStatus}
            </p>
          )}
        </section>
      </div>

    </aside>
  );
}

interface ToggleRowProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

function ToggleRow({ label, checked, onChange }: ToggleRowProps) {
  return (
    <label className="flex items-center justify-between h-9 rounded-lg px-2.5 bg-paper-warm/45 border border-paper-deep/25 cursor-pointer">
      <span className="text-[12px] text-ink-soft">{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="sr-only"
      />
      <div
        className={`relative w-8 h-[18px] rounded-full transition-colors duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          checked ? "bg-bamboo" : "bg-paper-deep/50"
        }`}
      >
        <div
          className="absolute top-[2px] left-[2px] w-[14px] h-[14px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.15)]"
          style={{
            transform: `translateX(${checked ? 14 : 0}px)`,
            transition: "transform 250ms cubic-bezier(0.22, 1, 0.36, 1)",
            willChange: "transform",
          }}
        />
      </div>
    </label>
  );
}

interface ShortcutDropdownProps {
  value: string;
  options: string[];
  onChange: (value: string) => void;
}

function ShortcutDropdown({ value, options, onChange }: ShortcutDropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full h-8 px-2.5 rounded-lg bg-paper-warm/70 border border-paper-deep/40 text-[12px] text-ink-soft flex items-center justify-between cursor-pointer hover:border-paper-deep/60 transition-colors"
      >
        <span>{value}</span>
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`text-ink-ghost transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${open ? "rotate-180" : ""}`}
        >
          <path d="M2 3.5l3 3 3-3" />
        </svg>
      </button>
      <ul
        className="absolute left-0 right-0 top-full mt-1 rounded-lg border border-paper-deep/30 bg-cloud/95 backdrop-blur-sm shadow-[0_4px_12px_rgba(0,0,0,0.06)] overflow-hidden z-10"
        style={{
          opacity: open ? 1 : 0,
          transform: open ? "translateY(0)" : "translateY(-4px)",
          transition: "opacity 200ms cubic-bezier(0.22, 1, 0.36, 1), transform 200ms cubic-bezier(0.22, 1, 0.36, 1)",
          pointerEvents: open ? "auto" : "none",
        }}
      >
        {options.map((opt) => (
          <li key={opt} className="list-none">
            <button
              type="button"
              onClick={() => { onChange(opt); setOpen(false); }}
              className={`w-full h-8 px-2.5 text-left text-[12px] transition-colors cursor-pointer ${
                opt === value
                  ? "text-bamboo bg-bamboo-mist/40 font-medium"
                  : "text-ink-soft hover:bg-paper-warm/60"
              }`}
            >
              {opt}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
