/**
 * 官方插件 viewer-external：外部文档快照查看器（外部产物）。格式见 ./external.ts。
 * 版本里只有链接卡（只引用外部链接）时改挂链接卡查看，见 ./link.ts。
 * - 显示来源（平台、标题、抓取时间、原文链接）和按块排好的正文；真源在外部，这里只读快照。
 * - 选中块里的文字点「对选中文字提意见」，或点块旁的「提意见」，挂内置 `external-block` 锚点。
 * - 已有意见不在这里画：挂载时登记锚点宿主（`ctx.anchors.host`），意见编号、高亮、孤儿列表、从意见栏跳过来
 *   都由锁定评论插件做。原文挪了位置按原文重新定位，
 *   原文改了按块挂并标「已改」，块删了的意见报孤儿；旧版本只读。
 * - 别的插件把共享选中设成一个 `external-block` 锚点时（如合规清单点一项），滚到那一块并高亮。
 * 纯 DOM，只用公开 ctx；样式只用 Band Design token。
 */
import { canComment as commentAllowed } from "@kanyun-ai-infra/band-plugin-react/comment-gate";
import {
  type Anchor,
  type AnchorPlace,
  type AnchorRect,
  EVENT_GROUPS,
  type ExternalSnapshot,
  type ProjectCtx,
  type Version,
  definePlugin,
  defineSurface,
} from "@kanyun-ai-infra/band-plugin-sdk";
import { scrollIntoPanel, shortTime } from "band-design/display";
import { blockKind, blockOf, parseSnapshot, placeBlock, snapshotPaths } from "./external";
import { linkPaths, mountLinkViewer } from "./link";

/**
 * 产物的最新版 id：只看产物的最新指针（版本恢复 note），回合交回旧内容或恢复后创建得最晚的那一版不再是最新。
 * 宿主没有产物表（旧宿主、只给版本的夹具）或指针缺席时退回创建顺序；产物表读失败照常抛。
 */
async function latestVersionId(
  ctx: ProjectCtx,
  artifactId: string,
  versions: readonly Version[],
): Promise<string | null> {
  const artifacts = (ctx as Partial<Pick<ProjectCtx, "artifacts">>).artifacts;
  const pointer = artifacts
    ? (await artifacts.list()).find((a) => a.id === artifactId)?.latest?.versionId
    : undefined;
  return (pointer && versions.find((v) => v.id === pointer)?.id) || versions.at(-1)?.id || null;
}

export * from "./external";
export * from "./link";

const STYLE = `
.bx-root { display: grid; align-content: start; gap: 10px; padding: 12px; min-width: 0; }
.bx-root [hidden] { display: none; }
.bx-tabs { display: flex; gap: 4px; flex-wrap: wrap; }
.bx-tabs button { border: 0; font: inherit; font-size: var(--fs-dense); padding: 3px 10px; border-radius: var(--r-sm);
  background: none; color: var(--muted); cursor: pointer; }
.bx-tabs button[aria-pressed="true"] { background: var(--fill-2); color: var(--ink); }
.bx-source { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; font-size: var(--fs-dense); color: var(--muted); }
.bx-source strong { font-size: var(--fs-lead); color: var(--ink); }
.bx-source a { color: var(--accent-text); }
.bx-bar { display: flex; gap: 8px; align-items: center; font-size: var(--fs-dense); color: var(--muted); }
.bx-bar button, .bx-add { border: 0; font: inherit; font-size: var(--fs-meta); padding: 2px 8px; border-radius: var(--r-sm);
  background: var(--fill-2); color: var(--ink); cursor: pointer; }
.bx-bar button:disabled, .bx-add:disabled { opacity: .5; cursor: default; }
.bx-doc { display: grid; gap: 2px; padding: 12px 14px; border-radius: var(--r-lg); background: var(--panel);
  box-shadow: var(--shadow-card); }
.bx-block { position: relative; display: grid; grid-template-columns: 1fr auto; gap: 8px; align-items: start;
  padding: 4px 22px 4px 6px; border-radius: var(--r-sm); }
.bx-block[data-focus="true"] { background: var(--fill); box-shadow: inset 2px 0 0 var(--accent); }
.bx-text { margin: 0; font-size: var(--fs-body); line-height: 1.7; color: var(--ink); white-space: pre-wrap; }
.bx-block[data-kind="heading"] .bx-text { font-size: var(--fs-title); font-weight: 700; }
.bx-block[data-kind="list-item"] .bx-text::before { content: "• "; color: var(--muted); }
.bx-block[data-kind="quote"] .bx-text { color: var(--muted); border-left: 3px solid var(--rule); padding-left: 10px; }
.bx-add { opacity: 0; }
.bx-block:hover .bx-add, .bx-add:focus-visible { opacity: 1; }
.bx-note { font-size: var(--fs-dense); color: var(--muted); margin: 0; }
.bx-note button { border: 0; background: none; color: var(--accent-text); font: inherit; cursor: pointer; padding: 0 2px; }
`;

