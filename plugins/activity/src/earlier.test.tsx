// @vitest-environment jsdom
/**
 * 动态「更早」：首屏取最近 30 条；还有更早的时候底下给「更早」，点一次再多取
 * 30 条，取到头了不再给。原来写死 30 条，wzowz8fkwrf6 的 37 条里最早 7 条怎么都看不到。
 */

import type { ActivityItem } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RawStream } from "./raw-stream";

afterEach(cleanup);

const items = (n: number): ActivityItem[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `a${i}`,
    at: new Date(Date.UTC(2026, 10, 12, 0, n - i)).toISOString(),
    actor: { kind: "human", id: "li" },
    action: "comment.added",
    text: `第 ${n - i} 条动态`,
  })) as ActivityItem[];

function ctx(all: ActivityItem[]) {
  const list = vi.fn(async (opts?: { limit?: number }) => all.slice(0, opts?.limit ?? 50));
  return {
    ctx: fakeProjectCtx({
      activity: { list },
      events: { subscribe: () => () => {} },
      services: { find: () => undefined },
      version: { list: async () => [] },
      artifacts: { list: async () => [] },
    }),
    list,
  };
}

it("37 条：先给最近 30 条和「更早」，点了以后 37 条都在、不再给「更早」", async () => {
  const { ctx: c, list } = ctx(items(37));
  render(<RawStream ctx={c} />);
  await screen.findByText("第 37 条动态");
  expect(screen.queryByText("第 7 条动态")).toBeNull();
  expect(list).toHaveBeenLastCalledWith({ limit: 30 });
  fireEvent.click(await screen.findByRole("button", { name: "更早" }));
  // 读更早那一页时，已经在的 30 条不闪空
  expect(screen.getByText("第 37 条动态")).toBeTruthy();
  await screen.findByText("第 1 条动态");
  await waitFor(() => expect(screen.queryByRole("button", { name: "更早" })).toBeNull());
  expect(document.querySelectorAll(".band-activity-item")).toHaveLength(37);
});

it("不到 30 条：不给「更早」", async () => {
  const { ctx: c } = ctx(items(12));
  render(<RawStream ctx={c} />);
  await screen.findByText("第 12 条动态");
  expect(screen.queryByRole("button", { name: "更早" })).toBeNull();
});

it("80 条（超过项目视图默认带的 50 条）：点两次「更早」翻到第 1 条，到头才不再给", async () => {
  const { ctx: c, list } = ctx(items(80));
  render(<RawStream ctx={c} />);
  await screen.findByText("第 80 条动态");
  fireEvent.click(await screen.findByRole("button", { name: "更早" }));
  await screen.findByText("第 21 条动态");
  expect(list).toHaveBeenLastCalledWith({ limit: 60 });
  fireEvent.click(await screen.findByRole("button", { name: "更早" }));
  await screen.findByText("第 1 条动态");
  expect(list).toHaveBeenLastCalledWith({ limit: 90 });
  await waitFor(() => expect(screen.queryByRole("button", { name: "更早" })).toBeNull());
  expect(document.querySelectorAll(".band-activity-item")).toHaveLength(80);
});
