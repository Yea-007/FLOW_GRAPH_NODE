use super::*;
use std::{fs, path::PathBuf};

#[test]
fn canvas_round_trip_conflicts_and_mixed_library_recovery() {
    let store = NoteStore::new(test_root("canvas-round-trip"));
    let parent = store.create_note(SaveNoteRequest { title: "讲义".into(), content: "# 讲义".into(), parent_id: None }).unwrap();
    let request = |revision| serde_json::from_value(serde_json::json!({
        "title": "课堂", "revision": revision, "parentId": parent.id, "boxes": [
          {"id":"a","x":360,"y":20,"width":240,"height":160,"layer":1,"text":"例题","html":"<b>例题</b>"},
          {"id":"b","x":10,"y":20,"width":120,"text":"概念"},
          {"id":"c","x":20,"y":120,"width":240,"text":"待问"}
        ],
        "background": {"pattern":"grid","spacing":22,"lineColor":"#9eada1","opacity":30},
        "items": [
          {"id":"d","x":20,"y":200,"width":240,"type":"table","cells":[["答案","42"]]},
          {"id":"f","x":20,"y":270,"width":240,"type":"attachment","name":"材料.txt","data":"YWJj"}
        ],
        "strokes": [{"id":"e","color":"#302020","width":3,"highlighter":false,"points":[{"x":5,"y":12},{"x":20,"y":21}]}]
    })).unwrap();
    let created = store.save_canvas(None, request(None::<u64>)).unwrap();
    assert_eq!(created.content, "概念\n例题\n待问\n答案 42\n材料.txt");
    assert_eq!(created.parent_id.as_deref(), Some(parent.id.as_str()));
    let edited = store.save_canvas(Some(&created.id), request(Some(1))).unwrap();
    assert_eq!(edited.canvas.as_ref().unwrap().revision, 2);
    assert_eq!(store.save_canvas(Some(&edited.id), request(Some(1))).unwrap_err().code, "canvasConflict");
    assert!(store.update_note(&edited.id, SaveNoteRequest { title: String::new(), content: String::new(), parent_id: None }).is_err());
    let loaded = store.reload_note_tree(&parent.id).unwrap();
    assert_eq!(loaded.refreshed_count, 2);
    assert_eq!(store.read_note(&edited.id).unwrap().canvas, edited.canvas);
    let export = store.base_dir().join("export.json");
    store.export_canvas(&edited.id, &export).unwrap();
    let copy = store.import_canvas(&export).unwrap();
    assert_ne!(copy.id, edited.id);
    assert_eq!(copy.canvas.unwrap().content, edited.canvas.as_ref().unwrap().content);
    let mut metadata = store.load_metadata().unwrap();
    metadata.notes.retain(|n| n.id != edited.id);
    store.save_metadata(&metadata).unwrap();
    assert!(store.list_notes().unwrap().iter().any(|n| n.id == edited.id && n.title == "课堂"));
    fs::remove_file(store.metadata_path()).unwrap();
    assert_eq!(store.list_notes().unwrap().len(), 3);
    assert_eq!(store.read_note(&edited.id).unwrap().content, edited.content);
    let path = store.note_path(&edited.file_name);
    let mut future = edited.canvas.unwrap();
    future.version = 3;
    write_json_atomic(&path, &future).unwrap();
    assert_eq!(store.read_note(&edited.id).unwrap_err().code, "unsupportedVersion");
    assert!(store.save_canvas(Some(&edited.id), request(Some(2))).is_err());
    assert_eq!(serde_json::from_slice::<CanvasFile>(&fs::read(path).unwrap()).unwrap(), future);
    assert_eq!(store.read_note(&parent.id).unwrap().content, "# 讲义");
}