const PLATFORM: Record<string, string> = {
  shimo: "石墨",
  feishu: "飞书",
  dingtalk: "钉钉",
  yuque: "语雀",
};

export default definePlugin({
  surfaces: {
    external: defineSurface("@kanyun-ai-infra/band-project/viewers", (ctx, el, props) =>
      mountExternalViewer(ctx, el as unknown as HTMLElement, props.owner.artifactId, {
        bare: props.config.bare === true,
      }),
    ),
  },
});

export function mountExternalViewer(
  ctx: ProjectCtx,
  root: HTMLElement,
  artifactId: string,
  /**
   * `bare`：只给内容的分享页（`/s/<token>`，`band-project` 的 `config.bare`）：只放正文，不画「对选中文字评论」这一栏和
   * 每段的「评论」（分享出去直接看产物）。
   */
  opts: { bare?: boolean } = {},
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
  const view = el("div", "bx-root");
  view.setAttribute("aria-label", "外部文档");
  root.append(style, view);
  const remove = () => {
    style.remove();
    view.remove();
  };

  // 查看器挂载面的版本是挂载时定的：宿主换版本就重挂
  const version: Version | null = ctx.version.current();
  const paths = snapshotPaths(version);
  // 只引用外部链接的版本（链接卡）走链接卡查看；快照和链接卡都有时先显示快照
  const links = linkPaths(version);
  if (version && paths.length === 0 && links.length > 0) {
    remove();
    return mountLinkViewer(ctx, root, artifactId, version, links);
  }
  const status = el("p", "bx-note");
  status.setAttribute("role", "status");
  if (!version || paths.length === 0) {
    status.textContent = version ? "这个版本里没有外部文档快照" : "没有可显示的版本";
    view.append(status);
    return remove;
  }

  let alive = true;
  let path = paths[0] ?? "";
  let snapshot: ExternalSnapshot | null = null;
  /** 当前快照读不出来：锚点不再「等一等」，交给评论插件列成找不到原位置。 */
  let failed = false;
  /** 段落行按块 id：`locate` 每次滚动都要查，不扫整篇。 */
  const rows = new Map<string, HTMLElement>();
  let latestId: string | null = null;
  let focusId: string | null = null;
  let gen = 0;
  let loadSeq = 0;
  const cleanups: (() => void)[] = [];

  const tabs = el("div", "bx-tabs");
  tabs.setAttribute("role", "toolbar");
  const source = el("div", "bx-source");
  const bar = el("div", "bx-bar");
  const onSelection = el("button", undefined, "对选中文字评论");
  onSelection.type = "button";
  onSelection.disabled = true;
  const readonly = el("span", undefined, "");
  bar.append(onSelection, readonly);
  bar.hidden = opts.bare === true;
  const body = el("div", "bx-doc");
  view.append(tabs, source, bar, body, status);
  /** 布局变了（换文件、重画正文、尺寸变化）：评论插件重新 `locate`。 */
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const fn of [...listeners]) fn();
  };

  // 历史版本也能提意见，锚点固定在正在看的版本（DESIGN.md「没权限：藏还是置灰」）；判定只在 comment-gate
  const canComment = () => opts.bare !== true && commentAllowed(ctx);

  /** 当前文字选中在哪一块的哪一段；跨块、不在正文里时为 null。 */
  const textSelection = (): {
    blockId: string;
    start: number;
    end: number;
    quote: string;
  } | null => {
    const sel = doc.getSelection?.();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    // 容器可以是文字节点，也可以是 .bx-text 本身（三击选中整段时）
    const textEl = (n: Node) =>
      (n instanceof Element ? n : n.parentElement)?.closest<HTMLElement>(".bx-text") ?? null;
    const startText = textEl(range.startContainer);
    if (!startText || !body.contains(startText)) return null;
    const blockId = startText.closest<HTMLElement>(".bx-block")?.dataset.id;
    if (!blockId) return null;
    const offsetIn = (container: Node, offset: number) => {
      const r = doc.createRange();
      r.selectNodeContents(startText);
      r.setEnd(container, offset);
      return r.toString().length;
    };
    const start = offsetIn(range.startContainer, range.startOffset);
    let end: number;
    if (textEl(range.endContainer) === startText) {
      end = offsetIn(range.endContainer, range.endOffset);
    } else {
      // 三击会把终点落到下一块的开头：落在别的块里但那一块一个字都没选上，按选到本块末尾算
      const endText = textEl(range.endContainer);
      const into = doc.createRange();
      if (!endText) return null;
      into.selectNodeContents(endText);
      into.setEnd(range.endContainer, range.endOffset);
      if (into.toString().length > 0) return null;
      end = startText.textContent?.length ?? start;
    }
    const quote = (startText.textContent ?? "").slice(start, end);
    if (!quote.trim()) return null;
    return { blockId, start, end, quote };
  };

  /** 块文字里 [start, end) 这一段的 Range；偏移超出文字时给 null。 */
  const rangeIn = (text: HTMLElement, start: number, end: number): Range | null => {
    const walker = doc.createTreeWalker(text, NodeFilter.SHOW_TEXT);
    const range = doc.createRange();
    let at = 0;
    let started = false;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const len = n.textContent?.length ?? 0;
      if (!started && start <= at + len) {
        range.setStart(n, start - at);
        started = true;
      }
      if (started && end <= at + len) {
        range.setEnd(n, end - at);
        return range;
      }
      at += len;
    }
    return null;
  };

  /** 重画后把文字选中放回原处：版本事件触发的重画不能吞掉用户正在选的字。 */
  const restoreSelection = (s: { blockId: string; start: number; end: number }) => {
    const text = rowOf(s.blockId)?.querySelector<HTMLElement>(".bx-text");
    const sel = doc.getSelection?.();
    const range = text && rangeIn(text, s.start, s.end);
    if (!range || !sel) return;
    sel.removeAllRanges();
    sel.addRange(range);
  };

  const openAt = (blockId: string, range?: { start: number; end: number; quote: string }) => {
    const block = snapshot?.blocks.find((b) => b.id === blockId);
    // 空选区、没有文字的块（图片、分隔线）退到块 id：label 不能是空串
    const label = (range?.quote || block?.text || blockId).slice(0, 40);
    ctx.threads.openAt(
      ctx.anchors.make("external-block", { path, blockId, ...range, label }, label),
    );
  };

  onSelection.addEventListener("click", () => {
    const s = textSelection();
    if (!s || !canComment()) return;
    const { blockId, ...range } = s;
    openAt(blockId, range);
  });
  const onSelChange = () => {
    onSelection.disabled = !canComment() || textSelection() === null;
  };
  doc.addEventListener("selectionchange", onSelChange);
  cleanups.push(() => doc.removeEventListener("selectionchange", onSelChange));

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
          void load();
        });
        return b;
      }),
    );
  };

  const drawSource = () => {
    source.replaceChildren();
    if (!snapshot) return;
    const s = snapshot.source;
    const name = PLATFORM[s.platform] ?? s.platform;
    source.append(el("strong", undefined, s.title ?? path), el("span", undefined, `来自${name}`));
    if (s.fetchedAt) source.append(el("span", undefined, `快照于 ${shortTime(s.fetchedAt)}`));
    if (s.url) {
      const a = el("a", undefined, `在${name}打开`);
      a.href = s.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      source.append(a);
    }
  };

  const rowOf = (blockId: string) => rows.get(blockId);

  /** 块里 [start, end) 这段字在屏幕上的矩形（跨行时一行一个）。 */
  const rangeRects = (text: HTMLElement, start: number, end: number): DOMRect[] =>
    [...(rangeIn(text, start, end)?.getClientRects?.() ?? [])].filter((r) => r.width > 0);

  /**
   * 锚点在当前布局里的位置（评论插件画意见编号用），相对挂载点：选了一段字的给那段字，整块的给块；
   * 原文改了（`changed`）按块给。
   */
  const locate = (anchor: Anchor): AnchorPlace => {
    const p = blockOf(anchor);
    if (!p || !paths.includes(p.path)) return { at: "none" };
    if (p.path !== path) return { at: "elsewhere" };
    if (!snapshot) return failed ? { at: "none" } : { at: "pending" };
    const placed = placeBlock(p, snapshot);
    if (!placed) return { at: "none" };
    const row = rowOf(placed.blockId);
    if (!row) return { at: "pending" };
    const origin = root.getBoundingClientRect();
    const rel = (r: DOMRect): AnchorRect => ({
      x: r.left - origin.left,
      y: r.top - origin.top,
      width: r.width,
      height: r.height,
    });
    const text = row.querySelector<HTMLElement>(".bx-text");
    const words =
      text && placed.start !== undefined && placed.end !== undefined
        ? rangeRects(text, placed.start, placed.end)
        : null;
    // 意见编号落在块的右上角（不盖住字），高亮落在那几个字上：第一个矩形没有面积，只定意见编号的位置
    if (words?.length) {
      const r = row.getBoundingClientRect();
      const corner = { x: r.right - origin.left, y: r.top - origin.top, width: 0, height: 0 };
      return { at: "rects", rects: [corner, ...words.map(rel)] };
    }
    return {
      at: "rects",
      rects: [rel(row.getBoundingClientRect())],
      ...(placed.changed ? { status: "changed" as const } : {}),
    };
  };

  const drawBody = () => {
    if (!snapshot) return;
    const keep = textSelection();
    rows.clear();
    body.replaceChildren(
      ...snapshot.blocks.map((b) => {
        const row = el("div", "bx-block");
        row.dataset.id = b.id;
        rows.set(b.id, row);
        row.dataset.kind = blockKind(b.kind);
        row.dataset.focus = String(b.id === focusId);
        const text = el("p", "bx-text", b.text);
        if (opts.bare) {
          row.append(text);
          return row;
        }
        const add = el("button", "bx-add", "评论");
        add.type = "button";
        add.disabled = !canComment();
        add.setAttribute("aria-label", `对这一段评论：${b.text.slice(0, 20)}`);
        add.addEventListener("click", () => openAt(b.id));
        row.append(text, add);
        return row;
      }),
    );
    readonly.textContent = latestId !== null && latestId !== version.id ? "正在看旧版本" : "";
    if (keep) restoreSelection(keep);
    onSelChange();
    notify();
  };

  const focus = (blockId: string | null) => {
    focusId = blockId;
    for (const row of body.querySelectorAll<HTMLElement>(".bx-block")) {
      const on = row.dataset.id === blockId;
      row.dataset.focus = String(on);
      if (on) scrollIntoPanel(row);
    }
  };

  /** 正在读的那份快照：跳转要等它读完。 */
  let loading: Promise<void> = Promise.resolve();
  const load = () => {
    loading = read();
    return loading;
  };
  const read = async () => {
    const mine = ++gen;
    snapshot = null;
    failed = false;
    drawTabs();
    source.replaceChildren();
    rows.clear();
    body.replaceChildren();
    status.textContent = "加载中…";
    notify();
    try {
      const text = new TextDecoder().decode(await ctx.version.readFile(path));
      if (!alive || mine !== gen) return;
      snapshot = parseSnapshot(text, path);
    } catch (e) {
      if (alive && mine === gen) {
        failed = true;
        status.textContent = e instanceof Error ? e.message : String(e);
        notify();
      }
      return;
    }
    status.textContent = "";
    drawSource();
    drawBody();
  };

  /** 只为标出「正在看旧版本」；能不能提意见不看版本（comment-gate），意见本身由评论插件画。 */
  const loadLatest = async () => {
    const mine = ++loadSeq;
    let versions: Version[];
    let pointed: string | null;
    try {
      versions = await ctx.version.list(artifactId);
      pointed = await latestVersionId(ctx, artifactId, versions);
    } catch (e) {
      if (alive && mine === loadSeq)
        status.textContent = e instanceof Error ? e.message : String(e);
      return;
    }
    if (!alive || mine !== loadSeq) return;
    latestId = pointed;
    drawBody();
  };

  cleanups.push(
    ...EVENT_GROUPS.versions.map((p) => ctx.events.subscribe(p, () => void loadLatest())),
    ctx.anchors.host({
      kinds: ["external-block"],
      locate,
      async reveal(anchor) {
        const p = blockOf(anchor);
        if (!p || !paths.includes(p.path)) return false;
        if (p.path !== path) {
          path = p.path;
          await load();
        } else {
          await loading;
        }
        const placed = snapshot && placeBlock(p, snapshot);
        if (!alive || !placed) return false;
        const still = doc.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        const row = rowOf(placed.blockId);
        if (row) scrollIntoPanel(row, { behavior: still ? "auto" : "smooth" });
        return true;
      },
      onLayout(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    }),
    ctx.selection.subscribe(({ value, source: from }) => {
      if (from === ctx.plugin) return;
      if (value === null) return focus(null);
      if (value.kind !== "anchor") return;
      const p = blockOf(value.anchor);
      if (p && p.path === path) focus(p.blockId);
    }),
  );
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(notify);
  observer?.observe(view);
  cleanups.push(() => observer?.disconnect());
  void load();
  void loadLatest();

  return () => {
    alive = false;
    for (const off of cleanups) off();
    remove();
  };
}
