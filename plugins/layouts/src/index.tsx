/**
 * 官方插件 `@kanyun-ai-infra/band-layouts`：项目页的四种布局。
 *
 * 每种布局只有一份预设（哪个区默认放哪些官方面板）。`band-project` 把预设与工坊 `views.panels`、成员角色
 * 的覆盖、锁定条目合起来（`owner.place`），布局拿到结果按区挂载，主区与停靠区也由 `band-project` 给挂载函数。
 * 布局不碰锁定插件：它们在区域里的位置由 `band-project` 插入，布局照单全挂。
 *
 * 区域末尾跟着别的面板的锁定条目（发送框跟着对话流，`PlacedItem.follows`）贴底常驻，不进标签；焦点进来时
 * 切到它跟着的那个面板。其余条目里，右栏全是面板、且有两个以上时放进标签页（流程页的「意见 / 动态」，
 * 加上整份产物的「对话」）：标签写面板标题，面板可以经 `PanelOwner.tab.setCount` 在标签上报一个数。还有别的
 * 锁定条目或解析不到的引用时照旧上下排。
 */
import { Mount, reactMount, withImeGuard } from "@kanyun-ai-infra/band-plugin-react";
import {
  type LayoutOwner,
  type PanelRegion,
  type PanelRegions,
  type PanelTab,
  type PlacedItem,
  type ProjectCtx,
  type SurfaceProps,
  definePlugin,
} from "@kanyun-ai-infra/band-plugin-sdk";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import "./layouts.css";
import { CollapseButton, Rail, useRailMotion, useRightRail } from "./rail";

export type LayoutId = "flow" | "chat" | "board" | "custom";

/** 各布局的预设：工坊写了某个区域就整体覆盖这个区域。 */
export const PRESETS: Readonly<Record<LayoutId, PanelRegions>> = {
  // 轨迹（turn-trace）排在意见、动态后面：同一回合的完整过程，回合栏收成一行时看这里
  flow: { left: ["stages", "artifacts"], right: ["threads", "activity", "turn-trace"] },
  // 建站页：左对话、右预览；流程条在预览上方，批准与版本切换在项目头（band-project 放）
  chat: { top: [{ stages: { compact: true } }], left: ["chat"] },
  board: {
    top: [{ stages: { compact: true } }],
    right: ["threads", "activity", "turn-trace"],
  },
  custom: {},
};

const layout = (id: LayoutId) =>
  reactMount<ProjectCtx, SurfaceProps<LayoutOwner>>((_ctx, props) => (
    <Layout id={id} owner={props.owner} />
  ));

export default definePlugin({
  surfaces: {
    flow: layout("flow"),
    chat: layout("chat"),
    board: layout("board"),
    custom: layout("custom"),
  },
});

export function Layout({ id, owner }: { id: LayoutId; owner: LayoutOwner }) {
  const regions = owner.place(PRESETS[id]);
  const area = useRef<HTMLDivElement | null>(null);
  // 右栏可收起：只在右栏放成标签页时（全是面板、两个以上）。手机上不收，见 rail.tsx
  const rightTabbed = (() => {
    const { body } = splitFooter(regions.right);
    return body.length > 1 && body.every(isPanel);
  })();
  const rail = useRightRail(owner.projectId, area, rightTabbed);
  const item = (it: PlacedItem, i: number, tab?: PanelTab) => (
    <Mount
      key={`${i}:${it.ref}`}
      className="band-layouts-item"
      data-band-item={itemName(it)}
      mount={(el) => owner.mountItem(el, it, tab)}
      deps={[owner.projectId, JSON.stringify(it)]}
    />
  );
  const region = (r: PanelRegion) => {
    const items = regions[r];
    if (items.length === 0) return null;
    const { body, footer } = splitFooter(items);
    const tabbed = r === "right" && body.length > 1 && body.every(isPanel);
    return (
      <Region
        r={r}
        tabbed={tabbed}
        {...(tabbed ? { rail } : {})}
        body={body}
        footer={footer}
        owner={owner}
        item={(it, i) => item(it, i)}
      />
    );
  };
  return (
    <div className="band-layouts" data-band-layout={id} ref={area}>
      <div className="band-layouts-middle">
        {region("left")}
        {/* 中栏：顶区（流程条）压在主区上方，和主区同一张底 */}
        <div className="band-layouts-center">
          {region("top")}
          <Mount
            className="band-layouts-main"
            mount={(el) => owner.mountMain(el)}
            deps={[owner.projectId]}
          />
        </div>
        {region("right")}
        <Mount
          className="band-layouts-dock-host"
          mount={(el) => owner.mountDock(el)}
          deps={[owner.projectId]}
        />
      </div>
      {region("bottom")}
    </div>
  );
}