#[test]
fn legacy_canvas_import_keeps_automatic_height_and_point_grid() {
    let store = NoteStore::new(test_root("canvas-legacy-import"));
    let path = store.base_dir().join("old.json");
    write_json_atomic(&path, &serde_json::json!({
        "version": 1, "id": Uuid::new_v4().to_string(), "title": "旧页", "revision": 1,
        "boxes": [{"id": "a", "x": 15, "y": 20, "width": 240, "text": "旧正文"}]
    })).unwrap();
    let note = store.import_canvas(&path).unwrap();
    assert_eq!(note.content, "旧正文");
    let canvas = serde_json::to_value(note.canvas.unwrap()).unwrap();
    assert_eq!(canvas["version"], 2);
    assert_eq!(canvas["background"]["pattern"], "dots");
    assert_eq!(canvas["boxes"][0]["y"], 20);
    assert!(canvas["boxes"][0].get("height").is_none());
}

pub(super) fn test_root(name: &str) -> PathBuf {
    let base = std::env::var_os("FLORAL_NOTEPAPER_TEST_TEMP_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::temp_dir().join("floral-notepaper-rust-tests"));
    let root = base.join(name);
    if root.exists() {
        fs::remove_dir_all(&root).expect("remove stale test root");
    }
    fs::create_dir_all(&root).expect("create test root");
    root
}

#[test]
fn reloads_external_changes_in_the_selected_branch_from_disk() {
    let store = NoteStore::new(test_root("reload-note-tree"));
    let create = |title: &str, parent_id: Option<&str>| {
        store.create_note(SaveNoteRequest {
            title: title.into(),
            content: "原正文".into(),
            parent_id: parent_id.map(str::to_owned),
        }).unwrap()
    };
    let root = create("当前笔记", None);
    let child = create("子笔记", Some(&root.id));
    let grandchild = create("孙笔记", Some(&child.id));
    let unread = create("读取失败的子笔记", Some(&root.id));
    let unrelated = create("其他笔记", None);
    let styles = StyleDocument {
        content: root.content.clone(),
        ranges: Vec::new(),
        bookmarks: vec![NoteBookmark { id: "first".into(), name: "开头".into(), offset: 0 }],
    };
    store.save_note_styles(&root.id, styles.clone()).unwrap();
    fs::write(store.note_path(&root.file_name), "新正文").unwrap();
    fs::write(store.note_path(&child.file_name), "新子笔记").unwrap();
    fs::write(store.note_path(&grandchild.file_name), "新孙笔记").unwrap();
    fs::write(store.note_path(&unread.file_name), [0xff]).unwrap();
    fs::write(store.note_path(&unrelated.file_name), "其他改动").unwrap();

    let result = store.reload_note_tree(&root.id).unwrap();
    assert_eq!(result.note.content, "新正文");
    assert_eq!(result.style_document, Some(styles));
    assert_eq!(result.refreshed_count, 3);
    assert_eq!(result.unread_count, 1);
    let preview = |id: &str| {
        result.notes.iter().find(|note| note.id == id).unwrap().preview.as_str()
    };
    assert_eq!(preview(&child.id), "新子笔记");
    assert_eq!(preview(&grandchild.id), "新孙笔记");
    assert_eq!(preview(&unrelated.id), "原正文");
    assert_eq!(store.read_note_content(&root.id).unwrap(), "新正文");
}

#[test]
fn style_sidecar_preserves_markdown_and_rejects_stale_or_invalid_ranges() {
    let store = NoteStore::new(test_root("style-sidecar"));
    let note = store.create_note(SaveNoteRequest {
        title: "样式".into(), content: "甲😀乙".into(), parent_id: None,
    }).expect("create note");
    let document = StyleDocument {
        content: note.content.clone(),
        ranges: vec![StyleRange { start: 1, end: 3, color: Some("red".into()), background: None, size: Some(20) }],
        bookmarks: Vec::new(),
    };
    store.save_note_styles(&note.id, document.clone()).expect("save styles");
    assert_eq!(store.read_note_styles(&note.id).unwrap(), Some(document.clone()));
    assert_eq!(store.read_note_content(&note.id).unwrap(), "甲😀乙");
    let invalid = StyleDocument { ranges: vec![StyleRange { start: 0, end: 99, color: None, background: None, size: None }], ..document.clone() };
    assert_eq!(store.save_note_styles(&note.id, invalid).unwrap_err().code, "invalidStyleRange");
    let split_emoji = StyleDocument { ranges: vec![StyleRange { start: 1, end: 2, color: None, background: None, size: None }], ..document.clone() };
    assert_eq!(store.save_note_styles(&note.id, split_emoji).unwrap_err().code, "invalidStyleRange");
    store.update_note(&note.id, SaveNoteRequest { title: note.title, content: "外部修改".into(), parent_id: None }).unwrap();
    assert_eq!(store.save_note_styles(&note.id, document.clone()).unwrap_err().code, "styleConflict");
    assert_eq!(store.read_note_styles(&note.id).unwrap(), Some(document));
}

#[test]
fn bookmarks_are_saved_per_note_at_utf16_line_boundaries() {
    let base = test_root("bookmarks");
    let store = NoteStore::new(base.clone());
    let content = "😀\r\n第二行\n第三行";
    let request = SaveNoteRequest { title: "笔记".into(), content: content.into(), parent_id: None };
    let first = store.create_note(request.clone()).unwrap();
    let second = store.create_note(request).unwrap();
    let mut document = StyleDocument {
        content: content.into(),
        ranges: Vec::new(),
        bookmarks: vec![NoteBookmark { id: "bookmark".into(), name: String::new(), offset: 4 }],
    };
    store.save_note_styles(&first.id, document.clone()).unwrap();
    let reopened = NoteStore::new(base);
    assert_eq!(reopened.read_note_styles(&first.id).unwrap(), Some(document.clone()));
    assert_eq!(reopened.read_note_styles(&second.id).unwrap(), None);
    assert_eq!(reopened.read_note_content(&first.id).unwrap(), content);
    document.bookmarks[0].offset = 3;
    assert_eq!(store.save_note_styles(&first.id, document).unwrap_err().code, "invalidBookmark");
}

#[test]
fn grouped_save_reuses_the_note_and_appends_it_after_existing_chapters() {
    let store = NoteStore::new(test_root("group-existing"));
    let group = store.create_note(SaveNoteRequest {
        title: "数字电路复习".into(), content: String::new(), parent_id: None,
    }).unwrap();
    let chapter = store.create_note(SaveNoteRequest {
        title: "第八章".into(), content: String::new(), parent_id: Some(group.id.clone()),
    }).unwrap();
    let request = SaveNoteRequest { title: String::new(), content: "章末小结".into(), parent_id: None };
    let draft = store.create_note(request.clone()).unwrap();
    let saved = store.save_grouped_note(
        Some(&draft.id), request.clone(), NoteGroupTarget::Named { title: " 数字电路复习 ".into() },
    ).unwrap();
    assert_eq!(saved.id, draft.id);
    assert_eq!(saved.parent_id.as_deref(), Some(group.id.as_str()));
    assert_eq!(saved.sort_order, chapter.sort_order + 1);
    assert_eq!(store.list_notes().unwrap().len(), 3);
    assert_eq!(store.read_note(&saved.id).unwrap().content, "章末小结");

    let error = store.save_grouped_note(
        Some(&group.id), request.clone(), NoteGroupTarget::Existing { id: saved.id.clone() },
    ).unwrap_err();
    assert_eq!(error.code, "invalidNoteMove");
    let ungrouped = store.save_grouped_note(Some(&saved.id), request, NoteGroupTarget::Root).unwrap();
    assert_eq!(ungrouped.parent_id, None);
}

#[test]
fn simultaneous_notes_using_the_same_new_group_share_one_parent() {
    let store = NoteStore::new(test_root("group-shared"));
    let save = || store.save_grouped_note(
        None,
        SaveNoteRequest { title: String::new(), content: "随手记".into(), parent_id: None },
        NoteGroupTarget::Named { title: "学习笔记".into() },
    ).unwrap();
    let (first, second) = std::thread::scope(|threads| {
        let first = threads.spawn(save);
        let second = threads.spawn(save);
        (first.join().unwrap(), second.join().unwrap())
    });
    assert_ne!(first.id, second.id);
    assert_eq!(first.parent_id, second.parent_id);
    assert_eq!(store.read_note(first.parent_id.as_deref().unwrap()).unwrap().title, "学习笔记");
    assert_eq!(store.list_notes().unwrap().len(), 3);
}

#[test]
fn creates_updates_reads_and_deletes_markdown_notes() {
    let store = NoteStore::new(test_root("crud"));

    let created = store
        .create_note(SaveNoteRequest {
            title: "A/B:Test".into(),
            content: "hello\nworld".into(),
            parent_id: None,
        })
        .expect("create note");

    assert_eq!(created.title, "A/B:Test");
    assert_eq!(created.content, "hello\nworld");
    assert_eq!(created.word_count, 10);
    assert!(created.file_name.ends_with(".md"));
    assert!(created.file_name.contains("A_B_Test"));

    let loaded = store.read_note(&created.id).expect("read note");
    assert_eq!(loaded, created);

    let listed = store.list_notes().expect("list notes");
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, created.id);
    assert_eq!(listed[0].preview, "hello world");

    let updated = store
        .update_note(
            &created.id,
            SaveNoteRequest {
                title: "".into(),
                content: "# 新标题\nsecond line".into(),
                parent_id: None,
            },
        )
        .expect("update note");

    assert_eq!(updated.title, "");
    assert_eq!(updated.content, "# 新标题\nsecond line");
    assert_ne!(updated.file_name, created.file_name);

    store.delete_note(&created.id).expect("delete note");
    assert!(store.read_note(&created.id).is_err());
    assert!(store.list_notes().expect("list after delete").is_empty());
}

