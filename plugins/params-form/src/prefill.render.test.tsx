// @vitest-environment jsdom
/**
 * 改了再交：人工产出阶段已有版本时，表单预填上一版交的 `form.json`；读不到（旧宿主没有读口、版本里没有、不是
 * JSON 对象）照旧用阶段参数与 default；没动过的表单跟着新版本更新，动过的不冲掉、给提示。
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

const base: StageRunSummary = {
  stage: "scope",
  name: "范围",
  kind: "human",
  concept: "produce",
  status: "approved",
  versionId: "v1",
  paramsSchema: {
    type: "object",
    properties: { build: { type: "string", title: "构建号", default: "d" } },
  },
};

const enc = (v: unknown) => new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v));

async function mount(
  readFile: ((path: string, o?: { versionId?: string }) => Promise<Uint8Array>) | undefined,
  over: Partial<StageRunSummary> = {},
  handlers: (() => void)[] = [],
) {
  const submitForm = vi.fn(async () => ({}));
  const ctx = {
    project: { id: "p1", agent: "rondo" },
    member: { can: () => true, roles: [] },
    events: {
      subscribe: (_p: string, fn: () => void) => {
        handlers.push(fn);
        return () => {};
      },
    },
    stages: { list: async () => [{ ...base, ...over }], start: async () => {}, submitForm },
    ...(readFile ? { version: { readFile } } : {}),
    report: () => {},
  } as unknown as ProjectCtx;
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  root = createRoot(el);
  await act(async () => {
    root?.render(<ParamsForm ctx={ctx} stage="scope" />);
  });
  const field = () => el.querySelector<HTMLTextAreaElement>("textarea")?.value;
  return { el, submitForm, field };
}

describe("按表单交版本时预填上一版", () => {
  it("读阶段最新版本里的 form.json 预填，覆盖 default", async () => {
    const readFile = vi.fn(async () => enc({ build: "b-42" }));
    const m = await mount(readFile);
    expect(readFile).toHaveBeenCalledWith("form.json", { versionId: "v1" });
    expect(m.field()).toBe("b-42");
    // 预填的值随提交带回
    await act(async () =>
      m.el.querySelector<HTMLButtonElement>(".band-params-form-actions button")?.click(),
    );
    expect(m.submitForm).toHaveBeenCalledWith("scope", { build: "b-42" });
  });

  it("读不到 / 不是对象 / 宿主没有读口：退回 default，不挡提交", async () => {
    expect((await mount(async () => Promise.reject(new Error("no file")))).field()).toBe("d");
    act(() => root?.unmount());
    expect((await mount(async () => enc("[1]"))).field()).toBe("d");
    act(() => root?.unmount());
    expect((await mount(undefined)).field()).toBe("d");
  });

  it("预填晚到：没动过的表单用上；已经输入的不被冲掉，也不弹「有了新版本」横幅", async () => {
    let release: (v: Uint8Array) => void = () => {};
    const gate = new Promise<Uint8Array>((r) => {
      release = r;
    });
    const m = await mount(() => gate);
    const ta = m.el.querySelector<HTMLTextAreaElement>("textarea");
    expect(ta?.value).toBe("d");
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      set?.call(ta, "b-mine");
      ta?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => release(enc({ build: "b-42" })));
    expect(m.field()).toBe("b-mine");
    expect(m.el.querySelector(".band-params-form-moved")).toBeNull();
  });

  it("预填晚到、没输入过：直接换成预填值，无横幅", async () => {
    let release: (v: Uint8Array) => void = () => {};
    const gate = new Promise<Uint8Array>((r) => {
      release = r;
    });
    const m = await mount(() => gate);
    await act(async () => release(enc({ build: "b-42" })));
    expect(m.field()).toBe("b-42");
    expect(m.el.querySelector(".band-params-form-moved")).toBeNull();
  });

  it("已经显示着预填：之后一次重读失败，值不退回旧参数（无声回退会把更旧的值交出去）", async () => {
    let fail = false;
    const handlers: (() => void)[] = [];
    const readFile = vi.fn(async () => {
      if (fail) throw new Error("boom");
      return enc({ build: "b-42" });
    });
    const m = await mount(readFile, {}, handlers);
    expect(m.field()).toBe("b-42");
    fail = true;
    await act(async () => {
      for (const h of handlers) h();
    });
    expect(readFile.mock.calls.length).toBeGreaterThan(1);
    expect(m.field()).toBe("b-42");
  });

  it("勾了「我已知晓」之后预填才到：勾选不被清掉", async () => {
    let release: (v: Uint8Array) => void = () => {};
    const gate = new Promise<Uint8Array>((r) => {
      release = r;
    });
    const m = await mount(() => gate, {
      paramsSchema: {
        type: "object",
        properties: {
          build: { type: "string", title: "构建号", default: "d" },
          risky: { type: "boolean", title: "危险项", default: true, confirm: "会覆盖线上" },
        },
      },
    });
    const box = () => m.el.querySelector<HTMLInputElement>(".band-params-form-confirm input");
    await act(async () => box()?.click());
    expect(box()?.checked).toBe(true);
    await act(async () => release(enc({ build: "b-42" })));
    // 勾选按字段算用户输入：勾过的「危险项」不动（不清勾），没碰过的「构建号」换上预填
    expect(box()?.checked).toBe(true);
    expect(m.field()).toBe("b-42");
  });

  it("草稿已落进作用域状态（勾了又取消勾）、仍是原样时预填才到：换上预填值", async () => {
    let release: (v: Uint8Array) => void = () => {};
    const gate = new Promise<Uint8Array>((r) => {
      release = r;
    });
    const m = await mount(() => gate, {
      paramsSchema: {
        type: "object",
        properties: {
          build: { type: "string", title: "构建号", default: "d" },
          risky: { type: "boolean", title: "危险项", default: true, confirm: "会覆盖线上" },
        },
      },
    });
    const box = () => m.el.querySelector<HTMLInputElement>(".band-params-form-confirm input");
    await act(async () => box()?.click());
    await act(async () => box()?.click());
    expect(box()?.checked).toBe(false);
    await act(async () => release(enc({ build: "b-42" })));
    expect(m.field()).toBe("b-42");
  });

  it("自己交了一版后新版本的表单读不到：值停在刚交的，不退回阶段旧参数，再交的也是它", async () => {
    const handlers: (() => void)[] = [];
    const over: Partial<StageRunSummary> = { params: { build: "b-OLD" } };
    const readFile = vi.fn(async (_p: string, o?: { versionId?: string }) => {
      if (o?.versionId === "v2") throw new Error("boom");
      return enc({ build: "b-42" });
    });
    const m = await mount(readFile, over, handlers);
    expect(m.field()).toBe("b-42");
    const ta = m.el.querySelector<HTMLTextAreaElement>("textarea");
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      set?.call(ta, "b-50");
      ta?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const button = () => m.el.querySelector<HTMLButtonElement>(".band-params-form-actions button");
    await act(async () => button()?.click());
    expect(m.submitForm).toHaveBeenLastCalledWith("scope", { build: "b-50" });
    over.versionId = "v2";
    await act(async () => {
      for (const h of handlers) h();
    });
    expect(readFile).toHaveBeenCalledWith("form.json", { versionId: "v2" });
    expect(m.field()).toBe("b-50");
    expect(m.el.querySelector(".band-params-form-moved")).toBeNull();
    await act(async () => button()?.click());
    expect(m.submitForm).toHaveBeenLastCalledWith("scope", { build: "b-50" });
  });

  it("提交在途时补写的字段：落版后还在，不被新版本的预填冲掉，再交带的是它", async () => {
    const handlers: (() => void)[] = [];
    const over: Partial<StageRunSummary> = {
      paramsSchema: {
        type: "object",
        properties: {
          build: { type: "string", title: "构建号", default: "d" },
          notes: { type: "string", title: "说明" },
        },
      },
    };
    let release: (v: unknown) => void = () => {};
    const submitForm = vi.fn(
      () =>
        new Promise<Record<string, never>>((r) => {
          release = () => r({});
        }),
    );
    const readFile = vi.fn(async (_p: string, o?: { versionId?: string }) =>
      enc(o?.versionId === "v2" ? { build: "b-99", notes: "p2" } : { build: "b-42", notes: "n" }),
    );
    const ctx = {
      project: { id: "p1", agent: "rondo" },
      member: { can: () => true, roles: [] },
      events: {
        subscribe: (_p: string, fn: () => void) => {
          handlers.push(fn);
          return () => {};
        },
      },
      stages: { list: async () => [{ ...base, ...over }], start: async () => {}, submitForm },
      version: { readFile },
      report: () => {},
    } as unknown as ProjectCtx;
    const el = document.createElement("div");
    host = el;
    document.body.append(el);
    root = createRoot(el);
    await act(async () => {
      root?.render(<ParamsForm ctx={ctx} stage="scope" />);
    });
    const areas = () => [...el.querySelectorAll<HTMLTextAreaElement>("textarea")];
    const type = async (i: number, v: string) => {
      const ta = areas()[i];
      await act(async () => {
        const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
        set?.call(ta, v);
        ta?.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    expect(areas().map((a) => a.value)).toEqual(["b-42", "n"]);
    // 点提交，请求挂在半空
    await act(async () => {
      el.querySelector<HTMLButtonElement>(".band-params-form-actions button")?.click();
    });
    expect(submitForm).toHaveBeenLastCalledWith("scope", { build: "b-42", notes: "n" });
    await type(1, "是我在等提交时补写的说明");
    // 落版 + 阶段出了新版本（新版本的表单读得到）
    over.versionId = "v2";
    await act(async () => {
      release({});
      for (const h of handlers) h();
    });
    expect(areas().map((a) => a.value)).toEqual(["b-99", "是我在等提交时补写的说明"]);
    await act(async () =>
      el.querySelector<HTMLButtonElement>(".band-params-form-actions button")?.click(),
    );
    expect(submitForm).toHaveBeenLastCalledWith("scope", {
      build: "b-99",
      notes: "是我在等提交时补写的说明",
    });
  });

  describe("阶段出了新版本且新版本的表单读到了", () => {
    async function withV2() {
      const handlers: (() => void)[] = [];
      const over: Partial<StageRunSummary> = {};
      const readFile = vi.fn(async (_p: string, o?: { versionId?: string }) =>
        enc({ build: o?.versionId === "v2" ? "b-99" : "b-42" }),
      );
      const m = await mount(readFile, over, handlers);
      const bump = async () => {
        over.versionId = "v2";
        await act(async () => {
          for (const h of handlers) h();
        });
      };
      return { m, bump };
    }

    it("没动过的表单：跟上新版本的表单，无横幅", async () => {
      const { m, bump } = await withV2();
      expect(m.field()).toBe("b-42");
      await bump();
      expect(m.field()).toBe("b-99");
      expect(m.el.querySelector(".band-params-form-moved")).toBeNull();
    });

    it("已经输入的表单：不冲掉、弹横幅；点「用最新版本」换成新版本的表单", async () => {
      const { m, bump } = await withV2();
      const ta = m.el.querySelector<HTMLTextAreaElement>("textarea");
      await act(async () => {
        const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
        set?.call(ta, "b-mine");
        ta?.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await bump();
      expect(m.field()).toBe("b-mine");
      expect(m.el.querySelector(".band-params-form-moved-text")?.textContent).toContain("新版本");
      await act(async () =>
        m.el.querySelector<HTMLButtonElement>(".band-params-form-moved button")?.click(),
      );
      expect(m.field()).toBe("b-99");
      expect(m.el.querySelector(".band-params-form-moved")).toBeNull();
    });
  });

  it("阶段还没有版本：不读", async () => {
    const readFile = vi.fn(async () => enc({ build: "x" }));
    const m = await mount(readFile, { versionId: undefined });
    expect(readFile).not.toHaveBeenCalled();
    expect(m.field()).toBe("d");
  });

  it("不是人交这一版的阶段（agent 阶段按参数开工）：不预填", async () => {
    const readFile = vi.fn(async () => enc({ build: "x" }));
    const m = await mount(readFile, { kind: "agent", concept: undefined });
    expect(readFile).not.toHaveBeenCalled();
    expect(m.field()).toBe("d");
  });
});
