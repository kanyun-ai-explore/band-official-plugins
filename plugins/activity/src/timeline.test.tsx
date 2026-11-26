// @vitest-environment jsdom
/**
 * 「动态」时间线：同一个组件，范围一份产物（产物弹窗右栏）或整个项目（项目页）。
 * 两种范围用同一份卡片与收起规则，只差版本头写不写产物名、点了开弹窗还是换主区版本、有没有「对比」。
 */
import type { Comment, Version } from "@kanyun-ai-infra/band-contracts";
import type { ActivityItem, ArtifactView, ThreadView } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Timeline } from "./timeline";

afterEach(cleanup);

const H = "a".repeat(64);
const version = (id: string, artifactId: string, at: string): Version => ({
  id,
  artifactId,
  hash: H,
  entries: [{ path: "a.mp4", sha256: H, size: 1, mime: "video/mp4", storage: "store", ref: H }],
  provenance: [{ inputs: [], at }],
  author: { kind: "agent", id: "rondo" },
  createdAt: at,
});
const thread = (mark: number, artifactId: string | undefined, status: ThreadView["status"]) =>
  ({
    id: `t${mark}`,
    mark,
    status,
    projectId: "p",
    runId: "r",
    ...(artifactId ? { artifactId } : {}),
    anchorId: `an${mark}`,
    createdBy: { kind: "human", id: "alice" },
    createdAt: "2026-11-26T01:00:00Z",
    updatedAt: "2026-11-26T01:00:00Z",
    anchor: artifactId
      ? { id: `an${mark}`, kind: "artifact", versionId: "x", payload: {} }
      : { id: `an${mark}`, kind: "project", payload: {} },
    excerpt: `第 ${mark} 条意见的原话`,
  }) as unknown as ThreadView;
const receipt = (t: number, versionId: string): Comment =>
  ({
    id: `c${t}-${versionId}`,
    threadId: `t${t}`,
    kind: "receipt",
    author: { kind: "agent", id: "rondo" },
    body: "改好了",
    mentions: [],
    receipt: { turnId: "turn", outcome: "changed", files: [], versionId, durationMs: 90_000 },
    createdAt: "2026-11-26T02:00:00Z",
  }) as Comment;

const ARTIFACTS = [
  {
    id: "board",
    name: "分镜",
    artifactType: "storyboard",
    stage: "board",
    latest: { versionId: "b3" },
  },
  {
    id: "tall",
    name: "成片 · 竖版 9:16（抖音、视频号、小红书投放）",
    artifactType: "video",
    stage: "render",
    latest: { versionId: "v2" },
  },
] as ArtifactView[];
const VERSIONS: Record<string, Version[]> = {
  board: [
    version("b1", "board", "2026-11-26T01:10:00Z"),
    version("b2", "board", "2026-11-26T01:20:00Z"),
    version("b3", "board", "2026-11-26T01:30:00Z"),
  ],
  tall: [
    version("v1", "tall", "2026-11-26T02:10:00Z"),
    version("v2", "tall", "2026-11-26T02:20:00Z"),
  ],
};
// v2 按 #1 #2 #3 改出来；#4–#8 还在处理；#9 已解决但不在哪一版
const THREADS = [
  thread(1, "tall", "resolved"),
  thread(2, "tall", "resolved"),
  thread(3, "tall", "resolved"),
  thread(4, "tall", "running"),
  thread(5, "board", "queued"),
  thread(6, undefined, "open"),
  thread(7, "tall", "open"),
  thread(8, "board", "open"),
  thread(9, "board", "resolved"),
];
const COMMENTS: Record<string, Comment[]> = {
  t1: [receipt(1, "v2")],
  t2: [receipt(2, "v2")],
  t3: [receipt(3, "v2")],
};
const ACTIVITY: ActivityItem[] = [
  {
    id: "g1",
    at: "2026-11-26T01:40:00Z",
    actor: { kind: "human", id: "alice" },
    action: "gate.approval",
    text: "alice 批准了「分镜」",
  },
  {
    id: "r1",
    at: "2026-11-26T02:20:00Z",
    actor: { kind: "agent", id: "rondo" },
    action: "version.created",
    text: "Rondo 交付了竖版第二版",
    artifactId: "tall",
    versionId: "v2",
  },
  {
    id: "r2",
    at: "2026-11-26T01:30:00Z",
    actor: { kind: "agent", id: "rondo" },
    action: "version.created",
    text: "Rondo 交付了分镜第三版",
    artifactId: "board",
    versionId: "b3",
  },
];