#[test]
fn keeps_sidebar_icons_across_content_updates_and_store_reloads() {
    let root = test_root("note-icon");
    let store = NoteStore::new(root.clone());
    let note = store.create_note(SaveNoteRequest {
        title: "原标题".into(),
        content: "原正文".into(),
        parent_id: None,
    }).unwrap();
    let icon = Some(NoteIcon::Emoji("👩🏽‍💻".into()));
    store.set_note_icon(&note.id, icon.clone()).unwrap();
    let with_icon = store.read_note(&note.id).unwrap();
    assert_eq!(with_icon.icon, icon);
    assert_eq!(with_icon.updated_at, note.updated_at);
    assert_eq!(with_icon.content, note.content);

    let reloaded = NoteStore::new(root);
    assert_eq!(reloaded.list_notes().unwrap()[0].icon, icon);
    let updated = reloaded.update_note(&note.id, SaveNoteRequest {
        title: "新标题".into(),
        content: "新正文".into(),
        parent_id: None,
    }).unwrap();
    assert_eq!(updated.icon, icon);

    let malformed = Some(NoteIcon::Image("bad png".into()));
    assert_eq!(reloaded.set_note_icon(&note.id, malformed).unwrap_err().code, "invalidNoteIcon");
    assert_eq!(reloaded.read_note(&note.id).unwrap().icon, icon);

    let image = Some(NoteIcon::Image(concat!(
        "iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAAY0lEQVR4nO3PMQ0AIBDAQFQhEOOPCIYLSYfu17XPzM8tDWhAAx",
        "rQgAY0oAENaEADGtCABjSgAQ1oQAMa0IAGNKABDWhAAxrQgAY0oAENaEADGtCABjSgAQ1oQAMa0IAGNOC1C8bOZ2lrsraoAAAAAElFTkSuQmCC"
    ).into()));
    reloaded.set_note_icon(&note.id, image.clone()).unwrap();
    assert_eq!(store.read_note(&note.id).unwrap().icon, image);
    reloaded.set_note_icon(&note.id, None).unwrap();
    assert_eq!(store.read_note(&note.id).unwrap().icon, None);
}

