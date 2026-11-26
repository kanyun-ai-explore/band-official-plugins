// @vitest-environment jsdom
/**
 * 一栏里上下排的几个条目一起出现：后装上的流程面板不把先到的批准卡
 * 从栏顶推下去。都挂上之前区域带 `data-band-settling`（样式里条目看不见、位置照排），都挂上或等满上限后去掉。
 */
import type { LayoutOwner, PlacedItem } from "@kanyun-ai-infra/band-plugin-sdk";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Layout, REGION_SETTLE_MAX_MS } from ".";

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
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  vi.useRealTimers();
});

/** 左栏两个条目：流程晚装上（插件还在下载），产物马上装上；`never` 时流程一直不装。 */
function owner(lateMs: number | "never") {
  const later: HTMLElement[] = [];
  const o = {
    projectId: "p1",
    place: () => ({
      left: [panel("stages", "流程"), panel("artifacts", "产物")],
      right: [],
      top: [],
      bottom: [],
    }),
    mountItem: (el: HTMLElement, it: PlacedItem) => {
      const put = () => {
        const div = document.createElement("div");
        div.textContent = it.kind === "panel" ? (it.title ?? "") : "";
        el.append(div);
      };
      if (it.ref === "stages") {
        later.push(el);
        if (lateMs !== "never") setTimeout(put, lateMs);
      } else put();
      return () => {};
    },
    mountMain: () => () => {},
    mountDock: () => () => {},
  } as unknown as LayoutOwner;
  return o;
}

async function mount(o: LayoutOwner) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(<Layout id="flow" owner={o} />);
  });
  return host.querySelector<HTMLElement>('[data-band-region="left"]');
}

it("先到的条目不单独露出来：都挂上后一起出现", async () => {
  const left = await mount(owner(300));
  expect(left?.hasAttribute("data-band-settling")).toBe(true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(299);
  });
  expect(left?.hasAttribute("data-band-settling")).toBe(true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(left?.hasAttribute("data-band-settling")).toBe(false);
});

it("有条目一直装不上：等满上限也照样出现，不让整栏一直空着", async () => {
  const left = await mount(owner("never"));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(REGION_SETTLE_MAX_MS - 1);
  });
  expect(left?.hasAttribute("data-band-settling")).toBe(true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(left?.hasAttribute("data-band-settling")).toBe(false);
});

it("只有一个条目的栏不等", async () => {
  const o = owner(300);
  (o as { place: unknown }).place = () => ({
    left: [panel("stages", "流程")],
    right: [],
    top: [],
    bottom: [],
  });
  const left = await mount(o);
  expect(left?.hasAttribute("data-band-settling")).toBe(false);
});
