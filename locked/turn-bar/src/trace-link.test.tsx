// @vitest-environment jsdom
/**
 * 排障链接（可观测 O6）：宿主给了 `traceUrl` 才画，在跑的回合和上一回合两处都按它；只有 `traceId`（部署没配
 * 可观测平台地址）、旧宿主什么都不给时都不画，插件不自己拼地址。
 */

import type { TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeLockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TurnBar } from "./index";

afterEach(cleanup);

const TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";
const URL_ = `https://observability.example/#/trace-explorer?traceExplorerQuery=trace_id%20%3D%20${TRACE}`;

const current: NonNullable<TurnState["current"]> = {
  changeRequestId: "cr-4",
  number: 3,
  agent: "rondo",
  threadIds: ["t4"],
  summary: "首次产出",
  steps: [],
  step: 0,
  log: [],
};
const last: NonNullable<TurnState["last"]> = {
  number: 2,
  summary: "交了 作品 第 1 版",
  at: "2026-10-25T00:00:00Z",
  outcome: "delivered",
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

describe("排障链接", () => {
  it("在跑的回合带了 traceUrl：给「排障链接」，新窗口打开、不带来源", async () => {
    barWith({
      current: { ...current, traceId: TRACE, traceUrl: URL_ },
      last: null,
      queue: [],
    });
    const a = (await screen.findByRole("link", { name: "排障链接" })) as HTMLAnchorElement;
    expect(a.getAttribute("href")).toBe(URL_);
    expect(a.target).toBe("_blank");
    expect(a.rel).toBe("noopener noreferrer");
  });

  it("上一回合带了 traceUrl：收起的那一行也给；宽屏在行里，窄屏收进「⋯」（走查 R4 P1-10）", async () => {
    barWith({ current: null, last: { ...last, traceId: TRACE, traceUrl: URL_ }, queue: [] });
    const links = await screen.findAllByRole("link", { name: "排障链接", hidden: true });
    expect(links.map((a) => a.getAttribute("href"))).toEqual([URL_, URL_]);
    // 行里那一处只在宽屏画（`.band-turn-bar-wide` 在窄屏 display: none），另一处在窄屏的「⋯」里
    expect(links[0]?.classList.contains("band-turn-bar-wide")).toBe(true);
    expect(links[1]?.closest("details.band-turn-bar-model-mobile")).not.toBeNull();
  });

  it("只有 traceId（部署没配平台地址）、旧宿主什么都不给：不画链接", async () => {
    barWith({ current: { ...current, traceId: TRACE }, last: null, queue: [] });
    await screen.findByText("Rondo · 回合 #3", { exact: false });
    expect(screen.queryByText("排障链接")).toBeNull();
    cleanup();
    barWith({ current: null, last: { ...last, traceId: TRACE }, queue: [] });
    await screen.findByText("回合 #2 已交付");
    expect(screen.queryByText("排障链接")).toBeNull();
    cleanup();
    barWith({ current, last: null, queue: [] });
    await screen.findByText("Rondo · 回合 #3", { exact: false });
    expect(screen.queryByText("排障链接")).toBeNull();
  });
});
