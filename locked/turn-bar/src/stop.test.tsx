// @vitest-environment jsdom
/** 回合栏的「停止」（1.25.0）：先说清代价再停、能反悔、没权限看不到、已经在停就只写「正在停下」。 */

import type { TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeLockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { stoppedTurnText } from "band-design";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LastChip, Stop } from "./index";

afterEach(cleanup);

const current: NonNullable<TurnState["current"]> = {
  changeRequestId: "cr-7",
  number: 3,
  agent: "rondo",
  threadIds: ["t1"],
  summary: "改标题",
  steps: [],
  step: 0,
  log: [],
};

function ctx(can = true, stopTurn = vi.fn(async () => {})) {
  return {
    ctx: fakeLockedProjectCtx({ member: { can: () => can }, collab: { stopTurn } }),
    stopTurn,
  };
}

describe("停止", () => {
  it("第一下只问：写清停下的代价，不调 stopTurn；点「继续跑」收回", () => {
    const { ctx: c, stopTurn } = ctx();
    render(<Stop ctx={c} current={current} />);
    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    expect(
      screen.getByText("停下后这一回合的结果不保留；要是停下前已经做完，会照常交付。"),
    ).toBeTruthy();
    expect(stopTurn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "继续跑" }));
    expect(screen.getByRole("button", { name: "停止" })).toBeTruthy();
    expect(stopTurn).not.toHaveBeenCalled();
  });

  it("有排着的消息时确认里补一句「不受影响，会接着做」", () => {
    const { ctx: c } = ctx();
    render(<Stop ctx={c} current={current} queued={2} />);
    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    expect(
      screen.getByText(
        "停下后这一回合的结果不保留；要是停下前已经做完，会照常交付。排着的 2 条消息不受影响，会接着做。",
      ),
    ).toBeTruthy();
  });

  it("第二下「确定停下」：按这个修改请求停", async () => {
    const { ctx: c, stopTurn } = ctx();
    render(<Stop ctx={c} current={current} />);
    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    fireEvent.click(screen.getByRole("button", { name: "确定停下" }));
    await waitFor(() => expect(stopTurn).toHaveBeenCalledWith("cr-7"));
  });

  it("停不了（回合刚好结束了）：把服务端的原因写在栏里", async () => {
    const { ctx: c } = ctx(
      true,
      vi.fn(async () => {
        throw new Error("回合 #3 已经交付过了，停不了");
      }),
    );
    render(<Stop ctx={c} current={current} />);
    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    fireEvent.click(screen.getByRole("button", { name: "确定停下" }));
    expect(await screen.findByText("回合 #3 已经交付过了，停不了")).toBeTruthy();
  });

  it("没有 submit-change：看不到「停止」（和状态消息同一个来源，不给置灰的按钮）", () => {
    const { ctx: c } = ctx(false);
    render(<Stop ctx={c} current={current} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("已经有人请求停下：只写谁点的、正在停下，不再给按钮", () => {
    const { ctx: c } = ctx();
    render(<Stop ctx={c} current={current} stoppingBy="李老师" />);
    expect(screen.getByText("李老师 点了停止，正在停下…")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("人停下的上一回合：灰 chip「停下了回合 #N」，不算失败的红", () => {
    render(
      <LastChip
        last={{
          number: 3,
          summary: "李老师 停下了这一回合",
          at: "2026-10-28T00:00:00Z",
          outcome: "failed",
          stoppedBy: "li",
        }}
      />,
    );
    const chip = screen.getByText(stoppedTurnText(3));
    expect(chip.className).toBe("chip");
  });
});
