// @vitest-environment jsdom
/**
 * 回合栏的「重试」用的是 plugin-react 共用的那一个（和项目页主区同一份），不是自带一份：把共用的换成记号，
 * 停下的上一回合给了 `retryStage` 时栏里出现记号、带着那个阶段。
 * 一件事一个按钮：第一版交付前主区写着「停下了回合 #N」并放了「重试」，回合栏这时只写状态，不再放一个。
 */

import type { TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeLockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { stoppedTurnText } from "band-design";
import { afterEach, expect, it, vi } from "vitest";
import { TurnBar } from "./index";

vi.mock("@kanyun-ai-infra/band-plugin-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@kanyun-ai-infra/band-plugin-react")>()),
  Retry: ({ stage }: { stage: string }) => <span data-testid="shared-retry">{stage}</span>,
}));

afterEach(cleanup);

/** `latest`：产物最新版；`"loading"`：产物列表一直没读回来。 */
const ctxWith = (latest: string | undefined | "loading") => {
  const state = {
    current: null,
    queue: [],
    releases: [],
    last: {
      number: 1,
      summary: "李老师 停下了这一回合",
      at: "2026-10-28T00:00:00Z",
      outcome: "failed",
      stoppedBy: "li",
      retryStage: "draft",
    },
  } as unknown as TurnState;
  return fakeLockedProjectCtx({
    events: { subscribe: () => () => {} },
    stages: { list: async () => [] },
    turns: { state: async () => state },
    artifacts: {
      list: () =>
        latest === "loading"
          ? new Promise(() => {})
          : Promise.resolve([
              { id: "draft", name: "草稿", ...(latest ? { latest: { versionId: latest } } : {}) },
            ]),
    },
    members: { list: async () => [] },
    selection: { get: () => null, subscribe: () => () => {} },
    version: { current: () => null, subscribe: () => () => {} },
    member: { can: () => true },
  });
};

it("已经有版本、上一回合停下能重试：回合栏放共用的「重试」，重跑宿主给的阶段", async () => {
  render(<TurnBar ctx={ctxWith("v1")} />);
  expect((await screen.findByTestId("shared-retry")).textContent).toBe("draft");
});

it("改意见的回合失败：宿主给了 handBack 和 retryStage，只放「重试」，不再放「交给」按钮", async () => {
  const ctx = ctxWith("v1");
  const state = await ctx.turns.state();
  const last = { ...state.last, outcome: "failed", handBack: ["t1"], stoppedBy: undefined };
  (ctx.turns as { state: () => Promise<unknown> }).state = async () => ({ ...state, last });
  render(<TurnBar ctx={ctx} />);
  expect((await screen.findByTestId("shared-retry")).textContent).toBe("draft");
  expect(screen.queryByText(/可以在这条意见上再/)).toBeNull();
});

it("第一版交付前：重试在主区，回合栏只写状态", async () => {
  render(<TurnBar ctx={ctxWith(undefined)} />);
  await waitFor(() =>
    expect(screen.getAllByText(new RegExp(stoppedTurnText(1))).length).toBeGreaterThan(0),
  );
  // 产物列表读回来以后也不出现
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByTestId("shared-retry")).toBeNull();
});

it("产物列表还没读回来：回合栏先放「重试」，不让整页一个重试都没有", async () => {
  render(<TurnBar ctx={ctxWith("loading")} />);
  expect((await screen.findByTestId("shared-retry")).textContent).toBe("draft");
});
