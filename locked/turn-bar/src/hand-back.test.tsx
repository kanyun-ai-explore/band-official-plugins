/**
 * @vitest-environment jsdom
 *
 * 改意见的回合失败后回合栏的「交给 Rondo」：点它和点线程上那个按钮是同一个动作——
 * 线程按钮是 `ctx.propose.changeRequest([t.id])`（plugins/comment），这里对回到待处理的线程发同一个调用。
 */

import type { LockedProjectCtx, TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeLockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, render, screen } from "@testing-library/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HandBack, TurnBar } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: (() => void)[] = [];
afterEach(() => {
  for (const off of mounted.splice(0)) off();
  cleanup();
});

function mount(can: boolean, threadIds: string[]) {
  const changeRequest = vi.fn(async () => ({ changeRequestId: "cr" }));
  const ctx = {
    member: { can: () => can },
    propose: { changeRequest },
  } as unknown as Pick<LockedProjectCtx, "member" | "propose">;
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  act(() =>
    root.render(<HandBack ctx={ctx} threadIds={threadIds} agent="Rondo" onError={() => {}} />),
  );
  mounted.push(() => {
    act(() => root.unmount());
    el.remove();
  });
  return { el, changeRequest };
}

describe("回合栏的「交给 Rondo」", () => {
  it("一条意见：「可以在这条意见上再交给 Rondo」，点了就是线程上的那个调用", async () => {
    const { el, changeRequest } = mount(true, ["t1"]);
    expect(el.textContent).toBe("，可以在这条意见上再交给 Rondo");
    const button = el.querySelector("button");
    if (!button) throw new Error("没有按钮");
    await act(async () => button.click());
    expect(changeRequest).toHaveBeenCalledWith(["t1"]);
  });

  it("几条意见一起：写条数，一起交回", async () => {
    const { el, changeRequest } = mount(true, ["t1", "t2"]);
    expect(el.textContent).toBe("，可以在这 2 条意见上再交给 Rondo");
    await act(async () => el.querySelector("button")?.click());
    expect(changeRequest).toHaveBeenCalledWith(["t1", "t2"]);
  });

  it("没有 submit-change：置灰，点不了（同线程上的按钮不显示给这类人）", async () => {
    const { el, changeRequest } = mount(false, ["t1"]);
    const button = el.querySelector("button");
    expect(button?.disabled).toBe(true);
    expect(button?.title).toBe("没有提交修改的权限");
    await act(async () => button?.click());
    expect(changeRequest).not.toHaveBeenCalled();
  });

  it("交回被拒：错误提示在回合栏一级，不落进上一回合那行的 span（div 不能嵌在 span 里）", async () => {
    const { ctx } = bar(failedTurn(2));
    const { container } = render(<TurnBar ctx={ctx} />);
    const note = await refuse();
    expect(note.closest(".band-plugin-react-error")).toBe(note);
    expect(note.closest(".band-turn-bar-last")).toBeNull();
    expect(note.parentElement).toBe(container.querySelector(".band-turn-bar"));
  });

  it("交回被拒后别人交回成功、下一回合交付了：旧的错误不再显示（错误跟着它那一回合的交回机会走）", async () => {
    const { ctx, push } = bar(failedTurn(2));
    render(<TurnBar ctx={ctx} />);
    await refuse();
    await push({
      number: 3,
      summary: "改好了标题",
      at: "2026-10-29T00:10:00Z",
      outcome: "delivered",
    });
    await screen.findByText(/改好了标题/);
    expect(screen.queryByText(REFUSED)).toBeNull();
  });

  it("同一回合里交回机会还在：重读之后错误照样显示", async () => {
    const { ctx, push } = bar(failedTurn(2));
    render(<TurnBar ctx={ctx} />);
    await refuse();
    await push(failedTurn(2));
    expect(screen.getByText(REFUSED)).toBeTruthy();
  });

  it("同一回合里交回先被拒、再点一次成功：错误清掉", async () => {
    const { ctx, accept } = bar(failedTurn(2));
    render(<TurnBar ctx={ctx} />);
    await refuse();
    accept();
    await act(async () => screen.getByRole("button", { name: /^交给/ }).click());
    expect(screen.queryByText(REFUSED)).toBeNull();
  });
});

const REFUSED = "这条意见已经在处理了";

/** 改意见的那一回合失败了，回到待处理的是 t1。 */
function failedTurn(number: number) {
  return {
    number,
    summary: "没交付",
    at: "2026-10-29T00:00:00Z",
    outcome: "failed",
    handBack: ["t1"],
  };
}

/** 回合栏的宿主：`push` 换掉上一回合并通知订阅方，回合栏照常重读。交回被拒，`accept` 之后改成接下。 */
function bar(last: object) {
  let accepting = false;
  let state = { current: null, queue: [], releases: [], last } as unknown as TurnState;
  const listeners = new Set<() => void>();
  const ctx = fakeLockedProjectCtx({
    project: { slug: "test-project", agent: "rondo" },
    events: {
      subscribe: (_: string, fn: () => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    },
    stages: { list: async () => [] },
    turns: { state: async () => state },
    artifacts: { list: async () => [] },
    members: { list: async () => [] },
    selection: { get: () => null, subscribe: () => () => {} },
    version: { current: () => null, subscribe: () => () => {} },
    member: { can: () => true },
    propose: {
      changeRequest: async () => {
        if (!accepting) throw new Error(REFUSED);
        return { changeRequestId: "cr" };
      },
    },
  });
  const push = async (next: object) => {
    state = { ...state, last: next } as TurnState;
    await act(async () => {
      for (const fn of listeners) fn();
    });
  };
  return {
    ctx,
    push,
    accept: () => {
      accepting = true;
    },
  };
}

/** 点「交给 Rondo」，等被拒的提示出来。 */
async function refuse() {
  const button = await screen.findByRole("button", { name: /^交给/ });
  await act(async () => button.click());
  return screen.findByText(REFUSED);
}
