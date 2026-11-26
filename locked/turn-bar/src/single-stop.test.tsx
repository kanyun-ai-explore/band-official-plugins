// @vitest-environment jsdom
/**
 * 一处说、一处停：页面上已经有带「停止」的状态消息（对话流、评论框）时，回合栏只留回合号、
 * 已用时和「查看过程」，不再重复写在做什么、步骤，也不再放第二个「停止」；没有状态消息的布局回合栏照旧自己带。
 */

import type { TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeLockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TURN_STATUS_ATTR } from "band-design";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TurnBar } from "./index";

const marker = (id = "cr-4") => {
  const el = document.createElement("div");
  el.setAttribute(TURN_STATUS_ATTR, id);
  document.body.append(el);
  return el;
};

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const current: NonNullable<TurnState["current"]> = {
  changeRequestId: "cr-4",
  number: 3,
  agent: "rondo",
  threadIds: ["t4"],
  summary: "处理意见 #4",
  steps: ["读稿", "改稿"],
  step: 1,
  log: ["先看一下首屏。", "在改 index.html"],
  startedAt: "2026-10-28T00:00:00Z",
  activity: { note: "标题字号调大一号", action: "在改 index.html", at: "2026-10-28T00:00:01Z" },
};

function bar(stopTurn: () => Promise<void> = async () => {}) {
  const state = { current, queue: [], releases: [], last: null } as unknown as TurnState;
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
    collab: { stopTurn },
  });
  return render(<TurnBar ctx={ctx} />);
}

describe("回合栏与状态消息只留一个「停止」", () => {
  it("没有状态消息：回合栏写在做什么、步骤，自己带「停止」，过程按钮不带条数", async () => {
    bar();
    expect(await screen.findByText("标题字号调大一号", { exact: false })).toBeTruthy();
    expect(screen.getByText("改稿")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "停止" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "查看过程" })).toBeTruthy();
    expect(screen.queryByText(/流水/)).toBeNull();
  });

  it("页面上有带「停止」的状态消息：回合栏只留回合号、用时与「查看过程」", async () => {
    marker();
    bar();
    expect(await screen.findByText("Rondo · 回合 #3", { exact: false })).toBeTruthy();
    expect(screen.queryByText("标题字号调大一号", { exact: false })).toBeNull();
    expect(screen.queryByText("改稿")).toBeNull();
    expect(screen.queryByRole("button", { name: "停止" })).toBeNull();
    expect(screen.getByRole("button", { name: "查看过程" })).toBeTruthy();
  });

  it("状态消息后来才出现 / 消失：回合栏跟着收起 / 放回「停止」", async () => {
    bar();
    expect(await screen.findByRole("button", { name: "停止" })).toBeTruthy();
    const m = marker();
    await waitFor(() => expect(screen.queryByRole("button", { name: "停止" })).toBeNull());
    m.remove();
    await waitFor(() => expect(screen.getByRole("button", { name: "停止" })).toBeTruthy());
  });

  // 进页面时回合栏先画出来，对话流的状态消息晚一拍才挂上：先点了回合栏的「停止」，确认行不能在手底下消失
  // （CI 上 status-stop / turn-stop 的「确定停下」点击超时）
  it("点开了回合栏的「停止」后状态消息才出现：确认行留着，答完才收起", async () => {
    const stopTurn = vi.fn(async () => {});
    bar(stopTurn);
    fireEvent.click(await screen.findByRole("button", { name: "停止" }));
    expect(await screen.findByRole("button", { name: "确定停下" })).toBeTruthy();
    marker();
    // MutationObserver 回调是微任务：等「在做什么」那句收起，说明回合栏已经看到状态消息
    await waitFor(() =>
      expect(screen.queryByText("标题字号调大一号", { exact: false })).toBeNull(),
    );
    fireEvent.click(await screen.findByRole("button", { name: "确定停下" }));
    await waitFor(() => expect(stopTurn).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("button", { name: "确定停下" })).toBeNull());
    expect(screen.queryByRole("button", { name: "停止" })).toBeNull();
  });

  it("点开后状态消息出现，再点「继续跑」：回合栏的「停止」收起，只留状态消息那一个", async () => {
    bar();
    fireEvent.click(await screen.findByRole("button", { name: "停止" }));
    marker();
    await waitFor(() =>
      expect(screen.queryByText("标题字号调大一号", { exact: false })).toBeNull(),
    );
    fireEvent.click(await screen.findByRole("button", { name: "继续跑" }));
    expect(screen.queryByRole("button", { name: "停止" })).toBeNull();
    expect(screen.queryByRole("button", { name: "确定停下" })).toBeNull();
  });

  it("状态消息属于别的回合：不算，回合栏自己带「停止」", async () => {
    marker("cr-other");
    bar();
    expect(await screen.findByRole("button", { name: "停止" })).toBeTruthy();
  });

  it("状态消息藏在 hidden / inert 的面板里（没激活的标签页）：不算，回合栏自己带「停止」", async () => {
    const panel = document.createElement("section");
    panel.setAttribute("inert", "");
    document.body.append(panel);
    const el = document.createElement("div");
    el.setAttribute(TURN_STATUS_ATTR, "cr-4");
    panel.append(el);
    bar();
    expect(await screen.findByRole("button", { name: "停止" })).toBeTruthy();
    panel.removeAttribute("inert");
    panel.setAttribute("hidden", "");
    // 面板显示出来：状态消息算数了，回合栏收起自己的「停止」
    panel.removeAttribute("hidden");
    await waitFor(() => expect(screen.queryByRole("button", { name: "停止" })).toBeNull());
  });
});
