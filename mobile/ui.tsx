import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { CanvasEditor } from "../src/features/canvas/CanvasEditor";
import { ContentHistory } from "../src/features/markdown/contentHistory";
import type { TextBox } from "../src/features/notes/types";
import "./ui.css";

interface Page {
  id: string; kind: "markdown" | "canvas"; title: string; content: string; boxes: TextBox[]; updated: number;
}
interface Entry { id: string; kind: Page["kind"]; title: string; preview: string; updated: number }
interface Native {
  list(): string; read(id: string): string; save(page: string): string; remove(id: string): string;
  updates(): void; version(): string;
}
declare global { interface Window { Floral: Native; floralBack: () => boolean } }
// Older Android WebViews provide secure random bytes before they provide randomUUID.
if (!crypto.randomUUID) {
  Object.defineProperty(crypto, "randomUUID", {value: () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
  }});
}
function summary(p: Page) {
  return p.kind === "canvas" ? [...p.boxes].sort((a,b) => a.y-b.y || a.x-b.x).map(b=>b.text).join("\n") : p.content;
}
function MobileApp() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [page, setPage] = useState<Page | null>(null);
  const [mode, setMode] = useState<"write"|"read"|"layout">("write");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const history = useRef(new ContentHistory("[]"));
  const dirty = useRef(false);

  function loadList() {
    try { setEntries(JSON.parse(window.Floral.list())); }
    catch { setError("笔记库读取失败，请重新打开花笺。"); }
  }
  useEffect(loadList, []);
  function save(next: Page) {
    next = { ...next, updated: Date.now() };
    setPage(next);
    try {
      const message = window.Floral.save(JSON.stringify(next));
      if (message) throw Error(message);
      dirty.current = false; setError(""); return true;
    } catch { dirty.current = true; setError("未能保存到手机，请检查剩余空间并重试。"); return false; }
  }
  function back() {
    if (deleting) { setDeleting(false); return true; }
    if (!page) return false;
    if (dirty.current && !save(page)) return true;
    setPage(null); setError(""); loadList(); return true;
  }
  window.floralBack = back;
  function open(id: string) {
    try {
      const item: Page = JSON.parse(window.Floral.read(id));
      history.current = new ContentHistory(JSON.stringify(item.boxes));
      setPage(item); setMode("write"); setError(""); dirty.current=false;
    } catch { setError("这篇笔记暂时无法读取。"); }
  }
  function create(kind: Page["kind"]) {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2,"0")).join("");
    setMode("write"); history.current = new ContentHistory("[]");
    save({ id, kind, title:"", content:"", boxes:[], updated:Date.now() });
  }
  function changeBoxes(boxes: TextBox[], typing = false) {
    if (!page) return;
    history.current.record(JSON.stringify(boxes), typing); save({...page, boxes});
  }
  const issue = error && <div className="issue" role="alert">{error} {page && dirty.current && <button onClick={()=>save(page)}>重试保存</button>}</div>;
  if (!page) {
    const visible = entries.filter(n => (n.title+" "+n.preview).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
    return <main className="library"><header><span className="brand">花笺</span><button className="version" onClick={()=>window.Floral.updates()}>版本与更新 · {window.Floral.version()}</button></header>
      <h1>笔记库</h1><label className="search"><span aria-hidden="true">⌕</span><input aria-label="搜索笔记" value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜索标题或摘要"/></label>
      <div className="create"><button onClick={()=>create("markdown")}>＋ Markdown</button><button onClick={()=>create("canvas")}>＋ 自由笔记</button></div>
      {issue}<section className="list">{visible.map(n=><button className="row" key={n.id} onClick={()=>open(n.id)}>
        <span className="kind">{n.kind==="canvas"?"▦":"¶"}</span><span><strong>{n.title || n.preview.slice(0,20) || "无标题笔记"}</strong><small>{n.preview || (n.kind==="canvas"?"自由笔记":"Markdown")}</small></span>
        <time>{new Date(n.updated).toLocaleDateString("zh-CN",{month:"numeric",day:"numeric"})}</time></button>)}
        {!visible.length && <p className="empty">{search?"没有匹配的笔记":"选择上方的笔记类型，写下第一篇。"}</p>}</section></main>;
  }
  const sorted = [...page.boxes].sort((a,b)=>a.y-b.y || a.x-b.x);
  return <main className="editor"><header><button onClick={back}>‹ 笔记库</button><small>{dirty.current?"待保存":"已存到手机"}</small><button onClick={()=>setDeleting(true)}>删除</button></header>
    {deleting && <div className="issue">删除这篇笔记？ <button onClick={()=>setDeleting(false)}>取消</button><button onClick={()=>{
      if (window.Floral.remove(page.id)) { setError("删除失败，请重试。"); return; }
      dirty.current=false; setDeleting(false);setPage(null);loadList();
    }}>确认删除</button></div>}
    {issue}<input className="title" aria-label="笔记标题" placeholder="无标题笔记" value={page.title} onChange={e=>save({...page,title:e.target.value})}/>
    <nav><button aria-pressed={mode==="write"} onClick={()=>setMode("write")}>{page.kind==="canvas"?"文字框":"编辑"}</button>
      <button aria-pressed={mode!=="write"} onClick={()=>setMode(page.kind==="canvas"?"layout":"read")}>{page.kind==="canvas"?"原始布局":"预览"}</button></nav>
    {page.kind==="markdown" ? mode==="read"?<article className="reading"><Markdown remarkPlugins={[remarkGfm]}>{page.content}</Markdown></article>:
      <textarea aria-label="Markdown 正文" className="body" placeholder="开始写作……" value={page.content} onChange={e=>save({...page,content:e.target.value})}/>:
      mode==="layout"?<CanvasEditor boxes={page.boxes} fontSize={16} onChange={changeBoxes} onHistory={redo=>{
        const next=redo?history.current.redo():history.current.undo();if(next!==undefined)save({...page,boxes:JSON.parse(next)});
      }}/>:<section className="blocks">{sorted.map((box,i)=><label key={box.id}><small>文字框 {i+1}</small><textarea value={box.text} aria-label={"文字框 "+(i+1)} onChange={e=>changeBoxes(page.boxes.map(b=>b.id===box.id?{...b,text:e.target.value}:b),true)}/></label>)}
        <button onClick={()=>changeBoxes([...page.boxes,{id:crypto.randomUUID(),x:24,y:sorted.length?sorted[sorted.length-1].y+100:24,width:240,text:""}])}>＋ 添加文字框</button></section>}
    <footer>{page.kind==="canvas"?page.boxes.length+" 个文字框":"Markdown"} · {Array.from(summary(page).replace(/\s/g,"")).length} 字</footer></main>;
}
createRoot(document.getElementById("root")!).render(<MobileApp/>);
