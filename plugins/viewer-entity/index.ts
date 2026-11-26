/**
 * 官方插件 viewer-entity：实体集合查看器。一张卡片一个实体（角色、镜头、题目……），
 * 格式见 ./entity.ts。
 * - 点卡片写共享选中 `{ kind: "entity", entityType, id, artifactId }`，意见栏按实体筛选、别的插件跟着高亮；
 *   别的插件选中同类实体时这里高亮并滚到那张卡片，选中清空时取消高亮。
 * - 卡片上「提意见」挂内置 `entity` 锚点（payload `{ path, entityType, id }`）。
 * - 已有意见不在这里画：挂载时登记锚点宿主（`ctx.anchors.host`），意见编号压在卡片右上角、孤儿列表、
 *   从意见栏跳过来都由锁定评论插件做。
 * - 换版本后实体（按 id）没了的意见报孤儿，不挪到别的实体上；旧版本只读。
 * 纯 DOM，只用公开 ctx；样式只用 Band Design token。
 */

import { canComment as commentAllowed } from "@kanyun-ai-infra/band-plugin-react/comment-gate";
import {
  LIGHTBOX_STYLE,
  createImageLightbox,
  lightboxIcon,
} from "@kanyun-ai-infra/band-plugin-react/image-view";
import {
  type Anchor,
  type AnchorPlace,
  type Dispose,
  EVENT_GROUPS,
  type ProjectCtx,
  type Version,
  type ViewerToolbarOwner,
  definePlugin,
  defineSurface,
} from "@kanyun-ai-infra/band-plugin-sdk";
import { relocateEntity } from "@kanyun-ai-infra/band-plugin-sdk/relocate";
import { scrollIntoPanel } from "band-design/display";
import { type EntityCollection, collectionPaths, entityOf, parseCollection } from "./entity";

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

export * from "./entity";

const STYLE = `
.be-frame { height: 100%; min-width: 0; }
/* 实体中栏可能比 600px 窄：信息放在图下，让图片实际大于卡片缩略图。 */
.be-frame .bs-lb-main { grid-template-columns: minmax(0,1fr); grid-template-rows: minmax(0,1fr) auto; }
.be-frame .bs-lb-side { border-left: 0; border-top: 1px solid var(--rule); max-height: 180px; }
.be-root { display: grid; gap: 10px; padding: 12px; min-width: 0; min-height: 0; align-content: start;
  overflow: auto; overscroll-behavior: contain; container-type: inline-size; }
.be-root [hidden] { display: none; }
.be-tools { display: flex; justify-content: flex-end; gap: 4px; flex-wrap: wrap; }
.be-tabs { display: flex; gap: 4px; flex-wrap: wrap; }
.be-tabs button { border: 0; font: inherit; font-size: var(--fs-dense); padding: 3px 10px; border-radius: var(--r-sm);
  background: none; color: var(--muted); cursor: pointer; }
.be-tabs button[aria-pressed="true"] { background: var(--fill-2); color: var(--ink); }
/* 按主区宽度排两列，窄了一列（#991 设计稿 §6）；卡片铺满主区，不留大半空白 */
.be-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; align-items: start; }
@container (max-width: 640px) { .be-grid { grid-template-columns: minmax(0, 1fr); } }
.be-card { position: relative; display: grid; gap: 14px; align-content: start; padding: 12px;
  border-radius: var(--r-lg); background: var(--panel); box-shadow: var(--shadow-card); cursor: pointer; min-width: 0; }
.be-card[data-image="true"] { grid-template-columns: 40% minmax(0, 1fr); }
.be-card[aria-selected="true"] { box-shadow: 0 0 0 2px var(--accent); }
/* 图按原比例画，不裁：角色图多是竖图，裁成横条会切掉脸 */
.be-card > .bs-picture { width: 100%; min-width: 0; align-self: start; }
.be-card > .bs-picture img { display: block; width: 100%; height: auto; border-radius: var(--r); background: var(--sunk); }
.be-body { display: grid; gap: 6px; align-content: start; min-width: 0; }
.be-title { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.be-title strong { font-size: var(--fs-title); color: var(--ink); }
.be-body p { margin: 0; font-size: var(--fs-dense); color: var(--muted); }
.be-body dl { margin: 0; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 10px; font-size: var(--fs-ui); }
.be-body dt { color: var(--muted); }
.be-body dd { margin: 0; color: var(--ink); overflow-wrap: anywhere; }
.be-appear { display: grid; gap: 4px; min-width: 0; }
.be-foot { display: flex; justify-content: flex-end; }
.be-foot button { border: 0; font: inherit; font-size: var(--fs-meta); padding: 2px 8px; border-radius: var(--r-sm);
  background: var(--fill-2); color: var(--ink); cursor: pointer; }
.be-foot button:disabled { opacity: .5; cursor: default; }
.be-note { font-size: var(--fs-dense); color: var(--muted); margin: 0; }
.be-note button { border: 0; background: none; color: var(--accent-text); font: inherit; cursor: pointer; padding: 0 2px; }
`;