#[test]
fn moves_relative_to_the_target_with_duplicate_orders_and_nested_notes() {
    use NoteDropPosition::{After, Before, Inside};

    let store = NoteStore::new(test_root("relative-note-move"));
    let create = |title: &str, parent_id: Option<String>| {
        store.create_note(SaveNoteRequest {
            title: title.into(),
            content: String::new(),
            parent_id,
        }).unwrap()
    };
    let first = create("First", None);
    let second = create("Second", None);
    let third = create("Third", None);
    let child = create("Child", Some(first.id.clone()));
    store.reorder_notes(vec![first.id.clone(), second.id.clone()].into_iter().map(|id| {
        NoteReorderEntry { id, sort_order: 0 }
    }).collect()).unwrap();

    store.move_note(&third.id, &second.id, After).unwrap();
    let order = |id: &str| store.read_note(id).unwrap().sort_order;
    assert_eq!(order(&third.id), order(&second.id) + 1);

    store.move_note(&second.id, &first.id, Inside).unwrap();
    assert_eq!(store.read_note(&second.id).unwrap().parent_id.as_deref(), Some(first.id.as_str()));
    assert_eq!(order(&second.id), order(&child.id) + 1);
    assert_eq!(store.move_note(&first.id, &child.id, Before).unwrap_err().code, "invalidNoteMove");

    store.move_note(&child.id, &first.id, Before).unwrap();
    assert_eq!(store.read_note(&child.id).unwrap().parent_id, None);
    assert_eq!(order(&child.id) + 1, order(&first.id));
}

