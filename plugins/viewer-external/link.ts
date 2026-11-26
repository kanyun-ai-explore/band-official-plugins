/**
 * 链接卡查看（大文件与外部链接方案 §4.3）。卡片格式在 `@kanyun-ai-infra/band-contracts` 的 `LinkCardSchema`，
 * 条目 mime `LINK_CARD_MIME`；版本里只有这张卡，内容在外部。
 * - 显示卡片（标题、站点、类型、大小、检查时刻、备注）和「打开链接」；卡片再按同一份检查核一遍，不合格只报原因、不给链接。
 * - 卡片写的是视频或图片时直接内嵌对方的地址；对方不让内嵌（防盗链、跨源拒绝、格式不支持）就退成只给链接。
 *   这一步是浏览器直连对方，Band 服务器从不访问链接。
 * - 视频可以按时间点提意见（内置 `timecode` 锚点），锚点标签带「外部内容可能已变」：对方换了内容，时间点就对不上了。
 * 纯 DOM，只用公开 ctx；样式只用 Band Design token。
 */
import { canComment as commentAllowed } from "@kanyun-ai-infra/band-plugin-react/comment-gate";
import {
  type Anchor,
  type AnchorPlace,
  LINK_CARD_MIME,
  type LinkCard,
  type ProjectCtx,
  type Version,
  parseLinkCard,
} from "@kanyun-ai-infra/band-plugin-sdk";

export { LINK_CARD_MIME };

/** 锚点标签和卡片上的提醒：对方的内容可能已经换了。 */
export const EXTERNAL_MAY_CHANGE = "外部内容可能已变";

/** 版本里的链接卡条目。 */
export function linkPaths(version: Version | null): string[] {
  return (version?.entries ?? []).filter((e) => e.mime === LINK_CARD_MIME).map((e) => e.path);
}

/** 内嵌方式：卡片写了视频、图片才内嵌，别的只给链接。 */
export function embedKind(card: LinkCard): "video" | "image" | null {
  const m = card.mime?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("image/")) return "image";
  return null;
}

