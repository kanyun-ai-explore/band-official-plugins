/**
 * 右栏可收起（项目入口稿 v11「四栏太挤」，kris 2026-11-24 批）：标签行右边一个收起按钮（快捷键 `]`），收起后
 * 剩一条 44 宽的竖栏——最上面「展开」，下面每个标签一个图标（标签上的数照样挂着），点哪个就展开到那一段。
 * 收没收按项目记在这台浏览器上；没记过时，进页时项目页内容区太窄（稿子的话：侧栏开着、屏宽 1440 以下）就自动收起。
 * 收起时面板照旧挂着、只是不显示：对话的草稿、滚动位置、标签上的数都还在。左栏不收，流程是这一页的骨架。
 * 手机（≤860px，一次一栏）不收：那里是分段切栏。
 */
import { withImeGuard } from "@kanyun-ai-infra/band-plugin-sdk";
import { Icon } from "band-design";
import {
  Activity,
  type LucideIcon,
  MessageCircle,
  MessageSquareText,
  PanelRight,
  PanelRightClose,
  PanelRightOpen,
  Route,
} from "lucide-react";
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * 进页自动收起的线：整个项目页内容区（侧栏以外，四栏加起来）窄过它就收。稿子写「主区宽度不够 760 阅读列时
 * （侧栏开着、屏宽 1440 以下）」；实际栏宽下 1440、侧栏开着时主区只有约 544，按 760 判 1440 也会收、对话框默认
 * 就看不见了。照括号里那句落，并且量整个内容区而不是主区，免得线随各布局的栏宽漂：1440、侧栏开着时内容区约 1156
 * 不收，1400（约 1116）就收；侧栏收起时内容区宽得多，不收。
 */
export const AUTO_COLLAPSE_BELOW = 1150;
/** 手机断点：一次一栏，同 layouts.css 的 @media。 */
const PHONE_QUERY = "(max-width: 860px)";

const storageKey = (projectId: string) => `band.layouts.right-collapsed:${projectId}`;

function readStored(projectId: string): boolean | null {
  try {
    const v = window.localStorage.getItem(storageKey(projectId));
    return v === "1" ? true : v === "0" ? false : null;
  } catch {
    return null;
  }
}

function writeStored(projectId: string, collapsed: boolean): void {
  try {
    window.localStorage.setItem(storageKey(projectId), collapsed ? "1" : "0");
  } catch {
    // 无痕窗口、存储被禁：这次照样收，只是不记
  }
}

function phone(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches;
}

/** 正在打字（输入框、可编辑区域）时按键归输入，不当快捷键。 */
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

/**
 * 右栏收没收。记过的照记的；没记过时进页量一次内容区：放不下阅读列就收（只在进页时判一次，之后不跟着窗口变）。
 * 人点了收起 / 展开（或按 `]`）才记下来。
 */
export function useRightRail(
  projectId: string,
  area: RefObject<HTMLElement | null>,
  enabled: boolean,
): { collapsed: boolean; setCollapsed: (next: boolean) => void } {
  const [collapsed, setState] = useState<boolean>(() => readStored(projectId) ?? false);
  // 手机上一次一栏、靠分段切栏，收起不生效（记的值留着，回到宽屏照旧）
  const [onPhone, setOnPhone] = useState(phone);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(PHONE_QUERY);
    const on = () => setOnPhone(mq.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  // 换项目：读那个项目记的（首次挂载已在初值里读过，不重读——否则会盖掉下面进页量出来的自动收起）
  const shownFor = useRef(projectId);
  useEffect(() => {
    if (shownFor.current === projectId) return;
    shownFor.current = projectId;
    setState(readStored(projectId) ?? false);
  }, [projectId]);
  // 没记过：进页量一次内容区宽度，窄过线就收起（不记，下次进页再量）
  useLayoutEffect(() => {
    if (!enabled || readStored(projectId) !== null || phone()) return;
    const w = area.current?.getBoundingClientRect().width ?? 0;
    if (w > 0 && w < AUTO_COLLAPSE_BELOW) setState(true);
  }, [projectId, enabled, area]);
  const setCollapsed = useCallback(
    (next: boolean) => {
      setState(next);
      writeStored(projectId, next);
    },
    [projectId],
  );
  // `]` 收起 / 展开：带修饰键、正在打字、别人处理过的不管
  useEffect(() => {
    if (!enabled) return;
    const onKey = withImeGuard((e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.key !== "]") return;
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || phone()) return;
      e.preventDefault();
      setState((c) => {
        writeStored(projectId, !c);
        return !c;
      });
    });
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [projectId, enabled]);
  return { collapsed: enabled && collapsed && !onPhone, setCollapsed };
}

