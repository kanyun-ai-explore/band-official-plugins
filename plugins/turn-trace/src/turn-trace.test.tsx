// @vitest-environment jsdom
/**
 * turn-trace 插件的接线：花费归属那一行、空态、读失败与权限文案。轨迹本体（头部、步骤、流水、门禁、
 * 重试指引）由 `@kanyun-ai-infra/band-plugin-react` 的 `AgentTrace` 画，行为测试在那个包里；这里只测插件自己
 * 画的部分与数据接对了头（`ctx.turns.state()` 与 `ctx.stages.list()`）。停止与重试不在这里（锁定插件 turn-bar 的按钮）。
 */

import type { ProjectCtx, StageRunSummary, TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { TurnTrace } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
});

const at = "2026-11-09T10:00:00.000Z";
/** 轨迹本体的类名前缀（在 band-plugin-react 的 AgentTrace 里）：接线测试用它认「轨迹画出来了」。 */
const TRACE = "band-plugin-react-trace";

function eventBus() {
  const subs: { pattern: string; fn: () => void }[] = [];
  return {
    subscribe: (pattern: string, fn: () => void) => {
      const sub = { pattern, fn };
      subs.push(sub);
      return () => subs.splice(subs.indexOf(sub), 1);
    },
  };
}

const stages: StageRunSummary[] = [
  { stage: "draft", name: "草稿", status: "approved", kind: "agent" },
  { stage: "review", name: "评审", status: "in_review", kind: "agent", gated: true },
];

function ctxWith(
  turn: TurnState,
  list: StageRunSummary[] = stages,
  project: { canReadThreads?: boolean; access?: "member" | "viewer" } = {},
): ProjectCtx {
  return fakeProjectCtx({
    project: { id: "p1", slug: "p1", access: "member", canReadThreads: true, ...project },
    events: eventBus(),
    turns: { state: async () => turn },
    stages: { list: async () => list },
    members: { list: async () => [] },
  });
}

async function mount(ctx: ProjectCtx): Promise<HTMLElement> {
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  root = createRoot(el);
  await act(async () => {
    root?.render(<TurnTrace ctx={ctx} titled={false} />);
  });
  // 两处读取都是异步的：再放一拍，等状态落进 DOM
  await act(async () => {});
  return el;
}

const runningTurn: TurnState = {
  current: {
    changeRequestId: "cr-1",
    number: 9,
    agent: "rondo",
    threadIds: [],
    summary: "把开场改一版",
    steps: ["读意见", "改页面", "构建"],
    step: 1,
    log: ["在读 #1 · 意见", "在改 src/Hero.vue"],
    activity: { note: "首屏换成新文案", action: "在动手处理", at },
  },
  last: null,
  queue: [],
};

