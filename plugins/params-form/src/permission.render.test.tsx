// @vitest-environment jsdom
/**
 * 参数表单的提交是流程入口：没有 submit-change 置灰，title 写原因，点不出去；有权限照常提交。
 */

import type { ProjectCtx, StageRunSummary } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ParamsForm } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
});

const stage: StageRunSummary = {
  stage: "deploy",
  name: "发布",
  kind: "external",
  status: "ready",
  paramsSchema: { type: "object", properties: { target: { type: "string", title: "目标" } } },
};

async function mount(can: boolean, over: Partial<StageRunSummary> = {}) {
  const start = vi.fn(async () => {});
  const ctx = fakeProjectCtx({
    project: { id: "p1", agent: "rondo" },
    member: { can: (a: string) => (a === "submit-change" ? can : true) },
    events: { subscribe: () => () => {} },
    stages: { list: async () => [{ ...stage, ...over }], start },
    report: () => {},
  });
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  root = createRoot(el);
  await act(async () => {
    root?.render(<ParamsForm ctx={ctx} stage="deploy" />);
  });
  const button = el.querySelector<HTMLButtonElement>(".band-params-form-actions button");
  return { el, button, start };
}

describe("参数表单按 submit-change 置灰", () => {
  it("没权限：开始置灰、title 写原因，点了不提交", async () => {
    const { button, start } = await mount(false);
    if (!button) throw new Error("没有提交按钮");
    expect(button.textContent).toBe("开始");
    expect(button.disabled).toBe(true);
    expect(button.title).toBe("没有提交修改的权限");
    await act(async () => button.click());
    expect(start).not.toHaveBeenCalled();
  });

  it("有权限：可点，提交走 ctx.stages.start", async () => {
    const { button, start } = await mount(true);
    if (!button) throw new Error("没有提交按钮");
    expect(button.disabled).toBe(false);
    expect(button.title).toBe("");
    await act(async () => button.click());
    expect(start).toHaveBeenCalledWith("deploy", {});
  });
});