/** 字节数 → 给人看的大小。 */
export function formatSize(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return i === 0 ? `${n} B` : `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
}

/** 秒 → `m:ss` / `h:mm:ss`。 */
export function formatTime(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** 时间点意见的标签：文件名、时间点，加上外部内容可能已变的提醒。 */
export function timecodeLabel(path: string, seconds: number): string {
  const name = path.split("/").pop() ?? path;
  return `${name} ${formatTime(seconds)}（${EXTERNAL_MAY_CHANGE}）`;
}

const STYLE = `
.bl-root { display: grid; align-content: start; gap: 10px; padding: 12px; min-width: 0; }
.bl-root [hidden] { display: none; }
.bl-tabs { display: flex; gap: 4px; flex-wrap: wrap; }
.bl-tabs button { border: 0; font: inherit; font-size: var(--fs-dense); padding: 3px 10px; border-radius: var(--r-sm);
  background: none; color: var(--muted); cursor: pointer; }
.bl-tabs button[aria-pressed="true"] { background: var(--fill-2); color: var(--ink); }
.bl-card { display: grid; gap: 8px; padding: 14px 16px; border-radius: var(--r-lg); background: var(--panel);
  box-shadow: var(--shadow-card); min-width: 0; }
.bl-title { margin: 0; font-size: var(--fs-lead); font-weight: 600; color: var(--ink); overflow-wrap: anywhere; }
.bl-meta { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: var(--fs-dense); color: var(--muted); }
.bl-host { color: var(--ink); overflow-wrap: anywhere; }
.bl-note { margin: 0; font-size: var(--fs-body); line-height: 1.6; color: var(--ink); white-space: pre-wrap; }
.bl-warn { margin: 0; font-size: var(--fs-dense); color: var(--warn); }
.bl-media { display: block; max-width: 100%; max-height: 60vh; border-radius: var(--r-sm); background: var(--fill); }
.bl-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.bl-actions a, .bl-actions button { font: inherit; font-size: var(--fs-dense); padding: 3px 10px; border-radius: var(--r-sm);
  border: 0; background: var(--fill-2); color: var(--ink); cursor: pointer; text-decoration: none; }
.bl-actions a { color: var(--accent-text); }
.bl-actions button:disabled { opacity: .5; cursor: default; }
.bl-status { margin: 0; font-size: var(--fs-dense); color: var(--muted); }
`;

type TimecodeAt = { path: string; seconds: number };

function timecodeOf(anchor: Anchor): TimecodeAt | null {
  if (anchor.kind !== "timecode") return null;
  const p = anchor.payload as { path?: unknown; seconds?: unknown };
  return typeof p.path === "string" && typeof p.seconds === "number"
    ? { path: p.path, seconds: p.seconds }
    : null;
}

/** 挂链接卡查看：版本里至少有一张链接卡（`linkPaths` 不空）时由 `mountExternalViewer` 调。 */
export function mountLinkViewer(
  ctx: ProjectCtx,
  root: HTMLElement,
  artifactId: string,
  version: Version,
  paths: readonly string[],
): () => void {
  const doc = root.ownerDocument;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const style = el("style");
  style.textContent = STYLE;
  const view = el("div", "bl-root");
  view.setAttribute("aria-label", "外部链接");
  const tabs = el("div", "bl-tabs");
  tabs.setAttribute("role", "toolbar");
  const body = el("div");
  const status = el("p", "bl-status");
  status.setAttribute("role", "status");
  view.append(tabs, body, status);
  root.append(style, view);

  let alive = true;
  let path = paths[0] ?? "";
  let gen = 0;
  let video: HTMLVideoElement | null = null;
  /** 对方不让内嵌：时间点意见在这里画不出来，交给评论插件列成找不到原位置，不一直「等一等」。 */
  let refused = false;
  let commentBtn: HTMLButtonElement | null = null;
  const cleanups: (() => void)[] = [];
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const fn of [...listeners]) fn();
  };

  // 历史版本也能提意见，锚点固定在正在看的版本（DESIGN.md「没权限：藏还是置灰」）；判定只在 comment-gate
  const canComment = () => commentAllowed(ctx);
  const syncComment = () => {
    if (!commentBtn) return;
    commentBtn.disabled = !canComment();
    commentBtn.textContent = `在 ${formatTime(video?.currentTime ?? 0)} 评论`;
  };

  const drawTabs = () => {
    tabs.hidden = paths.length < 2;
    tabs.replaceChildren(
      ...paths.map((p) => {
        const b = el("button", undefined, p);
        b.type = "button";
        b.setAttribute("aria-pressed", String(p === path));
        b.addEventListener("click", () => {
          if (p === path) return;
          path = p;
          void reload();
        });
        return b;
      }),
    );
  };

  const drawCard = (card: LinkCard) => {
    const url = new URL(card.url);
    const box = el("section", "bl-card");
    box.setAttribute("aria-label", card.title ?? url.hostname);
    box.append(el("h3", "bl-title", card.title ?? (path.split("/").pop() || path)));
    const meta = el("div", "bl-meta");
    meta.append(el("span", "bl-host", url.hostname));
    if (card.mime) meta.append(el("span", undefined, card.mime));
    if (card.size !== undefined) meta.append(el("span", undefined, formatSize(card.size)));
    if (card.checkedAt)
      meta.append(el("span", undefined, `检查于 ${card.checkedAt.slice(0, 16).replace("T", " ")}`));
    box.append(meta);
    if (card.note) box.append(el("p", "bl-note", card.note));

    const kind = embedKind(card);
    const fallback = el("p", "bl-status", "对方不允许在这里播放或显示，请打开链接看");
    fallback.hidden = true;
    // 摘下来的图片还会接着加载：换了卡之后上一张的 error 迟到，不能动这一张的播放器和按钮
    const drawn = gen;
    const refuse = (media: HTMLElement) => {
      if (drawn !== gen) return;
      media.remove();
      refused = true;
      fallback.hidden = false;
      if (commentBtn) commentBtn.hidden = true;
      video = null;
      notify();
    };
    if (kind === "image") {
      const img = el("img", "bl-media");
      img.alt = card.title ?? "外部图片";
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", () => refuse(img));
      img.addEventListener("load", notify);
      img.src = card.url;
      box.append(img);
    } else if (kind === "video") {
      const v = el("video", "bl-media");
      v.controls = true;
      v.preload = "metadata";
      v.setAttribute("aria-label", card.title ?? "外部视频");
      v.addEventListener("error", () => refuse(v));
      v.addEventListener("loadedmetadata", notify);
      v.addEventListener("timeupdate", syncComment);
      v.addEventListener("seeked", syncComment);
      v.src = card.url;
      video = v;
      box.append(v);
    }
    box.append(fallback);
    box.append(el("p", "bl-warn", `内容在外部，这里是检查时的状态；${EXTERNAL_MAY_CHANGE}`));

    const actions = el("div", "bl-actions");
    const open = el("a", undefined, "打开链接");
    open.href = card.url;
    open.target = "_blank";
    open.rel = "noopener noreferrer";
    actions.append(open);
    if (kind === "video") {
      const b = el("button");
      b.type = "button";
      b.addEventListener("click", () => {
        if (!canComment()) return;
        const seconds = video?.currentTime ?? 0;
        const label = timecodeLabel(path, seconds);
        ctx.threads.openAt(
          ctx.anchors.make("timecode", { path, label, seconds }, `${path}@${seconds.toFixed(1)}`),
        );
      });
      commentBtn = b;
      actions.append(b);
      syncComment();
    }
    box.append(actions);
    body.replaceChildren(box);
  };

  /** 正在读的那张卡：跳转要等它读完。 */
  let loading: Promise<void> = Promise.resolve();
  const reload = () => {
    loading = load();
    return loading;
  };
  const load = async () => {
    const mine = ++gen;
    video = null;
    refused = false;
    commentBtn = null;
    drawTabs();
    body.replaceChildren();
    status.textContent = "加载中…";
    notify();
    let text: string;
    try {
      text = new TextDecoder().decode(await ctx.version.readFile(path));
    } catch (e) {
      if (alive && mine === gen) status.textContent = e instanceof Error ? e.message : String(e);
      return;
    }
    if (!alive || mine !== gen) return;
    const parsed = parseLinkCard(text);
    if (!parsed.ok) {
      status.textContent = `${path} 这张链接卡不能用：${parsed.problem}`;
      notify();
      return;
    }
    status.textContent = "";
    drawCard(parsed.card);
    notify();
  };

  const locate = (anchor: Anchor): AnchorPlace => {
    const at = timecodeOf(anchor);
    if (!at || !paths.includes(at.path)) return { at: "none" };
    if (at.path !== path) return { at: "elsewhere" };
    if (!video) return refused || status.textContent ? { at: "none" } : { at: "pending" };
    const origin = root.getBoundingClientRect();
    const r = video.getBoundingClientRect();
    return {
      at: "rects",
      rects: [{ x: r.left - origin.left, y: r.top - origin.top, width: r.width, height: r.height }],
    };
  };

  cleanups.push(
    ctx.anchors.host({
      kinds: ["timecode"],
      locate,
      async reveal(anchor) {
        const at = timecodeOf(anchor);
        if (!at || !paths.includes(at.path)) return false;
        if (at.path !== path) {
          path = at.path;
          await reload();
        } else {
          await loading;
        }
        if (!alive || !video) return false;
        video.currentTime = at.seconds;
        return true;
      },
      onLayout(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    }),
  );
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(notify);
  observer?.observe(view);
  cleanups.push(() => observer?.disconnect());
  void reload();

  return () => {
    alive = false;
    for (const off of cleanups) off();
    style.remove();
    view.remove();
  };
}
