import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { getErrorMessage } from "../features/notes/api";
import { formatTime } from "../features/notes/noteUtils";

interface SyncActivity {
  lastSyncAt: string | null;
  received: number;
  conflictCopies: number;
}

interface Connection {
  address: string;
  code: string;
  activity?: SyncActivity;
}

const buttonStyle = "rounded-md bg-bamboo-mist px-2.5 py-1.5 text-xs text-bamboo cursor-pointer disabled:opacity-50";

export function LanSyncSettings({ notesDir }: { notesDir: string }) {
  const [addresses, setAddresses] = useState<string[]>([]);
  const [address, setAddress] = useState("");
  const [connection, setConnection] = useState<Connection | null>(null);
  const [busy, setBusy] = useState(true);
  const [status, setStatus] = useState("");

  useEffect(() => {
    let active = true;
    setBusy(true);
    Promise.all([
      invoke<string[]>("lan_sync_addresses"),
      invoke<Connection | null>("lan_sync_status"),
    ]).then(([available, session]) => {
      if (!active) return;
      setAddresses(available);
      setAddress(available[0] ?? "");
      setConnection(session);
    }).catch(error => { if (active) setStatus(getErrorMessage(error)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [notesDir]);

  const connected = !!connection;
  useEffect(() => {
    if (!connected) return;
    const timer = window.setInterval(() => {
      void invoke<Connection | null>("lan_sync_status")
        .then((session) => {
          if (session) setConnection(session);
        })
        .catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [connected]);

  async function change(operation: "start" | "stop" | "reset") {
    setBusy(true);
    setStatus("");
    try {
      if (operation !== "start") {
        await invoke("lan_sync_stop");
        setConnection(null);
      }
      if (operation !== "stop") {
        const ip = operation === "reset" ? connection?.address.split(":")[0] : address;
        setConnection(await invoke<Connection>("lan_sync_start", { ip, reset: operation === "reset" }));
      }
    } catch (error) {
      setStatus(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2 border-b border-paper-deep/40 pb-4 text-xs" aria-label="局域网同步">
      <h3 className="font-medium text-ink-soft">局域网同步</h3>
      <p className="text-ink-faint">让手机和电脑连接同一网络，在手机的「局域网同步」中粘贴配对码。</p>
      {connection ? <>
        <p className="text-ink-faint">正在监听 {connection.address}</p>
        <p className="text-ink-faint" role="status">
          {connection.activity?.lastSyncAt
            ? `最近同步 ${formatTime(connection.activity.lastSyncAt)} · 收到 ${connection.activity.received} 篇更新 · 冲突副本 ${connection.activity.conflictCopies} 篇`
            : "尚未有手机连接"}
        </p>
        <input aria-label="同步配对码" readOnly value={connection.code}
          onFocus={event => event.currentTarget.select()}
          className="w-full rounded-md border border-paper-deep/60 bg-paper px-2 py-1.5 font-mono text-xs" />
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonStyle} onClick={() => {
            void navigator.clipboard.writeText(connection.code).then(() => setStatus("配对码已复制"))
              .catch(() => setStatus("可选中上方的配对码，按 Ctrl+C 复制。"));
          }}>复制配对码</button>
          <button type="button" className={buttonStyle} disabled={busy} onClick={() => void change("reset")}>更换配对码</button>
          <button type="button" className={buttonStyle} disabled={busy} onClick={() => void change("stop")}>停止同步服务</button>
        </div>
      </> : <>
        <label className="flex items-center gap-2 text-ink-faint">
          电脑 IP
          <select className="rounded-md border border-paper-deep/60 bg-paper p-1" value={address}
            onChange={event => setAddress(event.currentTarget.value)} disabled={busy || !addresses.length}>
            {addresses.length ? addresses.map(ip => <option key={ip} value={ip}>{ip}</option>) : <option value="">未发现局域网地址</option>}
          </select>
        </label>
        <button type="button" className={buttonStyle} disabled={busy || !address} onClick={() => void change("start")}>开启同步服务</button>
      </>}
      {status && <p role="status" className="text-ink-faint">{status}</p>}
    </section>
  );
}
