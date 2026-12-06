use super::*;

const SUFFIX: &str = ".floral-canvas.json";
const VERSION: u32 = 2;
const MAX_ASSET_BASE64: usize = 14 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TextBox {
    pub id: String,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer: Option<u32>,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub html: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CanvasBackground {
    pattern: PaperPattern,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    spacing: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    line_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    image: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fit: Option<ImageFit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    opacity: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum PaperPattern {
    Plain,
    Ruled,
    Grid,
    Dots,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum ImageFit {
    Contain,
    Cover,
    Tile,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CanvasPoint {
    x: u32,
    y: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CanvasStroke {
    id: String,
    points: Vec<CanvasPoint>,
    color: String,
    width: u32,
    highlighter: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CanvasItem {
    id: String,
    x: u32,
    y: u32,
    width: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    height: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    layer: Option<u32>,
    #[serde(flatten)]
    content: ItemContent,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase")]
enum ItemContent {
    Image { name: String, data: String },
    Printout { name: String, data: String },
    Attachment { name: String, data: String },
    Link { name: String, url: String },
    Table { cells: Vec<Vec<String>> },
    Formula { source: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CanvasContent {
    pub boxes: Vec<TextBox>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    background: Option<CanvasBackground>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    items: Vec<CanvasItem>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    strokes: Vec<CanvasStroke>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CanvasFile {
    pub version: u32,
    pub id: String,
    pub title: String,
    pub revision: u64,
    #[serde(flatten)]
    pub content: CanvasContent,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasRequest {
    pub title: String,
    #[serde(flatten)]
    pub content: CanvasContent,
    pub revision: Option<u64>,
    pub parent_id: Option<String>,
}

impl CanvasFile {
    fn read(path: &Path) -> Result<Self, AppError> {
        let raw = fs::read(path)?;
        let file: Self = serde_json::from_slice(&raw).map_err(|error| {
            AppError::new("invalidCanvas", format!("自由笔记格式无法读取：{error}"))
        })?;
        file.validate()?;
        Ok(file)
    }

    fn validate(&self) -> Result<(), AppError> {
        if !matches!(self.version, 1 | VERSION) {
            return Err(AppError::new(
                "unsupportedVersion",
                "此自由笔记的格式版本暂不受支持",
            ));
        }
        let mut ids = HashSet::new();
        let valid_size = |width, height: Option<u32>| width >= 80 && height.is_none_or(|h| h >= 48);
        let mut unique = |id: &'_ String| !id.is_empty() && ids.insert(id.clone());
        if self
            .content
            .boxes
            .iter()
            .any(|b| !unique(&b.id) || !valid_size(b.width, b.height))
            || self.content.items.iter().any(|item| {
                !unique(&item.id) || !valid_size(item.width, item.height) || !item.content.valid()
            })
            || self.content.strokes.iter().any(|s| {
                !unique(&s.id)
                    || s.points.is_empty()
                    || s.points.len() > 100_000
                    || !(1..=48).contains(&s.width)
                    || !valid_color(&s.color)
            })
            || self.content.background.as_ref().is_some_and(|bg| {
                bg.spacing.is_some_and(|s| !(8..=96).contains(&s))
                    || bg.line_color.as_deref().is_some_and(|s| !valid_color(s))
                    || bg.color.as_deref().is_some_and(|s| !valid_color(s))
                    || bg.opacity.is_some_and(|o| o > 100)
                    || bg.image.as_deref().is_some_and(|i| !valid_image(i))
            })
        {
            return Err(AppError::new(
                "invalidCanvas",
                "自由笔记的画布内容或格式无效",
            ));
        }
        Ok(())
    }

    pub(super) fn summary(&self) -> String {
        let mut ordered: Vec<_> = self
            .content
            .boxes
            .iter()
            .map(|b| (b.y, b.x, b.text.clone()))
            .chain(
                self.content
                    .items
                    .iter()
                    .map(|i| (i.y, i.x, i.content.summary())),
            )
            .collect();
        ordered.sort_by_key(|&(y, x, _)| (y, x));
        ordered
            .into_iter()
            .map(|(_, _, text)| text)
            .collect::<Vec<_>>()
            .join("\n")
    }

    pub(super) fn read_for(path: &Path, id: &str) -> Result<Self, AppError> {
        let file = Self::read(path)?;
        if file.id != id {
            return Err(AppError::new("invalidCanvas", "文档与笔记索引标识不一致"));
        }
        Ok(file)
    }

    fn into_note(self, mut metadata: NoteMetadata) -> Note {
        let content = self.summary();
        metadata.title.clone_from(&self.title);
        metadata.word_count = count_words(&content);
        let mut note = metadata.into_note(content);
        note.canvas = Some(self);
        note
    }
}

fn valid_color(value: &str) -> bool {
    value.len() == 7
        && value.starts_with('#')
        && value.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
}

fn valid_base64(value: &str) -> bool {
    value.len() <= MAX_ASSET_BASE64
        && value.len().is_multiple_of(4)
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='))
}

fn valid_image(value: &str) -> bool {
    value.split_once(";base64,").is_some_and(|(kind, data)| {
        matches!(
            kind,
            "data:image/png"
                | "data:image/jpeg"
                | "data:image/webp"
                | "data:image/gif"
                | "data:image/bmp"
        ) && !data.is_empty()
            && valid_base64(data)
    })
}

impl ItemContent {
    fn valid(&self) -> bool {
        match self {
            Self::Image { data, .. } | Self::Printout { data, .. } => valid_image(data),
            Self::Attachment { data, .. } => valid_base64(data),
            Self::Link { url, .. } => url.starts_with("https://") || url.starts_with("http://"),
            Self::Table { cells } => {
                !cells.is_empty()
                    && cells.len() <= 200
                    && (1..=40).contains(&cells[0].len())
                    && cells.iter().all(|row| row.len() == cells[0].len())
            }
            Self::Formula { source } => !source.trim().is_empty() && source.len() <= 16_000,
        }
    }

    pub(super) fn summary(&self) -> String {
        match self {
            Self::Image { name, .. }
            | Self::Printout { name, .. }
            | Self::Attachment { name, .. }
            | Self::Link { name, .. } => name.clone(),
            Self::Table { cells } => cells
                .iter()
                .map(|row| row.join(" "))
                .collect::<Vec<_>>()
                .join("\n"),
            Self::Formula { source } => source.clone(),
        }
    }
}

impl CanvasFile {
    fn background_for_legacy(&mut self) {
        if self.version == 1 && self.content.background.is_none() {
            self.content.background = Some(CanvasBackground {
                pattern: PaperPattern::Dots,
                spacing: Some(20),
                line_color: None,
                color: None,
                image: None,
                fit: None,
                opacity: None,
            });
        }
    }

    #[cfg(windows)]
    pub(super) fn content_for_sync(mut self) -> CanvasContent {
        self.background_for_legacy();
        self.content.background.get_or_insert(CanvasBackground {
            pattern: PaperPattern::Plain, spacing: None, line_color: None,
            color: None, image: None, fit: None, opacity: None,
        });
        self.content
    }
}

impl NoteStore {
    pub(super) fn read_document(metadata: NoteMetadata, path: &Path) -> Result<Note, AppError> {
        match metadata.kind {
            NoteKind::Markdown => Ok(metadata.into_note(fs::read_to_string(path)?)),
            NoteKind::Canvas => Ok(CanvasFile::read_for(path, &metadata.id)?.into_note(metadata)),
        }
    }

    pub fn save_canvas(&self, id: Option<&str>, request: CanvasRequest) -> Result<Note, AppError> {
        let _guard = lock_note_writes()?;
        self.save_canvas_locked(id, request, None)
    }

    pub(super) fn save_canvas_locked(
        &self,
        id: Option<&str>,
        request: CanvasRequest,
        new_id: Option<&str>,
    ) -> Result<Note, AppError> {
        self.ensure_storage()?;
        let mut index = self.load_metadata()?;
        let dir = self.notes_dir()?;
        let now = Utc::now();
        let (mut item, revision) = if let Some(id) = id {
            let item = index
                .notes
                .iter()
                .find(|m| m.id == id && m.kind == NoteKind::Canvas)
                .ok_or_else(|| AppError::not_found("找不到这篇自由笔记"))?
                .clone();
            let current = CanvasFile::read_for(&dir.join(&item.file_name), id)?;
            if Some(current.revision) != request.revision {
                return Err(AppError::new(
                    "canvasConflict",
                    "其他窗口已经修改此页。请将当前草稿另存为副本，或重新加载。",
                ));
            }
            (
                item,
                current
                    .revision
                    .checked_add(1)
                    .ok_or_else(|| AppError::new("invalidCanvas", "修订号超出范围"))?,
            )
        } else {
            if let Some(parent) = &request.parent_id {
                if !index.notes.iter().any(|m| &m.id == parent) {
                    return Err(AppError::not_found("父笔记已不存在"));
                }
            }
            let id = new_id.map(str::to_owned).unwrap_or_else(|| Uuid::new_v4().to_string());
            (
                NoteMetadata {
                    file_name: format!("{id}{SUFFIX}"),
                    id,
                    kind: NoteKind::Canvas,
                    title: String::new(),
                    created_at: now,
                    updated_at: now,
                    word_count: 0,
                    preview: String::new(),
                    sort_order: next_sort_order(&index.notes, request.parent_id.as_deref()),
                    parent_id: request.parent_id,
                    icon: None,
                },
                1,
            )
        };
        let file = CanvasFile {
            version: VERSION,
            id: item.id.clone(),
            title: request.title,
            revision,
            content: request.content,
        };
        file.validate()?;
        let content = file.summary();
        item.title.clone_from(&file.title);
        item.updated_at = now;
        item.word_count = count_words(&content);
        item.preview = preview(&content);
        if id.is_some() {
            let old_path = dir.join(&item.file_name);
            if let Err(error) = self.snapshot_previous(&item.id, NoteKind::Canvas, &old_path, false) {
                eprintln!("snapshot_previous canvas error: {error}");
            }
        }
        write_json_atomic(&dir.join(&item.file_name), &file)?;
        if let Some(old) = index.notes.iter_mut().find(|m| m.id == item.id) {
            *old = item.clone();
        } else {
            index.notes.push(item.clone());
        }
        self.save_metadata(&index)?;
        Ok(file.into_note(item))
    }

    // The document is replaced before its index. Recover missing or stale entries after an interrupted save.
    pub(super) fn scan_canvas_files(&self, index: &mut MetadataFile) -> Result<bool, AppError> {
        let mut changed = false;
        let mut positions: HashMap<_, _> = index
            .notes
            .iter()
            .enumerate()
            .map(|(i, n)| (n.id.clone(), i))
            .collect();
        for entry in fs::read_dir(self.notes_dir()?)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(id) = name.strip_suffix(SUFFIX) else {
                continue;
            };
            let Ok(_) = Uuid::parse_str(id) else { continue };
            let path = entry.path();
            let modified: DateTime<Utc> = entry.metadata()?.modified()?.into();
            let pos = if let Some(&pos) = positions.get(id) {
                if index.notes[pos].file_name != name {
                    continue;
                }
                if index.notes[pos].updated_at >= modified {
                    continue;
                }
                pos
            } else {
                positions.insert(id.to_string(), index.notes.len());
                index.notes.push(NoteMetadata {
                    kind: NoteKind::Canvas,
                    id: id.into(),
                    file_name: name.clone(),
                    title: "自由笔记".into(),
                    created_at: modified,
                    updated_at: modified,
                    word_count: 0,
                    preview: String::new(),
                    parent_id: None,
                    sort_order: next_sort_order(&index.notes, None),
                    icon: None,
                });
                changed = true;
                index.notes.len() - 1
            };
            if let Ok(file) = CanvasFile::read_for(&path, id) {
                let item = &mut index.notes[pos];
                let text = file.summary();
                item.title = file.title;
                item.word_count = count_words(&text);
                item.preview = preview(&text);
                item.updated_at = modified;
                changed = true;
            }
        }
        Ok(changed)
    }

    pub(super) fn reconcile_canvas_index(&self, index: &mut MetadataFile) -> Result<(), AppError> {
        if self.scan_canvas_files(index)? {
            self.save_metadata(index)?;
        }
        Ok(())
    }

    pub fn import_canvas(&self, path: &Path) -> Result<Note, AppError> {
        let mut file = CanvasFile::read(path)?;
        file.background_for_legacy();
        self.save_canvas(
            None,
            CanvasRequest {
                title: file.title,
                content: file.content,
                revision: None,
                parent_id: None,
            },
        )
    }

    pub fn export_canvas(&self, id: &str, path: &Path) -> Result<(), AppError> {
        let doc = self
            .read_note(id)?
            .canvas
            .ok_or_else(|| AppError::new("wrongType", "请选择自由笔记"))?;
        write_json_atomic(path, &doc)
    }
}
