use super::*;

const SUFFIX: &str = ".floral-canvas.json";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TextBox {
    pub id: String,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CanvasFile {
    pub version: u32,
    pub id: String,
    pub title: String,
    pub revision: u64,
    pub boxes: Vec<TextBox>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasRequest {
    pub title: String,
    pub boxes: Vec<TextBox>,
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
        if self.version != 1 {
            return Err(AppError::new(
                "unsupportedVersion",
                "此自由笔记的格式版本暂不受支持",
            ));
        }
        let mut ids = HashSet::new();
        if self
            .boxes
            .iter()
            .any(|b| b.id.is_empty() || !ids.insert(&b.id) || b.width < 80)
        {
            return Err(AppError::new("invalidCanvas", "文字框标识或宽度无效"));
        }
        Ok(())
    }

    fn summary(&self) -> String {
        let mut ordered: Vec<_> = self.boxes.iter().collect();
        ordered.sort_by_key(|b| (b.y, b.x));
        ordered
            .iter()
            .map(|b| b.text.as_str())
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn read_for(path: &Path, id: &str) -> Result<Self, AppError> {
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

impl NoteStore {
    pub(super) fn read_document(metadata: NoteMetadata, path: &Path) -> Result<Note, AppError> {
        match metadata.kind {
            NoteKind::Markdown => Ok(metadata.into_note(fs::read_to_string(path)?)),
            NoteKind::Canvas => Ok(CanvasFile::read_for(path, &metadata.id)?.into_note(metadata)),
        }
    }

    pub fn save_canvas(&self, id: Option<&str>, request: CanvasRequest) -> Result<Note, AppError> {
        let _guard = lock_note_writes()?;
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
            let id = Uuid::new_v4().to_string();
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
            version: 1,
            id: item.id.clone(),
            title: request.title,
            revision,
            boxes: request.boxes,
        };
        file.validate()?;
        let content = file.summary();
        item.title.clone_from(&file.title);
        item.updated_at = now;
        item.word_count = count_words(&content);
        item.preview = preview(&content);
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
        let file = CanvasFile::read(path)?;
        self.save_canvas(
            None,
            CanvasRequest {
                title: file.title,
                boxes: file.boxes,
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
