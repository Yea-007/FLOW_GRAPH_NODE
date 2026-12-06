use super::canvas::CanvasFile;
use super::*;
use chrono::NaiveDateTime;

const HISTORY_DIR: &str = ".floral-history";
const TRASH_DIR: &str = ".floral-trash";
const SNAPSHOT_INTERVAL_SECS: i64 = 10 * 60;
const MAX_SNAPSHOTS: usize = 30;
const MAX_HISTORY_BYTES_PER_NOTE: u64 = 50 * 1024 * 1024;
const TRASH_RETENTION_DAYS: i64 = 30;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub stamp: String,
    pub size: u64,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntry {
    pub key: String,
    pub deleted_at: DateTime<Utc>,
    pub title: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrashEntryFile {
    deleted_at: DateTime<Utc>,
    root_id: String,
    notes: Vec<NoteMetadata>,
}

fn validate_note_id(id: &str) -> Result<(), AppError> {
    if id.is_empty()
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(AppError::new("invalidNoteId", "笔记标识无效"));
    }
    Ok(())
}

fn validate_stamp(stamp: &str) -> Result<(), AppError> {
    if stamp.is_empty() || !stamp.chars().all(|c| c.is_ascii_digit() || c == 'T') {
        return Err(AppError::new("invalidHistoryStamp", "历史版本时间戳无效"));
    }
    Ok(())
}

fn validate_trash_key(key: &str) -> Result<(), AppError> {
    if key.is_empty()
        || !key
            .chars()
            .all(|c| c.is_ascii_digit() || c == 'T' || c == '-' || ('a'..='f').contains(&c))
    {
        return Err(AppError::new("invalidTrashKey", "回收站条目无效"));
    }
    Ok(())
}

fn parse_stamp_utc(stamp: &str) -> Option<DateTime<Utc>> {
    if stamp.len() < 15 {
        return None;
    }
    let naive = NaiveDateTime::parse_from_str(&stamp[..15], "%Y%m%dT%H%M%S").ok()?;
    let millis = if stamp.len() >= 18 {
        stamp[15..18].parse::<u32>().ok().unwrap_or(0)
    } else {
        0
    };
    let with_millis = naive + chrono::Duration::milliseconds(i64::from(millis));
    Some(DateTime::<Utc>::from_naive_utc_and_offset(with_millis, Utc))
}

fn snapshot_extension(kind: NoteKind) -> &'static str {
    match kind {
        NoteKind::Markdown => "md",
        NoteKind::Canvas => "json",
    }
}

fn collect_snapshot_files(dir: &Path) -> Result<Vec<(String, PathBuf, u64)>, AppError> {
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut items = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path.extension().and_then(|e| e.to_str());
        if !matches!(ext, Some("md") | Some("json")) {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if validate_stamp(stem).is_err() {
            continue;
        }
        let size = entry.metadata()?.len();
        items.push((stem.to_owned(), path, size));
    }
    items.sort_by(|left, right| left.0.cmp(&right.0));
    Ok(items)
}

fn snapshot_preview(path: &Path) -> String {
    let ext = path.extension().and_then(|e| e.to_str());
    if ext == Some("json") {
        if let Ok(raw) = fs::read(path) {
            if let Ok(file) = serde_json::from_slice::<CanvasFile>(&raw) {
                return preview(&file.summary());
            }
        }
        return String::new();
    }
    fs::read_to_string(path)
        .map(|text| preview(&text))
        .unwrap_or_default()
}

fn move_file(from: &Path, to: &Path) -> Result<(), AppError> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    if fs::rename(from, to).is_err() {
        fs::copy(from, to)?;
        fs::remove_file(from)?;
    }
    Ok(())
}

fn copy_dir_filtered(src: &Path, dst: &Path, skip_top: &[&str]) -> Result<(), AppError> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if skip_top.iter().any(|s| *s == name_str) {
            continue;
        }
        let src_path = entry.path();
        let dst_path = dst.join(&name);
        if src_path.is_dir() {
            copy_dir_filtered(&src_path, &dst_path, &[])?;
        } else if src_path.is_file() {
            fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
}

impl NoteStore {
    fn history_note_dir(&self, id: &str) -> Result<PathBuf, AppError> {
        validate_note_id(id)?;
        Ok(self.notes_dir()?.join(HISTORY_DIR).join(id))
    }

    fn trash_root_dir(&self) -> Result<PathBuf, AppError> {
        Ok(self.notes_dir()?.join(TRASH_DIR))
    }

