use super::{canvas::CanvasContent, *};
use sha2::{Digest, Sha256};
mod markdown_images;
use markdown_images::ImageBundle;

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Document {
    Markdown {
        content: String,
    },
    Canvas {
        #[serde(flatten)]
        canvas: CanvasContent,
    },
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct SyncPage {
    id: String,
    title: String,
    #[serde(flatten)]
    document: Document,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PageVersion {
    id: String,
    revision: String,
    parent_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    image_revision: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct SyncedPage {
    revision: String,
    page: SyncPage,
}

#[derive(Serialize)]
pub(crate) struct SyncWrite {
    revision: String,
    #[serde(skip)]
    pub changed_id: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct Pairing {
    pub library: String,
    pub key: [u8; 32],
}

impl SyncPage {
    pub(crate) fn title(&self) -> &str {
        &self.title
    }

    fn from_note(note: Note, id: String) -> Self {
        let document = match note.canvas {
            Some(file) => Document::Canvas {
                canvas: file.content_for_sync(),
            },
            None => Document::Markdown {
                content: note.content,
            },
        };
        Self {
            id,
            title: note.title,
            document,
        }
    }

    fn revision(&self) -> Result<String, AppError> {
        Ok(format!("{:x}", Sha256::digest(serde_json::to_vec(self)?)))
    }
}

fn sync_id(raw: &str) -> Option<String> {
    Uuid::parse_str(raw).ok().map(|id| id.simple().to_string())
}

fn changed() -> AppError {
    AppError::new("syncConflict", "电脑上的笔记有其它更改")
}

impl NoteStore {
    pub(crate) fn sync_directory(&self) -> Result<PathBuf, AppError> {
        self.notes_dir()?.canonicalize().map_err(Into::into)
    }

    pub(crate) fn sync_pairing(&self, key: [u8; 32], reset: bool) -> Result<Pairing, AppError> {
        let _guard = lock_note_writes()?;
        let path = self.sync_directory()?.join(".floral-lan.json");
        let library = match fs::read(&path) {
            Ok(bytes) => {
                let existing: Pairing = serde_json::from_slice(&bytes)?;
                if !reset {
                    return Ok(existing);
                }
                existing.library
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                Uuid::new_v4().simple().to_string()
            }
            Err(error) => return Err(error.into()),
        };
        let pairing = Pairing { library, key };
        write_json_atomic(&path, &pairing)?;
        Ok(pairing)
    }

    pub(crate) fn sync_inventory(&self, include_images: bool) -> Result<Vec<PageVersion>, AppError> {
        let _guard = lock_note_writes()?;
        let dir = self.notes_dir()?;
        let image_root = include_images.then(|| dir.canonicalize()).transpose()?;
        let mut index = self.load_metadata()?;
        self.reconcile_canvas_index(&mut index)?;
        index.notes.sort_by(|left, right| {
            left.sort_order.cmp(&right.sort_order).then_with(|| right.updated_at.cmp(&left.updated_at))
        });
        let mut versions = Vec::new();
        for item in index.notes {
            let Some(id) = sync_id(&item.id) else {
                continue;
            };
            if let Some((page, note)) = Self::sync_read_item(&dir, item, id)? {
                let image_revision = match (&note.kind, &image_root) {
                    (NoteKind::Markdown, Some(root)) => markdown_images::collect(root, &note.content).revision,
                    _ => None,
                };
                versions.push(PageVersion {
                    revision: page.revision()?,
                    id: page.id,
                    parent_id: note.parent_id.as_deref().and_then(sync_id),
                    image_revision,
                });
            }
        }
        Ok(versions)
    }

    fn sync_read_item(
        dir: &Path,
        item: NoteMetadata,
        id: String,
    ) -> Result<Option<(SyncPage, Note)>, AppError> {
        // A peer can address a note by UUID only. Never turn wire fields into file paths.
        let name = Path::new(&item.file_name);
        if name.file_name().is_none_or(|part| part != name.as_os_str()) {
            return Err(AppError::new("invalidNotePath", "笔记索引包含无效的文件名"));
        }
        let path = dir.join(name);
        match fs::symlink_metadata(&path) {
            // Skip linked files because they can point outside the note library.
            Ok(meta) if meta.is_file() && !meta.file_type().is_symlink() => {
                let note = Self::read_document(item, &path)?;
                Ok(Some((SyncPage::from_note(note.clone(), id), note)))
            }
            Ok(_) => Err(AppError::new("invalidNotePath", "笔记索引包含非常规文件")),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    fn sync_find(&self, id: &str) -> Result<Option<(SyncPage, Note)>, AppError> {
        let dir = self.notes_dir()?;
        self.load_metadata()?
            .notes
            .into_iter()
            .find(|item| sync_id(&item.id).as_deref() == Some(id))
            .map(|item| Self::sync_read_item(&dir, item, id.to_owned()))
            .transpose()
            .map(Option::flatten)
    }

    pub(crate) fn sync_get(&self, id: &str) -> Result<Option<SyncedPage>, AppError> {
        let _guard = lock_note_writes()?;
        self.sync_find(id)?
            .map(|(page, _)| {
                Ok(SyncedPage {
                    revision: page.revision()?,
                    page,
                })
            })
            .transpose()
    }

    pub(crate) fn sync_images(&self, id: &str) -> Result<Option<ImageBundle>, AppError> {
        let _guard = lock_note_writes()?;
        let root = self.sync_directory()?;
        Ok(self.sync_find(id)?.and_then(|(_, note)| (note.kind == NoteKind::Markdown)
            .then(|| markdown_images::collect(&root, &note.content))))
    }

    pub(crate) fn sync_put(
        &self,
        page: SyncPage,
        expected: Option<String>,
    ) -> Result<SyncWrite, AppError> {
        let _guard = lock_note_writes()?;
        let id =
            Uuid::parse_str(&page.id).map_err(|_| AppError::new("badSyncNote", "笔记标识无效"))?;
        if id.simple().to_string() != page.id {
            return Err(AppError::new("badSyncNote", "笔记标识格式无效"));
        }
        let revision = page.revision()?;
        let current = self.sync_find(&page.id)?;
        let previous = current
            .as_ref()
            .map(|(page, _)| page.revision())
            .transpose()?;
        if previous.as_deref() == Some(revision.as_str()) {
            return Ok(SyncWrite {
                revision,
                changed_id: None,
            });
        }
        if previous != expected {
            return Err(changed());
        }
        let existing_id = current.as_ref().map(|(_, note)| note.id.as_str());
        let new_id = id.hyphenated().to_string();
        let note = match page.document {
            Document::Markdown { content } => {
                if let Some((_, current)) = &current {
                    if current.kind != NoteKind::Markdown {
                        return Err(changed());
                    }
                    // Keep desktop formatting anchored to its original text. The phone
                    // receives a conflict copy if it changes a styled document's body.
                    if current.content != content
                        && self.read_style_file(&current.id)?.is_some_and(|styles| {
                            !styles.ranges.is_empty() || !styles.bookmarks.is_empty()
                        })
                    {
                        return Err(changed());
                    }
                }
                self.save_note_locked(
                    existing_id,
                    SaveNoteRequest {
                        title: page.title,
                        content,
                        parent_id: None,
                    },
                    None,
                    Some(&new_id),
                )?
            }
            Document::Canvas { canvas } => {
                if current
                    .as_ref()
                    .is_some_and(|(_, note)| note.kind != NoteKind::Canvas)
                {
                    return Err(changed());
                }
                self.save_canvas_locked(
                    existing_id,
                    CanvasRequest {
                        title: page.title,
                        content: canvas,
                        revision: current
                            .as_ref()
                            .and_then(|(_, note)| note.canvas.as_ref())
                            .map(|file| file.revision),
                        parent_id: None,
                    },
                    Some(&new_id),
                )?
            }
        };
        Ok(SyncWrite {
            revision,
            changed_id: Some(note.id),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn markdown(id: &str, content: &str) -> SyncPage {
        SyncPage {
            id: id.into(),
            title: "共享笔记".into(),
            document: Document::Markdown {
                content: content.into(),
            },
        }
    }

    #[test]
    fn sync_writes_are_conditional_and_replay_safe() {
        let dir = std::env::temp_dir().join(format!("floral-lan-{}", Uuid::new_v4()));
        let store = NoteStore::new(dir.clone());
        let id = Uuid::new_v4().simple().to_string();
        let first = store.sync_put(markdown(&id, "手机正文"), None).unwrap();
        let retry = store.sync_put(markdown(&id, "手机正文"), None).unwrap();
        assert_eq!(retry.revision, first.revision);
        assert!(retry.changed_id.is_none());
        assert_eq!(store.sync_inventory(false).unwrap()[0].id, id);
        assert_eq!(
            store
                .sync_put(markdown(&id, "草稿"), None)
                .err()
                .unwrap()
                .code,
            "syncConflict"
        );
        let next = store
            .sync_put(markdown(&id, "新版"), Some(first.revision))
            .unwrap();
        assert_eq!(
            store.sync_get(&id).unwrap().unwrap().revision,
            next.revision
        );
        assert_eq!(store.list_notes().unwrap().len(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn inventory_carries_desktop_tree_order_without_revising_note_content() {
        let dir = std::env::temp_dir().join(format!("floral-lan-tree-{}", Uuid::new_v4()));
        let store = NoteStore::new(dir.clone());
        let create = |title: &str, parent_id| store.create_note(SaveNoteRequest {
            title: title.into(), content: title.into(), parent_id,
        }).unwrap();
        let root = create("书架", None);
        let group = create("课程", Some(root.id.clone()));
        let first = create("第一章", Some(group.id.clone()));
        let second = create("第二章", Some(group.id.clone()));
        let group_key = sync_id(&group.id).unwrap();
        let first_key = sync_id(&first.id).unwrap();
        let second_key = sync_id(&second.id).unwrap();
        let original = store.sync_inventory(false).unwrap();
        let found = original.iter().find(|entry| entry.id == first_key).unwrap();
        assert_eq!(found.parent_id.as_deref(), Some(group_key.as_str()));

        store.reorder_notes(vec![
            NoteReorderEntry { id: first.id.clone(), sort_order: 2 },
            NoteReorderEntry { id: second.id.clone(), sort_order: 1 },
        ]).unwrap();
        let reordered = store.sync_inventory(false).unwrap();
        let siblings = reordered.iter().filter(|entry| entry.parent_id.as_deref() == Some(group_key.as_str()))
            .map(|entry| entry.id.as_str()).collect::<Vec<_>>();
        assert_eq!(siblings, [second_key.as_str(), first_key.as_str()]);

        store.move_note(&first.id, &root.id, NoteDropPosition::Inside).unwrap();
        let moved = store.sync_inventory(false).unwrap();
        let entry = moved.iter().find(|entry| entry.id == first_key).unwrap();
        assert_eq!(entry.parent_id, sync_id(&root.id));
        assert_eq!(entry.revision, found.revision);
        fs::remove_dir_all(dir).unwrap();
    }
}
