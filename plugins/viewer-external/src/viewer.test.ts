// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type Anchor,
  type LockedProjectCtx,
  ManifestSchema,
  type SelectionChange,
  type ThreadView,
  type Version,
} from "@kanyun-ai-infra/band-plugin-sdk";
import {
  TESTBED_LOCKED,
  TESTBED_PROJECT,
  type Testbed,
  createTestbed,
} from "@kanyun-ai-infra/band-plugin-testbed";
import type { FixtureData } from "@kanyun-ai-infra/band-plugin-testbed/fixture";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { EXTERNAL_SNAPSHOT_MIME } from "../external";
import plugin from "../index";

// 只断言调了 scrollIntoPanel、怎么调的；它自己怎么只滚一层见 packages/design/src/scroll.test.ts
const { scrollIntoPanel } = vi.hoisted(() => ({ scrollIntoPanel: vi.fn() }));
vi.mock("band-design/display", async (load) => ({ ...(await load<object>()), scrollIntoPanel }));

const manifest = ManifestSchema.parse(
  parse(readFileSync(join(dirname(import.meta.dirname), "plugin.yaml"), "utf8")),
);
const packageJson = JSON.parse(
  readFileSync(join(dirname(import.meta.dirname), "package.json"), "utf8"),
);

const version = (id: string, at: string): Version => ({
  id,
  artifactId: "copy",
  hash: id.padStart(64, "0"),
  entries: [
    {
      path: "poster.json",
      mime: EXTERNAL_SNAPSHOT_MIME,
      sha256: "0".repeat(64),
      size: 1,
      storage: "external",
      ref: id,
    },
  ],
  provenance: [{ inputs: [], at }],
  author: { kind: "agent", id: "rondo" },
  createdAt: at,
});

const thread = (id: string, mark: number, payload: Record<string, unknown>): ThreadView => ({
  id,
  projectId: "p",
  runId: "r",
  artifactId: "copy",
  anchorId: `an-${id}`,
  mark,
  status: "open",
  createdBy: { kind: "human", id: "fa" },
  createdAt: "2026-10-21T09:00:00.000Z",
  updatedAt: "2026-10-21T09:00:00.000Z",
  anchor: { id: `an-${id}`, versionId: "v1", kind: "external-block", payload },
  excerpt: `意见${mark}`,
});

const doc = (blocks: [string, string][]) =>
  JSON.stringify({
    source: {
      platform: "shimo",
      url: "https://shimo.im/docs/poster",
      title: "双十一海报文案",
      fetchedAt: "2026-10-20T16:30:00Z",
    },
    blocks: blocks.map(([id, text], i) => ({ id, kind: i === 0 ? "heading" : "paragraph", text })),
  });

const anchorOf = (t: ThreadView | undefined) => t?.anchor as Anchor;
const box = (left: number, top: number, width: number, height: number): DOMRect =>
  ({
    left,
    top,
    width,
    height,
    x: left,
    y: top,
    right: left + width,
    bottom: top + height,
  }) as DOMRect;

