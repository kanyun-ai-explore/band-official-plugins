// @vitest-environment jsdom
/**
 * C69 的三段文字：「第一次没交成，正在自动重试」（自动工作连败中）、「比平时久（通常约 X）」（已用时间超过同阶段历史
 * 中位数的 2 倍）、停派后上一回合那行的「已连续失败 N 次，自动重试已停」。
 */

import type { TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeLockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TurnBar } from "./index";

afterEach(cleanup);

const current: NonNullable<TurnState["current"]> = {
  changeRequestId: "cr-4",
  number: 3,
  agent: "rondo",
  threadIds: ["t4"],
  summary: "首次产出",
  steps: [],
  step: 0,
  log: [],
  // 1993-01-01：让 useElapsed 数出来的「已用」稳定在小时级，不受跑测试的时刻影响
  startedAt: "1993-01-01T00:00:00Z",
};

function barWith(state: TurnState) {
  const ctx = fakeLockedProjectCtx({
    events: { subscribe: () => () => {} },
    stages: { list: async () => [] },
    turns: { state: async () => state },
    artifacts: { list: async () => [] },
    members: { list: async () => [] },
    selection: { get: () => null, subscribe: () => () => {} },
    version: { current: () => null, subscribe: () => () => {} },
    member: { can: () => true },
    project: { slug: "test-project", agent: "rondo" },
  });
  render(<TurnBar ctx={ctx} />);
}

describe("自动重试与「比平时久」", () => {
  it("第 2 次自动尝试起说前面没交成、正在自动重试；第 1 次不写", async () => {
    barWith({ current: { ...current, autoAttempt: 2 }, queue: [], releases: [], last: null });
    expect(await screen.findByText("第一次没交成，正在自动重试")).toBeTruthy();
    cleanup();
    barWith({ current: { ...current, autoAttempt: 3 }, queue: [], releases: [], last: null });
    expect(await screen.findByText("前 2 次没交成，正在自动重试")).toBeTruthy();
    cleanup();
    barWith({ current, queue: [], releases: [], last: null });
    await screen.findByText("Rondo · 回合 #3", { exact: false });
    expect(screen.queryByText(/正在自动重试/)).toBeNull();
  });

  it("已用超过中位数 2 倍才写「比平时久（通常…）」，X 按取整规则念", async () => {
    // 中位数 10 分钟（600000ms）：已用是小时级，超过 2 倍；不到 1 分钟的中位数念「通常不到 1 分钟」
    barWith({
      current: { ...current, usualMs: 600_000 },
      queue: [],
      releases: [],
      last: null,
    });
    expect(await screen.findByText("比平时久（通常约 10 分）")).toBeTruthy();
    cleanup();
    barWith({
      current: { ...current, usualMs: 30_000 },
      queue: [],
      releases: [],
      last: null,
    });
    expect(await screen.findByText("比平时久（通常不到 1 分钟）")).toBeTruthy();
  });

  it("没有中位数（样本不够、旧宿主）或还没超过 2 倍：不写", async () => {
    barWith({ current, queue: [], releases: [], last: null });
    await screen.findByText("Rondo · 回合 #3", { exact: false });
    expect(screen.queryByText(/比平时久/)).toBeNull();
  });
});

describe("停派：上一回合那一行", () => {
  it("写「已连续失败 N 次，自动重试已停」，跟在失败原因后面", async () => {
    barWith({
      current: null,
      queue: [],
      releases: [],
      last: {
        number: 3,
        summary: "没有写回执",
        at: "2026-10-30T00:00:00Z",
        outcome: "failed",
        reason: "没有写回执",
        autoAttempts: 3,
        autoStalled: true,
      },
    });
    expect(await screen.findByText(/已连续失败 3 次，自动重试已停/)).toBeTruthy();
    expect(document.querySelector(".band-turn-bar-last .band-turn-bar-stall")).toBeTruthy();
  });

  it("没停派（还在自动重排的窗口）只写次数，不写「已停」", async () => {
    barWith({
      current: null,
      queue: [],
      releases: [],
      last: {
        number: 2,
        summary: "没有写回执",
        at: "2026-10-30T00:00:00Z",
        outcome: "failed",
        reason: "没有写回执",
        autoAttempts: 2,
      },
    });
    await screen.findByText(/没有写回执/);
    expect(screen.queryByText(/自动重试已停/)).toBeNull();
  });
});

describe("「比平时久」的阈值（恰好等于中位数 2 倍不显示，超过了才显示）", () => {
  const BASE = Date.parse("2026-10-30T00:00:00Z");
  /** startedAt 钉死（两次渲染同一时刻开始），只有时钟走；中位数 10 分钟。 */
  const STARTED_AT = new Date(BASE - 2 * 600_000).toISOString();
  const state = (): TurnState => ({
    current: { ...current, startedAt: STARTED_AT, usualMs: 600_000 },
    queue: [],
    releases: [],
    last: null,
  });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BASE);
  });
  afterEach(() => vi.useRealTimers());

  it("恰好 2 倍（20 分）不显示——阈值是「超过」，不是「达到」", async () => {
    const { act } = await import("react");
    barWith(state());
    // 不拨表：订阅时对的那次表就是 BASE，elapsed 恰好 1_200_000；拨 1 秒就变成「超过」了
    await act(async () => {});
    expect(screen.queryByText(/比平时久/)).toBeNull();
  });

  it("比 2 倍多 1 秒就显示（同一 startedAt，只把时钟拨过 1 秒）", async () => {
    const { act } = await import("react");
    barWith(state());
    vi.setSystemTime(BASE + 1000);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByText("比平时久（通常约 10 分）")).toBeTruthy();
  });
});