function setup(current: Version | null = null) {
  const open = vi.fn();
  const show = vi.fn();
  const threadsOpen = vi.fn();
  const ctx = fakeProjectCtx({
    artifacts: { list: async () => ARTIFACTS },
    version: {
      list: async (id: string) => VERSIONS[id] ?? [],
      current: () => current,
      subscribe: () => () => {},
      show,
    },
    threads: {
      list: async (f?: { artifactId?: string; anchorKind?: string }) =>
        THREADS.filter((t) =>
          f?.artifactId
            ? t.artifactId === f.artifactId
            : f?.anchorKind
              ? t.anchor.kind === f.anchorKind
              : true,
        ),
      commentsOf: async (ids: readonly string[]) =>
        Object.fromEntries(ids.map((id) => [id, COMMENTS[id] ?? []])),
      open: threadsOpen,
    },
    activity: { list: async () => ACTIVITY },
    members: { list: async () => [] },
    events: { subscribe: () => () => {} },
    services: { find: () => ({ open }) },
    selection: { set: () => {} },
  } as never);
  return { ctx, open, show, threadsOpen };
}

it("整个项目：各产物的版本排成一条线，版本头写产物名，点名字开弹窗、「看这一版」开到那一版", async () => {
  const { ctx, open } = setup();
  render(<Timeline ctx={ctx} scope="project" />);
  const v2 = await screen.findByRole("region", {
    name: "成片 · 竖版 9:16（抖音、视频号、小红书投放） 第 2 版",
  });
  const order = screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"));
  expect(order).toEqual([
    "还没进版本的意见",
    "成片 · 竖版 9:16（抖音、视频号、小红书投放） 第 2 版",
    "成片 · 竖版 9:16（抖音、视频号、小红书投放） 第 1 版",
    "alice 批准了「分镜」",
    "分镜 第 3 版",
    "分镜 第 2 版",
    "分镜 第 1 版",
  ]);
  fireEvent.click(within(v2).getByRole("button", { name: /^成片 · 竖版/ }));
  expect(open).toHaveBeenLastCalledWith({ artifactId: "tall" });
  fireEvent.click(within(v2).getByRole("button", { name: /^看成片/ }));
  expect(open).toHaveBeenLastCalledWith({ artifactId: "tall", versionId: "v2" });
  // 项目页没有「对比」
  expect(screen.queryByRole("button", { name: "对比" })).toBeNull();
});

