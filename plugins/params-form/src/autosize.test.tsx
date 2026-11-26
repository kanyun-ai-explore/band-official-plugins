// @vitest-environment jsdom
/**
 * string 字段是一行起、随内容长高的 textarea。
 * jsdom 不排版，这里按约定 mock scrollHeight / clientWidth 与 ResizeObserver，验的是可观察的结果：
 * 高度跟着内容长、收缩，超过视口 60% 后改 overflow-y，宽度与视口变化后重新测量，卸载时断开观察；
 * 粘贴（值变长）后重新测量时父面板滚动位置与光标不丢。镜像测量算法本身不在这里钉。
 */

import type { StageRunSummary } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ParamFields, ParamsForm } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class MockResizeObserver {
  static instances: MockResizeObserver[] = [];
  targets = new Set<Element>();
  disconnected = false;
  constructor(public callback: ResizeObserverCallback) {
    MockResizeObserver.instances.push(this);
  }
  observe(target: Element) {
    this.targets.add(target);
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.disconnected = true;
    this.targets.clear();
  }
  fire() {
    this.callback([], this as unknown as ResizeObserver);
  }
}

const originalHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
let root: Root | undefined;
let host: HTMLElement | undefined;

beforeEach(() => {
  MockResizeObserver.instances = [];
  vi.stubGlobal("ResizeObserver", MockResizeObserver);
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 1000 });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  if (originalHeight) Object.defineProperty(window, "innerHeight", originalHeight);
  vi.unstubAllGlobals();
});

const schema = {
  type: "object" as const,
  properties: { note: { type: "string" as const, title: "说明" } },
};

/** 带 state 的表单段：值真跟着输入走，外部更新也能重画。 */
let setOutside: ((value: string) => void) | undefined;
function Fields({ initial }: { initial: string }) {
  const [values, setValues] = useState<Record<string, unknown>>({ note: initial });
  setOutside = (note) => setValues({ note });
  return (
    <ParamFields
      schema={schema}
      values={values}
      acked={new Set()}
      onChange={(k, v) => setValues((cur) => ({ ...cur, [k]: v }))}
      onAck={() => {}}
    />
  );
}

async function mountFields(initial: string) {
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root?.render(<Fields initial={initial} />));
  const note = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="说明"]');
  if (!note) throw new Error("没有说明框");
  const ro = MockResizeObserver.instances.at(-1);
  if (!ro) throw new Error("没有 ResizeObserver");
  const setValue = async (value: string) => {
    if (!setOutside) throw new Error("没有外部 setter");
    await act(async () => setOutside?.(value));
  };
  const resize = async () => {
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
  };
  return { el, note, ro, setValue, resize };
}

function contentHeight(note: HTMLTextAreaElement, px: number) {
  Object.defineProperty(note, "scrollHeight", { configurable: true, get: () => px });
}

function fieldWidth(note: HTMLTextAreaElement, px: number) {
  Object.defineProperty(note, "clientWidth", { configurable: true, get: () => px });
}

