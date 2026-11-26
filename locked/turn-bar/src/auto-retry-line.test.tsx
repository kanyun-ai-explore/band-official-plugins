// @vitest-environment jsdom
/**
 * 自动重试进行中：回合栏写上一回合为什么没做完、上一版是哪一版，并且不放「重试」（再点一下会多起一轮）。
 */

import type { TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeLockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TurnBar } from "./index";

vi.mock("@kanyun-ai-infra/band-plugin-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@kanyun-ai-infra/band-plugin-react")>()),
  Retry: ({ stage }: { stage: string }) => <span data-testid="shared-retry">{stage}</span>,
}));

afterEach(cleanup);

const ctx = (last: Record<string, unknown>) => {
  const state = {
    current: {
      changeRequestId: "cr3",
      number: 3,
      agent: "rondo",
      threadIds: [],
      summary: "",
      steps: [],
      step: 0,
      log: [],
      autoAttempt: 2,
    },
    queue: [],
    releases: [],
    last: { number: 2, summary: "", at: "2026-11-11T08:53:00Z", ...last },
  } as unknown as TurnState;
  return fakeLockedProjectCtx({
    events: { subscribe: () => () => {} },
    stages: { list: async () => [] },
    turns: { state: async () => state },
    artifacts: {
      list: async () => [
        {
          id: "s",
          name: "剧本",
          latest: { versionId: "x", label: "v1", at: "2026-11-11T08:50:00Z" },
        },
      ],
    },
    members: { list: async () => [] },
    selection: { get: () => ({ kind: "artifact", artifactId: "s" }), subscribe: () => () => {} },
    version: {
      current: () => ({ id: "x", artifactId: "s", createdAt: "2026-11-11T08:50:00Z" }),
      subscribe: () => () => {},
    },
    member: { can: () => true },
  });
};

it("上一回合没做完：写回合号和原因，不放「重试」", async () => {
  render(
    <TurnBar
      ctx={ctx({
        outcome: "failed",
        reason: "这一轮没有完成，也没有给出原因",
        retryStage: "script",
      })}
    />,
  );
  expect(
    await screen.findByText("回合 #2 没做完（这一轮没有完成，也没有给出原因），正在自动重试"),
  ).toBeTruthy();
  expect(screen.queryByTestId("shared-retry")).toBeNull();
});

it("正看着的产物已有版本：写「上一版 v1（… 交付）」，不再出现第二个回合号", async () => {
  render(<TurnBar ctx={ctx({ number: 1, outcome: "delivered" })} />);
  const el = await screen.findByText(/^上一版 v1（\d{2}-\d{2} \d{2}:\d{2} 交付）$/);
  expect(el.textContent).not.toMatch(/回合/);
});

it("没在看着哪份产物：不说「上一版」（项目级 turn.last 交过别的产物也不说）", async () => {
  const noPick = fakeLockedProjectCtx({
    ...ctx({ number: 1, outcome: "delivered" }),
    selection: { get: () => null, subscribe: () => () => {} },
    version: { current: () => null, subscribe: () => () => {} },
  });
  render(<TurnBar ctx={noPick} />);
  await screen.findByText(/正在自动重试/);
  expect(screen.queryByText(/上一版/)).toBeNull();
});

it("切到旧版看着（版本切换不发服务端事件，靠 subscribe 追上）：不说「上一版」", async () => {
  let push:
    | ((v: { id: string; artifactId?: string; createdAt?: string } | null) => void)
    | undefined;
  const switchable = fakeLockedProjectCtx({
    ...ctx({ number: 1, outcome: "delivered" }),
    version: {
      current: () => ({ id: "x", artifactId: "s", createdAt: "2026-11-11T08:50:00Z" }),
      subscribe: (fn: (v: { id: string } | null) => void) => {
        push = fn;
        return () => {};
      },
    },
  });
  render(<TurnBar ctx={switchable} />);
  // 切换前看的是最新版：照旧说「上一版 v1」
  await screen.findByText(/^上一版 v1（\d{2}-\d{2} \d{2}:\d{2} 交付）$/);
  // 版本切换只动内核 focus、不发事件：subscribe 回调是唯一的同步来源
  act(() => push?.({ id: "old", artifactId: "s", createdAt: "2026-11-11T08:40:00Z" }));
  await waitFor(() => expect(screen.queryByText(/上一版/)).toBeNull());
});
