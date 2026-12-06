// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { formatTime } from "../features/notes/noteUtils";
import { LanSyncSettings } from "./LanSyncSettings";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

describe("LanSyncSettings", () => {
  let root: Root | null = null;

  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  test("renders sync activity summary when connected with recent sync", async () => {
    const syncTime = "2026-12-06T12:34:00Z";
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "lan_sync_addresses") return Promise.resolve(["192.168.1.10"]);
      if (cmd === "lan_sync_status") {
        return Promise.resolve({
          address: "192.168.1.10:47836",
          code: "FLORAL1:192.168.1.10:47836:abc",
          activity: { lastSyncAt: syncTime, received: 3, conflictCopies: 1 },
        });
      }
      return Promise.resolve(null);
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<LanSyncSettings notesDir="D:\\Notes" />);
    });

    expect(container.textContent).toContain("正在监听 192.168.1.10:47836");
    expect(container.textContent).toContain(
      `最近同步 ${formatTime(syncTime)} · 收到 3 篇更新 · 冲突副本 1 篇`,
    );
  });

  test("renders waiting status when no phone has connected yet", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "lan_sync_addresses") return Promise.resolve(["192.168.1.10"]);
      if (cmd === "lan_sync_status") {
        return Promise.resolve({
          address: "192.168.1.10:47836",
          code: "FLORAL1:192.168.1.10:47836:abc",
          activity: { lastSyncAt: null, received: 0, conflictCopies: 0 },
        });
      }
      return Promise.resolve(null);
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<LanSyncSettings notesDir="D:\\Notes" />);
    });

    expect(container.textContent).toContain("尚未有手机连接");
  });
});