describe("回合轨迹", () => {
  it("花费归属取当前回合冻结的来源；当前没来源时不借用上一回合的主人", async () => {
    const el = await mount(
      ctxWith({
        ...runningTurn,
        current: runningTurn.current
          ? { ...runningTurn.current, modelSource: { kind: "personal", ownerDisplayName: "周航" } }
          : null,
      }),
    );
    expect(el.textContent).toContain("花费记在周航的个人额度");
  });
  it("Band 代开的 key：那一行写出这把 key 的来历，不只写花费记在谁名下", async () => {
    const el = await mount(
      ctxWith({
        ...runningTurn,
        current: runningTurn.current
          ? {
              ...runningTurn.current,
              modelSource: { kind: "personal", mine: true, provisioned: true },
            }
          : null,
      }),
    );
    expect(el.textContent).toContain("花费记在你的个人额度，用的是由 Band 为你开通的模型服务");
  });
  it("运行中：轨迹本体由 AgentTrace 画出来（数据接对了头），插件层不另画一份", async () => {
    const el = await mount(ctxWith(runningTurn));
    expect(el.querySelector(`.${TRACE}`)).not.toBeNull();
    expect(el.querySelector(`.${TRACE}-head`)?.textContent).toContain("回合 #9 · Rondo");
    expect(el.querySelectorAll(`.${TRACE}-step`)).toHaveLength(3);
  });

  it("没有 steps：长流水给「看全部 N 行」，点了展开", async () => {
    const log = Array.from({ length: 9 }, (_, i) => `第 ${i} 行`);
    const running = runningTurn.current;
    if (!running) throw new Error("夹具缺 current");
    const el = await mount(
      ctxWith({ ...runningTurn, current: { ...running, steps: [], step: 0, log } }),
    );
    expect(el.querySelectorAll(`.${TRACE}-step`)).toHaveLength(6);
    const more = el.querySelector<HTMLButtonElement>(`.${TRACE}-more`);
    expect(more?.textContent).toBe("看全部 9 行");
    await act(async () => more?.click());
    expect(el.querySelectorAll(`.${TRACE}-step`)).toHaveLength(9);
    expect(el.querySelector(`.${TRACE}-more`)?.textContent).toBe("只看最近几行");
  });

  it("失败可重试：轨迹写没做完与原因，指去回合栏重试，插件不自己放重试按钮", async () => {
    const el = await mount(
      ctxWith({
        current: null,
        last: {
          number: 7,
          summary: "字体缺失，没导出来",
          at,
          outcome: "failed",
          reason: "字体缺失，没导出来",
          retryStage: "draft",
        },
        queue: [],
      }),
    );
    const item = el.querySelector(`.${TRACE}-step`);
    expect(item?.getAttribute("data-state")).toBe("failed");
    expect(item?.textContent).toContain("回合 #7 没做完");
    expect(item?.textContent).toContain("字体缺失，没导出来");
    expect(el.querySelector(`.${TRACE}-banner`)?.textContent).toContain(
      "在回合栏点「重试」，重跑「草稿」这一步",
    );
    expect(el.querySelector("button")).toBeNull();
  });

  it("门禁等待：交付之后写等哪个阶段批，徽标写门禁", async () => {
    const el = await mount(
      ctxWith({
        current: null,
        last: { number: 8, summary: "交付 v8", at, outcome: "delivered" },
        queue: [],
      }),
    );
    const items = [...el.querySelectorAll(`.${TRACE}-step`)];
    expect(items.map((s) => s.getAttribute("data-state"))).toEqual(["done", "wait"]);
    expect(items[1]?.textContent).toContain("等「评审」批准");
    expect(items[1]?.textContent).toContain("门禁");
    // 夹具里「评审」是流程的最后一个阶段：批准即定稿
    expect(items[1]?.textContent).toContain("批准即定稿");
  });

  it("还没跑过回合：空态告诉下一步", async () => {
    const el = await mount(ctxWith({ current: null, last: null, queue: [] }, []));
    expect(el.querySelector(".band-turn-trace-empty")?.textContent).toContain("还没有回合");
  });

  it("旧宿主 access 与 canReadThreads 都没给：按契约缺省成成员（能看到空态，不是无权限）", async () => {
    const ctx = fakeProjectCtx({
      ...ctxWith({ current: null, last: null, queue: [] }, []),
      project: { id: "p1", slug: "p1" },
    });
    const el = await mount(ctx);
    expect(el.querySelector(".band-turn-trace-empty")?.textContent).toContain("还没有回合");
  });

  it("旧宿主没给 canReadThreads：按契约缺省跟 access 走（viewer 读不到）", async () => {
    const ctx = fakeProjectCtx({
      ...ctxWith({ current: null, last: null, queue: [] }, []),
      project: { id: "p1", slug: "p1", access: "viewer" },
    });
    const el = await mount(ctx);
    expect(el.querySelector(".band-turn-trace-empty")?.textContent).toContain("没有权限看回合记录");
  });

  it("读失败（传输错误）：照旧给「重试」——无权限的查看者拿到的是空回合，走不到这里", async () => {
    const ctx = fakeProjectCtx({
      ...ctxWith({ current: null, last: null, queue: [] }, []),
      project: { id: "p1", slug: "p1", access: "viewer", canReadThreads: false },
      turns: {
        state: async () => {
          throw new Error("网络断了");
        },
      },
    });
    const el = await mount(ctx);
    expect(el.textContent).toContain("网络断了");
    expect(el.textContent).toContain("重试");
  });

  it("凭分享链接进来（读不到回合记录）：说清找谁，不装成「还没有回合」", async () => {
    const el = await mount(
      ctxWith({ current: null, last: null, queue: [] }, [], {
        canReadThreads: false,
        access: "viewer",
      }),
    );
    expect(el.querySelector(".band-turn-trace-empty")?.textContent).toContain("没有权限看回合记录");
    expect(el.querySelector(".band-turn-trace-empty")?.textContent).toContain("把你加进项目");
  });
});