let bed: Testbed | undefined;
afterEach(() => {
  bed?.dispose();
  bed = undefined;
  document.getSelection()?.removeAllRanges();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const v1 = version("v1", "2026-10-20T00:00:00.000Z");
const v2 = version("v2", "2026-10-21T00:00:00.000Z");
const p = { path: "poster.json" };
const data: FixtureData = {
  projectId: "p",
  runId: "r",
  versions: [v1, v2],
  files: {
    v1: {
      "poster.json": doc([
        ["h", "双十一狂欢"],
        ["b1", "全网最低价，买到就是赚到"],
        ["b2", "国家级品质，根治脱发"],
      ]),
    },
    // 第二版：b1 前面加了字（原文挪位），b2 被删
    v2: {
      "poster.json": doc([
        ["h", "双十一狂欢"],
        ["b1", "限时：全网最低价，买到就是赚到"],
      ]),
    },
  },
  threads: [
    thread("t1", 1, { ...p, blockId: "b1", start: 0, end: 5, quote: "全网最低价" }),
    thread("t2", 2, { ...p, blockId: "b1", start: 0, end: 3, quote: "保证有效" }),
    thread("t3", 3, { ...p, blockId: "b2" }),
    thread("t4", 4, { path: "gone.json", blockId: "b1" }),
    thread("t5", 5, { blockId: "b1" }),
  ],
};

const THREADS = data.threads as ThreadView[];

/** 把查看器挂上：shown 是查看器显示的版本，permissions 是当前成员的权限。 */
async function setup(
  shown: Version = v2,
  permissions = ["comment"],
  fixture = data,
  config?: Record<string, unknown>,
) {
  const b = await createTestbed({
    plugins: [{ packageJson, manifest, module: plugin }],
    data: fixture,
    member: { permissions },
    version: shown,
  });
  expect(b.diagnostics.filter((d) => d.level === "error")).toEqual([]);
  const root = b.mount("@kanyun-ai-infra/band-project/viewers", {
    key: "external",
    owner: {
      projectId: TESTBED_PROJECT,
      artifactId: "copy",
      artifactType: "external",
      versionId: shown.id,
    },
    version: shown,
    ...(config ? { config } : {}),
  });
  /** 别的插件（意见栏、时间轴……）看到与写的共享选中；`changes` 记每次变化与来源。 */
  const selection = b.ctx(TESTBED_LOCKED).selection;
  const changes: SelectionChange[] = [];
  selection.subscribe((c) => changes.push(c));
  bed = b;
  return {
    /** 查看器登记的锚点宿主，锁定插件读到的那份。 */
    hostOf: () =>
      (b.ctx(TESTBED_LOCKED) as LockedProjectCtx).collab.anchors
        .hosts()
        .find((h) => h.plugin === packageJson.name),
    selection,
    changes,
    root,
    requests: b.requests,
    settle: b.settle,
    transport: b.transport,
    unmount: () => b.unmount(root),
  };
}

const block = (root: HTMLElement, id: string) =>
  root.querySelector<HTMLElement>(`.bx-block[data-id="${id}"]`);
const button = (scope: HTMLElement | null, text: RegExp) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((b) => text.test(b.textContent ?? "")) as
    | HTMLButtonElement
    | undefined;

describe("外部文档查看器", () => {
  it("清单与模块对得上", () => {
    expect((manifest.contributes ?? []).map((c) => c.id)).toEqual(
      Object.keys(plugin.surfaces ?? {}),
    );
  });

  it("显示来源与正文；登记锚点宿主：意见按原文定位，原文改了按块挂，块没了、文件没了、payload 不全的算孤儿", async () => {
    // 抓取时间按本地时区：钉北京时区，UTC 16:30 显示成北京第二天 00:30
    vi.stubEnv("TZ", "Asia/Shanghai");
    const { root, settle, hostOf } = await setup();
    await settle();
    const src = root.querySelector(".bx-source")?.textContent ?? "";
    expect(src).toContain("双十一海报文案");
    expect(src).toContain("来自石墨");
    expect(src).toContain("快照于 10-21 00:30");
    expect(root.querySelector<HTMLAnchorElement>(".bx-source a")?.href).toBe(
      "https://shimo.im/docs/poster",
    );
    expect(block(root, "h")?.dataset.kind).toBe("heading");
    // 意见编号与高亮由评论插件画，查看器里没有
    expect(root.querySelector(".bx-pin, mark")).toBeNull();
    const host = hostOf();
    expect(host?.kinds).toEqual(["external-block"]);
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue(box(100, 50, 600, 400));
    vi.spyOn(block(root, "b1") as HTMLElement, "getBoundingClientRect").mockReturnValue(
      box(112, 90, 560, 24),
    );
    // jsdom 不排版：一段字的矩形按它在块里的偏移假造一个
    const rects = vi.fn((r: Range) => [box(120 + r.startOffset * 10, 92, 50, 20)]);
    Range.prototype.getClientRects = function (this: Range) {
      return rects(this) as unknown as DOMRectList;
    };
    const at = (id: string) => host?.locate(anchorOf(THREADS.find((t) => t.id === id)));
    // 「全网最低价」在新版里往后挪了三个字
    // 第一个矩形没有面积：意见编号落在块的右上角，高亮落在那几个字上
    expect(at("t1")).toEqual({
      at: "rects",
      rects: [
        { x: 572, y: 40, width: 0, height: 0 },
        { x: 50, y: 42, width: 50, height: 20 },
      ],
    });
    expect(at("t2")).toEqual({
      at: "rects",
      rects: [{ x: 12, y: 40, width: 560, height: 24 }],
      status: "changed",
    });
    for (const id of ["t3", "t4", "t5"]) expect(at(id)).toEqual({ at: "none" });
  });

  it("跳转：读完快照再把块滚进面板（看得见就不滚）；孤儿跳不过去", async () => {
    const { settle, hostOf } = await setup();
    await settle();
    scrollIntoPanel.mockClear();
    const host = hostOf();
    await expect(host?.reveal(anchorOf(THREADS[0]))).resolves.toBe(true);
    expect(scrollIntoPanel).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.not.objectContaining({ block: expect.anything() }),
    );
    await expect(host?.reveal(anchorOf(THREADS[2]))).resolves.toBe(false);
  });

  it("只给内容的分享页（config.bare）：只放来源与正文，没有「对选中文字评论」与每段的「评论」", async () => {
    const t = await setup(v2, ["comment"], data, { bare: true, compare: false, edit: false });
    await t.settle();
    expect(t.root.querySelectorAll(".bx-block").length).toBeGreaterThan(0);
    expect(t.root.querySelector(".bx-text")).not.toBeNull();
    expect((t.root.querySelector(".bx-bar") as HTMLElement).hidden).toBe(true);
    expect(t.root.querySelector(".bx-add")).toBeNull();
    // 藏起来的「对选中文字评论」也不能被点出意见：选中一段文字后它仍是禁用，强点也不开评论框
    const node = block(t.root, "b1")?.querySelector(".bx-text")?.firstChild as Text;
    const range = document.createRange();
    range.setStart(node, 9);
    range.setEnd(node, 13);
    document.getSelection()?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    const onSel = button(t.root.querySelector(".bx-bar"), /对选中文字评论/);
    expect(onSel?.disabled).toBe(true);
    onSel?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(t.requests.filter((x) => x.type === "thread.openAt")).toEqual([]);
    document.getSelection()?.removeAllRanges();
  });

  it("块旁提意见挂整块；选中文字提意见带块内区间和原文", async () => {
    const { root, requests, settle } = await setup();
    await settle();
    button(block(root, "h"), /评论/)?.click();
    const whole = requests.find((x) => x.type === "thread.openAt");
    expect(whole?.type === "thread.openAt" && whole.anchor).toMatchObject({
      kind: "external-block",
      versionId: "v2",
      payload: { path: "poster.json", blockId: "h", label: "双十一狂欢" },
    });

    const text = block(root, "b1")?.querySelector(".bx-text");
    const node = text?.firstChild as Text;
    const range = document.createRange();
    range.setStart(node, 9);
    range.setEnd(node, 13);
    document.getSelection()?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    const onSel = button(root.querySelector(".bx-bar"), /对选中文字评论/);
    expect(onSel?.disabled).toBe(false);
    onSel?.click();
    const sel = requests.filter((x) => x.type === "thread.openAt").at(-1);
    expect(sel?.type === "thread.openAt" && sel.anchor.payload).toMatchObject({
      path: "poster.json",
      blockId: "b1",
      start: 9,
      end: 13,
      quote: "买到就是",
    });
  });

  it("三击选中整段（起点是段落元素、终点落到下一段开头）也能提意见；版本事件重画后选中还在", async () => {
    const { root, transport, settle } = await setup();
    await settle();
    const text = block(root, "h")?.querySelector(".bx-text");
    const next = block(root, "b1")?.querySelector(".bx-text");
    if (!text || !next) throw new Error("缺段落");
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(next, 0);
    document.getSelection()?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    const onSel = () => button(root.querySelector(".bx-bar"), /对选中文字评论/);
    expect(onSel()?.disabled).toBe(false);

    transport.emit("version.created", { versionId: "v2" });
    await settle();
    expect(document.getSelection()?.toString()).toBe("双十一狂欢");
    expect(onSel()?.disabled).toBe(false);
  });

  it("别的插件选中 external-block 锚点时滚到那一块，选中清空时取消", async () => {
    const { selection, root, settle } = await setup();
    await settle();
    const anchor = {
      id: "x",
      versionId: "v2",
      kind: "external-block" as const,
      payload: { path: "poster.json", blockId: "b1" },
    };
    selection.set({ kind: "anchor", anchor });
    expect(block(root, "b1")?.dataset.focus).toBe("true");
    expect(block(root, "h")?.dataset.focus).toBe("false");
    selection.set({
      kind: "anchor",
      anchor: { ...anchor, payload: { path: "other.json", blockId: "h" } },
    });
    expect(block(root, "b1")?.dataset.focus).toBe("true");
    selection.set(null);
    expect(root.querySelectorAll('[data-focus="true"]')).toHaveLength(0);
  });

  it("旧版本也能提意见并标出在看旧版本（DESIGN.md）；没有评论权限不能提", async () => {
    const old = await setup(v1);
    await old.settle();
    expect(button(block(old.root, "b2"), /评论/)?.disabled).toBe(false);
    expect(old.root.textContent).toContain("正在看旧版本");
    bed?.dispose();
    const ro = await setup(v2, []);
    await ro.settle();
    expect(button(block(ro.root, "b1"), /评论/)?.disabled).toBe(true);
  });

  it("最新只认产物的最新指针：指针移回 v1 后，创建最晚的 v2 成了旧版本，v1 不再标旧", async () => {
    const { root, settle, transport } = await setup(v1);
    await settle();
    expect(root.textContent).toContain("正在看旧版本");
    const listArtifacts = transport.listArtifacts.bind(transport);
    transport.listArtifacts = async () =>
      (await listArtifacts()).map((a) => ({
        ...a,
        latest: { ...a.latest, at: a.latest?.at ?? "", versionId: v1.id },
      }));
    transport.emit("version.created", { versionId: v2.id });
    await settle();
    expect(root.textContent).not.toContain("正在看旧版本");
  });

  it("快照格式不对时把原因告诉作者", async () => {
    const { root, settle } = await setup(v1, [], {
      ...data,
      files: { v1: { "poster.json": "{}" } },
    });
    await settle();
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      "poster.json 不是外部文档快照（source）：Invalid input: expected object, received undefined",
    );
  });

  it("卸载时把界面一起拿掉", async () => {
    const { root, settle, unmount } = await setup();
    await settle();
    unmount();
    expect(root.children.length).toBe(0);
  });
});
