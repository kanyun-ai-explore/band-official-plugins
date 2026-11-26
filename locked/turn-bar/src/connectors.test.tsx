// @vitest-environment jsdom
/** 回合栏列出这一回合的会话绑了哪些 Band 连接器，名字带身份（连接器 note 2026-11-17 决定 6）。 */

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
  threadIds: [],
  summary: "处理意见 #4",
  steps: [],
  step: 0,
  log: [],
};
const last: NonNullable<TurnState["last"]> = {
  number: 2,
  summary: "交了 作品 第 2 版",
  at: "2026-10-28T00:00:00Z",
  outcome: "delivered",
};

function bar(state: Pick<TurnState, "current" | "last">) {
  const full = { queue: [], releases: [], ...state } as unknown as TurnState;
  const ctx = fakeLockedProjectCtx({
    events: { subscribe: () => () => {} },
    stages: { list: async () => [] },
    turns: { state: async () => full },
    artifacts: { list: async () => [] },
    members: { list: async () => [] },
    selection: { get: () => null, subscribe: () => () => {} },
    version: { current: () => null, subscribe: () => () => {} },
    member: { can: () => true },
    project: { slug: "test-project", agent: "rondo" },
  });
  render(<TurnBar ctx={ctx} />);
}

describe("回合栏的连接器", () => {
  it("在跑回合：写显示名并带身份「（工坊的连接）」", async () => {
    bar({
      current: {
        ...current,
        connectors: [
          { id: "shimo", label: "石墨" },
          { id: "moxt", label: "Moxt 空间" },
        ],
      },
      last: null,
    });
    expect(
      await screen.findByText("连接器 石墨（工坊的连接）、Moxt 空间（工坊的连接）"),
    ).toBeTruthy();
  });

  it("上一回合：写显示名带身份，对不上连接记录的写「已断开的连接」、不拼身份", async () => {
    bar({
      current: null,
      last: {
        ...last,
        connectors: [{ id: "moxt", label: "Moxt 空间" }, { label: "已断开的连接" }],
      },
    });
    expect(await screen.findByText("连接器 Moxt 空间（工坊的连接）、已断开的连接")).toBeTruthy();
  });

  it("没绑或旧宿主不给：不出现", async () => {
    bar({ current, last: null });
    expect(await screen.findByText("处理意见 #4")).toBeTruthy();
    expect(screen.queryByText(/^连接器/)).toBeNull();
    cleanup();
    bar({ current: null, last });
    expect(await screen.findByText("回合 #2 已交付")).toBeTruthy();
    expect(screen.queryByText(/^连接器/)).toBeNull();
  });
});
