import type { Comment, Version } from "@kanyun-ai-infra/band-contracts";
import type { ThreadView } from "@kanyun-ai-infra/band-plugin-sdk";
import type { ActivityItem } from "@kanyun-ai-infra/band-plugin-sdk";
import { describe, expect, it } from "vitest";
import { groupByVersion, projectLine, whereOf } from "./by-version";

const H = "a".repeat(64);
const version = (id: string, at: string, artifactId = "doc"): Version => ({
  id,
  artifactId,
  hash: H,
  entries: [
    { path: "index.html", sha256: H, size: 1, mime: "text/html", storage: "store", ref: H },
  ],
  provenance: [{ inputs: [], at }],
  author: { kind: "agent", id: "rondo" },
  createdAt: at,
});
const thread = (id: string, mark: number, status: ThreadView["status"] = "resolved") =>
  ({
    id,
    mark,
    status,
    projectId: "p",
    runId: "r",
    artifactId: "doc",
    anchorId: `an-${id}`,
    createdBy: { kind: "human", id: "wu" },
    createdAt: "2026-11-24T08:00:00Z",
    updatedAt: "2026-11-24T08:00:00Z",
    anchor: { id: `an-${id}`, kind: "artifact", versionId: "v1", payload: {} },
    excerpt: "",
  }) as unknown as ThreadView;
const receipt = (threadId: string, versionId: string, durationMs?: number): Comment =>
  ({
    id: `c-${threadId}-${versionId}`,
    threadId,
    kind: "receipt",
    author: { kind: "agent", id: "rondo" },
    body: "改好了",
    mentions: [],
    receipt: {
      turnId: "t",
      outcome: "changed",
      files: [],
      versionId,
      ...(durationMs === undefined ? {} : { durationMs }),
    },
    createdAt: "2026-11-24T08:10:00Z",
  }) as Comment;

describe("groupByVersion", () => {
  const versions = [
    version("v2", "2026-11-24T08:11:00Z"),
    version("v1", "2026-11-24T08:06:00Z"),
    version("v3", "2026-11-24T08:16:00Z"),
  ];

  it("按回执写的版本归组，新的在前；用时取回执里的 durationMs", () => {
    const threads = [thread("t1", 1), thread("t2", 2), thread("t3", 3), thread("t4", 4)];
    const out = groupByVersion(versions, threads, {
      t1: [receipt("t1", "v1", 18 * 60_000)],
      t3: [receipt("t3", "v2", 180_000)],
      t2: [receipt("t2", "v2", 180_000)],
      t4: [receipt("t4", "v3", 240_000)],
    });
    expect(out.groups.map((g) => [g.number, g.version.id, g.latest])).toEqual([
      [3, "v3", true],
      [2, "v2", false],
      [1, "v1", false],
    ]);
    expect(out.groups[1]?.threads.map((t) => t.mark)).toEqual([2, 3]);
    expect(out.groups[1]?.durationMs).toBe(180_000);
    expect(out.groups[2]?.durationMs).toBe(18 * 60_000);
    expect(out.pending).toEqual([]);
  });

  it("不按时间猜：没有回执写版本的意见不进任何一版；没了结的列在「还在处理」", () => {
    const out = groupByVersion(versions, [thread("t5", 5, "running"), thread("t6", 6)], {});
    expect(out.groups.every((g) => g.threads.length === 0)).toBe(true);
    expect(out.groups.every((g) => g.durationMs === undefined)).toBe(true);
    expect(out.pending.map((t) => t.mark)).toEqual([5]);
  });

  it("一条意见被打回后又改：两版下面各出现一次；别的产物的版本不算", () => {
    const out = groupByVersion(versions, [thread("t1", 1)], {
      t1: [receipt("t1", "v2"), receipt("t1", "v3"), receipt("t1", "other")],
    });
    expect(out.groups.map((g) => g.threads.length)).toEqual([1, 1, 0]);
    const other = groupByVersion(versions, [thread("t2", 2)], {
      t2: [receipt("t2", "v1"), receipt("t2", "other", 60_000)],
    });
    expect(other.groups.map((g) => g.threads.length)).toEqual([0, 0, 1]);
    expect(other.groups.every((g) => g.durationMs === undefined)).toBe(true);
  });
});

