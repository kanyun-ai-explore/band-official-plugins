// @vitest-environment jsdom
/**
 * 长回合（note 决定 3）：很久没有新进展时，回合栏把「比平时久」换成「已 N 分钟没有新进展」——一句话说的是
 * 「比平时慢」，另一句说的是「可能卡住了」，两句都留会把这一行挤成两句意思相近的提示，所以是替换不是叠加。
 */

import type { TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeLockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TurnBar } from "./index";

afterEach(cleanup);

const MIN = 60_000;
// 1993 年起：已用时间稳定在小时级，不受跑测试的时刻影响（同 c69-lines.test.tsx）
const startedAt = "1993-01-01T00:00:00Z";
const lastProgressAt = "1993-01-01T00:01:00Z";

const current: NonNullable<TurnState["current"]> = {
  changeRequestId: "cr-4",
  number: 3,
  agent: "rondo",
  threadIds: ["t4"],
  summary: "首次产出",
  steps: [],
  step: 0,
  log: [],
  startedAt,
};

function barWith(state: TurnState) {
  const ctx = fakeLockedProjectCtx({
    events: { subscribe: () => () => {} },
    stages: { list: async () => [] },
    turns: { state: async () => state },
    artifacts: { list: async () => [] },
    members: { list: async () => [] },
    member: { can: () => true },
    project: { slug: "test-project", agent: "rondo" },
    // 「上一版」读正看着的产物与版本（本用例没在看产物：都不给东西）
    selection: { get: () => null, subscribe: () => () => {} },
    version: { current: () => null, subscribe: () => () => {} },
  });
  render(<TurnBar ctx={ctx} />);
}

const stallState = (over: Partial<NonNullable<TurnState["current"]>> = {}) =>
  ({
    current: {
      ...current,
      stall: { lastProgressAt, stallMs: 10 * MIN, noProgressMs: 5 * MIN },
      ...over,
    },
    queue: [],
    releases: [],
    last: null,
  }) satisfies TurnState;

describe("回合栏的长回合提示", () => {
  it("很久没有新进展：说清多久、能做什么", async () => {
    barWith(stallState());
    expect(await screen.findByText(/已 \d+ 分钟没有新进展/)).toBeTruthy();
    expect(screen.getByText(/可以继续等，也可以停下/)).toBeTruthy();
  });

  it("同时满足「比平时久」时只留升级那一句（替换，不是两句都写）", async () => {
    barWith(stallState({ usualMs: 60_000 }));
    await screen.findByText(/没有新进展/);
    expect(screen.queryByText(/比平时久/)).toBeNull();
  });

  it("一直在动：只剩「比平时久」，不升级", async () => {
    barWith({
      current: {
        ...current,
        usualMs: 60_000,
        stall: {
          // 最后一条事件就在此刻：无进展是 0，不满足升级那条
          lastProgressAt: new Date().toISOString(),
          stallMs: 10 * MIN,
          noProgressMs: 5 * MIN,
        },
      },
      queue: [],
      releases: [],
      last: null,
    });
    await screen.findByText(/比平时久/);
    expect(screen.queryByText(/没有新进展/)).toBeNull();
  });

  it("旧宿主不给 stall：一行都不多", async () => {
    barWith({ current: { ...current, usualMs: 60_000 }, queue: [], releases: [], last: null });
    await screen.findByText(/比平时久/);
    expect(screen.queryByText(/没有新进展/)).toBeNull();
  });

  it("正在停下时不提示：那句话已经说明白了，按钮也换成「正在停下」", async () => {
    barWith(stallState({ stopping: { by: "u1" } }));
    await screen.findByText(/回合 #3/);
    expect(screen.queryByText(/没有新进展/)).toBeNull();
  });
});
