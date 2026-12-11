pub mod desktop;
pub mod services;
#[cfg(windows)]
mod lan_sync;

use services::notes::{
    default_store, read_file_base64, AppConfig, AppError, HistoryEntry, Note, NoteDropPosition,
    NoteGroupTarget, NoteIcon, NoteMetadata, NoteReorderEntry, ReloadedNoteTree, SaveNoteRequest,
    SearchHit, StyleDocument, TrashEntry,
};
use std::path::PathBuf;
use tauri::{AppHandle, Emitter};

#[tauri::command]
fn app_name() -> &'static str {
    "花笺"
}

#[tauri::command]
fn notes_list() -> Result<Vec<NoteMetadata>, AppError> {
    default_store()?.list_notes()
}

#[tauri::command]
fn notes_search(query: String) -> Result<Vec<SearchHit>, AppError> {
    default_store()?.search_notes(&query)
}

#[tauri::command]
fn notes_get(id: String) -> Result<Note, AppError> {
    default_store()?.read_note(&id)
}

#[tauri::command]
async fn notes_reload_tree(id: String) -> Result<ReloadedNoteTree, AppError> {
    tauri::async_runtime::spawn_blocking(move || default_store()?.reload_note_tree(&id)).await?
}

#[tauri::command]
fn notes_create(app: AppHandle, request: SaveNoteRequest) -> Result<Note, AppError> {
    let note = default_store()?.create_note(request)?;
    let _ = app.emit("notes-changed", &note.id);
    Ok(note)
}

#[tauri::command]
fn notes_update(app: AppHandle, id: String, request: SaveNoteRequest, expected_updated_at: Option<chrono::DateTime<chrono::Utc>>) -> Result<Note, AppError> {
    let note = default_store()?.save_note_if_current(Some(&id), request, None, expected_updated_at)?;
    let _ = app.emit("notes-changed", &note.id);
    Ok(note)
}

#[tauri::command]
fn notes_save_grouped(
    app: AppHandle,
    id: Option<String>,
    request: SaveNoteRequest,
    group: NoteGroupTarget,
    expected_updated_at: Option<chrono::DateTime<chrono::Utc>>,
) -> Result<Note, AppError> {
    let note = default_store()?.save_note_if_current(id.as_deref(), request, Some(group), expected_updated_at)?;
    let _ = app.emit("notes-changed", &note.id);
    Ok(note)
}

#[tauri::command]
fn notes_set_icon(id: String, icon: Option<NoteIcon>) -> Result<(), AppError> {
    default_store()?.set_note_icon(&id, icon)
}

#[tauri::command]
fn notes_get_styles(id: String) -> Result<Option<StyleDocument>, AppError> {
    default_store()?.read_note_styles(&id)
}

#[tauri::command]
fn notes_save_styles(id: String, document: StyleDocument) -> Result<(), AppError> {
    default_store()?.save_note_styles(&id, document)
}

#[tauri::command]
fn notes_delete(id: String) -> Result<(), AppError> {
    default_store()?.delete_note(&id)
}

#[tauri::command]
fn notes_history_list(id: String) -> Result<Vec<HistoryEntry>, AppError> {
    default_store()?.history_list(&id)
}

#[tauri::command]
fn notes_history_read(id: String, stamp: String) -> Result<String, AppError> {
    default_store()?.history_read(&id, &stamp)
}

#[tauri::command]
fn notes_history_restore(app: AppHandle, id: String, stamp: String) -> Result<Note, AppError> {
    let note = default_store()?.history_restore(&id, &stamp)?;
    let _ = app.emit("notes-changed", &note.id);
    Ok(note)
}

#[tauri::command]
fn notes_trash_list() -> Result<Vec<TrashEntry>, AppError> {
    default_store()?.trash_list()
}

#[tauri::command]
fn notes_trash_restore(app: AppHandle, key: String) -> Result<Note, AppError> {
    let note = default_store()?.trash_restore(&key)?;
    let _ = app.emit("notes-changed", &note.id);
    Ok(note)
}

#[tauri::command]
fn notes_trash_purge(key: Option<String>) -> Result<(), AppError> {
    default_store()?.trash_purge(key.as_deref())
}

#[tauri::command]
fn notes_backup_library(target: PathBuf) -> Result<String, AppError> {
    let dest = default_store()?.backup_library(target)?;
    Ok(dest.to_string_lossy().into_owned())
}

#[tauri::command]
fn read_file(path: String) -> Result<String, AppError> {
    read_file_base64(&path)
}

#[tauri::command]
fn notes_move(id: String, target_id: String, position: NoteDropPosition) -> Result<(), AppError> {
    default_store()?.move_note(&id, &target_id, position)
}

#[tauri::command]
fn notes_reorder(orders: Vec<NoteReorderEntry>) -> Result<(), AppError> {
    default_store()?.reorder_notes(orders)
}