type PanelItem = Extract<PlacedItem, { kind: "panel" }>;
type LockedItem = Extract<PlacedItem, { kind: "locked" }>;

/** 发送框的锁定插槽（`band-project` 的局部名）。 */
const COMPOSER_SLOT = "collab.composer";

/**
 * 区域末尾的发送框（跟着对话流的锁定条目，或部署方案里没装对话流时单独的发送框）贴底；
 * 它跟着的对话流摆在别的区域时不贴，照旧跟在对话流后面。
 */
export function splitFooter(items: readonly PlacedItem[]): {
  body: PlacedItem[];
  footer: LockedItem[];
} {
  let i = items.length;
  while (i > 0) {
    const it = items[i - 1];
    if (it?.kind !== "locked") break;
    const follows = it.follows;
    const pinned = follows
      ? items.some((x) => x.kind === "panel" && x.key === follows)
      : it.slot === COMPOSER_SLOT;
    if (!pinned) break;
    i -= 1;
  }
  return { body: items.slice(0, i), footer: items.slice(i) as LockedItem[] };
}

function Region({
  r,
  tabbed,
  rail,
  body,
  footer,
  owner,
  item,
}: {
  r: PanelRegion;
  tabbed: boolean;
  /** 右栏收没收（只给标签页的右栏）。 */
  rail?: { collapsed: boolean; setCollapsed: (next: boolean) => void };
  body: readonly PlacedItem[];
  footer: readonly LockedItem[];
  owner: LayoutOwner;
  item: (it: PlacedItem, i: number) => ReactNode;
}) {
  // 焦点进贴底的发送框：标签切到它跟着的面板（对话），人看得到自己发的话落地、回合在跑
  const [show, setShow] = useState<{ key: string; n: number }>();
  const box = useRef<HTMLDivElement | null>(null);
  const settling = useRegionSettling(box, !tabbed && body.length > 1);
  const motion = useRailMotion(rail?.collapsed);
  return (
    <div
      ref={box}
      className={`band-layouts-region band-layouts-${r}`}
      data-band-region={r}
      {...(settling ? { "data-band-settling": "" } : {})}
      {...(footer.length > 0 ? { "data-band-footer": "" } : {})}
      {...(rail?.collapsed ? { "data-band-collapsed": "" } : {})}
      {...(motion ? { "data-band-motion": motion } : {})}
    >
      {tabbed ? (
        <PanelTabs
          items={body.filter(isPanel)}
          owner={owner}
          {...(show ? { show } : {})}
          {...(rail ? { rail } : {})}
        />
      ) : (
        body.map((it, i) => item(it, i))
      )}
      {footer.length > 0 && (
        <div
          className="band-layouts-footer"
          data-band-pinned=""
          onFocus={() => {
            const key = footer[0]?.follows;
            if (key) setShow((s) => ({ key, n: (s?.n ?? 0) + 1 }));
          }}
        >
          {footer.map((it, i) => item(it, body.length + i))}
        </div>
      )}
    </div>
  );
}

/** 区域里的条目最多等多久一起出现（毫秒）；过了就各自出现，慢的条目自己画读取态。 */
export const REGION_SETTLE_MAX_MS = 800;

/** 条目挂上了东西（插件的根元素）；只有样式不算。 */
function itemMounted(el: Element): boolean {
  return [...el.childNodes].some((c) =>
    c.nodeType === 1
      ? !["STYLE", "SCRIPT", "LINK"].includes((c as Element).tagName)
      : c.nodeType === 3 && !!c.textContent?.trim(),
  );
}

/**
 * 一栏里上下排的几个条目一起出现：各条目的插件前后差一两百毫秒才装上，
 * 先到的（如批准卡）会先顶在栏顶，等后到的（流程）装上再被推下去一大截。区域在每个条目都挂上根元素之前
 * 先看不见（位置照排），都挂上或等满 `REGION_SETTLE_MAX_MS` 后一起出现。只管第一次，之后条目各自更新。
 */
