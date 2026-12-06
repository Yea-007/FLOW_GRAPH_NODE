mod canvas;
mod config;
mod files;
mod history;
#[cfg(windows)]
pub(crate) mod lan;
pub use canvas::{CanvasFile, CanvasRequest};
pub use config::AppConfig;
#[cfg(test)]
use config::default_palette;
pub use files::read_file_base64;
use files::{
    count_words, id_from_file_name, imported_markdown_title, infer_title, is_markdown_path,
    preview, safe_file_stem, write_bytes_atomic, write_json_atomic,
};
pub use history::{HistoryEntry, TrashEntry};
use base64::Engine;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    env, fmt, fs, io,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};
use uuid::Uuid;

static NOTE_WRITES: Mutex<()> = Mutex::new(());

fn lock_note_writes() -> Result<MutexGuard<'static, ()>, AppError> {
    NOTE_WRITES
        .lock()
        .map_err(|_| AppError::new("noteStoreLocked", "暂时无法保存笔记"))
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SaveNoteRequest {
    pub title: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum NoteGroupTarget {
    Existing { id: String },
    Named { title: String },
    Root,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteMetadata {
    #[serde(default)]
    pub kind: NoteKind,
    pub id: String,
    pub title: String,
    pub file_name: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub word_count: usize,
    pub preview: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    #[serde(default = "default_sort_order")]
    pub sort_order: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<NoteIcon>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub kind: NoteKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub canvas: Option<CanvasFile>,
    pub id: String,
    pub title: String,
    pub file_name: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub word_count: usize,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    #[serde(default = "default_sort_order")]
    pub sort_order: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<NoteIcon>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub id: String,
    pub snippet: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReloadedNoteTree {
    pub note: Note,
    pub style_document: Option<StyleDocument>,
    pub notes: Vec<NoteMetadata>,
    pub refreshed_count: usize,
    pub unread_count: usize,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NoteKind {
    #[default]
    Markdown,
    Canvas,
}

impl NoteMetadata {
    fn into_note(self, content: String) -> Note {
        Note {
            kind: self.kind,
            canvas: None,
            id: self.id,
            title: self.title,
            file_name: self.file_name,
            created_at: self.created_at,
            updated_at: self.updated_at,
            word_count: self.word_count,
            content,
            parent_id: self.parent_id,
            sort_order: self.sort_order,
            icon: self.icon,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", content = "value", rename_all = "camelCase")]
pub enum NoteIcon {
    Emoji(String),
    Image(String),
}

impl NoteIcon {
    fn is_valid(&self) -> bool {
        match self {
            Self::Emoji(value) => {
                !value.is_empty()
                    && value.len() <= 128
                    && !value.chars().any(|ch| ch.is_whitespace() || ch.is_control())
            }
            Self::Image(value) => {
                if value.len() > 16_384 {
                    return false;
                }
                let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(value) else {
                    return false;
                };
                // The picker renders uploads onto a 48×48 canvas before saving them.
                bytes.get(..24) == Some(b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR\0\0\0\x30\0\0\0\x30")
            }
        }
    }
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum NoteDropPosition {
    Before,
    After,
    Inside,
}

/// Formatting is stored separately from the Markdown document. Offsets use UTF-16.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StyleRange {
    pub start: usize,
    pub end: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StyleDocument {
    pub content: String,
    pub ranges: Vec<StyleRange>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bookmarks: Vec<NoteBookmark>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteBookmark {
    pub id: String,
    pub name: String,
    pub offset: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteReorderEntry {
    pub id: String,
    pub sort_order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: String,
    pub message: String,
}

impl AppError {
    fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }

    fn not_found(message: impl Into<String>) -> Self {
        Self::new("notFound", message)
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for AppError {}

impl From<io::Error> for AppError {
    fn from(error: io::Error) -> Self {
        Self::new("io", error.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(error: serde_json::Error) -> Self {
        Self::new("json", error.to_string())
    }
}

impl From<tauri::Error> for AppError {
    fn from(error: tauri::Error) -> Self {
        Self::new("tauri", error.to_string())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct MetadataFile {
    notes: Vec<NoteMetadata>,
}

#[derive(Debug, Clone)]
pub struct NoteStore {
    base_dir: PathBuf,
}

pub fn default_store() -> Result<NoteStore, AppError> {
    Ok(NoteStore::new(default_base_dir()?))
}

fn default_base_dir() -> Result<PathBuf, AppError> {
    if let Ok(path) = env::var("FLORAL_NOTEPAPER_DATA_DIR") {
        let trimmed = path.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }

    if let Ok(user_profile) = env::var("USERPROFILE") {
        return Ok(PathBuf::from(user_profile).join("Documents").join("花笺"));
    }

    Ok(env::current_dir()?.join("data"))
}

impl NoteStore {
    pub fn new(base_dir: PathBuf) -> Self {
        Self { base_dir }
    }

    pub fn base_dir(&self) -> &Path {
        &self.base_dir
    }

    pub fn metadata_path(&self) -> PathBuf {
        self.base_dir.join("metadata.json")
    }

    pub fn config_path(&self) -> PathBuf {
        self.base_dir.join("config.json")
    }

    pub fn list_notes(&self) -> Result<Vec<NoteMetadata>, AppError> {
        let _guard = lock_note_writes()?;
        self.ensure_storage()?;
        let mut file = self.load_metadata()?;
        self.reconcile_canvas_index(&mut file)?;
        let mut metadata = file.notes;
        metadata.retain(|note| self.note_path(&note.file_name).exists());
        metadata.sort_by_key(|right| std::cmp::Reverse(right.updated_at));
        Ok(metadata)
    }

    pub fn search_notes(&self, query: &str) -> Result<Vec<SearchHit>, AppError> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let needle = trimmed.to_lowercase();
        let _guard = lock_note_writes()?;
        self.ensure_storage()?;
        let mut file = self.load_metadata()?;
        self.reconcile_canvas_index(&mut file)?;
        let notes_dir = self.notes_dir()?;
        let mut notes = file.notes;
        notes.sort_by_key(|right| std::cmp::Reverse(right.updated_at));

        let mut hits = Vec::new();
        for meta in notes {
            let path = notes_dir.join(&meta.file_name);
            if !path.exists() {
                continue;
            }
            let Ok(doc) = Self::read_document(meta.clone(), &path) else {
                continue;
            };
            let snippet = if let Some(content_snippet) = build_search_snippet(&doc.content, &needle) {
                content_snippet
            } else if meta.title.to_lowercase().contains(&needle) {
                meta.preview.clone()
            } else {
                continue;
            };
            hits.push(SearchHit {
                id: meta.id,
                snippet,
            });
            if hits.len() >= 200 {
                break;
            }
        }
        Ok(hits)
    }

    pub fn read_note(&self, id: &str) -> Result<Note, AppError> {
        let _guard = lock_note_writes()?;
        self.ensure_storage()?;
        let metadata = self.find_metadata(id)?;
        let path = self.note_path(&metadata.file_name);
        Self::read_document(metadata, &path)
    }

    pub fn reload_note_tree(&self, id: &str) -> Result<ReloadedNoteTree, AppError> {
        let _guard = lock_note_writes()?;
        self.ensure_storage()?;
        let mut notes = self.load_metadata()?.notes;
        let notes_dir = self.notes_dir()?;
        let mut subtree: HashSet<_> = Self::collect_descendant_ids(&notes, id).into_iter().collect();
        subtree.insert(id.to_owned());

        let mut note = None;
        let mut refreshed_count = 0;
        let mut unread_count = 0;
        for metadata in notes.iter_mut().filter(|note| subtree.contains(&note.id)) {
            let path = notes_dir.join(&metadata.file_name);
            let mut loaded = match Self::read_document(metadata.clone(), &path) {
                Ok(loaded) => loaded,
                Err(error) if metadata.id == id => return Err(error),
                Err(_) => {
                    unread_count += 1;
                    continue;
                }
            };
            metadata.title = loaded.title.clone();
            metadata.word_count = count_words(&loaded.content);
            metadata.preview = preview(&loaded.content);
            if let Ok(modified) = fs::metadata(&path).and_then(|file| file.modified()) {
                metadata.updated_at = metadata.updated_at.max(DateTime::<Utc>::from(modified));
            }
            refreshed_count += 1;
            if metadata.id == id {
                loaded.updated_at = metadata.updated_at;
                loaded.word_count = metadata.word_count;
                note = Some(loaded);
            }
        }

        let note = note.ok_or_else(|| AppError::not_found(format!("Note {id} was not found")))?;
        let style_document = if note.kind == NoteKind::Markdown { self.read_style_file(id)? } else { None };
        notes.retain(|note| notes_dir.join(&note.file_name).exists());
        notes.sort_by_key(|right| std::cmp::Reverse(right.updated_at));
        Ok(ReloadedNoteTree {
            note,
            style_document,
            notes,
            refreshed_count,
            unread_count,
        })
    }

    pub fn create_note(&self, request: SaveNoteRequest) -> Result<Note, AppError> {
        self.save_note(None, request, None)
    }

    pub fn update_note(&self, id: &str, request: SaveNoteRequest) -> Result<Note, AppError> {
        self.save_note(Some(id), request, None)
    }

    pub fn save_note_if_current(
        &self,
        id: Option<&str>,
        request: SaveNoteRequest,
        group: Option<NoteGroupTarget>,
        expected: Option<DateTime<Utc>>,
    ) -> Result<Note, AppError> {
        let _guard = lock_note_writes()?;
        if let (Some(id), Some(expected)) = (id, expected) {
            if self.find_metadata(id)?.updated_at != expected {
                return Err(AppError::new("noteConflict", "这篇笔记已有更新。请先另存当前草稿，再重新加载笔记。"));
            }
        }
        self.save_note_locked(id, request, group, None)
    }

    pub fn save_grouped_note(
        &self,
        id: Option<&str>,
        request: SaveNoteRequest,
        group: NoteGroupTarget,
    ) -> Result<Note, AppError> {
        self.save_note(id, request, Some(group))
    }

    fn save_note(
        &self,
        id: Option<&str>,
        request: SaveNoteRequest,
        group: Option<NoteGroupTarget>,
    ) -> Result<Note, AppError> {
        self.save_note_if_current(id, request, group, None)
    }

    fn save_note_locked(
        &self,
        id: Option<&str>,
        request: SaveNoteRequest,
        group: Option<NoteGroupTarget>,
        new_id: Option<&str>,
    ) -> Result<Note, AppError> {
        self.ensure_storage()?;
        let mut metadata_file = self.load_metadata()?;
        let notes_dir = self.notes_dir()?;
        let index = id
            .map(|id| {
                metadata_file.notes.iter().position(|note| note.id == id)
                    .ok_or_else(|| AppError::not_found(format!("Note {id} was not found")))
            })
            .transpose()?;
        let previous = index.map(|index| metadata_file.notes[index].clone());
        if previous.as_ref().is_some_and(|note| note.kind == NoteKind::Canvas) {
            return Err(AppError::new("wrongType", "自由笔记需要使用布局编辑器保存"));
        }
        let (parent_id, new_group) = match group {
            Some(target) => self.resolve_note_group(&metadata_file.notes, &notes_dir, id, target)?,
            None => {
                let parent_id = match &previous {
                    Some(note) => note.parent_id.clone(),
                    None => request.parent_id.filter(|parent| !parent.is_empty()),
                };
                (parent_id, None)
            }
        };
        let sort_order = match &previous {
            Some(note) if note.parent_id == parent_id => note.sort_order,
            _ => next_sort_order(&metadata_file.notes, parent_id.as_deref()),
        };
        let id = id.or(new_id).map(str::to_owned).unwrap_or_else(|| Uuid::new_v4().to_string());
        let now = Utc::now();
        let note = NoteMetadata {
            kind: NoteKind::Markdown,
            file_name: self.file_name_for(&id, &request.title),
            id,
            title: request.title,
            created_at: previous.as_ref().map_or(now, |note| note.created_at),
            updated_at: now,
            word_count: count_words(&request.content),
            preview: preview(&request.content),
            parent_id,
            sort_order,
            icon: previous.as_ref().and_then(|note| note.icon.clone()),
        };

        let note_path = notes_dir.join(&note.file_name);
        let old_path = previous.as_ref().map(|note| notes_dir.join(&note.file_name));
        let group_path = new_group.as_ref().map(|group| notes_dir.join(&group.file_name));
        if let Some(group) = new_group {
            metadata_file.notes.push(group);
        }
        match index {
            Some(index) => metadata_file.notes[index] = note.clone(),
            None => metadata_file.notes.push(note.clone()),
        }

        let saved = (|| -> Result<(), AppError> {
            if let Some(path) = &group_path {
                fs::write(path, "")?;
            }
            if let Some(old) = &old_path {
                if let Err(error) = self.snapshot_previous(&note.id, NoteKind::Markdown, old, false) {
                    eprintln!("snapshot_previous markdown error: {error}");
                }
            }
            write_bytes_atomic(&note_path, request.content.as_bytes())?;
            self.save_metadata(&metadata_file)
        })();
        if let Err(error) = saved {
            if let Some(path) = group_path {
                let _ = fs::remove_file(path);
            }
            if old_path.as_ref() != Some(&note_path) {
                let _ = fs::remove_file(&note_path);
            }
            return Err(error);
        }
        if let Some(path) = old_path.filter(|path| path != &note_path) {
            let _ = fs::remove_file(path);
        }
        Ok(note.into_note(request.content))
    }

    fn resolve_note_group(
        &self,
        notes: &[NoteMetadata],
        notes_dir: &Path,
        note_id: Option<&str>,
        target: NoteGroupTarget,
    ) -> Result<(Option<String>, Option<NoteMetadata>), AppError> {
        let parent = match target {
            NoteGroupTarget::Root => return Ok((None, None)),
            NoteGroupTarget::Existing { id } => notes
                .iter()
                .find(|note| note.id == id && notes_dir.join(&note.file_name).is_file())
                .ok_or_else(|| AppError::not_found("该分组已不存在，请重新选择"))?,
            NoteGroupTarget::Named { title } => {
                let title = title.trim();
                if title.is_empty() {
                    return Err(AppError::new("invalidNoteGroup", "请输入分组名称"));
                }
                let normalized = title.to_lowercase();
                let mut matches = notes.iter().filter(|note| {
                    note.title.trim().to_lowercase() == normalized
                        && notes_dir.join(&note.file_name).is_file()
                });
                match (matches.next(), matches.next()) {
                    (Some(parent), None) => parent,
                    (Some(_), Some(_)) => {
                        return Err(AppError::new("ambiguousNoteGroup", "有多个同名分组，请从列表选取"));
                    }
                    _ => {
                        let id = Uuid::new_v4().to_string();
                        let now = Utc::now();
                        let group = NoteMetadata {
                            kind: NoteKind::Markdown,
                            file_name: self.file_name_for(&id, title),
                            id,
                            title: title.to_owned(),
                            created_at: now,
                            updated_at: now,
                            word_count: 0,
                            preview: String::new(),
                            parent_id: None,
                            sort_order: next_sort_order(notes, None),
                            icon: None,
                        };
                        return Ok((Some(group.id.clone()), Some(group)));
                    }
                }
            }
        };
        validate_note_ancestry(notes, note_id, &parent.id)?;
        Ok((Some(parent.id.clone()), None))
    }

    pub fn set_note_icon(&self, id: &str, icon: Option<NoteIcon>) -> Result<(), AppError> {
        if icon.as_ref().is_some_and(|icon| !icon.is_valid()) {
            return Err(AppError::new("invalidNoteIcon", "笔记图标无效"));
        }
        let _guard = lock_note_writes()?;
        let mut metadata = self.load_metadata()?;
        let note = metadata
            .notes
            .iter_mut()
            .find(|note| note.id == id)
            .ok_or_else(|| AppError::not_found(format!("Note {id} was not found")))?;
        note.icon = icon;
        self.save_metadata(&metadata)
    }

    fn collect_descendant_ids(notes: &[NoteMetadata], parent_id: &str) -> Vec<String> {
        let mut children = HashMap::<&str, Vec<&str>>::new();
        for note in notes {
            if let Some(parent) = note.parent_id.as_deref() {
                children.entry(parent).or_default().push(&note.id);
            }
        }
        let mut ids = Vec::new();
        let mut visited = HashSet::from([parent_id]);
        let mut pending: Vec<_> = children.get(parent_id).into_iter().flatten().rev().copied().collect();
        while let Some(id) = pending.pop() {
            if visited.insert(id) {
                ids.push(id.to_owned());
                pending.extend(children.get(id).into_iter().flatten().rev().copied());
            }
        }
        ids
    }

    pub fn delete_note(&self, id: &str) -> Result<(), AppError> {
        let _guard = lock_note_writes()?;
        self.ensure_storage()?;
        self.trash_note_locked(id)
    }

    pub fn move_note(
        &self,
        id: &str,
        target_id: &str,
        position: NoteDropPosition,
    ) -> Result<(), AppError> {
        let _guard = lock_note_writes()?;
        self.ensure_storage()?;
        let mut metadata = self.load_metadata()?;
        let target = metadata
            .notes
            .iter()
            .find(|note| note.id == target_id)
            .ok_or_else(|| AppError::not_found(format!("Note {target_id} was not found")))?;
        let new_parent = match position {
            NoteDropPosition::Inside => Some(target.id.clone()),
            _ => target.parent_id.clone(),
        };

        validate_note_ancestry(&metadata.notes, Some(id), target_id)?;

        let index = metadata
            .notes
            .iter()
            .position(|note| note.id == id)
            .ok_or_else(|| AppError::not_found(format!("Note {id} was not found")))?;
        let mut siblings: Vec<usize> = metadata
            .notes
            .iter()
            .enumerate()
            .filter_map(|(i, note)| (i != index && note.parent_id == new_parent).then_some(i))
            .collect();
        siblings.sort_by(|&left, &right| {
            let left = &metadata.notes[left];
            let right = &metadata.notes[right];
            left.sort_order
                .cmp(&right.sort_order)
                .then_with(|| right.updated_at.cmp(&left.updated_at))
        });
        let insert_at = match position {
            NoteDropPosition::Inside => siblings.len(),
            _ => {
                let target_index = siblings
                    .iter()
                    .position(|&i| metadata.notes[i].id == target_id)
                    .ok_or_else(|| AppError::not_found(format!("Note {target_id} was not found")))?;
                target_index + usize::from(position == NoteDropPosition::After)
            }
        };

        metadata.notes[index].parent_id = new_parent;
        siblings.insert(insert_at, index);
        for (order, i) in siblings.into_iter().enumerate() {
            metadata.notes[i].sort_order = order as i32;
        }
        self.save_metadata(&metadata)
    }

    pub fn reorder_notes(&self, orders: Vec<NoteReorderEntry>) -> Result<(), AppError> {
        let _guard = lock_note_writes()?;
        self.ensure_storage()?;
        let mut metadata_file = self.load_metadata()?;

        for entry in &orders {
            if let Some(note) = metadata_file
                .notes
                .iter_mut()
                .find(|note| note.id == entry.id)
            {
                note.sort_order = entry.sort_order;
            }
        }

        self.save_metadata(&metadata_file)
    }

    /// Return the saved snapshot even if the Markdown was changed externally, so
    /// callers can surface the conflict without discarding formatting data.
    pub fn read_note_styles(&self, id: &str) -> Result<Option<StyleDocument>, AppError> {
        self.find_metadata(id)?;
        self.read_style_file(id)
    }

    fn read_style_file(&self, id: &str) -> Result<Option<StyleDocument>, AppError> {
        let path = self.style_path(id)?;
        if !path.exists() { return Ok(None); }
        Ok(Some(serde_json::from_str(&fs::read_to_string(path)?)?))
    }

    pub fn save_note_styles(&self, id: &str, document: StyleDocument) -> Result<(), AppError> {
        let _guard = lock_note_writes()?;
        let current = self.read_note_content(id)?;
        if current != document.content {
            return Err(AppError::new("styleConflict", "笔记内容已变化，无法保存旧的文字格式"));
        }
        let mut boundaries = vec![0];
        let mut line_starts = vec![0];
        let mut offset = 0;
        let mut characters = current.chars().peekable();
        while let Some(character) = characters.next() {
            offset += character.len_utf16();
            boundaries.push(offset);
            if character == '\n' || (character == '\r' && characters.peek() != Some(&'\n')) {
                line_starts.push(offset);
            }
        }
        for range in &document.ranges {
            if range.start >= range.end || boundaries.binary_search(&range.start).is_err() || boundaries.binary_search(&range.end).is_err() {
                return Err(AppError::new("invalidStyleRange", "文字格式范围无效"));
            }
        }
        let mut bookmark_ids = std::collections::HashSet::new();
        for bookmark in &document.bookmarks {
            if bookmark.id.is_empty()
                || !bookmark_ids.insert(&bookmark.id)
                || line_starts.binary_search(&bookmark.offset).is_err()
            {
                return Err(AppError::new("invalidBookmark", "书签位置无效"));
            }
        }
        write_json_atomic(&self.style_path(id)?, &document)
    }

    fn style_path(&self, id: &str) -> Result<PathBuf, AppError> {
        // Metadata can be rebuilt from filenames, so reject paths even if metadata is malformed.
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            return Err(AppError::new("invalidNoteId", "笔记标识无效"));
        }
        Ok(self.notes_dir()?.join(".floral-styles").join(format!("{id}.json")))
    }

    pub fn read_note_content(&self, id: &str) -> Result<String, AppError> {
        let metadata = self.find_metadata(id)?;
        Ok(fs::read_to_string(self.note_path(&metadata.file_name))?)
    }

    pub fn import_markdown_file(&self, path: &Path) -> Result<Note, AppError> {
        if !is_markdown_path(path) {
            return Err(AppError::new("unsupportedFile", "只支持导入 .md 文件"));
        }

        let content = fs::read_to_string(path)?;
        let title = imported_markdown_title(path, &content);
        self.create_note(SaveNoteRequest { title, content, parent_id: None })
    }

    pub fn export_markdown_file(&self, id: &str, path: &Path) -> Result<(), AppError> {
        let note = self.read_note(id)?;
        if note.kind == NoteKind::Canvas { return Err(AppError::new("wrongType", "请导出自由笔记格式")); }
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(path, note.content)?;
        Ok(())
    }

    fn ensure_base_dir(&self) -> Result<(), AppError> {
        fs::create_dir_all(&self.base_dir)?;
        Ok(())
    }

    fn ensure_storage(&self) -> Result<(), AppError> {
        self.ensure_base_dir()?;
        let config = self.load_config()?;
        fs::create_dir_all(&config.notes_dir)?;
        Ok(())
    }

    fn notes_dir(&self) -> Result<PathBuf, AppError> {
        Ok(PathBuf::from(self.load_config()?.notes_dir))
    }

    fn note_path(&self, file_name: &str) -> PathBuf {
        let notes_dir = self
            .notes_dir()
            .unwrap_or_else(|_| self.base_dir.join("notes"));
        notes_dir.join(file_name)
    }

    fn find_metadata(&self, id: &str) -> Result<NoteMetadata, AppError> {
        self.load_metadata()?
            .notes
            .into_iter()
            .find(|note| note.id == id)
            .ok_or_else(|| AppError::not_found(format!("Note {id} was not found")))
    }

    fn file_name_for(&self, id: &str, title: &str) -> String {
        let safe_title = safe_file_stem(title);
        if safe_title.is_empty() {
            format!("{id}.md")
        } else {
            format!("{id}_{safe_title}.md")
        }
    }

    fn load_metadata(&self) -> Result<MetadataFile, AppError> {
        self.ensure_base_dir()?;
        let path = self.metadata_path();
        if !path.exists() {
            let rebuilt = self.rebuild_metadata()?;
            self.save_metadata(&rebuilt)?;
            return Ok(rebuilt);
        }

        match serde_json::from_str(&fs::read_to_string(&path)?) {
            Ok(metadata) => Ok(metadata),
            Err(error) => {
                let corrupt_name = format!(
                    "metadata.corrupt-{}.json",
                    Utc::now().format("%Y%m%d%H%M%S")
                );
                fs::rename(&path, self.base_dir.join(corrupt_name))?;
                let rebuilt = self.rebuild_metadata()?;
                self.save_metadata(&rebuilt)?;
                let _ = error;
                Ok(rebuilt)
            }
        }
    }

    fn save_metadata(&self, metadata: &MetadataFile) -> Result<(), AppError> {
        self.ensure_base_dir()?;
        write_json_atomic(&self.metadata_path(), metadata)
    }

    fn rebuild_metadata(&self) -> Result<MetadataFile, AppError> {
        let notes_dir = self.notes_dir()?;
        fs::create_dir_all(&notes_dir)?;
        let mut notes = Vec::new();

        for entry in fs::read_dir(notes_dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|extension| extension.to_str()) != Some("md") {
                continue;
            }

            let file_name = entry.file_name().to_string_lossy().to_string();
            let Some(id) = id_from_file_name(&file_name) else {
                continue;
            };
            let content = fs::read_to_string(&path).unwrap_or_default();
            let title = infer_title(&file_name, &content);
            let modified = entry
                .metadata()
                .and_then(|metadata| metadata.modified())
                .map(DateTime::<Utc>::from)
                .unwrap_or_else(|_| Utc::now());

            notes.push(NoteMetadata {
                kind: NoteKind::Markdown,
                id,
                title,
                file_name,
                created_at: modified,
                updated_at: modified,
                word_count: count_words(&content),
                preview: preview(&content),
                parent_id: None,
                sort_order: 0,
                icon: None,
            });
        }

        let mut file = MetadataFile { notes };
        self.scan_canvas_files(&mut file)?;
        Ok(file)
    }
}

fn next_sort_order(notes: &[NoteMetadata], parent_id: Option<&str>) -> i32 {
    notes.iter()
        .filter(|note| note.parent_id.as_deref() == parent_id)
        .map(|note| note.sort_order)
        .max()
        .unwrap_or(-1)
        .saturating_add(1)
}

fn validate_note_ancestry(
    notes: &[NoteMetadata],
    id: Option<&str>,
    parent_id: &str,
) -> Result<(), AppError> {
    let mut visited = HashSet::new();
    let mut ancestor = Some(parent_id);
    while let Some(ancestor_id) = ancestor {
        if Some(ancestor_id) == id || !visited.insert(ancestor_id) {
            return Err(AppError::new("invalidNoteMove", "不能将笔记移入自身或其子笔记"));
        }
        ancestor = notes.iter()
            .find(|note| note.id == ancestor_id)
            .and_then(|note| note.parent_id.as_deref());
    }
    Ok(())
}

fn default_sort_order() -> i32 {
    0
}

fn build_search_snippet(content: &str, needle_lower: &str) -> Option<String> {
    let collapsed = content.split_whitespace().collect::<Vec<_>>().join(" ");
    let lower = collapsed.to_lowercase();
    let byte_pos = lower.find(needle_lower)?;
    let match_char = lower[..byte_pos].chars().count();
    let chars: Vec<char> = collapsed.chars().collect();
    let start = match_char.saturating_sub(20);
    let end = (match_char + 60).min(chars.len());
    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    out.extend(&chars[start..end]);
    if end < chars.len() {
        out.push('…');
    }
    Some(out)
}

#[cfg(test)]
mod tests;