it("收起：一版先给 2 张意见卡，「还在处理」先给 3 条，都能就地展开；还在处理的卡写出产物名", async () => {
  const { ctx, threadsOpen } = setup();
  render(<Timeline ctx={ctx} scope="project" />);
  const group = await screen.findByRole("region", {
    name: "成片 · 竖版 9:16（抖音、视频号、小红书投放） 第 2 版",
  });
  expect(within(group).getAllByRole("button", { name: /^意见 #/ })).toHaveLength(2);
  fireEvent.click(within(group).getByRole("button", { name: "再看 1 条意见" }));
  expect(within(group).getAllByRole("button", { name: /^意见 #/ })).toHaveLength(3);

  const pending = screen.getByRole("region", { name: "还没进版本的意见" });
  expect(
    within(pending)
      .getAllByRole("button", { name: /^意见 #/ })
      .map((b) => b.getAttribute("aria-label")),
  ).toEqual(["意见 #4", "意见 #5", "意见 #6"]);
  expect(within(pending).getByText("#5 · 分镜 · 整份产物")).toBeTruthy();
  expect(within(pending).getByText("#6 · 需求")).toBeTruthy();
  fireEvent.click(within(pending).getByRole("button", { name: "再看 2 条在处理的" }));
  expect(within(pending).getAllByRole("button", { name: /^意见 #/ })).toHaveLength(5);
  fireEvent.click(within(pending).getByRole("button", { name: "意见 #4" }));
  expect(threadsOpen).toHaveBeenCalledWith("t4");
});

it("整条线先给 6 段，「更早」再给；原始记录收着", async () => {
  const { ctx } = setup();
  const before = new Set(Object.keys(VERSIONS));
  ARTIFACTS.push({
    id: "script",
    name: "剧本",
    artifactType: "doc",
    stage: "script",
  } as ArtifactView);
  VERSIONS.script = [version("s1", "script", "2026-11-26T00:10:00Z")];
  try {
    render(<Timeline ctx={ctx} scope="project" />);
    await screen.findByRole("region", { name: "分镜 第 1 版" });
    expect(screen.queryByRole("region", { name: "剧本 第 1 版" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "更早" }));
    await screen.findByRole("region", { name: "剧本 第 1 版" });
    expect(screen.queryByRole("button", { name: "更早" })).toBeNull();
    expect(screen.queryByText("Rondo 交付了竖版第二版")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "看原始记录" }));
    await screen.findByText("Rondo 交付了竖版第二版");
  } finally {
    ARTIFACTS.pop();
    for (const k of Object.keys(VERSIONS)) if (!before.has(k)) Reflect.deleteProperty(VERSIONS, k);
  }
});

it("一份产物：只看这一份，版本头不写产物名；有「正在看」「对比」，「看这一版」换主区版本；没有批准行", async () => {
  const shown = VERSIONS.tall?.[0] ?? null;
  const { ctx, show } = setup(shown);
  const compare = vi.fn();
  render(<Timeline ctx={ctx} scope={{ artifactId: "tall" }} compare={compare} />);
  const v2 = await screen.findByRole("region", { name: "第 2 版" });
  const v1 = screen.getByRole("region", { name: "第 1 版" });
  expect(within(v1).getByText("正在看")).toBeTruthy();
  expect(within(v1).queryByRole("button", { name: "对比" })).toBeNull();
  expect(screen.queryByRole("region", { name: /分镜/ })).toBeNull();
  expect(screen.queryByRole("region", { name: "alice 批准了「分镜」" })).toBeNull();
  fireEvent.click(within(v2).getByRole("button", { name: "对比" }));
  expect(compare).toHaveBeenCalledWith(VERSIONS.tall?.[1]);
  fireEvent.click(within(v2).getByRole("button", { name: "看第 2 版" }));
  expect(show).toHaveBeenCalledWith(null);
  // 还在处理只有这一份上的，卡上不再写产物名
  const pending = screen.getByRole("region", { name: "还没进版本的意见" });
  expect(within(pending).getByText("#4 · 整份产物")).toBeTruthy();
  expect(within(pending).queryByText(/#5/)).toBeNull();
  // 原始记录只筛这一份的
  fireEvent.click(screen.getByRole("button", { name: "看原始记录（1 条）" }));
  expect(screen.getByText("Rondo 交付了竖版第二版")).toBeTruthy();
  expect(screen.queryByText("Rondo 交付了分镜第三版")).toBeNull();
});

it("整个项目还没有版本、也没有在处理的意见时，原始记录照样进得去", async () => {
  const ctx = fakeProjectCtx({
    artifacts: { list: async () => [] },
    version: { list: async () => [], current: () => null, subscribe: () => () => {} },
    threads: {
      list: async () => [thread(1, undefined, "resolved")],
      commentsOf: async (ids: readonly string[]) => Object.fromEntries(ids.map((id) => [id, []])),
      open: () => {},
    },
    activity: {
      list: async () => [
        {
          id: "f1",
          at: "2026-11-26T01:00:00Z",
          actor: { kind: "agent", id: "rondo" },
          action: "turn.failed",
          text: "回合 #1 没跑完",
        },
      ],
    },
    members: { list: async () => [] },
    events: { subscribe: () => () => {} },
    services: { find: () => undefined },
    selection: { set: () => {} },
  } as never);
  render(<Timeline ctx={ctx} scope="project" />);
  await screen.findByText("还没有版本。交出第一版后，每一版改了什么记在这里。");
  fireEvent.click(screen.getByRole("button", { name: "看原始记录" }));
  await screen.findByText("回合 #1 没跑完");
});