#[tauri::command]
fn notes_import_markdown(path: String) -> Result<Note, AppError> {
    default_store()?.import_markdown_file(&PathBuf::from(path))
}

#[tauri::command]
fn notes_export_markdown(id: String, path: String) -> Result<(), AppError> {
    default_store()?.export_markdown_file(&id, &PathBuf::from(path))
}

#[tauri::command]
fn notes_save_canvas(app: AppHandle, id: Option<String>, request: services::notes::CanvasRequest) -> Result<Note, AppError> {
    let note = default_store()?.save_canvas(id.as_deref(), request)?;
    let _ = app.emit("notes-changed", &note.id);
    Ok(note)
}

#[tauri::command]
fn notes_import_canvas(app: AppHandle, path: PathBuf) -> Result<Note, AppError> {
    let note = default_store()?.import_canvas(&path)?;
    let _ = app.emit("notes-changed", &note.id);
    Ok(note)
}

#[tauri::command]
fn notes_export_canvas(id: String, path: PathBuf) -> Result<(), AppError> {
    default_store()?.export_canvas(&id, &path)
}

#[tauri::command]
fn export_diagram_file(path: String, data_base64: String) -> Result<(), AppError> {
    use base64::Engine as _;

    let target = PathBuf::from(path);
    let valid_ext = target
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "svg" | "png"))
        .unwrap_or(false);
    if !valid_ext {
        return Err(AppError {
            code: "invalidExtension".into(),
            message: "仅支持导出 SVG 或 PNG 文件".into(),
        });
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.trim())
        .map_err(|_| AppError {
            code: "invalidData".into(),
            message: "图表数据解码失败".into(),
        })?;
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&target, bytes)?;
    Ok(())
}

#[tauri::command]
async fn open_main_note(app: AppHandle, id: String) -> Result<(), AppError> {
    let id = uuid::Uuid::parse_str(&id).map_err(|_| AppError { code: "invalidNoteId".into(), message: "自由笔记标识无效".into() })?;
    desktop::show_main_note(&app, Some(id))
}

#[tauri::command]
fn config_get() -> Result<AppConfig, AppError> {
    default_store()?.load_config()
}

#[tauri::command]
fn config_save(app: AppHandle, config: AppConfig) -> Result<AppConfig, AppError> {
    let store = default_store()?;
    let previous = store.load_config()?;
    #[cfg(windows)]
    if previous.notes_dir != config.notes_dir {
        lan_sync::stop(&app).map_err(|message| AppError { code: "lanSync".into(), message })?;
    }
    desktop::apply_runtime_config(&app, &previous, &config).map_err(|error| AppError {
        code: "desktopConfig".into(),
        message: error.to_string(),
    })?;
    store.save_config(config.clone())?;
    let _ = app.emit("config-changed", &config);
    Ok(config)
}

#[tauri::command]
async fn open_notepad_window(
    app: AppHandle,
    note_id: Option<String>,
    bounds: Option<desktop::WindowBounds>,
) -> Result<String, AppError> {
    desktop::open_notepad_window(app, note_id, bounds).await
}

#[tauri::command]
async fn recycle_notepad_window(app: AppHandle, label: String) -> Result<(), AppError> {
    desktop::recycle_notepad_window(&app, &label)
}

#[tauri::command]
async fn open_tile_window(
    app: AppHandle,
    note_id: String,
    bounds: Option<desktop::WindowBounds>,
) -> Result<String, AppError> {
    desktop::open_tile_window(app, note_id, bounds).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder.manage(lan_sync::LanSync::default());
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            desktop::setup_desktop(app)?;
            Ok(())
        })
        .on_window_event(desktop::handle_window_event)
        .invoke_handler(tauri::generate_handler![
            app_name,
            notes_list,
            notes_search,
            notes_get,
            notes_save_canvas,
            notes_import_canvas,
            notes_export_canvas,
            export_diagram_file,
            open_main_note,
            notes_reload_tree,
            notes_create,
            notes_update,
            notes_save_grouped,
            notes_set_icon,
            notes_get_styles,
            notes_save_styles,
            notes_delete,
            notes_history_list,
            notes_history_read,
            notes_history_restore,
            notes_trash_list,
            notes_trash_restore,
            notes_trash_purge,
            notes_backup_library,
            notes_import_markdown,
            notes_export_markdown,
            config_get,
            config_save,
            open_notepad_window,
            recycle_notepad_window,
            open_tile_window,
            read_file,
            notes_move,
            notes_reorder,
            #[cfg(windows)]
            lan_sync::lan_sync_addresses,
            #[cfg(windows)]
            lan_sync::lan_sync_status,
            #[cfg(windows)]
            lan_sync::lan_sync_start,
            #[cfg(windows)]
            lan_sync::lan_sync_stop
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
