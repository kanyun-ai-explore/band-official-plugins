// @vitest-environment jsdom
/**
 * 右栏收起、展开的过渡阶段：平常展开时挂 `expanding` 一拍（面板先藏、栏长好再淡入），
 * 减少动态效果时宽度没有过渡，不进这个阶段（面板与发送框不能白白藏一拍、拿不到焦点）。
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRailMotion } from "./rail";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let seen: (string | undefined)[] = [];
function Probe({ collapsed }: { collapsed: boolean }) {
  seen.push(useRailMotion(collapsed));
  return null;
}
function mount(collapsed: boolean) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<Probe collapsed={collapsed} />));
}
function rerender(collapsed: boolean) {
  act(() => root?.render(<Probe collapsed={collapsed} />));
}
function prefersReduced(reduce: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduce && query.includes("reduce"),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  seen = [];
  vi.useFakeTimers();
  document.documentElement.style.setProperty("--eighth", "250ms");
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.documentElement.style.removeProperty("--eighth");
  vi.useRealTimers();
});

describe("useRailMotion", () => {
  it("平常：展开挂 expanding 一个 --eighth，之后回到静止", () => {
    prefersReduced(false);
    mount(true);
    rerender(false);
    expect(seen.at(-1)).toBe("expanding");
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(seen.at(-1)).toBeUndefined();
    rerender(true);
    expect(seen.at(-1)).toBe("collapsing");
  });

  it("减少动态效果：收起、展开都不进过渡阶段", () => {
    prefersReduced(true);
    mount(true);
    rerender(false);
    rerender(true);
    expect(seen.every((phase) => phase === undefined)).toBe(true);
  });

  it("过渡途中切到减少动态效果：阶段复位，不卡在 expanding", () => {
    prefersReduced(false);
    mount(true);
    rerender(false);
    expect(seen.at(-1)).toBe("expanding");
    prefersReduced(true);
    rerender(true);
    rerender(false);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(seen.at(-1)).toBeUndefined();
  });
});