describe("最新只看指针", () => {
  it("恢复到 v2 后，v3 建得更晚也不是最新；没给指针时退回创建先后", () => {
    const vs = [
      version("v1", "2026-11-24T08:06:00Z"),
      version("v2", "2026-11-24T08:11:00Z"),
      version("v3", "2026-11-24T08:16:00Z"),
    ];
    const pinned = groupByVersion(vs, [], {}, "v2");
    expect(pinned.groups.filter((g) => g.latest).map((g) => g.version.id)).toEqual(["v2"]);
    const fallback = groupByVersion(vs, [], {});
    expect(fallback.groups.filter((g) => g.latest).map((g) => g.version.id)).toEqual(["v3"]);
    const unknown = groupByVersion(vs, [], {}, "gone");
    expect(unknown.groups.filter((g) => g.latest).map((g) => g.version.id)).toEqual(["v3"]);
  });
});

describe("whereOf", () => {
  it("需求、整份产物、元素标签，没有标签写「区块」", () => {
    expect(whereOf({ kind: "project", payload: {} })).toBe("需求");
    expect(whereOf({ kind: "artifact", payload: {} })).toBe("整份产物");
    expect(whereOf({ kind: "dom", payload: { label: "标题" } })).toBe("标题");
    expect(whereOf({ kind: "dom", payload: {} })).toBe("区块");
  });
});

it("第几版取版本自己的显示名：读到的列表不全时也和别处写的 vN 一致；不是 vN 的显示名照写", () => {
  const out = groupByVersion(
    [
      { ...version("v3", "2026-11-26T01:00:00Z"), meta: { label: "v3" } },
      { ...version("v4", "2026-11-26T02:00:00Z"), meta: { label: "v4" } },
      { ...version("x", "2026-11-26T03:00:00Z"), meta: { label: "定稿" } },
    ],
    [],
    {},
  );
  expect(out.groups.map((g) => [g.name, g.first])).toEqual([
    ["定稿", false],
    ["第 4 版", false],
    ["第 3 版", false],
  ]);
});