export function useRegionSettling(
  box: { readonly current: HTMLElement | null },
  enabled: boolean,
): boolean {
  const [settling, setSettling] = useState(enabled);
  useEffect(() => {
    const el = box.current;
    if (!enabled || !el) {
      setSettling(false);
      return;
    }
    const items = () => [...el.children].filter((c) => c.classList.contains("band-layouts-item"));
    const check = () => {
      if (items().every(itemMounted)) done();
    };
    const observer = new MutationObserver(check);
    const timer = setTimeout(() => done(), REGION_SETTLE_MAX_MS);
    function done() {
      observer.disconnect();
      clearTimeout(timer);
      setSettling(false);
    }
    observer.observe(el, { childList: true, subtree: true });
    check();
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [box, enabled]);
  return settling;
}

function isPanel(item: PlacedItem): item is PanelItem {
  return item.kind === "panel";
}

/**
 * 几个面板放进标签页：标签是 WAI-ARIA tablist（方向键、Home、End 切换），没选中的面板保持挂载、只是隐藏，
 * 切回来时滚动位置、勾选、草稿都还在，标签上的数也一直在更新。
 */
export function PanelTabs({
  items,
  owner,
  show,
  rail,
}: {
  items: readonly PanelItem[];
  owner: LayoutOwner;
  /** 切到这个键的面板；`n` 变了才切，同一个键可以反复要求。 */
  show?: { key: string; n: number };
  /** 给了就能收起：标签行右边一个收起按钮，收起后画竖栏（面板照旧挂着、只是不显示）。 */
  rail?: { collapsed: boolean; setCollapsed: (next: boolean) => void };
}) {
  const base = useId();
  // 同一个面板可以带不同配置摆两次，所以标签的身份是「位置 + 键」
  const ids = items.map((x, i) => `${i}:${x.key}`);
  const [picked, setPicked] = useState(ids[0] ?? "");
  const [counts, setCounts] = useState<Readonly<Record<string, number | null>>>({});
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const keys = ids.join("\n");
  // 每个面板一个固定的回调：挂载只在条目变了时重做，回调不能跟着每次渲染换
  // biome-ignore lint/correctness/useExhaustiveDependencies: keys 是 items 的键拼成的，键不变回调就不用换。
  const tabs = useMemo(
    () =>
      new Map(
        ids.map((id): [string, PanelTab] => [
          id,
          { setCount: (n) => setCounts((c) => (c[id] === n ? c : { ...c, [id]: n })) },
        ]),
      ),
    [keys],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在要求变了（n 变）时切，标签列表变了不重切。
  useEffect(() => {
    if (!show) return;
    const i = items.findIndex((x) => x.key === show.key);
    const id = ids[i];
    if (id !== undefined) setPicked(id);
  }, [show?.n]);
  const active = Math.max(0, ids.indexOf(picked));
  const go = (i: number) => {
    const n = (i + items.length) % items.length;
    const next = ids[n];
    if (next === undefined) return;
    setPicked(next);
    tabRefs.current[n]?.focus();
  };
  const onKey = withImeGuard((e: KeyboardEvent<HTMLButtonElement>) => {
    const move: Record<string, number> = {
      ArrowRight: active + 1,
      ArrowLeft: active - 1,
      Home: 0,
      End: items.length - 1,
    };
    const to = move[e.key];
    if (to === undefined) return;
    e.preventDefault();
    go(to);
  });
  const collapsed = rail?.collapsed === true;
  return (
    <div className="band-layouts-tabbed">
      {collapsed && rail && (
        <Rail
          tabs={items.map((x, i) => ({
            key: ids[i] ?? x.key,
            title: x.title,
            count: counts[ids[i] ?? ""],
          }))}
          onOpen={(id) => {
            if (id !== undefined) setPicked(id);
            rail.setCollapsed(false);
          }}
        />
      )}
      <div className="band-layouts-tabbar" hidden={collapsed}>
        <div className="tabs plain band-layouts-tabs" role="tablist" aria-label="面板">
          {items.map((x, i) => {
            const id = ids[i] ?? x.key;
            const count = counts[id];
            return (
              <button
                key={id}
                ref={(el) => {
                  tabRefs.current[i] = el;
                }}
                type="button"
                role="tab"
                id={`${base}-tab-${i}`}
                aria-controls={`${base}-panel-${i}`}
                aria-selected={i === active}
                tabIndex={i === active ? 0 : -1}
                onClick={() => setPicked(id)}
                onKeyDown={onKey}
              >
                {x.title}
                {typeof count === "number" && <span className="band-layouts-count"> {count}</span>}
              </button>
            );
          })}
        </div>
        {rail && <CollapseButton onCollapse={() => rail.setCollapsed(true)} />}
      </div>
      {items.map((x, i) => (
        <div
          key={ids[i]}
          className="band-layouts-tabpanel"
          role="tabpanel"
          id={`${base}-panel-${i}`}
          aria-labelledby={`${base}-tab-${i}`}
          hidden={collapsed || i !== active}
        >
          <Mount
            className="band-layouts-item"
            data-band-item={x.key}
            mount={(el) => owner.mountItem(el, x, tabs.get(ids[i] ?? ""))}
            deps={[owner.projectId, JSON.stringify(x)]}
          />
        </div>
      ))}
    </div>
  );
}

function itemName(item: PlacedItem): string {
  switch (item.kind) {
    case "panel":
      return item.key;
    case "locked":
      return item.slot;
    case "missing":
      return `missing:${item.ref}`;
  }
}