/** 竖栏上每个标签的图标：官方面板按名字认，认不出的用通用的右栏图标。 */
export function railIcon(key: string): LucideIcon {
  if (key.endsWith("band-chat/chat")) return MessageCircle;
  if (key.endsWith("band-threads/threads")) return MessageSquareText;
  if (key.endsWith("band-activity/activity")) return Activity;
  if (key.endsWith("band-turn-trace/turn-trace")) return Route;
  return PanelRight;
}

/** 标签行右边的收起按钮。 */
export function CollapseButton({ onCollapse }: { onCollapse: () => void }) {
  return (
    <button
      type="button"
      className="iconbtn band-layouts-collapse"
      aria-label="收起右栏"
      aria-keyshortcuts="]"
      title="收起右栏 ]"
      onClick={onCollapse}
    >
      <Icon icon={PanelRightClose} />
    </button>
  );
}

/** 收起后的竖栏：展开，加上每个标签一个图标（带数）。点哪个就展开到那一段。 */
export function Rail({
  tabs,
  onOpen,
}: {
  tabs: readonly { key: string; title: string; count?: number | null | undefined }[];
  onOpen: (key?: string) => void;
}) {
  return (
    <div
      className="band-layouts-rail"
      role="toolbar"
      aria-label="右栏（已收起）"
      aria-orientation="vertical"
    >
      <button
        type="button"
        className="iconbtn"
        aria-label="展开右栏"
        aria-keyshortcuts="]"
        title="展开右栏 ]"
        onClick={() => onOpen()}
      >
        <Icon icon={PanelRightOpen} />
      </button>
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          className="iconbtn band-layouts-rail-tab"
          aria-label={typeof t.count === "number" ? `${t.title} ${t.count}` : t.title}
          title={t.title}
          onClick={() => onOpen(t.key)}
        >
          <Icon icon={railIcon(t.key)} />
          {typeof t.count === "number" && t.count > 0 && (
            <span className="band-layouts-rail-n" aria-hidden="true">
              {t.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/** 读 Band Design 的时长 token（毫秒）；读不到（测试环境没有样式表）为 0。 */
function tokenMs(token: string): number {
  if (typeof document === "undefined") return 0;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  const n = Number.parseFloat(raw);
  if (!Number.isFinite(n)) return 0;
  return raw.endsWith("ms") ? n : n * 1000;
}

function reducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * 右栏收起、展开的那一下（DESIGN.md「动效：按节拍」尺寸变化）：宽度在 `--eighth` 里收到竖栏、或长回去（过渡在 layouts.css）。
 * 展开途中面板与发送框先不显示：内容不在一帧帧变宽的栏里反复换行，栏长好了再淡入。
 * 返回 `expanding` / `collapsing`，静止时 undefined。
 */
export function useRailMotion(
  collapsed: boolean | undefined,
): "expanding" | "collapsing" | undefined {
  const [phase, setPhase] = useState<"expanding" | "collapsing">();
  const last = useRef(collapsed);
  useLayoutEffect(() => {
    if (last.current === collapsed) return;
    const was = last.current;
    last.current = collapsed;
    if (was === undefined || collapsed === undefined) {
      setPhase(undefined);
      return;
    }
    const ms = tokenMs("--eighth");
    // 减少动态效果时宽度直接到位、没有过渡：不进这个阶段，免得面板与发送框白白藏一拍
    if (ms === 0 || reducedMotion()) {
      // 上一次的计时器已随 cleanup 取消：这里不复位，阶段会一直卡在上一拍（比如途中切到减少动态效果）
      setPhase(undefined);
      return;
    }
    setPhase(collapsed ? "collapsing" : "expanding");
    const t = setTimeout(() => setPhase(undefined), ms);
    return () => clearTimeout(t);
  }, [collapsed]);
  return phase;
}
