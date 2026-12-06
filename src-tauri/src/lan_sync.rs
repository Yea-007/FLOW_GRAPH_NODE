mod crypto;

use crate::services::notes::{
    default_store,
    lan::{Pairing, SyncPage},
    AppError, NoteStore,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    io::{self, Read, Write},
    net::{IpAddr, Ipv4Addr, TcpListener, TcpStream},
    path::PathBuf,
    ptr::null_mut,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State};
use windows_sys::Win32::NetworkManagement::IpHelper::{
    GetIpAddrTable, MIB_IPADDRROW_XP, MIB_IPADDRTABLE,
};

const MAGIC: &[u8; 8] = b"FLORALL1";
const PORT: u16 = 47836;
const MAX_FRAME: usize = 32 * 1024 * 1024;
const MAX_CONNECTIONS: usize = 4;
const TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Default)]
pub(crate) struct LanSync(Mutex<Option<Session>>);

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SyncActivity {
    last_sync_at: Option<String>,
    received: u32,
    conflict_copies: u32,
}

struct Session {
    info: ConnectionInfo,
    activity: Arc<Mutex<SyncActivity>>,
    stop: Arc<AtomicBool>,
    worker: JoinHandle<()>,
}

#[derive(Clone, Serialize)]
pub(crate) struct ConnectionInfo {
    address: String,
    code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    activity: Option<SyncActivity>,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum Request {
    Inventory {
        #[serde(default, rename = "markdownImages")]
        markdown_images: bool,
    },
    Get {
        library: String,
        id: String,
    },
    Images {
        library: String,
        id: String,
    },
    Put {
        library: String,
        page: Box<SyncPage>,
        expected: Option<String>,
    },
}

struct Server {
    app: AppHandle,
    store: NoteStore,
    directory: PathBuf,
    pairing: Pairing,
    activity: Arc<Mutex<SyncActivity>>,
}

fn private(ip: Ipv4Addr) -> bool {
    ip.is_private()
}

#[tauri::command]
pub(crate) fn lan_sync_addresses() -> Result<Vec<Ipv4Addr>, String> {
    // The Win32 table header and variable-length rows are aligned to a DWORD.
    let mut bytes = 0;
    let first = unsafe { GetIpAddrTable(null_mut(), &mut bytes, 1) };
    if first != 122 || bytes < 4 {
        return Err("无法读取电脑的局域网地址".into());
    }
    let mut table = vec![0u32; (bytes as usize).div_ceil(4)];
    let pointer: *mut MIB_IPADDRTABLE = table.as_mut_ptr().cast();
    if unsafe { GetIpAddrTable(pointer, &mut bytes, 1) } != 0 {
        return Err("网络地址刚发生变化，请重试".into());
    }
    let offset = std::mem::offset_of!(MIB_IPADDRTABLE, table);
    let count = table[0] as usize;
    if offset + count.saturating_mul(std::mem::size_of::<MIB_IPADDRROW_XP>()) > bytes as usize {
        return Err("电脑的网络地址列表无效".into());
    }
    let rows = unsafe {
        let start = table
            .as_ptr()
            .cast::<u8>()
            .add(offset)
            .cast::<MIB_IPADDRROW_XP>();
        std::slice::from_raw_parts(start, count)
    };
    let mut addresses: Vec<_> = rows
        .iter()
        .filter(|row| row.wType & (8 | 64) == 0)
        .map(|row| Ipv4Addr::from(row.dwAddr.to_ne_bytes()))
        .filter(|ip| private(*ip))
        .collect();
    addresses.sort_unstable();
    addresses.dedup();
    Ok(addresses)
}

#[tauri::command]
pub(crate) fn lan_sync_status(state: State<'_, LanSync>) -> Result<Option<ConnectionInfo>, String> {
    let session = state.0.lock().map_err(|_| "无法读取同步状态")?;
    Ok(session.as_ref().map(|session| {
        let mut info = session.info.clone();
        info.activity = session.activity.lock().ok().map(|a| a.clone());
        info
    }))
}

#[tauri::command]
pub(crate) fn lan_sync_start(
    app: AppHandle,
    state: State<'_, LanSync>,
    ip: Ipv4Addr,
    reset: bool,
) -> Result<ConnectionInfo, String> {
    if !lan_sync_addresses()?.contains(&ip) {
        return Err("请选择电脑当前的局域网地址".into());
    }
    let mut running = state.0.lock().map_err(|_| "无法读取同步状态")?;
    if running.is_some() {
        return Err("请先停止当前同步服务".into());
    }
    let listener = TcpListener::bind((ip, PORT))
        .map_err(|error| format!("无法监听 {ip}:{PORT}（{error}）"))?;
    listener
        .set_nonblocking(true)
        .map_err(|error| error.to_string())?;
    let store = default_store().map_err(|error| error.message)?;
    let directory = store.sync_directory().map_err(|error| error.message)?;
    let fresh_key = crypto::random().map_err(|error| error.to_string())?;
    let pairing = store
        .sync_pairing(fresh_key, reset)
        .map_err(|error| error.message)?;
    let address = format!("{ip}:{PORT}");
    let activity = Arc::new(Mutex::new(SyncActivity::default()));
    let info = ConnectionInfo {
        code: format!("FLORAL1:{address}:{}", URL_SAFE_NO_PAD.encode(pairing.key)),
        address,
        activity: Some(SyncActivity::default()),
    };
    let stop = Arc::new(AtomicBool::new(false));
    let server_stop = Arc::clone(&stop);
    let server = Arc::new(Server {
        app,
        store,
        directory,
        pairing,
        activity: Arc::clone(&activity),
    });
    let worker = thread::Builder::new()
        .name("floral-lan-sync".into())
        .spawn(move || server.listen(listener, server_stop))
        .map_err(|error| error.to_string())?;
    *running = Some(Session {
        info: info.clone(),
        activity,
        stop,
        worker,
    });
    Ok(info)
}

#[tauri::command]
pub(crate) async fn lan_sync_stop(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || stop(&app))
        .await
        .map_err(|error| error.to_string())?
}