describe("人工阶段不画开始", () => {
  it("human：只显示参数，没有开始按钮", async () => {
    const { el, button } = await mount(true, {
      kind: "human",
      paramsSchema: {
        type: "object",
        required: ["target"],
        properties: { target: { type: "string", title: "目标" } },
      },
    });
    expect(button).toBeNull();
    expect(el.querySelector(".band-params-form-actions")).toBeNull();
    expect(el.textContent).toContain("目标");
    expect(el.querySelector(".band-params-form-required")).toBeNull();
    expect(el.querySelector<HTMLTextAreaElement>("textarea")?.disabled).toBe(true);
  });

  it("human 且宿主支持按表单交版本（submit-form）：画「填好交出」，提交走 ctx.stages.submitForm，字段可编辑", async () => {
    const submitForm = vi.fn(async () => ({}));
    const el = document.createElement("div");
    document.body.append(el);
    const createdRoot = createRoot(el);
    const ctx = {
      project: { id: "p1", agent: "rondo" },
      member: { can: () => true, roles: [] },
      events: { subscribe: () => () => {} },
      stages: {
        list: async () => [
          {
            ...stage,
            kind: "human",
            concept: "produce",
            status: "ready",
            paramsSchema: {
              type: "object",
              required: ["target"],
              properties: { target: { type: "string", title: "目标" } },
            },
          },
        ],
        start: vi.fn(),
        submitForm,
      },
      report: () => {},
    } as unknown as ProjectCtx;
    await act(async () => {
      createdRoot.render(<ParamsForm ctx={ctx} stage="deploy" />);
    });
    try {
      const button = el.querySelector<HTMLButtonElement>(".band-params-form-actions button");
      expect(button, "human 阶段要有按表单交出的按钮").not.toBeNull();
      expect(button?.textContent).toBe("填好交出");
      expect(button?.disabled).toBe(true); // 必填 target 还没填
      expect(el.querySelector<HTMLTextAreaElement>("textarea")?.disabled).toBe(false);
      const input = el.querySelector<HTMLTextAreaElement>("textarea");
      if (!input) throw new Error("没有输入框");
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      await act(async () => {
        set?.call(input, "https://app.test");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(button?.disabled).toBe(false);
      await act(async () => button?.click());
      expect(submitForm).toHaveBeenCalledWith("deploy", { target: "https://app.test" });
      expect((ctx.stages as unknown as { start: unknown }).start).not.toHaveBeenCalled();
    } finally {
      await act(async () => createdRoot.unmount());
      el.remove();
    }
  });

  it("①：写了 submitBy 时权限与 stages「交新版本」同一条——不在名单里的人（即使有 submit-change）置灰；在名单里但没有 submit-change 的人能交", async () => {
    const submitForm = vi.fn(async () => ({}));
    const make = (roles: string[], canSubmitChange: boolean) => {
      const el = document.createElement("div");
      document.body.append(el);
      const r = createRoot(el);
      const ctx = {
        project: { id: "p1", agent: "rondo" },
        member: {
          can: (a: string) => (a === "submit-change" ? canSubmitChange : true),
          roles,
        },
        events: { subscribe: () => () => {} },
        stages: {
          list: async () => [
            {
              ...stage,
              kind: "human",
              concept: "produce",
              status: "ready",
              submitBy: ["developer"],
              paramsSchema: {
                type: "object",
                required: ["target"],
                properties: { target: { type: "string", title: "目标" } },
              },
            },
          ],
          start: vi.fn(),
          submitForm,
        },
        report: () => {},
      } as unknown as ProjectCtx;
      return { r, el, ctx };
    };
    const type = async (el: HTMLElement, value: string) => {
      const input = el.querySelector<HTMLTextAreaElement>("textarea");
      if (!input) throw new Error("没有输入框");
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      await act(async () => {
        set?.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    // A：在 submitBy、没有 submit-change —— 服务端 mustSubmit 只认 submitBy，这里必须可交（该交的人交不了是 B1 的正例）
    const a = make(["developer"], false);
    await act(async () => a.r.render(<ParamsForm ctx={a.ctx} stage="deploy" />));
    try {
      const button = a.el.querySelector<HTMLButtonElement>(".band-params-form-actions button");
      expect(button, "A：human+produce 要有按钮").not.toBeNull();
      await type(a.el, "https://app.test");
      expect(button?.disabled, "A：submitBy 里的人可交").toBe(false);
      await act(async () => button?.click());
      expect(submitForm).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => a.r.unmount());
      a.el.remove();
    }
    // B：不在 submitBy、有 submit-change —— 置灰，title 写名单（服务端必拒，不让人点进去）
    const b = make(["author"], true);
    await act(async () => b.r.render(<ParamsForm ctx={b.ctx} stage="deploy" />));
    try {
      const button = b.el.querySelector<HTMLButtonElement>(".band-params-form-actions button");
      expect(button?.disabled, "B：不在 submitBy 的人置灰").toBe(true);
      expect(button?.title).toBe("这一步只有 developer 能交");
      await act(async () => button?.click());
      expect(submitForm).toHaveBeenCalledTimes(1); // 仍是 A 的那一次
    } finally {
      await act(async () => b.r.unmount());
      b.el.remove();
    }
  });

  it("②：检查类人工阶段（concept: check，如 type: review）不给提交按钮，宿主没给 concept 也不给", async () => {
    const submitForm = vi.fn(async () => ({}));
    for (const concept of ["check", undefined] as const) {
      const el = document.createElement("div");
      document.body.append(el);
      const r = createRoot(el);
      const ctx = {
        project: { id: "p1", agent: "rondo" },
        member: { can: () => true, roles: [] },
        events: { subscribe: () => () => {} },
        stages: {
          list: async () => [
            {
              ...stage,
              kind: "human",
              ...(concept ? { concept } : {}),
              status: "ready",
              paramsSchema: { type: "object", properties: { target: { type: "string" } } },
            },
          ],
          start: vi.fn(),
          submitForm,
        },
        report: () => {},
      } as unknown as ProjectCtx;
      try {
        await act(async () => r.render(<ParamsForm ctx={ctx} stage="deploy" />));
        expect(
          el.querySelector(".band-params-form-actions"),
          `concept=${String(concept)}：不给提交`,
        ).toBeNull();
        expect(el.querySelector<HTMLTextAreaElement>("textarea")?.disabled).toBe(true);
      } finally {
        await act(async () => r.unmount());
        el.remove();
      }
    }
    expect(submitForm).not.toHaveBeenCalled();
  });

  it("agent：照常有开始", async () => {
    const { el, button } = await mount(true, {
      kind: "agent",
      paramsSchema: {
        type: "object",
        required: ["target"],
        properties: { target: { type: "string", title: "目标" } },
      },
    });
    expect(button?.textContent).toBe("开始");
    expect(el.querySelector(".band-params-form-required")).not.toBeNull();
    expect(el.querySelector<HTMLTextAreaElement>("textarea")?.disabled).toBe(false);
  });
});

describe("回车键位（走查 walk-1330 B-07）", () => {
  const enter = async (el: Element, mods: KeyboardEventInit = {}) => {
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
  };

  it("多行框里回车换行、不提交；⌘ Enter 提交；按钮旁写快捷键", async () => {
    const { el, start } = await mount(true);
    const input = el.querySelector<HTMLTextAreaElement>("textarea");
    if (!input) throw new Error("没有输入框");
    expect(await enter(input)).toBe(false);
    expect(start).not.toHaveBeenCalled();
    await enter(input, { metaKey: true });
    expect(start).toHaveBeenCalledWith("deploy", {});
    expect(el.querySelector(".band-params-form-actions")?.textContent).toMatch(/(⌘|Ctrl) Enter/);
  });

  it("没权限：⌘ Enter 也不提交，不写快捷键", async () => {
    const { el, start } = await mount(false);
    const input = el.querySelector<HTMLTextAreaElement>("textarea");
    if (!input) throw new Error("没有输入框");
    await enter(input, { ctrlKey: true });
    expect(start).not.toHaveBeenCalled();
    expect(el.querySelector(".band-params-form-actions")?.textContent).not.toMatch(/Enter/);
  });
});

describe("单选的 default 不在选项里", () => {
  it("当没选：开始灰着、描述指向「还差…没填」，点了不提交；选一个有效项才能交", async () => {
    const { el, button, start } = await mount(true, {
      paramsSchema: {
        type: "object",
        required: ["docType"],
        properties: {
          docType: {
            type: "string",
            title: "文档类型",
            enum: ["report", "notice"],
            default: "memo",
          },
        },
      },
    });
    if (!button) throw new Error("没有提交按钮");
    const radios = [...el.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.some((r) => r.checked)).toBe(false);
    expect(button.disabled).toBe(true);
    const describedBy = button.getAttribute("aria-describedby");
    expect(describedBy && document.getElementById(describedBy)?.textContent).toBe(
      "还差文档类型没填",
    );
    await act(async () => button.click());
    expect(start).not.toHaveBeenCalled();
    // 第二个选项是 notice（选项按 enum 的次序画）
    await act(async () => radios[1]?.click());
    expect(button.disabled).toBe(false);
    await act(async () => button.click());
    expect(start).toHaveBeenCalledWith("deploy", { docType: "notice" });
  });
});
