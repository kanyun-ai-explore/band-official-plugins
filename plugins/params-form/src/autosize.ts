/**
 * 一行起的多行框随内容长高：string 字段用 textarea，不再被单行框截断。
 *
 * 高度按 `scrollHeight` 量，封顶在视口的 60%（`MAX_VIEWPORT_RATIO`），到顶以后改成 `overflow-y: auto`。
 * 量之前先把高度压到 0 再读（内容比框短时 `scrollHeight` 才等于内容高度），这会牵动布局：
 * 所以量完把滚动容器的位置与框里的选区都放回去（选区只在真被改过时才写回，免得打断输入法组字），
 * 粘贴时父面板不跳、光标不丢。宽度变了（ResizeObserver 看外层容器，不看框自己的高度，免得自己量自己）
 * 与视口高度变了（window resize）都重新量；卸载时两样都清掉。
 */
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from "react";

/** 高度上限占视口的比例。 */
export const MAX_VIEWPORT_RATIO = 0.6;

/** 会被这次测量牵动滚动位置的祖先：自己滚的（auto / scroll）都算。 */
function scrollersOf(el: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if (y === "auto" || y === "scroll") out.push(p);
  }
  return out;
}

export function useAutoSize(
  ref: RefObject<HTMLTextAreaElement | null>,
  /** 值变了要重新量：外部（默认值、草稿）更新也要跟上。 */
  value: string,
): void {
  const width = useRef<number | null>(null);
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const scrollers = scrollersOf(el);
    const tops = scrollers.map((s) => s.scrollTop);
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const direction = el.selectionDirection;
    el.style.height = "0px";
    const content = el.scrollHeight;
    const max = Math.round(window.innerHeight * MAX_VIEWPORT_RATIO);
    el.style.height = `${Math.min(content, max)}px`;
    el.style.overflowY = content > max ? "auto" : "hidden";
    width.current = el.clientWidth;
    scrollers.forEach((s, i) => {
      s.scrollTop = tops[i] ?? s.scrollTop;
    });
    if (start !== null && end !== null && (el.selectionStart !== start || el.selectionEnd !== end))
      el.setSelectionRange(start, end, direction ?? undefined);
  }, [ref]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: value 只用来触发重新量（量的是框里的实际内容）
  useLayoutEffect(() => {
    measure();
  }, [measure, value]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // 看外层容器：框自己的高度是这里改的，观察它会自己触发自己
    const host = el.parentElement ?? el;
    const ro =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => {
            // 只有宽度变了才重量（高度变化是我们自己写的）
            if (el.clientWidth !== width.current) measure();
          });
    ro?.observe(host);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure, ref]);
}
