// @vitest-environment jsdom
/**
 * comment-matrix 的接线：读配置指定的产物与版本、把线程记录画成格子、分组、列上限、点开原意见与提示。
 * 格子怎么算（与引擎同一套判据）在 `./matrix.test.ts`，这里只测插件画出来的东西与数据接对了头。
 */
import type {
  Actor,
  ArtifactView,
  Comment,
  MemberView,
  ProjectCtx,
  ThreadView,
  Version,
} from "@kanyun-ai-infra/band-plugin-sdk";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommentMatrix } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
let host: HTMLElement | undefined;
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  host?.remove();
  host = undefined;
});

const zhou = (): Actor => ({ kind: "human", id: "zhou" });
const chen = (): Actor => ({ kind: "human", id: "chen" });
const wang = (): Actor => ({ kind: "human", id: "wang" });

const artifacts: ArtifactView[] = [
  {
    id: "a1",
    name: "应用",
    artifactType: "app",
    stage: "scope",
    key: "main",
  } as ArtifactView,
];

const day = (n: number) => `2026-11-${String(10 + n).padStart(2, "0")}T08:00:00.000Z`;

const version = (n: number, author: Actor = zhou()): Version =>
  ({
    id: `v${n}`,
    artifactId: "a1",
    hash: String(n).repeat(64),
    entries: [
      {
        path: "app.txt",
        sha256: "a".repeat(64),
        size: 1,
        mime: "text/plain",
        storage: "store",
        ref: `r${n}`,
      },
    ],
    provenance: [{ inputs: [], at: day(n) }],
    author,
    meta: { label: `v${n}` },
    createdAt: day(n),
  }) as Version;

const thread = (
  mark: number,
  anchorVersion: string,
  status: ThreadView["status"] = "open",
): ThreadView =>
  ({
    id: `t${mark}`,
    projectId: "p1",
    runId: "r1",
    artifactId: "a1",
    anchorId: `an${mark}`,
    mark,
    status,
    createdBy: wang(),
    createdAt: "2026-11-11T09:00:00.000Z",
    updatedAt: "2026-11-11T09:00:00.000Z",
    anchor: { id: `an${mark}`, versionId: anchorVersion, kind: "artifact", payload: {} },
    excerpt: `意见 ${mark}`,
  }) as ThreadView;

const receipt = (threadId: string, versionId: string, at: string): Comment =>
  ({
    id: `r-${threadId}`,
    threadId,
    kind: "receipt",
    author: zhou(),
    body: "已处理",
    mentions: [],
    receipt: { outcome: "changed", files: [], versionId },
    createdAt: at,
  }) as Comment;

const members: MemberView[] = [
  { actor: { kind: "human", id: "wang" }, displayName: "王敏", roles: [] },
  { actor: { kind: "human", id: "zhou" }, displayName: "周航", roles: [] },
  { actor: { kind: "human", id: "chen" }, displayName: "陈一", roles: [] },
  { actor: { kind: "agent", id: "rondo" }, displayName: "Rondo", roles: [] },
] as MemberView[];

function eventBus() {
  return {
    subscribe: (_pattern: string, _fn: () => void) => () => {},
  };
}

function ctxWith(
  o: {
    versions?: Version[];
    threads?: ThreadView[];
    comments?: Record<string, Comment[]>;
    artifacts?: ArtifactView[];
    canReadThreads?: boolean;
  } = {},
): ProjectCtx {
  const open = vi.fn();
  return {
    project: {
      id: "p1",
      slug: "p1",
      access: "member",
      canReadThreads: o.canReadThreads ?? true,
      views: {},
    },
    events: eventBus(),
    artifacts: { list: async () => o.artifacts ?? artifacts },
    version: { list: async () => o.versions ?? [version(1), version(2)] },
    threads: {
      list: async () => o.threads ?? [],
      comments: async (id: string) => o.comments?.[id] ?? [],
      open,
    },
    members: { list: async () => members },
    __open: open,
  } as unknown as ProjectCtx;
}

async function mount(ctx: ProjectCtx, config: Record<string, unknown>): Promise<HTMLElement> {
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  const root = createRoot(el);
  roots.push(root);
  await act(async () => {
    root.render(<CommentMatrix ctx={ctx} config={config} />);
  });
  await act(async () => {});
  return el;
}

const text = (el: HTMLElement) => el.textContent ?? "";