/** 自己声明的 `toolbar` 插槽（spec §10.2）：工坊插件往查看器上加按钮，点了打开贡献者的停靠位；只是数据。 */
export const TOOLBAR_SLOT = "@kanyun-ai-infra/band-viewer-entity/toolbar";

/**
 * 自己声明的 `appearances` 插槽：贡献挂界面，画在每张实体卡的字段表下面、「提意见」上面（如角色在哪几个镜头里
 * 出场）。没有贡献时不占位。查看器不认识贡献画的是什么；贡献认出某个字段被它取代时，用 `hideField` 把那一行
 * 从字段表里藏起来，没调就一切照旧（兜底）。
 */
export const APPEARANCES_SLOT = "@kanyun-ai-infra/band-viewer-entity/appearances";

/** `appearances` 的贡献拿到的参数：这张卡片上的实体，只读。 */
export interface EntityAppearancesOwner {
  readonly artifactId: string;
  readonly versionId: string;
  /** 实体集合文件在版本里的路径 */
  readonly path: string;
  readonly entityType: string;
  readonly id: string;
  readonly title: string;
  /** 卡片字段表里的字段（名，值），顺序同文件 */
  readonly fields: readonly (readonly [string, string])[];
  /** 把字段表里名为 `name` 的那一行藏起来；返回的函数恢复显示。卡片重画、卸下时查看器也会恢复。 */
  hideField(name: string): Dispose;
}

declare module "@kanyun-ai-infra/band-plugin-sdk" {
  interface SlotMap {
    "@kanyun-ai-infra/band-viewer-entity/toolbar": {
      kind: "list";
      scope: "project";
      owner: ViewerToolbarOwner;
    };
    "@kanyun-ai-infra/band-viewer-entity/appearances": {
      kind: "list";
      scope: "project";
      owner: EntityAppearancesOwner;
    };
  }
}

export default definePlugin({
  surfaces: {
    entity: defineSurface("@kanyun-ai-infra/band-project/viewers", (ctx, el, props) =>
      mountEntityViewer(ctx, el as unknown as HTMLElement, props.owner.artifactId, {
        bare: props.config.bare === true,
      }),
    ),
  },
});

