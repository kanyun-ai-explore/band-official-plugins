// @vitest-environment jsdom
/**
 * 回合栏「上一版」：选中的产物不在本回合在做的阶段时不说「上一版」——那一版不会被
 * 这个回合改，说了像是这个回合的上一版；这一版是人交的（建项目时填的需求、上传的稿子）写「提交」，不写「交付」。
 * 旧宿主不给回合阶段（`current.stage`）时照旧按正看着的产物说。
 */

import type { LockedProjectCtx, TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeLockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { TurnBar } from "./index";

afterEach(cleanup);

function ctx(opts: {
  turnStage?: string;
  artifactStage: string;
  author: "human" | "agent";
}): LockedProjectCtx {
  const state = {
    current: {
      changeRequestId: "cr1",
      number: 1,
      agent: "rondo",
      threadIds: [],
      summary: "",
      steps: [],
      step: 0,
      log: [],
      startedAt: "2026-11-12T05:34:57Z",
      ...(opts.turnStage ? { stage: opts.turnStage } : {}),
    },
    queue: [],
    releases: [],
    last: null,
  } as unknown as TurnState;
  return fakeLockedProjectCtx({
    events: { subscribe: () => () => {} },
    stages: { list: async () => [] },
    turns: { state: async () => state },
    artifacts: {
      list: async () => [
        {
          id: "a",
          name: "需求",
          stage: opts.artifactStage,
          latest: {
            versionId: "x",
            label: "v1",
            at: "2026-11-12T05:34:56Z",
            author: { kind: opts.author, id: opts.author === "human" ? "li" : "rondo" },
          },
        },
      ],
    },
    members: { list: async () => [] },
    selection: { get: () => ({ kind: "artifact", artifactId: "a" }), subscribe: () => () => {} },
    version: {
      current: () => ({ id: "x", artifactId: "a", createdAt: "2026-11-12T05:34:56Z" }),
      subscribe: () => () => {},
    },
    member: { can: () => true },
  });
}

it("选中的产物不在本回合的阶段（看着需求、回合在做初稿）：不说「上一版」", async () => {
  render(<TurnBar ctx={ctx({ turnStage: "draft", artifactStage: "brief", author: "human" })} />);
  await screen.findByText(/回合 #1/);
  expect(screen.queryByText(/上一版/)).toBeNull();
});

it("本回合阶段的产物、Agent 交的：写「上一版 v1（… 交付）」", async () => {
  render(<TurnBar ctx={ctx({ turnStage: "draft", artifactStage: "draft", author: "agent" })} />);
  expect(await screen.findByText(/^上一版 v1（\d{2}-\d{2} \d{2}:\d{2} 交付）$/)).toBeTruthy();
});

it("本回合阶段的产物、人交的：写「提交」不写「交付」", async () => {
  render(<TurnBar ctx={ctx({ turnStage: "draft", artifactStage: "draft", author: "human" })} />);
  expect(await screen.findByText(/^上一版 v1（\d{2}-\d{2} \d{2}:\d{2} 提交）$/)).toBeTruthy();
});

it("旧宿主不给回合阶段：照旧按正看着的产物说", async () => {
  render(<TurnBar ctx={ctx({ artifactStage: "brief", author: "agent" })} />);
  expect(await screen.findByText(/^上一版 v1（\d{2}-\d{2} \d{2}:\d{2} 交付）$/)).toBeTruthy();
});
