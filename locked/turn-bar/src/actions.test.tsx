// @vitest-environment jsdom

import type { TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeLockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { TurnBar } from ".";

afterEach(cleanup);
async function setup(actions?: NonNullable<TurnState["current"]>["actions"]) {
  const current: NonNullable<TurnState["current"]> = {
    changeRequestId: "change-a",
    number: 1,
    agent: "rondo",
    threadIds: [],
    summary: "处理需求",
    steps: [],
    step: 0,
    log: actions ? [] : ["旧宿主的文字过程"],
    ...(actions ? { actions } : {}),
  };
  const state: TurnState = { current, last: null, queue: [] };
  const ctx = fakeLockedProjectCtx({
    events: { subscribe: () => () => {} },
    stages: { list: async () => [] },
    turns: { state: async () => state },
    artifacts: { list: async () => [] },
    members: { list: async () => [] },
    member: { can: () => false },
    project: { slug: "test", agent: "rondo" },
    selection: { get: () => null, subscribe: () => () => {} },
    version: { current: () => null, subscribe: () => () => {} },
  });
  render(<TurnBar ctx={ctx} />);
}

it("有结构化动作而没有字符串流水也能查看，按稳定身份列出观察信息", async () => {
  await setup([
    { id: `action-${"a".repeat(64)}`, kind: "command", observedAt: "2026-11-10T00:00:00.000Z" },
    { id: `action-${"b".repeat(64)}`, kind: "read", target: "src/a.ts" },
  ]);
  fireEvent.click(await screen.findByRole("button", { name: "查看过程" }));
  const list = await screen.findByRole("list", { name: "动作记录" });
  expect(list.textContent).toContain("执行命令");
  expect(list.textContent).toContain("读取文件");
  expect(list.textContent).toContain("src/a.ts");
  expect(list.querySelector("time")?.getAttribute("datetime")).toBe("2026-11-10T00:00:00.000Z");
  expect(list.textContent?.includes("成功")).toBe(false);
  expect(list.textContent?.includes("耗时")).toBe(false);
});

it("旧宿主没有 actions 时仍消费原有 log", async () => {
  await setup();
  fireEvent.click(await screen.findByRole("button", { name: "查看过程" }));
  expect((await screen.findByRole("list", { name: "过程记录" })).textContent).toContain(
    "旧宿主的文字过程",
  );
});