#[test]
fn rebuilds_metadata_when_metadata_json_is_corrupt() {
    let store = NoteStore::new(test_root("repair"));
    let first = store
        .create_note(SaveNoteRequest {
            title: "第一条".into(),
            content: "# 第一条\n正文".into(),
            parent_id: None,
        })
        .expect("create first");
    let second = store
        .create_note(SaveNoteRequest {
            title: "第二条".into(),
            content: "第二条正文".into(),
            parent_id: None,
        })
        .expect("create second");

    fs::write(store.metadata_path(), "{ broken json").expect("corrupt metadata");

    let repaired = store.list_notes().expect("repair metadata");
    let ids: Vec<_> = repaired.iter().map(|note| note.id.as_str()).collect();

    assert_eq!(repaired.len(), 2);
    assert!(ids.contains(&first.id.as_str()));
    assert!(ids.contains(&second.id.as_str()));
    assert!(store
        .base_dir()
        .read_dir()
        .expect("read base dir")
        .any(|entry| entry
            .expect("entry")
            .file_name()
            .to_string_lossy()
            .starts_with("metadata.corrupt-")));
}

#[test]
fn reads_and_writes_config_json() {
    let store = NoteStore::new(test_root("config"));

    let default_config = store.load_config().expect("load default config");
    assert_eq!(default_config.global_shortcut, "Ctrl+Space");
    assert!(default_config.note_auto_save);
    assert!(default_config.note_surface_auto_save);
    assert_eq!(default_config.tile_color, "#f6f3ec");
    assert_eq!(default_config.tile_color_mode, "system");
    assert_eq!(default_config.theme, "system");
    assert!(default_config.notes_dir.ends_with(r"\notes"));

    let custom_notes_dir = store.base_dir().join("custom-notes");
    let saved = AppConfig {
        notes_dir: custom_notes_dir.to_string_lossy().to_string(),
        global_shortcut: "Alt+Space".into(),
        close_to_tray: false,
        autostart: true,
        default_view_mode: "preview".into(),
        note_auto_save: false,
        note_surface_auto_save: false,
        tile_color: "#efe8dc".into(),
        tile_color_mode: "custom".into(),
        theme: "dark".into(),
        palette_id: default_palette(),
        font_size: 16,
        surface_font_size: 16,
    };

    store.save_config(saved.clone()).expect("save config");

    let loaded = store.load_config().expect("reload config");
    assert_eq!(loaded, saved);
    assert!(custom_notes_dir.exists());
}