describe("projectLine：整个项目一条线", () => {
  const A = { id: "wide", name: "成片 · 横版", stage: "render", latestId: "w2" };
  const B = { id: "tall", name: "成片 · 竖版", stage: "render", latestId: "t1" };
  const S = { id: "script", name: "剧本", stage: "script" };
  const gate = (id: string, at: string, action = "gate.approval"): ActivityItem => ({
    id,
    at,
    actor: { kind: "human", id: "alice" },
    action,
    text: "alice 批准了「剧本」",
  });

  it("各产物的版本按时间排、新的在前，批准插在中间；同一回合的第一版合成一段", () => {
    const out = projectLine(
      [A, B, S],
      {
        script: [version("s1", "2026-11-26T02:00:00Z", "script")],
        wide: [
          version("w1", "2026-11-26T03:00:00Z", "wide"),
          version("w2", "2026-11-26T04:00:00Z", "wide"),
        ],
        tall: [version("t1", "2026-11-26T03:00:30Z", "tall")],
      },
      [thread("x", 1)],
      { x: [receipt("x", "w2", 60_000)] },
      [
        gate("g1", "2026-11-26T02:30:00Z"),
        { ...gate("c1", "2026-11-26T02:40:00Z"), action: "comment.added", text: "回复" },
      ],
    );
    expect(
      out.segments.map((s) =>
        s.kind === "gate"
          ? `gate:${s.item.id}`
          : s.kind === "batch"
            ? `batch:${s.items.map((i) => i.group.version.id).join(",")}`
            : `${s.group.version.id}${s.group.latest ? "*" : ""}`,
      ),
    ).toEqual(["w2*", "batch:w1,t1", "gate:g1", "s1*"]);
    const top = out.segments[0];
    expect(top?.kind === "version" && top.group.threads.map((t) => t.mark)).toEqual([1]);
  });

  it("不合：读到的列表里排第一、但显示名不是 vN（认不出是不是第一版）的版本", () => {
    const out = projectLine(
      [A, B],
      {
        wide: [version("w1", "2026-11-26T03:00:00Z", "wide")],
        tall: [{ ...version("t9", "2026-11-26T03:00:10Z", "tall"), meta: { label: "定稿" } }],
      },
      [],
      {},
    );
    expect(out.segments.map((s) => s.kind)).toEqual(["version", "version"]);
  });

  it("不合：挂了意见、不是第一版、不同阶段、不同作者或隔了一分钟以上", () => {
    const vs = (a: string, b: string) => ({
      wide: [version("w1", a, "wide")],
      tall: [version("t1", b, "tall")],
    });
    const kinds = (out: ReturnType<typeof projectLine>) => out.segments.map((s) => s.kind);
    expect(
      kinds(projectLine([A, B], vs("2026-11-26T03:00:00Z", "2026-11-26T03:01:01Z"), [], {})),
    ).toEqual(["version", "version"]);
    expect(
      kinds(
        projectLine(
          [A, { ...B, stage: "cut" }],
          vs("2026-11-26T03:00:00Z", "2026-11-26T03:00:10Z"),
          [],
          {},
        ),
      ),
    ).toEqual(["version", "version"]);
    expect(
      kinds(
        projectLine([A, B], vs("2026-11-26T03:00:00Z", "2026-11-26T03:00:10Z"), [thread("x", 1)], {
          x: [receipt("x", "t1")],
        }),
      ),
    ).toEqual(["version", "version"]);
  });

  it("合并窗口按整段算：每份只差 50 秒也不一路串下去，整段跨度不超过一分钟", () => {
    const C = { id: "square", name: "成片 · 方版", stage: "render" };
    const out = projectLine(
      [A, B, C],
      {
        wide: [version("w1", "2026-11-26T03:02:00Z", "wide")],
        tall: [version("t1", "2026-11-26T03:01:10Z", "tall")],
        square: [version("q1", "2026-11-26T03:00:20Z", "square")],
      },
      [],
      {},
    );
    expect(
      out.segments.map((s) =>
        s.kind === "batch" ? s.items.map((i) => i.group.version.id).join(",") : s.kind,
      ),
    ).toEqual(["t1,w1", "version"]);
  });

  it("一条线程只归回执写的那份产物的那一版，不被别的产物收进去", () => {
    const out = projectLine(
      [A, B],
      {
        wide: [version("w1", "2026-11-26T03:00:00Z", "wide")],
        tall: [version("t1", "2026-11-26T04:00:00Z", "tall")],
      },
      [thread("x", 1), thread("y", 2)],
      { x: [receipt("x", "t1")], y: [receipt("y", "w1"), receipt("y", "t1")] },
    );
    const marks = out.segments.map((s) =>
      s.kind === "version" ? `${s.group.version.id}:${s.group.threads.map((t) => t.mark)}` : "",
    );
    expect(marks).toEqual(["t1:1,2", "w1:2"]);
  });

  it("「还在处理」是整个项目里没进任何一版、也没了结的意见", () => {
    const out = projectLine(
      [A, B],
      { wide: [version("w1", "2026-11-26T03:00:00Z", "wide")], tall: [] },
      [
        thread("a", 3, "open"),
        thread("b", 1, "running"),
        thread("c", 2, "resolved"),
        thread("d", 4, "queued"),
      ],
      { d: [receipt("d", "w1")] },
    );
    expect(out.pending.map((t) => t.mark)).toEqual([1, 3]);
  });
});