pub(crate) fn stop(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<LanSync>();
    let mut running = state.0.lock().map_err(|_| "无法读取同步状态")?;
    if let Some(session) = running.take() {
        session.stop.store(true, Ordering::Release);
        session.worker.join().map_err(|_| "同步服务意外停止")?;
    }
    Ok(())
}

impl Server {
    fn listen(self: Arc<Self>, listener: TcpListener, stop: Arc<AtomicBool>) {
        let active = Arc::new(AtomicUsize::new(0));
        while !stop.load(Ordering::Acquire) {
            match listener.accept() {
                Ok((stream, peer)) => {
                    if matches!(peer.ip(), IpAddr::V4(ip) if private(ip))
                        && active.load(Ordering::Acquire) < MAX_CONNECTIONS
                    {
                        active.fetch_add(1, Ordering::AcqRel);
                        let count = Arc::clone(&active);
                        let server = Arc::clone(&self);
                        let conn_stop = Arc::clone(&stop);
                        if thread::Builder::new()
                            .name("floral-lan-conn".into())
                            .spawn(move || {
                                struct Guard(Arc<AtomicUsize>);
                                impl Drop for Guard {
                                    fn drop(&mut self) {
                                        self.0.fetch_sub(1, Ordering::AcqRel);
                                    }
                                }
                                let _guard = Guard(count);
                                let _ = server.connection(stream, &conn_stop);
                            })
                            .is_err()
                        {
                            active.fetch_sub(1, Ordering::AcqRel);
                        }
                    }
                }
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(40))
                }
                Err(_) => break,
            }
        }
        let deadline = Instant::now() + Duration::from_secs(12);
        while active.load(Ordering::Acquire) > 0 && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
    }

    fn connection(&self, mut stream: TcpStream, stop: &AtomicBool) -> io::Result<()> {
        // On Windows, accepted sockets inherit the listener's nonblocking mode.
        stream.set_nonblocking(false)?;
        stream.set_write_timeout(Some(TIMEOUT))?;
        stream.set_nodelay(true)?;
        let mut aad = [0; 25];
        aad[..8].copy_from_slice(MAGIC);
        aad[8..24].copy_from_slice(&crypto::random::<16>()?);
        stream.write_all(&aad[..24])?;
        aad[24] = 1;

        let mut size = [0; 4];
        let deadline = Instant::now() + TIMEOUT;
        read_before(&mut stream, &mut size, deadline)?;
        let size = u32::from_be_bytes(size) as usize;
        if !(crypto::OVERHEAD + 1..=MAX_FRAME).contains(&size) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "同步数据大小无效",
            ));
        }
        let mut sealed = vec![0; size];
        read_before(&mut stream, &mut sealed, deadline)?;
        let cipher = crypto::Cipher::new(&self.pairing.key)?;
        let request = cipher.open(&sealed, aad)?;
        drop(sealed);
        if stop.load(Ordering::Acquire) {
            return Ok(());
        }
        let response = match serde_json::from_slice(&request) {
            Ok(request) => match self.request(request) {
                Ok(value) => json!({ "value": value }),
                Err(error) => json!({ "error": error.code, "message": error.message }),
            },
            Err(_) => json!({ "error": "badRequest", "message": "同步请求无效" }),
        };
        drop(request);
        let mut bytes = serde_json::to_vec(&response).map_err(io::Error::other)?;
        if bytes.len() > MAX_FRAME - crypto::OVERHEAD {
            bytes = serde_json::to_vec(
                &json!({ "error": "tooLarge", "message": "单篇笔记太大，无法传输" }),
            )
            .map_err(io::Error::other)?;
        }
        aad[24] = 2;
        let sealed = cipher.seal(&bytes, aad)?;
        stream.write_all(&(sealed.len() as u32).to_be_bytes())?;
        stream.write_all(&sealed)
    }

    fn request(&self, request: Request) -> Result<Value, AppError> {
        let directory_matches = self.directory == self.store.sync_directory()?;
        let library_matches = match &request {
            Request::Inventory { .. } => true,
            Request::Get { library, .. } | Request::Images { library, .. } | Request::Put { library, .. } => {
                *library == self.pairing.library
            }
        };
        if !directory_matches || !library_matches {
            return Err(AppError {
                code: "differentLibrary".into(),
                message: "电脑的同步笔记库已变化，请重新连接".into(),
            });
        }
        let result = match request {
            Request::Inventory { markdown_images } => {
                json!({ "library": self.pairing.library, "hasHierarchy": true, "hasMarkdownImages": markdown_images,
                    "notes": self.store.sync_inventory(markdown_images)? })
            }
            Request::Get { id, .. } => serde_json::to_value(self.store.sync_get(&id)?)?,
            Request::Images { id, .. } => serde_json::to_value(self.store.sync_images(&id)?)?,
            Request::Put { page, expected, .. } => {
                let is_conflict = page.title().trim().ends_with("（手机冲突副本）");
                let result = self.store.sync_put(*page, expected)?;
                if let Some(id) = &result.changed_id {
                    let _ = self.app.emit("notes-changed", id);
                    if let Ok(mut activity) = self.activity.lock() {
                        activity.received = activity.received.saturating_add(1);
                        if is_conflict {
                            activity.conflict_copies = activity.conflict_copies.saturating_add(1);
                        }
                    }
                }
                serde_json::to_value(result)?
            }
        };
        if let Ok(mut activity) = self.activity.lock() {
            activity.last_sync_at = Some(chrono::Utc::now().to_rfc3339());
        }
        Ok(result)
    }
}

fn read_before(stream: &mut TcpStream, mut output: &mut [u8], deadline: Instant) -> io::Result<()> {
    while !output.is_empty() {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(io::Error::new(io::ErrorKind::TimedOut, "读取同步数据超时"));
        }
        stream.set_read_timeout(Some(remaining))?;
        let count = stream.read(output)?;
        if count == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        output = &mut output[count..];
    }
    Ok(())
}