#[test]
fn loads_legacy_config_with_note_surface_auto_save_enabled() {
    let store = NoteStore::new(test_root("legacy-config"));
    let notes_dir = store.base_dir().join("notes");
    fs::create_dir_all(&notes_dir).expect("create notes dir");
    fs::write(
        store.config_path(),
        format!(
            r#"{{
  "notesDir": "{}",
  "globalShortcut": "Ctrl+Space",
  "closeToTray": true,
  "autostart": false,
  "defaultViewMode": "split"
}}"#,
            notes_dir.to_string_lossy().replace('\\', "\\\\")
        ),
    )
    .expect("write legacy config");

    let loaded = store.load_config().expect("load legacy config");

    assert!(loaded.note_auto_save);
    assert!(loaded.note_surface_auto_save);
    assert_eq!(loaded.tile_color, "#f6f3ec");
    assert_eq!(loaded.tile_color_mode, "system");
    assert_eq!(loaded.theme, "system");
    assert_eq!(loaded.font_size, 14);
    assert_eq!(loaded.surface_font_size, 14);
}

#[test]
fn imports_markdown_heading_title_without_stripping_content() {
    let root = test_root("import-heading-title");
    let source_path = root.join("外部文件.md");
    let source_content = "# 导入标题\n正文第一行\n正文第二行";
    fs::write(&source_path, source_content).expect("write source markdown");
    let store = NoteStore::new(root.join("store"));

    let imported = store
        .import_markdown_file(&source_path)
        .expect("import markdown");

    assert_eq!(imported.title, "导入标题");
    assert_eq!(imported.content, source_content);
    assert_eq!(store.read_note(&imported.id).expect("read imported").content, source_content);
}

#[test]
fn imports_markdown_title_from_file_name_without_heading() {
    let root = test_root("import-file-title");
    let source_path = root.join("会议记录.md");
    let source_content = "正文第一行\n# 不是第一行标题";
    fs::write(&source_path, source_content).expect("write source markdown");
    let store = NoteStore::new(root.join("store"));

    let imported = store
        .import_markdown_file(&source_path)
        .expect("import markdown");

    assert_eq!(imported.title, "会议记录");
    assert_eq!(imported.content, source_content);
}

#[test]
fn exports_markdown_file_without_rewriting_content() {
    let root = test_root("export-markdown");
    let store = NoteStore::new(root.join("store"));
    let content = "# 原始标题\n正文\n- 列表";
    let note = store
        .create_note(SaveNoteRequest {
            title: "导出标题".into(),
            content: content.into(),
            parent_id: None,
        })
        .expect("create note");
    let export_path = root.join("exports").join("导出.md");

    store
        .export_markdown_file(&note.id, &export_path)
        .expect("export markdown");

    assert_eq!(
        fs::read_to_string(export_path).expect("read exported markdown"),
        content
    );
}