describe("意见 × 版本面板", () => {
  it("列头是版本与交付人；格子按记录写说处理了、确认、还没好、待处理", async () => {
    const threads = [thread(1, "v1", "awaiting_confirm"), thread(2, "v1", "open"), thread(3, "v1")];
    const comments: Record<string, Comment[]> = {
      t1: [receipt("t1", "v2", "2026-11-12T09:00:00.000Z")],
      t2: [
        receipt("t2", "v2", "2026-11-12T09:00:00.000Z"),
        {
          id: "s2",
          threadId: "t2",
          kind: "system",
          author: chen(),
          body: "打回处理",
          mentions: [],
          system: {
            type: "receipt.rejected",
            receiptCommentId: "r-t2",
            versionId: "v2",
            by: "chen",
          },
          createdAt: "2026-11-12T10:00:00.000Z",
        } as Comment,
      ],
    };
    const el = await mount(ctxWith({ threads, comments }), { artifact: "app" });
    const body = text(el);
    expect(body).toContain("意见 × 版本");
    expect(body).toContain("应用");
    expect(body).toContain("周航 交的");
    expect(body).toContain("周航 说处理了 · 待确认");
    expect(body).toContain("还没好 · 陈一");
    expect(body).toContain("待处理");
    expect(body).toContain("新出现");
    expect(body).toContain("v2：说处理了 1 · 确认 0 · 还没好 1 · 待处理 1");
  });

  it("本人确认不写「代」；真代确认同时写操作者与被代的人", async () => {
    const threads = [thread(1, "v1", "resolved"), thread(2, "v1", "resolved")];
    const comments: Record<string, Comment[]> = {
      // 引擎在本人确认时也写 for（默认确认人），写侧不改：格子只标确认人
      t1: [
        receipt("t1", "v2", "2026-11-12T09:00:00.000Z"),
        {
          id: "s1",
          threadId: "t1",
          kind: "system",
          author: wang(),
          body: "确认处理完成",
          mentions: [],
          system: {
            type: "receipt.confirmed",
            receiptCommentId: "r-t1",
            versionId: "v2",
            by: "wang",
            for: wang(),
          },
          createdAt: "2026-11-12T10:00:00.000Z",
        } as Comment,
      ],
      // 陈一替王敏点：两样都写
      t2: [
        receipt("t2", "v2", "2026-11-12T09:00:00.000Z"),
        {
          id: "s2",
          threadId: "t2",
          kind: "system",
          author: chen(),
          body: "确认处理完成",
          mentions: [],
          system: {
            type: "receipt.confirmed",
            receiptCommentId: "r-t2",
            versionId: "v2",
            by: "chen",
            for: wang(),
          },
          createdAt: "2026-11-12T10:00:00.000Z",
        } as Comment,
      ],
    };
    const el = await mount(ctxWith({ threads, comments }), { artifact: "app" });
    const cells = [...el.querySelectorAll("td .chip.s-approved")].map((c) =>
      (c.textContent ?? "").trim(),
    );
    expect(cells).toEqual(["确认 · 王敏", "确认 · 陈一（代王敏）"]);
  });

  it("点一行请锁定的评论框打开那条意见", async () => {
    const ctx = ctxWith({ threads: [thread(1, "v1")] });
    const el = await mount(ctx, { artifact: "app" });
    const button = el.querySelector<HTMLButtonElement>(".band-comment-matrix-open");
    expect(button?.textContent).toContain("#1");
    await act(async () => button?.click());
    expect((ctx as unknown as { __open: ReturnType<typeof vi.fn> }).__open).toHaveBeenCalledWith(
      "t1",
    );
  });

  it("groupBy: openedOn 按提出的版本分组，新的在前；组标题是 tbody 的 rowgroup 表头", async () => {
    const el = await mount(ctxWith({ threads: [thread(1, "v1"), thread(2, "v2")] }), {
      artifact: "app",
      groupBy: "openedOn",
    });
    // 一组一个 tbody，组标题是它第一行的 th（scope=rowgroup）
    const bodies = [...el.querySelectorAll("tbody.band-comment-matrix-group")];
    expect(bodies).toHaveLength(2);
    const groups = bodies.map((b) =>
      text(b.querySelector("th[scope=rowgroup]") as HTMLElement).replace(/\s+/g, ""),
    );
    expect(groups).toEqual(["v2提的1条", "v1提的1条"]);
  });

  it("版本多时只画最近 8 列，「全部 N 版」展开回看更早的版本", async () => {
    const versions = Array.from({ length: 10 }, (_, i) => version(i + 1));
    const el = await mount(ctxWith({ versions, threads: [thread(1, "v1")] }), {
      artifact: "app",
    });
    const labels = () =>
      [...el.querySelectorAll("thead th")].slice(2).map((th) => th.firstChild?.textContent ?? "");
    expect(labels()).toEqual(["v3", "v4", "v5", "v6", "v7", "v8", "v9", "v10"]);
    const toggle = [...el.querySelectorAll("button")].find((b) => text(b).trim() === "全部 10 版");
    expect(toggle).toBeTruthy();
    await act(async () => toggle?.click());
    expect(labels()[0]).toBe("v1");
    expect(labels()).toHaveLength(10);
  });

  it("没配 artifact 时说清在 views 里怎么配；产物还没有时说产物", async () => {
    const unset = await mount(ctxWith(), {});
    expect(text(unset)).toContain("artifactTypes");
    const missing = await mount(
      ctxWith({ artifacts: [{ ...artifacts[0], artifactType: "summary" } as ArtifactView] }),
      { artifact: "app" },
    );
    expect(text(missing)).toContain("还没有「app」这个产物");
  });

  it("读不到意见的成员看不到空格子，只看到一句说明", async () => {
    const el = await mount(ctxWith({ canReadThreads: false }), { artifact: "app" });
    expect(text(el)).toContain("你看不到这个项目的意见");
    expect(el.querySelector("table")).toBeNull();
  });
});