export function mountEntityViewer(
  ctx: ProjectCtx,
  root: HTMLElement,
  artifactId: string,
  /**
   * `bare`：只给内容的分享页（`/s/<token>`，`band-project` 的 `config.bare`）：只放卡片，不画工具栏和每张卡的「评论」
   * （分享出去直接看产物）。点卡片照样放大。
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
  style.textContent = LIGHTBOX_STYLE + STYLE;
  const view = el("div", "be-root");
  view.setAttribute("aria-label", "实体集合");
  // 工具栏：别的插件加的按钮，只在有贡献时占一行；所有状态（含空版本）下都在
  const tools = el("div", "be-tools");
  tools.setAttribute("role", "toolbar");
  tools.setAttribute("aria-label", "实体集合工具");
  view.append(tools);
  const frame = el("div", "bs-frame be-frame");
  frame.append(view);
  root.append(style, frame);
  tools.hidden = opts.bare === true;
  const offTools = opts.bare
    ? () => undefined
    : mountToolbarButtons(ctx, tools, TOOLBAR_SLOT, "btn sm ghost");
  const remove = () => {
    offTools();
    style.remove();
    frame.remove();
  };

  // 查看器挂载面的版本是挂载时定的：宿主换版本就重挂
  const version: Version | null = ctx.version.current();
  const paths = collectionPaths(version);
  const status = el("p", "be-note");
  status.setAttribute("role", "status");
  if (!version || paths.length === 0) {
    status.textContent = version ? "这个版本里没有实体集合（JSON）文件" : "没有可显示的版本";
    view.append(status);
    return remove;
  }

  let alive = true;
  let path = paths[0] ?? "";
  let collection: EntityCollection | null = null;
  /** 当前文件读不出来：锚点不再「等一等」，交给评论插件列成找不到原位置。 */
  let failed = false;
  /** 卡片按实体 id：`locate` 每次滚动都要查，不扫整个网格。 */
  const cards = new Map<string, HTMLElement>();
  let latestId: string | null = null;
  let selectedId: string | null = null;
  let gen = 0;
  let loadSeq = 0;
  /** 图片地址按路径缓存：重画卡片时不重新取、不闪。 */
  const imageUrls = new Map<string, string>();
  /** 取不到或解码失败的图：重画时不再画，卡片一栏。 */
  const broken = new Set<string>();
  const cleanups: (() => void)[] = [];
  /** 卡片里挂的 `appearances` 贡献：重画卡片、卸下时先卸它们。 */
  const appearances: Dispose[] = [];
  const unmountAppearances = () => {
    for (const off of appearances.splice(0)) off();
  };

  const tabs = el("div", "be-tabs");
  tabs.setAttribute("role", "toolbar");
  const grid = el("div", "be-grid");
  grid.setAttribute("role", "listbox");
  grid.setAttribute("aria-label", "实体");
  view.append(tabs, grid, status);
  /** 布局变了（换文件、重画卡片、图片加载、尺寸变化）：评论插件重新 `locate`。 */
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const fn of [...listeners]) fn();
  };

  const imageItems = () =>
    collection?.items.filter((item) => item.image && !broken.has(item.image)) ?? [];
  const lightbox = createImageLightbox(ctx, root, frame, {
    items: () => imageItems().map((item) => ({ title: item.title, path: item.image ?? null })),
    imageUrl: (image) => ctx.version.objectUrl(image),
    canComment: () => false,
    region: () => null,
    changed: () => false,
    renderSide(side, index) {
      const item = imageItems()[index];
      if (!item) return;
      side.append(el("h3", undefined, item.title));
      if (item.summary) side.append(el("p", "bs-lb-hint", item.summary));
      const dl = el("dl");
      for (const [name, value] of item.fields)
        dl.append(el("dt", undefined, name), el("dd", undefined, value));
      side.append(dl);
    },
    heading: (index) => ({ title: imageItems()[index]?.title ?? "图片" }),
    labels: {
      layer: "实体图片大图",
      back: "返回实体",
      stage: "图片舞台",
      side: "实体信息",
      strip: "实体图片",
      previous: "上一张",
      next: "下一张",
      item: (index) => `查看${imageItems()[index]?.title ?? "图片"}`,
      error: "图片没加载出来，返回实体后重试。",
    },
    notify,
    returned(index) {
      const item = imageItems()[index];
      const button = item
        ? cards.get(item.id)?.querySelector<HTMLButtonElement>(".bs-picture")
        : null;
      if (alive && button) {
        scrollIntoPanel(button);
        button.focus({ preventScroll: true });
      }
    },
  });
  cleanups.push(lightbox.dispose);

  // 历史版本也能提意见，锚点固定在正在看的版本（DESIGN.md「没权限：藏还是置灰」）；判定只在 comment-gate
  const canComment = () => opts.bare !== true && commentAllowed(ctx);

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

  /** 锚点在当前布局里的位置（评论插件画意见编号用）：卡片相对挂载点的矩形。 */
  const locate = (anchor: Anchor): AnchorPlace => {
    const e = entityOf(anchor);
    if (!e || !paths.includes(e.path)) return { at: "none" };
    if (e.path !== path) return { at: "elsewhere" };
    if (!collection) return failed ? { at: "none" } : { at: "pending" };
    const c = collection;
    const found = e.entityType === c.entityType && c.items.some((i) => i.id === e.id) ? {} : null;
    const status = relocateEntity(e, found);
    if (status === "orphan") return { at: "none" };
    const box = cardOf(e.id)?.getBoundingClientRect();
    if (!box) return { at: "pending" };
    const at = root.getBoundingClientRect();
    return {
      at: "rects",
      rects: [{ x: box.left - at.left, y: box.top - at.top, width: box.width, height: box.height }],
      ...(status === "changed" ? { status } : {}),
    };
  };
  const cardOf = (id: string) => cards.get(id);

  const select = (id: string) => {
    if (!collection) return;
    selectedId = id;
    ctx.selection.set({ kind: "entity", entityType: collection.entityType, id, artifactId });
    highlight();
  };

  const highlight = () => {
    for (const card of grid.querySelectorAll<HTMLElement>(".be-card")) {
      card.setAttribute("aria-selected", String(card.dataset.id === selectedId));
    }
  };

  const drawCards = () => {
    if (!collection) return;
    const c = collection;
    cards.clear();
    unmountAppearances();
    grid.replaceChildren(
      ...c.items.map((item) => {
        const card = el("div", "be-card");
        card.dataset.id = item.id;
        cards.set(item.id, card);
        card.setAttribute("role", "option");
        card.setAttribute("aria-label", item.title);
        card.addEventListener("click", () => select(item.id));
        if (item.image && !broken.has(item.image)) {
          card.dataset.image = "true";
          const img = el("img");
          img.alt = item.title;
          const picture = el("button", "bs-picture");
          picture.type = "button";
          picture.setAttribute("aria-label", `放大${item.title}图片`);
          const magnify = el("span", "bs-magnify");
          magnify.append(lightboxIcon(doc, "plus"));
          picture.append(img, magnify);
          card.append(picture);
          picture.addEventListener("click", (event) => {
            event.stopPropagation();
            if (ctx.anchors.annotating.get()) {
              select(item.id);
              return;
            }
            const index = imageItems().findIndex((candidate) => candidate.id === item.id);
            if (index >= 0) lightbox.open(index);
          });
          const image = item.image;
          const imageGeneration = gen;
          // 图取不到（读文件失败）或解码失败（文件在、内容坏）：退回一栏，不留空位
          const fallback = () => {
            if (!alive || imageGeneration !== gen || cards.get(item.id) !== card) return;
            // 大图持有图片序号：先按原清单返回焦点，再移除坏图，避免清单缩短后序号错位。
            lightbox.close();
            broken.add(image);
            picture.remove();
            delete card.dataset.image;
            notify();
          };
          img.addEventListener("error", fallback);
          const cached = imageUrls.get(image);
          if (cached) img.src = cached;
          else {
            const mine = gen;
            ctx.version.objectUrl(image).then((url) => {
              imageUrls.set(image, url);
              if (alive && mine === gen) img.src = url;
            }, fallback);
          }
        }
        const body = el("div", "be-body");
        const title = el("div", "be-title");
        title.append(el("strong", undefined, item.title));
        // 布尔字段为真：字段名写成小标（「主角」），不写「主角 true」
        for (const tag of item.tags) title.append(el("span", "tag", tag));
        body.append(title);
        if (item.summary) body.append(el("p", undefined, item.summary));
        const dl = el("dl");
        if (item.fields.length) {
          for (const [k, v] of item.fields) {
            const dt = el("dt", undefined, k);
            const dd = el("dd", undefined, v);
            dt.dataset.field = k;
            dd.dataset.field = k;
            dl.append(dt, dd);
          }
          body.append(dl);
        }
        const entries = ctx.slots.entries(APPEARANCES_SLOT);
        if (entries.length > 0) {
          const host = el("div", "be-appear");
          body.append(host);
          const owner: EntityAppearancesOwner = {
            artifactId,
            versionId: version.id,
            path,
            entityType: c.entityType,
            id: item.id,
            title: item.title,
            fields: item.fields,
            hideField(name) {
              const rows = [...dl.children].filter(
                (n) => (n as HTMLElement).dataset.field === name,
              ) as HTMLElement[];
              for (const n of rows) n.hidden = true;
              dl.hidden = [...dl.children].every((n) => (n as HTMLElement).hidden);
              notify();
              return () => {
                for (const n of rows) n.hidden = false;
                dl.hidden = false;
                notify();
              };
            },
          };
          for (const e of entries) {
            const cell = el("div");
            cell.dataset.bandSlotEntry = e.key;
            host.append(cell);
            appearances.push(ctx.slots.mount(cell, APPEARANCES_SLOT, { key: e.key, owner }));
          }
        }
        card.append(body);
        if (opts.bare) return card;
        const foot = el("div", "be-foot");
        const add = el("button", "be-add", "评论");
        add.type = "button";
        add.disabled = !canComment();
        add.addEventListener("click", (e) => {
          e.stopPropagation();
          select(item.id);
          ctx.threads.openAt(
            ctx.anchors.make(
              "entity",
              { path, entityType: c.entityType, id: item.id, label: item.title || item.id },
              item.title,
            ),
          );
        });
        foot.append(add);
        body.append(foot);
        return card;
      }),
    );
    highlight();
    status.textContent = latestId !== null && latestId !== version.id ? "正在看旧版本" : "";
    notify();
  };

  /** 正在读的那份文件：跳转要等它读完。 */
  let loading: Promise<void> = Promise.resolve();
  const load = () => {
    loading = read();
    return loading;
  };
  const read = async () => {
    lightbox.close();
    const mine = ++gen;
    collection = null;
    failed = false;
    drawTabs();
    cards.clear();
    unmountAppearances();
    grid.replaceChildren();
    status.textContent = "加载中…";
    notify();
    try {
      const text = new TextDecoder().decode(await ctx.version.readFile(path));
      if (!alive || mine !== gen) return;
      collection = parseCollection(text, path);
    } catch (e) {
      if (alive && mine === gen) {
        failed = true;
        status.textContent = e instanceof Error ? e.message : String(e);
        notify();
      }
      return;
    }
    const sel = ctx.selection.get();
    selectedId = sel?.kind === "entity" && sel.entityType === collection.entityType ? sel.id : null;
    drawCards();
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
    drawCards();
  };

  cleanups.push(
    unmountAppearances,
    // 贡献装上、卸下（插件启用、停用）：按新的贡献重画卡片
    ctx.slots.subscribe(APPEARANCES_SLOT, () => drawCards()),
    ...EVENT_GROUPS.versions.map((p) => ctx.events.subscribe(p, () => void loadLatest())),
    ctx.anchors.host({
      kinds: ["entity"],
      locate,
      async reveal(anchor) {
        const e = entityOf(anchor);
        if (!e || !paths.includes(e.path)) return false;
        if (e.path !== path) {
          path = e.path;
          await load();
        } else {
          await loading;
        }
        if (!alive || locate(anchor).at !== "rects") return false;
        const still = doc.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        const card = cardOf(e.id);
        if (card) scrollIntoPanel(card, { behavior: still ? "auto" : "smooth" });
        return true;
      },
      onLayout(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    }),
    ctx.selection.subscribe(({ value, source }) => {
      if (source === ctx.plugin || !collection) return;
      if (value === null) {
        selectedId = null;
        highlight();
        return;
      }
      if (value.kind !== "entity") return;
      if (value.entityType !== collection.entityType) return;
      selectedId = value.id;
      highlight();
      for (const card of grid.querySelectorAll<HTMLElement>(".be-card")) {
        if (card.dataset.id === value.id) scrollIntoPanel(card);
      }
    }),
  );
  // 图片加载完会撑高卡片，把下面的卡片往下推：load 不冒泡，捕获阶段才收得到
  view.addEventListener("load", notify, true);
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(notify);
  observer?.observe(view);
  cleanups.push(() => {
    view.removeEventListener("load", notify, true);
    observer?.disconnect();
  });
  void load();
  void loadLatest();

  return () => {
    alive = false;
    for (const off of cleanups) off();
    remove();
  };
}

/**
 * 工具栏按钮由项目页的 `dock-buttons` 服务画（插件之间不做值导出）；宿主没有这个服务（旧框架）时整行不占位。
 */
function mountToolbarButtons(
  ctx: Pick<ProjectCtx, "slots" | "services" | "report">,
  el: HTMLElement,
  slot: string,
  buttonClass: string,
): Dispose {
  const buttons = ctx.services.find("@kanyun-ai-infra/band-project/dock-buttons");
  if (buttons) return buttons.mount(ctx, el, slot, buttonClass);
  el.hidden = true;
  return () => undefined;
}