#[test]
fn snapshots_throttle_10_minutes_unless_forced_and_survive_renames() {
    let store = NoteStore::new(test_root("history-throttle-rename"));
    let created = store
        .create_note(SaveNoteRequest {
            title: "原标题".into(),
            content: "第一版".into(),
            parent_id: None,
        })
        .unwrap();

    // First edit snapshots "第一版"
    let edited1 = store
        .update_note(
            &created.id,
            SaveNoteRequest {
                title: "改名后".into(),
                content: "第二版".into(),
                parent_id: None,
            },
        )
        .unwrap();
    assert_ne!(created.file_name, edited1.file_name);

    // Second edit within 10 minutes is throttled (still only 1 snapshot)
    store
        .update_note(
            &created.id,
            SaveNoteRequest {
                title: "再改名".into(),
                content: "第三版".into(),
                parent_id: None,
            },
        )
        .unwrap();
    let entries = store.history_list(&created.id).unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(
        store.history_read(&created.id, &entries[0].stamp).unwrap(),
        "第一版"
    );

    // Restoring force-snapshots the current "第三版" before applying "第一版"
    let restored = store.history_restore(&created.id, &entries[0].stamp).unwrap();
    assert_eq!(restored.content, "第一版");
    let after_restore = store.history_list(&created.id).unwrap();
    assert_eq!(after_restore.len(), 2);
    assert_eq!(
        store.history_read(&created.id, &after_restore[0].stamp).unwrap(),
        "第三版"
    );
}

#[test]
fn snapshots_prune_oldest_beyond_thirty() {
    let store = NoteStore::new(test_root("history-prune-30"));
    let note = store
        .create_note(SaveNoteRequest {
            title: "历史上限".into(),
            content: "v0".into(),
            parent_id: None,
        })
        .unwrap();
    let path = store.note_path(&note.file_name);

    for i in 1..=35 {
        fs::write(&path, format!("version-{i}")).unwrap();
        store
            .snapshot_previous(&note.id, NoteKind::Markdown, &path, true)
            .unwrap();
    }

    let entries = store.history_list(&note.id).unwrap();
    assert_eq!(entries.len(), 30);
    assert_eq!(
        store.history_read(&note.id, &entries[0].stamp).unwrap(),
        "version-35"
    );
    assert_eq!(
        store.history_read(&note.id, &entries[29].stamp).unwrap(),
        "version-6"
    );
}

#[test]
fn trash_restores_subtree_with_styles_and_reparents_orphans() {
    let store = NoteStore::new(test_root("trash-subtree-restore"));
    let parent = store
        .create_note(SaveNoteRequest {
            title: "父笔记".into(),
            content: "父内容".into(),
            parent_id: None,
        })
        .unwrap();
    let child = store
        .create_note(SaveNoteRequest {
            title: "子笔记".into(),
            content: "子内容".into(),
            parent_id: Some(parent.id.clone()),
        })
        .unwrap();
    let grandchild = store
        .create_note(SaveNoteRequest {
            title: "孙笔记".into(),
            content: "孙内容".into(),
            parent_id: Some(child.id.clone()),
        })
        .unwrap();
    let styles = StyleDocument {
        content: child.content.clone(),
        ranges: vec![StyleRange {
            start: 0,
            end: 2,
            color: Some("red".into()),
            background: None,
            size: None,
        }],
        bookmarks: Vec::new(),
    };
    store.save_note_styles(&child.id, styles.clone()).unwrap();

    // Delete child (and grandchild) while parent still exists, then delete parent separately
    store.delete_note(&child.id).unwrap();
    assert_eq!(store.list_notes().unwrap().len(), 1);
    let trash = store.trash_list().unwrap();
    assert_eq!(trash.len(), 1);
    assert_eq!(trash[0].count, 2);
    let child_key = trash[0].key.clone();

    // Remove parent so child becomes orphaned when restored
    store.delete_note(&parent.id).unwrap();
    let restored = store.trash_restore(&child_key).unwrap();
    assert_eq!(restored.id, child.id);
    assert_eq!(restored.parent_id, None);
    assert_eq!(store.read_note_styles(&child.id).unwrap(), Some(styles));
    let restored_grand = store.read_note(&grandchild.id).unwrap();
    assert_eq!(restored_grand.parent_id.as_deref(), Some(child.id.as_str()));
}

