// @vitest-environment jsdom
/**
 * 右栏可收起（项目入口稿 v11「四栏太挤」）：收起按钮、`]`、竖栏点哪段展开到哪段、按项目记住、
 * 没记过时主区放不下阅读列就进页自动收；收起时面板仍挂着（草稿不丢）。
 */
import type { LayoutOwner, PlacedItem } from "@kanyun-ai-infra/band-plugin-sdk";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Layout } from ".";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const B = "@kanyun-ai-infra/band-";
const panel = (id: string, title: string): PlacedItem => ({
  kind: "panel",
  ref: id,
  key: `${B}${id}/${id}`,
  title,
});

let root: Root | undefined;
let host: HTMLElement | undefined;
let mounts = 0;
beforeEach(() => {
  window.localStorage.clear();
  mounts = 0;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  vi.restoreAllMocks();
});

function owner(projectId = "p1"): LayoutOwner {
  return {
    projectId,
    place: () => ({
      left: [panel("stages", "流程")],
      right: [panel("chat", "对话"), panel("threads", "意见"), panel("activity", "动态")],
      top: [],
      bottom: [],
    }),
    mountItem: (el: HTMLElement) => {
      mounts += 1;
      el.textContent = "面板";
      return () => {};
    },
    mountMain: () => () => {},
    mountDock: () => () => {},
  } as unknown as LayoutOwner;
}

async function mount(o = owner()): Promise<HTMLElement> {
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  root = createRoot(el);
  await act(async () => {
    root?.render(<Layout id="flow" owner={o} />);
  });
  return el;
}

const right = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-band-region="right"]');
const collapsed = (el: HTMLElement) => right(el)?.hasAttribute("data-band-collapsed") ?? false;
const button = (el: HTMLElement, name: string) =>
  [...el.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.getAttribute("aria-label") === name,
  );

describe("右栏可收起", () => {
  it("标签行右边的收起按钮：收成竖栏，面板仍挂着；竖栏点「意见」展开并切到意见", async () => {
    const el = await mount();
    expect(collapsed(el)).toBe(false);
    const before = mounts;
    act(() => button(el, "收起右栏")?.click());
    expect(collapsed(el)).toBe(true);
    expect(el.querySelector('[role="toolbar"][aria-label="右栏（已收起）"]')).not.toBeNull();
    // 面板没有卸载重挂：草稿、滚动位置都在
    expect(mounts).toBe(before);
    act(() => button(el, "意见")?.click());
    expect(collapsed(el)).toBe(false);
    const selected = el.querySelector('[role="tab"][aria-selected="true"]');
    expect(selected?.textContent).toBe("意见");
  });

  it("按 ] 收起 / 展开；正在打字时不算", async () => {
    const el = await mount();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "]", bubbles: true }));
    });
    expect(collapsed(el)).toBe(true);
    const input = document.createElement("input");
    document.body.append(input);
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "]", bubbles: true }));
    });
    expect(collapsed(el)).toBe(true);
    input.remove();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "]", bubbles: true }));
    });
    expect(collapsed(el)).toBe(false);
  });

  it("按项目记住：收起后重开同一项目还是收着，别的项目不受影响", async () => {
    const el = await mount();
    act(() => button(el, "收起右栏")?.click());
    act(() => root?.unmount());
    expect(collapsed(await mount(owner("p1")))).toBe(true);
    act(() => root?.unmount());
    expect(collapsed(await mount(owner("p2")))).toBe(false);
  });

  it("没记过：进页时主区太窄（侧栏开着、屏宽 1440 以下）就自动收起；记过展开的照记的", async () => {
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    // 1440 宽、侧栏开着时内容区约 1156：不收，对话框照常在
    rect.mockReturnValue({ width: 1156 } as DOMRect);
    expect(collapsed(await mount())).toBe(false);
    act(() => root?.unmount());
    // 再窄（1400 约 1116）：收
    rect.mockReturnValue({ width: 1116 } as DOMRect);
    expect(collapsed(await mount())).toBe(true);
    act(() => root?.unmount());
    window.localStorage.setItem("band.layouts.right-collapsed:p1", "0");
    expect(collapsed(await mount())).toBe(false);
  });
});
