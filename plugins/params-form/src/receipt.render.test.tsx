// @vitest-environment jsdom
/**
 * 表单型人工阶段的「填好交出」：宿主给了 `humanReceipt` 才画「这次处理了哪些意见」一段，勾选经 submitForm 的
 * `receipt` 带回；没勾不带第三个参数；非人工阶段（按参数开工）与没有字段 / 没有候选时整段不画。
 */
import type { ProjectCtx, StageRunSummary } from "@kanyun-ai-infra/band-plugin-sdk";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ParamsForm } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
});

const humanReceipt = {
  title: "这次处理了哪些意见",
  candidates: [
    { threadId: "t1", mark: 1, excerpt: "按钮挤在一起" },
    { threadId: "t2", mark: 2, excerpt: "颜色不对" },
  ],
};

const base: StageRunSummary = {
  stage: "scope",
  name: "范围",
  kind: "human",
  concept: "produce",
  status: "approved",
  paramsSchema: { type: "object", properties: { build: { type: "string", title: "构建号" } } },
};

async function mount(over: Partial<StageRunSummary>) {
  const submitForm = vi.fn(async () => ({}));
  const start = vi.fn(async () => {});
  const ctx = {
    project: { id: "p1", agent: "rondo" },
    member: { can: () => true, roles: [] },
    events: { subscribe: () => () => {} },
    stages: { list: async () => [{ ...base, ...over }], start, submitForm },
    report: () => {},
  } as unknown as ProjectCtx;
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  root = createRoot(el);
  await act(async () => {
    root?.render(<ParamsForm ctx={ctx} stage="scope" />);
  });
  const submit = () =>
    el.querySelector<HTMLButtonElement>(".band-params-form-actions button")?.click();
  return { el, submitForm, start, submit };
}

describe("填好交出里的回执段", () => {
  it("宿主没给字段 / 没有候选：不画", async () => {
    expect((await mount({})).el.querySelector(".band-receipt-section")).toBeNull();
    act(() => root?.unmount());
    const empty = await mount({ humanReceipt: { title: "x", candidates: [] } });
    expect(empty.el.querySelector(".band-receipt-section")).toBeNull();
  });

  it("不是人工阶段（按参数开工）：即使带了字段也不画", async () => {
    const m = await mount({ kind: "agent", concept: undefined, humanReceipt });
    expect(m.el.querySelector(".band-receipt-section")).toBeNull();
  });

  it("有候选：画折叠段；没勾提交不带第三个参数", async () => {
    const m = await mount({ humanReceipt });
    expect(m.el.querySelector(".band-receipt-section summary")?.textContent).toContain(
      "这次处理了哪些意见",
    );
    await act(async () => m.submit());
    expect(m.submitForm).toHaveBeenCalledWith("scope", {});
  });

  it("勾了的随版本经 receipt 带回，交完清掉勾选", async () => {
    const m = await mount({ humanReceipt });
    const boxes = m.el.querySelectorAll<HTMLInputElement>(
      ".band-receipt-section input[type=checkbox]",
    );
    await act(async () => boxes[1]?.click());
    await act(async () => m.submit());
    expect(m.submitForm).toHaveBeenCalledWith(
      "scope",
      {},
      { receipt: [{ threadId: "t2", outcome: "changed" }] },
    );
    expect(
      m.el.querySelectorAll<HTMLInputElement>(".band-receipt-section input:checked"),
    ).toHaveLength(0);
  });
});
