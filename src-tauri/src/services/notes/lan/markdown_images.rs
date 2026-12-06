use base64::{engine::general_purpose::STANDARD, Engine};
use percent_encoding::percent_decode_str;
use pulldown_cmark::{Event, Options, Parser, Tag};
use serde::{Serialize, Serializer};
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, fs::File, io::Read, path::Path};

const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;
const MAX_NOTE_IMAGE_BYTES: usize = 16 * 1024 * 1024;
const MAX_REFERENCES: usize = 200;
const MAX_SOURCE_BYTES: usize = 2048;

#[derive(Serialize)]
pub(crate) struct ImageBundle {
    pub revision: Option<String>,
    images: Vec<Image>,
}

#[derive(Serialize)]
struct Image {
    source: String,
    mime: &'static str,
    digest: String,
    #[serde(serialize_with = "encode_image")]
    data: Vec<u8>,
}

fn encode_image<S: Serializer>(data: &[u8], serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(&STANDARD.encode(data))
}

/// Match the path form used by the desktop preview without resolving a remote URL.
fn reference_key(input: &str) -> Option<String> {
    let lower = input.to_ascii_lowercase();
    let local = if lower.starts_with("file:///") {
        &input["file:///".len()..]
    } else if lower.starts_with("file://localhost/") {
        &input["file://localhost/".len()..]
    } else {
        input
    };
    let decoded = percent_decode_str(local)
        .decode_utf8()
        .unwrap_or_else(|_| local.into());
    let key = decoded.replace('\\', "/");
    let bytes = key.as_bytes();
    let drive = bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1..3] == *b":/";
    let remainder = if drive { &key[2..] } else { &key };
    if key.is_empty()
        || key.len() > MAX_SOURCE_BYTES
        || remainder.contains(':')
        || key.starts_with('/')
        || key.chars().any(char::is_control)
    {
        return None;
    }
    Some(key)
}

pub(super) fn collect(root: &Path, markdown: &str) -> ImageBundle {
    let extensions = Options::ENABLE_TABLES | Options::ENABLE_FOOTNOTES | Options::ENABLE_MATH;
    let sources: BTreeSet<String> = Parser::new_ext(markdown, extensions)
        .filter_map(|event| match event {
            Event::Start(Tag::Image { dest_url, .. }) => reference_key(&dest_url),
            _ => None,
        })
        .take(MAX_REFERENCES)
        .collect();

    let mut images = Vec::new();
    let mut total = 0;
    let mut catalog = Sha256::new();
    for source in sources {
        let referenced = Path::new(&source);
        let candidate = if referenced.is_absolute() {
            referenced.to_path_buf()
        } else {
            root.join(referenced)
        };
        let Ok(resolved) = candidate.canonicalize() else {
            continue;
        };
        if !resolved.starts_with(root) {
            continue;
        }

        let remaining = MAX_IMAGE_BYTES.min(MAX_NOTE_IMAGE_BYTES - total);
        let Some(data) = read_bounded(&resolved, remaining) else {
            continue;
        };
        let Some(mime) = image_mime(&data) else {
            continue;
        };
        let digest = format!("{:x}", Sha256::digest(&data));
        catalog.update((source.len() as u64).to_be_bytes());
        catalog.update(source.as_bytes());
        catalog.update(digest.as_bytes());
        total += data.len();
        images.push(Image {
            source,
            mime,
            digest,
            data,
        });
    }

    ImageBundle {
        revision: (!images.is_empty()).then(|| format!("{:x}", catalog.finalize())),
        images,
    }
}

fn read_bounded(path: &Path, limit: usize) -> Option<Vec<u8>> {
    let meta = path.metadata().ok()?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > limit as u64 {
        return None;
    }
    let mut data = Vec::with_capacity(meta.len() as usize);
    File::open(path)
        .ok()?
        .take(limit as u64 + 1)
        .read_to_end(&mut data)
        .ok()?;
    (data.len() <= limit).then_some(data)
}

fn image_mime(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if data.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if data.starts_with(b"GIF89a") || data.starts_with(b"GIF87a") {
        Some("image/gif")
    } else if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else if data.starts_with(b"BM") {
        Some("image/bmp")
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn includes_real_markdown_references_and_keeps_images_within_the_note_library() {
        let fixture =
            std::env::temp_dir().join(format!("floral-markdown-images-{}", uuid::Uuid::new_v4()));
        let library = fixture.join("notes");
        fs::create_dir_all(&library).unwrap();
        fs::write(library.join("流程 图.png"), b"\x89PNG\r\n\x1a\nfirst").unwrap();
        fs::write(fixture.join("outside.png"), b"\x89PNG\r\n\x1a\nprivate").unwrap();
        fs::write(library.join("not-an-image.png"), b"plain file").unwrap();
        fs::write(library.join("code.png"), b"\x89PNG\r\n\x1a\ncode").unwrap();
        let body = "![diagram][chart]\n\n[chart]: %E6%B5%81%E7%A8%8B%20%E5%9B%BE.png\n\n\
            ![outside](../outside.png) ![text](not-an-image.png) ![network](https://example.org/x.png)\n\n\
            ~~~\n![code](code.png)\n~~~";
        let root = library.canonicalize().unwrap();
        let first = collect(&root, body);
        assert_eq!(first.images.len(), 1);
        assert_eq!(first.images[0].source, "流程 图.png");
        assert_eq!(first.images[0].mime, "image/png");
        fs::write(library.join("流程 图.png"), b"\x89PNG\r\n\x1a\nreplacement").unwrap();
        assert_ne!(first.revision, collect(&root, body).revision);
        assert_eq!(collect(&root, "# No images").revision, None);
        fs::remove_dir_all(fixture).unwrap();
    }
}