    pub(super) fn snapshot_previous(
        &self,
        id: &str,
        kind: NoteKind,
        old_path: &Path,
        force: bool,
    ) -> Result<(), AppError> {
        if !old_path.is_file() {
            return Ok(());
        }
        let bytes = fs::read(old_path)?;
        let dir = self.history_note_dir(id)?;
        let mut snapshots = collect_snapshot_files(&dir)?;
        if let Some((latest_stamp, latest_path, _)) = snapshots.last() {
            if fs::read(latest_path).ok().as_deref() == Some(bytes.as_slice()) {
                return Ok(());
            }
            if !force {
                if let Some(latest_time) = parse_stamp_utc(latest_stamp) {
                    let age = Utc::now().signed_duration_since(latest_time);
                    if age < chrono::Duration::seconds(SNAPSHOT_INTERVAL_SECS) {
                        return Ok(());
                    }
                }
            }
        }

        fs::create_dir_all(&dir)?;
        let ext = snapshot_extension(kind);
        let mut stamp;
        let mut target;
        loop {
            stamp = Utc::now().format("%Y%m%dT%H%M%S%3f").to_string();
            target = dir.join(format!("{stamp}.{ext}"));
            if !target.exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        write_bytes_atomic(&target, &bytes)?;
        snapshots.push((stamp, target, bytes.len() as u64));

        let mut total_bytes: u64 = snapshots.iter().map(|(_, _, size)| *size).sum();
        while snapshots.len() > MAX_SNAPSHOTS
            || (total_bytes > MAX_HISTORY_BYTES_PER_NOTE && !snapshots.is_empty())
        {
            let (_, oldest_path, oldest_size) = snapshots.remove(0);
            let _ = fs::remove_file(oldest_path);
            total_bytes = total_bytes.saturating_sub(oldest_size);
        }
        Ok(())
    }

    pub fn history_list(&self, id: &str) -> Result<Vec<HistoryEntry>, AppError> {
        let _guard = lock_note_writes()?;
        self.ensure_storage()?;
        let dir = self.history_note_dir(id)?;
        let mut items = collect_snapshot_files(&dir)?;
        items.reverse();
        Ok(items
            .into_iter()
            .map(|(stamp, path, size)| HistoryEntry {
                stamp,
                size,
                preview: snapshot_preview(&path),
            })
            .collect())
    }

    fn find_snapshot_path(&self, id: &str, stamp: &str) -> Result<PathBuf, AppError> {
        validate_stamp(stamp)?;
        let dir = self.history_note_dir(id)?;
        for ext in ["md", "json"] {
            let candidate = dir.join(format!("{stamp}.{ext}"));
            if candidate.is_file() {
                return Ok(candidate);
            }
        }
        Err(AppError::not_found("找不到指定的历史版本"))
    }

    pub fn history_read(&self, id: &str, stamp: &str) -> Result<String, AppError> {
        let _guard = lock_note_writes()?;
        self.ensure_storage()?;
        let path = self.find_snapshot_path(id, stamp)?;
        if path.extension().and_then(|e| e.to_str()) == Some("json") {
            let raw = fs::read(&path)?;
            let file: CanvasFile = serde_json::from_slice(&raw).map_err(|error| {
                AppError::new("invalidCanvas", format!("历史自由笔记无法读取：{error}"))
            })?;
            return Ok(file.summary());
        }
        Ok(fs::read_to_string(&path)?)
    }

    pub fn history_restore(&self, id: &str, stamp: &str) -> Result<Note, AppError> {
        let _guard = lock_note_writes()?;
        self.ensure_storage()?;
        let metadata = self.find_metadata(id)?;
        let notes_dir = self.notes_dir()?;
        let current_path = notes_dir.join(&metadata.file_name);
        let snap_path = self.find_snapshot_path(id, stamp)?;

        if let Err(error) = self.snapshot_previous(id, metadata.kind, &current_path, true) {
            eprintln!("history_restore snapshot_previous error: {error}");
        }

        match metadata.kind {
            NoteKind::Markdown => {
                let content = fs::read_to_string(&snap_path)?;
                self.save_note_locked(
                    Some(id),
                    SaveNoteRequest {
                        title: metadata.title,
                        content,
                        parent_id: metadata.parent_id,
                    },
                    None,
                    None,
                )
            }
            NoteKind::Canvas => {
                let raw = fs::read(&snap_path)?;
                let snap_file: CanvasFile = serde_json::from_slice(&raw).map_err(|error| {
                    AppError::new("invalidCanvas", format!("历史自由笔记无法读取：{error}"))
                })?;
                let current_file = CanvasFile::read_for(&current_path, id)?;
                self.save_canvas_locked(
                    Some(id),
                    CanvasRequest {
                        title: snap_file.title,
                        content: snap_file.content,
                        revision: Some(current_file.revision),
                        parent_id: metadata.parent_id,
                    },
                    None,
                )
            }
        }
    }

    pub(super) fn trash_note_locked(&self, id: &str) -> Result<(), AppError> {
        let mut metadata_file = self.load_metadata()?;
        let index = metadata_file
            .notes
            .iter()
            .position(|note| note.id == id)
            .ok_or_else(|| AppError::not_found(format!("Note {id} was not found")))?;

        let root_meta = metadata_file.notes.remove(index);
        let descendant_ids = Self::collect_descendant_ids(&metadata_file.notes, &root_meta.id);
        let mut trashed_notes = vec![root_meta.clone()];
        for descendant_id in &descendant_ids {
            if let Some(pos) = metadata_file
                .notes
                .iter()
                .position(|n| n.id == *descendant_id)
            {
                trashed_notes.push(metadata_file.notes.remove(pos));
            }
        }

        let deleted_at = Utc::now();
        let trash_root = self.trash_root_dir()?;
        let mut key = format!("{}-{}", deleted_at.format("%Y%m%dT%H%M%S"), root_meta.id);
        if validate_trash_key(&key).is_err() {
            key = format!(
                "{}-{}",
                deleted_at.format("%Y%m%dT%H%M%S"),
                Uuid::new_v4().simple()
            );
        }
        let mut entry_dir = trash_root.join(&key);
        if entry_dir.exists() {
            key = format!("{key}-{}", Uuid::new_v4().simple());
            entry_dir = trash_root.join(&key);
        }
        fs::create_dir_all(&entry_dir)?;

        let notes_dir = self.notes_dir()?;
        for note in &trashed_notes {
            let src = notes_dir.join(&note.file_name);
            if src.exists() {
                move_file(&src, &entry_dir.join(&note.file_name))?;
            }
            if let Ok(style_src) = self.style_path(&note.id) {
                if style_src.exists() {
                    let style_dst = entry_dir.join("styles").join(format!("{}.json", note.id));
                    move_file(&style_src, &style_dst)?;
                }
            }
        }

        let entry_file = TrashEntryFile {
            deleted_at,
            root_id: root_meta.id,
            notes: trashed_notes,
        };
        write_json_atomic(&entry_dir.join("entry.json"), &entry_file)?;
        self.save_metadata(&metadata_file)
    }

    pub fn trash_list(&self) -> Result<Vec<TrashEntry>, AppError> {
        let _guard = lock_note_writes()?;
        self.ensure_storage()?;
        let root = self.trash_root_dir()?;
        if !root.exists() {
            return Ok(Vec::new());
        }
        let now = Utc::now();
        let mut entries = Vec::new();
        for dir_entry in fs::read_dir(&root)? {
            let dir_entry = dir_entry?;
            let path = dir_entry.path();
            if !path.is_dir() {
                continue;
            }
            let key = dir_entry.file_name().to_string_lossy().into_owned();
            if validate_trash_key(&key).is_err() {
                continue;
            }
            let entry_path = path.join("entry.json");
            let Ok(raw) = fs::read_to_string(&entry_path) else {
                continue;
            };
            let Ok(parsed) = serde_json::from_str::<TrashEntryFile>(&raw) else {
                continue;
            };
            if now.signed_duration_since(parsed.deleted_at)
                > chrono::Duration::days(TRASH_RETENTION_DAYS)
            {
                let _ = fs::remove_dir_all(&path);
                continue;
            }
            let root_note = parsed.notes.iter().find(|n| n.id == parsed.root_id);
            let title = root_note
                .map(|n| {
                    let trimmed = n.title.trim();
                    if !trimmed.is_empty() {
                        trimmed.to_owned()
                    } else if !n.preview.trim().is_empty() {
                        n.preview.trim().to_owned()
                    } else if n.kind == NoteKind::Canvas {
                        "自由笔记".to_owned()
                    } else {
                        "无标题笔记".to_owned()
                    }
                })
                .unwrap_or_else(|| "无标题笔记".to_owned());
            entries.push(TrashEntry {
                key,
                deleted_at: parsed.deleted_at,
                title,
                count: parsed.notes.len(),
            });
        }
        entries.sort_by_key(|item| std::cmp::Reverse(item.deleted_at));
        Ok(entries)
    }

    pub fn trash_restore(&self, key: &str) -> Result<Note, AppError> {
        let _guard = lock_note_writes()?;
        self.ensure_storage()?;
        validate_trash_key(key)?;
        let entry_dir = self.trash_root_dir()?.join(key);
        let entry_path = entry_dir.join("entry.json");
        if !entry_path.is_file() {
            return Err(AppError::not_found("找不到该最近删除的笔记"));
        }
        let mut parsed: TrashEntryFile = serde_json::from_str(&fs::read_to_string(&entry_path)?)?;
        let mut metadata_file = self.load_metadata()?;
        for note in &parsed.notes {
            if metadata_file.notes.iter().any(|existing| existing.id == note.id) {
                return Err(AppError::new(
                    "alreadyExists",
                    "笔记库中已存在同标识的笔记，无法恢复",
                ));
            }
        }

        let existing_ids: HashSet<String> = metadata_file
            .notes
            .iter()
            .chain(parsed.notes.iter())
            .map(|n| n.id.clone())
            .collect();
        let next_root_order = next_sort_order(&metadata_file.notes, None);
        if let Some(root_note) = parsed.notes.iter_mut().find(|n| n.id == parsed.root_id) {
            if root_note
                .parent_id
                .as_ref()
                .is_some_and(|parent_id| !existing_ids.contains(parent_id))
            {
                root_note.parent_id = None;
                root_note.sort_order = next_root_order;
            }
        }

        let notes_dir = self.notes_dir()?;
        for note in &parsed.notes {
            let src = entry_dir.join(&note.file_name);
            let dst = notes_dir.join(&note.file_name);
            if src.exists() {
                if dst.exists() {
                    return Err(AppError::new(
                        "alreadyExists",
                        "目标文件名已存在，无法恢复",
                    ));
                }
                move_file(&src, &dst)?;
            }
            let style_src = entry_dir.join("styles").join(format!("{}.json", note.id));
            if style_src.exists() {
                let style_dst = self.style_path(&note.id)?;
                move_file(&style_src, &style_dst)?;
            }
        }

        metadata_file.notes.extend(parsed.notes.clone());
        self.save_metadata(&metadata_file)?;
        let _ = fs::remove_dir_all(&entry_dir);

        let root_meta = parsed
            .notes
            .into_iter()
            .find(|n| n.id == parsed.root_id)
            .ok_or_else(|| AppError::not_found("恢复后找不到根笔记"))?;
        let path = notes_dir.join(&root_meta.file_name);
        Self::read_document(root_meta, &path)
    }

    pub fn trash_purge(&self, key: Option<&str>) -> Result<(), AppError> {
        let _guard = lock_note_writes()?;
        self.ensure_storage()?;
        let root = self.trash_root_dir()?;
        if !root.exists() {
            return Ok(());
        }
        if let Some(key) = key {
            validate_trash_key(key)?;
            let dir = root.join(key);
            if dir.exists() {
                fs::remove_dir_all(dir)?;
            }
        } else {
            fs::remove_dir_all(&root)?;
            fs::create_dir_all(&root)?;
        }
        Ok(())
    }

    pub fn backup_library(&self, target: PathBuf) -> Result<PathBuf, AppError> {
        let _guard = lock_note_writes()?;
        self.ensure_storage()?;
        fs::create_dir_all(&target)?;
        let canon_target = target.canonicalize()?;
        let canon_base = self.base_dir.canonicalize()?;
        let notes_dir = self.notes_dir()?;
        let canon_notes = notes_dir.canonicalize()?;
        if canon_target.starts_with(&canon_notes) || canon_target.starts_with(&canon_base) {
            return Err(AppError::new(
                "invalidBackupTarget",
                "备份目录不能位于笔记库或配置目录内部",
            ));
        }

        let stamp = Utc::now().format("%Y%m%d-%H%M%S").to_string();
        let mut dest = target.join(format!("花笺备份-{stamp}"));
        if dest.exists() {
            dest = target.join(format!("花笺备份-{stamp}-{}", Uuid::new_v4().simple()));
        }
        fs::create_dir_all(&dest)?;

        if self.metadata_path().is_file() {
            fs::copy(self.metadata_path(), dest.join("metadata.json"))?;
        }
        if self.config_path().is_file() {
            fs::copy(self.config_path(), dest.join("config.json"))?;
        }
        copy_dir_filtered(&notes_dir, &dest.join("notes"), &[HISTORY_DIR, TRASH_DIR])?;

        let guide = concat!(
            "花笺笔记库备份恢复说明\r\n",
            "========================\r\n\r\n",
            "1. 先保存当前正在编辑的笔记，并从系统托盘完全退出花笺。\r\n",
            "2. 将本备份文件夹中 notes\\ 下的全部内容复制到花笺「设置 → 笔记目录」所指的文件夹中。\r\n",
            "3. 将本备份文件夹中的 metadata.json 复制到 %USERPROFILE%\\Documents\\花笺（若使用了自定义数据目录，则复制到对应目录）。\r\n",
            "4. 如需同时恢复应用配置，也可一并复制 config.json。\r\n",
            "5. 重新启动花笺即可恢复全部笔记、分组层级与样式。\r\n"
        );
        fs::write(dest.join("恢复说明.txt"), guide)?;
        Ok(dest)
    }
}