async function type(note: HTMLTextAreaElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  await act(async () => {
    set?.call(note, value);
    note.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("随内容长高 / 收缩", () => {
  it("一行起，按内容高度设 px；超过视口 60% 后 overflow-y 改成 auto", async () => {
    const { note } = await mountFields("第一行");
    expect(note.rows).toBe(1);
    contentHeight(note, 120);
    await type(note, "第一行\n第二行");
    expect(note.style.height).toBe("120px");
    expect(note.style.overflowY).toBe("hidden");

    contentHeight(note, 800);
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(note.style.height).toBe("600px");
    expect(note.style.overflowY).toBe("auto");
  });

  it("内容变短后收回去", async () => {
    const { note, resize } = await mountFields("很长很长");
    contentHeight(note, 300);
    await resize();
    expect(note.style.height).toBe("300px");
    contentHeight(note, 80);
    await resize();
    expect(note.style.height).toBe("80px");
    expect(note.style.overflowY).toBe("hidden");
  });

  it("默认值也在挂载时测量", async () => {
    const scrollHeight = vi
      .spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get")
      .mockImplementation(function (this: HTMLTextAreaElement) {
        return this.value.split("\n").length * 24;
      });
    const stage: StageRunSummary = {
      stage: "publish",
      name: "发布",
      kind: "agent",
      status: "ready",
      paramsSchema: {
        type: "object",
        properties: { note: { type: "string", title: "说明", default: "一\n二\n三" } },
      },
    };
    const ctx = fakeProjectCtx({
      project: { id: "p1", agent: "rondo" },
      member: { can: () => true },
      events: { subscribe: () => () => {} },
      stages: { list: async () => [stage], start: async () => {} },
      report: () => {},
    });
    const el = document.createElement("div");
    host = el;
    document.body.append(el);
    root = createRoot(el);
    await act(async () => {
      root?.render(<ParamsForm ctx={ctx} stage="publish" />);
    });
    const note = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="说明"]');
    if (!note) throw new Error("没有说明框");
    expect(note.value).toBe("一\n二\n三");
    expect(note.style.height).toBe("72px");
    scrollHeight.mockRestore();
  });

  it("外部 value 更新（不是本框输入）后重新测量", async () => {
    const { note, resize, setValue } = await mountFields("短");
    contentHeight(note, 60);
    await resize();
    expect(note.style.height).toBe("60px");
    contentHeight(note, 200);
    await setValue("第一行\n第二行\n第三行");
    expect(note.style.height).toBe("200px");
  });
});

describe("不跳、不丢", () => {
  it("值变长（粘贴）后重新测量时，父面板滚动位置与光标保留", async () => {
    const { el, note, resize } = await mountFields("第一行");
    el.style.overflowY = "auto";
    contentHeight(note, 240);
    await type(note, "第一行\n第二行\n第三行");
    expect(note.style.height).toBe("240px");
    // 量高度会先压到 0：光标与父面板的滚动位置不能被这一步带走
    el.scrollTop = 140;
    note.setSelectionRange(2, 2);
    await resize();
    expect(note.style.height).toBe("240px");
    expect(el.scrollTop).toBe(140);
    expect(note.selectionStart).toBe(2);
    expect(note.selectionEnd).toBe(2);
  });
});

describe("宽度与视口", () => {
  it("宽度变了重新测量（观察的是外层容器，不是框自己的高度）", async () => {
    const { note, ro } = await mountFields("第一行");
    const box = note.parentElement;
    if (!box) throw new Error("没有容器");
    expect(ro.targets.has(box)).toBe(true);
    expect(ro.targets.has(note)).toBe(false);

    fieldWidth(note, 200);
    contentHeight(note, 100);
    await act(async () => ro.fire());
    expect(note.style.height).toBe("100px");

    fieldWidth(note, 120);
    contentHeight(note, 160);
    await act(async () => ro.fire());
    expect(note.style.height).toBe("160px");
  });

  it("视口变小时按新的 60% 封顶，内容短了再收回去", async () => {
    const { note, resize } = await mountFields("第一行");
    contentHeight(note, 800);
    await resize();
    expect(note.style.height).toBe("600px");

    Object.defineProperty(window, "innerHeight", { configurable: true, value: 400 });
    await resize();
    expect(note.style.height).toBe("240px");

    contentHeight(note, 90);
    await resize();
    expect(note.style.height).toBe("90px");
  });

  it("卸载时断开 ResizeObserver 与窗口监听", async () => {
    const added: EventListenerOrEventListenerObject[] = [];
    const removed: EventListenerOrEventListenerObject[] = [];
    const add = vi
      .spyOn(window, "addEventListener")
      .mockImplementation((_type, listener) => void added.push(listener as EventListener));
    const remove = vi
      .spyOn(window, "removeEventListener")
      .mockImplementation((_type, listener) => void removed.push(listener as EventListener));
    const { ro } = await mountFields("第一行");
    expect(ro.targets.size).toBeGreaterThan(0);
    await act(async () => root?.unmount());
    root = undefined;
    expect(ro.disconnected).toBe(true);
    expect(added.length).toBeGreaterThan(0);
    expect(removed).toEqual(added);
    add.mockRestore();
    remove.mockRestore();
  });
});
