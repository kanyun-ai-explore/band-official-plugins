// @vitest-environment jsdom
/**
 * 回合栏认领 `turn.stop`（对话流的状态消息经 `ctx.turns.stop` 请它停）：按请求里的修改请求停，停完 `done()`，
 * 停不了把服务端的原因交回去。回合栏的「停止」用的是 plugin-react 共用的那一个（状态消息也用它）。
 */

import type { KernelRequest, TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeLockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Stop, claimTurnStop } from "./index";

vi.mock("@kanyun-ai-infra/band-plugin-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@kanyun-ai-infra/band-plugin-react")>()),
  StopTurn: ({ can }: { can: boolean }) => (
    <span data-testid="shared-stop">{can ? "can" : "cannot"}</span>
  ),
}));

afterEach(cleanup);

type StopRequest = Extract<KernelRequest, { type: "turn.stop" }>;

function claimed(stopTurn: (id: string) => Promise<void>) {
  let handler: ((r: StopRequest) => void) | undefined;
  const ctx = fakeLockedProjectCtx({
    collab: {
      stopTurn,
      requests: {
        handle: (type: string, fn: (r: StopRequest) => void) => {
          expect(type).toBe("turn.stop");
          handler = fn;
          return () => {};
        },
      },
    },
  });
  claimTurnStop(ctx);
  const send = (changeRequestId: string) =>
    new Promise<string | undefined>((resolve) =>
      handler?.({
        type: "turn.stop",
        from: "@kanyun-ai-infra/band-chat",
        changeRequestId,
        done: resolve,
      }),
    );
  return send;
}

describe("认领 turn.stop", () => {
  it("按请求里的修改请求停，停完 done() 不带原因", async () => {
    const stopTurn = vi.fn(async () => {});
    const send = claimed(stopTurn);
    expect(await send("cr-7")).toBeUndefined();
    expect(stopTurn).toHaveBeenCalledWith("cr-7");
  });

  it("停不了：把服务端的原因交回去", async () => {
    const send = claimed(async () => {
      throw new Error("回合 #3 已经交付过了，停不了");
    });
    expect(await send("cr-7")).toBe("回合 #3 已经交付过了，停不了");
  });
});

it("回合栏的「停止」是共用的 StopTurn，权限照 submit-change", () => {
  const current = { changeRequestId: "cr-7" } as NonNullable<TurnState["current"]>;
  const ctx = (can: boolean) =>
    fakeLockedProjectCtx({ member: { can: () => can }, collab: { stopTurn: vi.fn() } });
  const { unmount } = render(<Stop ctx={ctx(true)} current={current} />);
  expect(screen.getByTestId("shared-stop").textContent).toBe("can");
  unmount();
  render(<Stop ctx={ctx(false)} current={current} />);
  expect(screen.getByTestId("shared-stop").textContent).toBe("cannot");
});
