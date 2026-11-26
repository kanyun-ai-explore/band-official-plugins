// @vitest-environment jsdom
/**
 * 非 enum 的 string 字段是一行起、随内容长高的 textarea；普通 Enter 换行、不提交，
 * ⌘ / Ctrl + Enter 才提交，提交值里的换行照原样带上。number / boolean / enum 的控件不变。
 */

import type { StageRunSummary } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ParamsForm, submittedValues } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
});

const stage: StageRunSummary = {
  stage: "publish",
  name: "发布",
  kind: "agent",
  status: "ready",
  paramsSchema: {
    type: "object",
    properties: {
      note: { type: "string", title: "说明" },
      url: { type: "string", title: "被测地址" },
      build: { type: "string", title: "构建号" },
      count: { type: "number", title: "数量" },
      mode: { type: "string", title: "模式", enum: ["fast", "safe"] },
      live: { type: "boolean", title: "上线" },
    },
    required: ["note"],
  },
};

async function mount() {
  const start = vi.fn(async () => {});
  const ctx = fakeProjectCtx({
    project: { id: "p1", agent: "rondo" },
    member: { can: () => true },
    events: { subscribe: () => () => {} },
    stages: { list: async () => [stage], start },
    report: () => {},
  });
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  root = createRoot(el);
  await act(async () => {
    root?.render(<ParamsForm ctx={ctx} stage="publish" />);
  });
  return { el, start };
}

async function type(el: HTMLTextAreaElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  await act(async () => {
    set?.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function enter(el: Element, mods: KeyboardEventInit = {}) {
  const e = new KeyboardEvent("keydown", {
    key: "Enter",
    bubbles: true,
    cancelable: true,
    ...mods,
  });
  await act(async () => {
    el.dispatchEvent(e);
  });
  return e.defaultPrevented;
}

describe("string 字段的控件", () => {
  it("非 enum 的 string 是一行起的 textarea，number / enum / boolean 不变", async () => {
    const { el } = await mount();
    const note = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="说明"]');
    if (!note) throw new Error("string 字段不是 textarea");
    expect(note.rows).toBe(1);
    expect(note.className).toContain("field");
    expect(note.className).toContain("bare");
    expect(note.closest(".field-host")).not.toBeNull();
    expect(
      el.querySelector<HTMLInputElement>('input[type="number"][aria-label="数量"]'),
    ).not.toBeNull();
    expect(el.querySelectorAll('input[type="radio"]').length).toBe(2);
    expect(el.querySelector('[role="switch"][aria-label="上线"]')).not.toBeNull();
  });
});

describe("回车键位", () => {
  it("textarea 里普通 Enter 换行、不提交", async () => {
    const { el, start } = await mount();
    const note = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="说明"]');
    if (!note) throw new Error("没有说明框");
    expect(await enter(note)).toBe(false);
    expect(start).not.toHaveBeenCalled();
  });

  it("⌘ / Ctrl + Enter 提交，多行值保留换行", async () => {
    const { el, start } = await mount();
    const note = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="说明"]');
    if (!note) throw new Error("没有说明框");
    await type(note, "第一行\n第二行");
    await enter(note, { metaKey: true });
    expect(start).toHaveBeenCalledWith("publish", { note: "第一行\n第二行" });
  });
});

describe("提交值", () => {
  it("保留换行，不把多行压成一行", () => {
    expect(submittedValues({ note: "一\n二", empty: "" })).toEqual({ note: "一\n二" });
  });
});

it("输入态不显示 Markdown 提示，长短内容切换不出现或消失", async () => {
  const { el } = await mount();
  const field = (label: string) => {
    const node = el.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`);
    if (!node) throw new Error(`没有${label}框`);
    return node;
  };
  await type(field("被测地址"), "https://example.com/orders");
  await type(field("构建号"), "build-20261113");
  expect(el.textContent).not.toContain("支持 Markdown");
  await type(field("说明"), "第一步\n第二步");
  expect(el.textContent).not.toContain("支持 Markdown");

  await type(field("说明"), "短说明");
  expect(el.textContent).not.toContain("支持 Markdown");
  await type(field("说明"), "长".repeat(121));
  expect(el.textContent).not.toContain("支持 Markdown");
});
