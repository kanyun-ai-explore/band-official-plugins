// @vitest-environment jsdom
/**
 * 在跑回合那一行的摘要（#393 走查：回合栏里孤立的「#4」）：还没说在做什么时写宿主给的摘要，那是一句话
 * （「处理意见 #4」）；说了在做什么就不写摘要。哪种情形下栏里都没有只剩「#N」的一段。正在停下时不写上一句话，
 * 动作留着，和状态消息一致。
 */

import type { TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeLockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TurnBar } from "./index";

afterEach(cleanup);

const current: NonNullable<TurnState["current"]> = {
  changeRequestId: "cr-4",
  number: 3,
  agent: "rondo",
  threadIds: ["t4"],
  summary: "处理意见 #4",
  steps: [],
  step: 0,
  log: [],
  startedAt: "2026-10-28T00:00:00Z",
};

function bar(turn: NonNullable<TurnState["current"]>) {
  const state = { current: turn, queue: [], releases: [], last: null } as unknown as TurnState;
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

/** 栏里有没有一段文字只剩「#N」。 */
const bareMark = () =>
  [...document.querySelectorAll(".band-turn-bar *")].some(
    (el) => el.children.length === 0 && /^\s*#\d+\s*$/.test(el.textContent ?? ""),
  );

describe("在跑回合那一行的摘要", () => {
  it("还没说在做什么：写摘要那句话，没有孤立的「#N」", async () => {
    bar(current);
    expect(await screen.findByText("处理意见 #4")).toBeTruthy();
    expect(bareMark()).toBe(false);
  });

  it("说了在做什么：不写摘要", async () => {
    bar({ ...current, activity: { note: "Rondo 已接手，正在看要求", at: "2026-10-28T00:00:01Z" } });
    expect(await screen.findByText("Rondo · 回合 #3", { exact: false })).toBeTruthy();
    expect(screen.queryByText("处理意见 #4")).toBeNull();
    expect(bareMark()).toBe(false);
  });

  it("正在停下：不写上一句话，动作留着，写谁点了停止", async () => {
    bar({
      ...current,
      activity: { note: "标题字号调大一号", action: "在改 index.html", at: "2026-10-28T00:00:01Z" },
      stopping: { by: "li" },
    });
    expect(await screen.findByText("li 点了停止，正在停下…")).toBeTruthy();
    expect(screen.getByText("在改 index.html")).toBeTruthy();
    expect(screen.queryByText("标题字号调大一号", { exact: false })).toBeNull();
  });
});