#[test]
fn backup_excludes_internal_dirs_and_rejects_nested_targets() {
    let root = test_root("backup-library");
    let store = NoteStore::new(root.join("store"));
    let note = store
        .create_note(SaveNoteRequest {
            title: "重要笔记".into(),
            content: "第一版".into(),
            parent_id: None,
        })
        .unwrap();
    store
        .update_note(
            &note.id,
            SaveNoteRequest {
                title: "重要笔记".into(),
                content: "第二版".into(),
                parent_id: None,
            },
        )
        .unwrap();
    let doomed = store
        .create_note(SaveNoteRequest {
            title: "已删笔记".into(),
            content: "不要在备份笔记目录出现".into(),
            parent_id: None,
        })
        .unwrap();
    store.delete_note(&doomed.id).unwrap();

    let notes_dir = PathBuf::from(store.load_config().unwrap().notes_dir);
    assert_eq!(
        store
            .backup_library(notes_dir.join("nested"))
            .unwrap_err()
            .code,
        "invalidBackupTarget"
    );
    assert_eq!(
        store
            .backup_library(store.base_dir().join("nested"))
            .unwrap_err()
            .code,
        "invalidBackupTarget"
    );

    let dest = store.backup_library(root.join("backups")).unwrap();
    assert!(dest.join("metadata.json").is_file());
    assert!(dest.join("config.json").is_file());
    assert!(dest.join("恢复说明.txt").is_file());
    assert!(dest.join("notes").join(&note.file_name).is_file());
    assert!(!dest.join("notes").join(".floral-history").exists());
    assert!(!dest.join("notes").join(".floral-trash").exists());
}

#[test]
fn rebuild_metadata_ignores_trash_and_history_directories() {
    let store = NoteStore::new(test_root("rebuild-ignores-internal"));
    let kept = store
        .create_note(SaveNoteRequest {
            title: "保留".into(),
            content: "v1".into(),
            parent_id: None,
        })
        .unwrap();
    store
        .update_note(
            &kept.id,
            SaveNoteRequest {
                title: "保留".into(),
                content: "v2".into(),
                parent_id: None,
            },
        )
        .unwrap();
    let deleted = store
        .create_note(SaveNoteRequest {
            title: "已删除".into(),
            content: "trash".into(),
            parent_id: None,
        })
        .unwrap();
    store.delete_note(&deleted.id).unwrap();

    fs::remove_file(store.metadata_path()).unwrap();
    let listed = store.list_notes().unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, kept.id);
}

#[test]
fn search_notes_matches_markdown_and_canvas_body_case_insensitively() {
    let store = NoteStore::new(test_root("full-text-search"));
    let md = store
        .create_note(SaveNoteRequest {
            title: "课程目录".into(),
            content: "第一段是导论。\n第二段重点讲解 FourierTransform 频域分析方法。".into(),
            parent_id: None,
        })
        .unwrap();
    let canvas_req: CanvasRequest = serde_json::from_value(serde_json::json!({
        "title": "实验草图",
        "boxes": [
            { "id": "b1", "x": 20, "y": 20, "width": 200, "text": "画布框内的关键词 QuartzNeedle" }
        ]
    }))
    .unwrap();
    let canvas = store.save_canvas(None, canvas_req).unwrap();

    assert!(store.search_notes("   ").unwrap().is_empty());

    let md_hits = store.search_notes("fouriertransform").unwrap();
    assert_eq!(md_hits.len(), 1);
    assert_eq!(md_hits[0].id, md.id);
    assert!(md_hits[0].snippet.contains("FourierTransform"));

    let canvas_hits = store.search_notes("quartzneedle").unwrap();
    assert_eq!(canvas_hits.len(), 1);
    assert_eq!(canvas_hits[0].id, canvas.id);
    assert!(canvas_hits[0].snippet.contains("QuartzNeedle"));

    let title_hits = store.search_notes("课程目录").unwrap();
    assert_eq!(title_hits.len(), 1);
    assert_eq!(title_hits[0].id, md.id);
}


