import { useState } from "react";
import Markdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { isImageData } from "../src/features/canvas/canvasModel";
import { resolveImagePath } from "../src/features/markdown/imagePaths";

function NoteImage({ src, alt, title }: { src?: string; alt?: string; title?: string }) {
  const [failed, setFailed] = useState<string>();
  if (!src || failed === src) {
    return <span className="missing-image" role="img" aria-label={alt ? alt + "，图片暂不可用" : "图片暂不可用"}>
      {alt && <span>{alt}</span>}<small>图片暂不可用</small>
    </span>;
  }
  return <img src={src} alt={alt} title={title} loading="lazy" onError={() => setFailed(src)} />;
}

export function MarkdownReading({ content, noteId, references }: {
  content: string;
  noteId: string;
  references: ReadonlyMap<string, string>;
}) {
  return <article className="reading"><Markdown remarkPlugins={[remarkGfm]}
    urlTransform={(url, key, node) => {
      if (node.tagName !== "img" || key !== "src") return defaultUrlTransform(url);
      if (isImageData(url)) return url;
      const digest = references.get(resolveImagePath(url));
      return digest && /^[a-f0-9]{64}$/.test(digest) ? "/note-images/" + noteId + "/" + digest : "";
    }}
    components={{ img: ({ src, alt, title }) => <NoteImage key={src} src={src} alt={alt} title={title} /> }}
  >{content}</Markdown></article>;
}
