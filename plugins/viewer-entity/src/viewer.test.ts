// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type Anchor,
  type LockedProjectCtx,
  ManifestSchema,
  type ThreadView,
  type Version,
} from "@kanyun-ai-infra/band-plugin-sdk";
import {
  DOCK_BUTTONS_SERVICE,
  STUB_CONTRIBUTOR,
  TESTBED_LOCKED,
  TESTBED_PROJECT,
  type Testbed,
  type TestbedPlugin,
  createTestbed,
  fakeDockButtons,
  settle,
  stubContributor,
} from "@kanyun-ai-infra/band-plugin-testbed";
import type { FixtureData } from "@kanyun-ai-infra/band-plugin-testbed/fixture";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import plugin, { APPEARANCES_SLOT, type EntityAppearancesOwner, TOOLBAR_SLOT } from "../index";

/** 项目页 `dock-buttons` 服务的替身：每次 setup 换一份，记下按钮要开的停靠位。 */
let dock = fakeDockButtons();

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
  artifactId: "cast",
  hash: id.padStart(64, "0"),
  entries: [
    {
      path: "cast.json",
      mime: "application/json",
      sha256: "0".repeat(64),
      size: 1,
      storage: "git",
      ref: id,
    },
    { path: "li.png", mime: "image/png", sha256: "0".repeat(64), size: 1, storage: "git", ref: id },
  ],
  provenance: [{ inputs: [], at }],
  author: { kind: "agent", id: "rondo" },
  createdAt: at,
});

const thread = (id: string, mark: number, payload: Record<string, unknown>): ThreadView => ({
  id,
  projectId: "p",
  runId: "r",
  artifactId: "cast",
  anchorId: `an-${id}`,
  mark,
  status: "open",
  createdBy: { kind: "human", id: "li" },
  createdAt: "2026-10-21T09:00:00.000Z",
  updatedAt: "2026-10-21T09:00:00.000Z",
  anchor: { id: `an-${id}`, versionId: "v1", kind: "entity", payload },
  excerpt: `意见${mark}`,
});

const cast = (ids: string[]) =>
  JSON.stringify({
    entityType: "character",
    items: ids.map((id) => ({
      id,
      title: id === "li" ? "李老师" : id,
      ...(id === "li"
        ? {
            image: "li.png",
            summary: "班主任",
            fields: { 主角: true, 反派: false, 年龄: 35, 种类: "人", 出场: "镜头 1、2" },
          }
        : {}),
    })),
  });

const beds: Testbed[] = [];
afterEach(() => {
  for (const b of beds.splice(0)) b.dispose();
});

const E = { path: "cast.json", entityType: "character" };
const data = () => [
  thread("t1", 1, { ...E, id: "li", label: "李老师" }),
  thread("t2", 2, { ...E, id: "li" }),
  thread("t3", 3, { ...E, id: "wang" }),
  thread("t4", 4, { ...E, path: "gone.json", id: "li" }),
  thread("t5", 5, { id: "li" }),
];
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
/** 查看器登记的锚点宿主，锁定插件读到的那份。 */
const hostOf = (bed: Testbed) =>
  (bed.ctx(TESTBED_LOCKED) as LockedProjectCtx).collab.anchors
    .hosts()
    .find((h) => h.plugin === packageJson.name);

async function setup(
  shown: "v1" | "v2" = "v2",
  permissions = ["comment"],
  extra: TestbedPlugin[] = [],
  /** 版本里再放一份实体集合 crew.json（赵师傅）；`"unreadable"` 时清单里有、文件读不出来。 */
  crew: boolean | "unreadable" = false,
  twoImages = false,
  config?: Record<string, unknown>,
  /** 宿主有没有 `dock-buttons` 服务；false 是旧框架。 */
  buttons = true,
) {
  const v1 = version("v1", "2026-10-20T00:00:00.000Z");
  const v2 = version("v2", "2026-10-21T00:00:00.000Z");
  const crewJson = JSON.stringify({ entityType: "crew", items: [{ id: "zhao", title: "赵" }] });
  if (crew)
    v2.entries.push({ ...(v2.entries[0] as Version["entries"][number]), path: "crew.json" });
  if (twoImages)
    v2.entries.push({ ...(v2.entries[1] as Version["entries"][number]), path: "xiao.png" });
  const fixture: FixtureData = {
    projectId: "p",
    runId: "r",
    versions: [v1, v2],
    files: {
      v1: { "cast.json": cast(["li", "xiao", "wang"]), "li.png": new Uint8Array([0]) },
      // 第二版删掉了王老师
      v2: {
        "cast.json": cast(["li", "xiao"]),
        "li.png": new Uint8Array([0]),
        ...(crew === true ? { "crew.json": crewJson } : {}),
        ...(twoImages
          ? {
              "cast.json": JSON.stringify({
                entityType: "character",
                items: [
                  { id: "li", title: "李老师", image: "li.png" },
                  { id: "xiao", title: "小林", image: "xiao.png" },
                ],
              }),
              "xiao.png": new Uint8Array([0]),
            }
          : {}),
      },
    },
    threads: data(),
  };
  const v = shown === "v1" ? v1 : v2;
  dock = fakeDockButtons();
  const bed = await createTestbed({
    ...(buttons ? { services: { [DOCK_BUTTONS_SERVICE]: dock.service } } : {}),
    plugins: [{ packageJson, manifest, module: plugin }, ...extra],
    data: fixture,
    member: { id: "li", displayName: "李然", permissions },
    version: v,
  });
  beds.push(bed);
  expect(bed.diagnostics.filter((d) => d.level === "error")).toEqual([]);
  const root = bed.mount("@kanyun-ai-infra/band-project/viewers", {
    key: "entity",
    owner: {
      projectId: TESTBED_PROJECT,
      artifactId: "cast",
      artifactType: "cast",
      versionId: v.id,
    },
    version: v,
    ...(config ? { config } : {}),
  });
  /** 别的插件（意见栏、时间轴……）看到与写的共享选中。 */
  const selection = bed.ctx(TESTBED_LOCKED).selection;
  const requests = bed.requests;
  const dispose = () => bed.unmount(root);
  return { bed, selection, root, requests, dispose };
}

const card = (root: HTMLElement, id: string) =>
  root.querySelector<HTMLElement>(`.be-card[data-id="${id}"]`);
const button = (scope: HTMLElement | null, text: RegExp) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((b) => text.test(b.textContent ?? "")) as
    | HTMLButtonElement
    | undefined;

/** 往查看器工具栏贡献两个按钮：一个开停靠位，一个没写 `dock`（禁用）。 */
const toolbarContributor = (slot: string) =>
  stubContributor(
    [
      { slot, id: "glossary", label: "术语表", dock: "glossary" },
      { slot, id: "info", label: "只读" },
    ],
    { peers: ["@kanyun-ai-infra/band-project"] },
  );

describe("只给内容的分享页", () => {
  it("config.bare：只放卡片，没有每张卡的「评论」，别的插件往工具栏贡献的按钮也不画", async () => {
    const { root, bed } = await setup(
      "v2",
      ["comment"],
      [toolbarContributor(TOOLBAR_SLOT)],
      false,
      false,
      { bare: true, compare: false, edit: false },
    );
    await bed.settle();
    expect(card(root, "li")).not.toBeNull();
    expect(root.querySelector(".be-add")).toBeNull();
    expect(button(root, /^评论$/)).toBeUndefined();
    expect(button(root, /术语表/)).toBeUndefined();
    expect(root.querySelector<HTMLElement>(".be-tools")?.hidden).toBe(true);
  });
});

describe("实体集合查看器自己滚", () => {
  // 宿主把查看器挂进 min-height: 0 的栏里、整页不滚：超出一屏的条目只能靠查看器根节点自己滚。
  // testing 上 AI 短片「角色与风格」第二个角色、风格参考整块够不着（.be-root overflow visible，scrollHeight 1325 > 730）
  it("根节点 overflow 是 auto、能收缩到栏高，滚到头不带动外层", async () => {
    const { root } = await setup();
    await settle();
    expect(root.querySelector(".be-root")).not.toBeNull();
    // jsdom 解析不了这份样式表（含 @container），getComputedStyle 读不到：直接看查看器注入的 .be-root 规则
    const css = [...root.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n");
    const rule = /\.be-root\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/overflow:\s*auto/);
    expect(rule).toMatch(/min-height:\s*0/);
    expect(rule).toMatch(/overscroll-behavior:\s*contain/);
    // 内容少于一屏时条目贴顶排，不被 grid 拉伸撑满
    expect(rule).toMatch(/align-content:\s*start/);
  });
});

describe("实体集合查看器", () => {
  it("工具栏插槽：没有贡献时整行不占位", async () => {
    const { bed } = await setup("v2", ["comment"], []);
    await bed.settle();
    expect(
      document.querySelector<HTMLElement>('[role="toolbar"][aria-label="实体集合工具"]')?.hidden,
    ).toBe(true);
  });

  it("工具栏插槽：贡献画成按钮，点了经 dock 服务开贡献者的停靠位；没写 dock 的禁用", async () => {
    const { bed } = await setup("v2", ["comment"], [toolbarContributor(TOOLBAR_SLOT)]);
    await bed.settle();
    const bar = document.querySelector<HTMLElement>('[role="toolbar"][aria-label="实体集合工具"]');
    expect(bar?.hidden).toBe(false);
    const buttons = [...(bar?.querySelectorAll("button") ?? [])];
    expect(buttons.map((b) => [b.textContent, b.disabled])).toEqual([
      ["术语表", false],
      ["只读", true],
    ]);
    buttons[0]?.click();
    // 按钮由项目页的 `dock-buttons` 服务画（测试台替身），点了要开贡献者的停靠位
    expect(dock.opened).toEqual([`${STUB_CONTRIBUTOR}/glossary`]);
  });

  it("宿主没有 dock-buttons 服务（旧框架）：有贡献也不画、整行不占位，不报错", async () => {
    const { bed } = await setup(
      "v2",
      ["comment"],
      [toolbarContributor(TOOLBAR_SLOT)],
      false,
      false,
      undefined,
      false,
    );
    await bed.settle();
    const bar = document.querySelector<HTMLElement>('[role="toolbar"][aria-label="实体集合工具"]');
    expect(bar?.hidden).toBe(true);
    expect(bar?.childElementCount).toBe(0);
    expect(bed.diagnostics.filter((d) => d.level === "error")).toEqual([]);
  });

  it("清单与模块对得上", () => {
    expect((manifest.contributes ?? []).map((c) => c.id)).toEqual(
      Object.keys(plugin.surfaces ?? {}),
    );
  });

  it("一张卡片一个实体；登记锚点宿主，意见落在卡片上，实体没了、文件没了、payload 不全的算孤儿", async () => {
    const { bed, root } = await setup();
    await settle();
    expect([...root.querySelectorAll(".be-card")].map((c) => c.getAttribute("aria-label"))).toEqual(
      ["李老师", "xiao"],
    );
    expect(card(root, "li")?.querySelector("img")?.getAttribute("src")).toMatch(
      /^(blob:|fixture:)/,
    );
    // 意见编号由评论插件画，查看器里没有
    expect(root.querySelector(".be-pin")).toBeNull();
    const host = hostOf(bed);
    expect(host?.kinds).toEqual(["entity"]);
    expect(host?.mount).toBe(root);
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue(box(100, 50, 600, 400));
    vi.spyOn(card(root, "li") as HTMLElement, "getBoundingClientRect").mockReturnValue(
      box(112, 62, 200, 120),
    );
    const at = (id: string) => host?.locate(anchorOf(data().find((t) => t.id === id)));
    expect(at("t1")).toEqual({ at: "rects", rects: [{ x: 12, y: 12, width: 200, height: 120 }] });
    expect(at("t3")).toEqual({ at: "none" });
    expect(at("t4")).toEqual({ at: "none" });
    expect(at("t5")).toEqual({ at: "none" });
  });

  it("文件读不出来：上面的意见不再「等一等」，算找不到原位置", async () => {
    const { bed, root } = await setup("v2", ["comment"], [], "unreadable");
    await settle();
    button(root.querySelector(".be-tabs"), /crew\.json/)?.click();
    await settle();
    const zhao: Anchor = {
      id: "z1",
      versionId: "v2",
      kind: "entity",
      payload: { path: "crew.json", entityType: "crew", id: "zhao" },
    };
    expect(hostOf(bed)?.locate(zhao)).toEqual({ at: "none" });
  });

  it("跳转：别的文件上的意见先换文件，读完再滚到卡片；孤儿跳不过去", async () => {
    const { bed, root } = await setup("v2", ["comment"], [], true);
    await settle();
    const host = hostOf(bed);
    const other = {
      id: "o",
      versionId: "v2",
      kind: "entity",
      payload: { path: "crew.json", entityType: "crew", id: "zhao", label: "赵" },
    };
    expect(host?.locate(other)).toEqual({ at: "elsewhere" });
    scrollIntoPanel.mockClear();
    await expect(host?.reveal(other)).resolves.toBe(true);
    expect(root.querySelector('.be-tabs button[aria-pressed="true"]')?.textContent).toBe(
      "crew.json",
    );
    expect(scrollIntoPanel).toHaveBeenCalledTimes(1);
    await expect(
      host?.reveal({ ...other, payload: { ...other.payload, id: "nobody" } }),
    ).resolves.toBe(false);
  });

  it("点卡片写共享选中；别的插件选中同类实体时高亮", async () => {
    const { selection, root } = await setup();
    await settle();
    card(root, "xiao")?.click();
    expect(selection.get()).toEqual({
      kind: "entity",
      entityType: "character",
      id: "xiao",
      artifactId: "cast",
    });
    expect(card(root, "xiao")?.getAttribute("aria-selected")).toBe("true");
    selection.set({ kind: "entity", entityType: "character", id: "li" });
    expect(card(root, "li")?.getAttribute("aria-selected")).toBe("true");
    expect(card(root, "xiao")?.getAttribute("aria-selected")).toBe("false");
    selection.set({ kind: "entity", entityType: "shot", id: "xiao" });
    expect(card(root, "li")?.getAttribute("aria-selected")).toBe("true");
    selection.set(null);
    expect(root.querySelectorAll('[aria-selected="true"]')).toHaveLength(0);
  });

  it("角色卡：图在左、文字在右；布尔为真写成标题旁的字段名小标，为假不显示，不出现 true / false", async () => {
    const { root } = await setup();
    await settle();
    const li = card(root, "li");
    // 有图的卡分两栏：左边图，右边标题、说明、字段、操作
    expect(li?.dataset.image).toBe("true");
    expect(li?.querySelector(":scope > button > img")).not.toBeNull();
    const body = li?.querySelector(":scope > .be-body");
    expect(body?.querySelector("strong")?.textContent).toBe("李老师");
    expect([...(body?.querySelectorAll(".be-title .tag") ?? [])].map((t) => t.textContent)).toEqual(
      ["主角"],
    );
    expect([...(body?.querySelectorAll("dt") ?? [])].map((t) => t.textContent)).toEqual([
      "年龄",
      "种类",
      "出场",
    ]);
    expect(li?.textContent).not.toMatch(/true|false|反派/);
    // 没图的卡一栏，不留图的空位
    const xiao = card(root, "xiao");
    expect(xiao?.dataset.image).toBeUndefined();
    expect(xiao?.querySelector(".be-title .tag")).toBeNull();
    expect(xiao?.querySelector("dl")).toBeNull();
  });

  it("图解码失败（地址取到了、图坏了）：卡回到一栏，重画也不再用这张坏图", async () => {
    const { root, bed } = await setup();
    await settle();
    card(root, "li")?.querySelector("img")?.dispatchEvent(new Event("error"));
    expect(card(root, "li")?.querySelector("img")).toBeNull();
    expect(card(root, "li")?.dataset.image).toBeUndefined();
    // 版本事件会整张重画卡片：坏图不再画出来
    bed.transport.emit("version.created", { versionId: "v2" });
    await settle();
    expect(card(root, "li")?.querySelector("img")).toBeNull();
    expect(card(root, "li")?.dataset.image).toBeUndefined();
  });

  it("提意见挂 entity 锚点，带文件、类型、id 和标题", async () => {
    const { root, requests } = await setup();
    await settle();
    button(card(root, "li"), /评论/)?.click();
    const r = requests.find((x) => x.type === "thread.openAt");
    expect(r?.type === "thread.openAt" && r.anchor).toMatchObject({
      kind: "entity",
      versionId: "v2",
      payload: { path: "cast.json", entityType: "character", id: "li", label: "李老师" },
    });
  });

  it("旧版本也能提意见并标出在看旧版本（DESIGN.md）；没有评论权限不能提", async () => {
    const old = await setup("v1");
    await settle();
    expect(button(card(old.root, "wang"), /评论/)?.disabled).toBe(false);
    expect(old.root.textContent).toContain("正在看旧版本");
    const ro = await setup("v2", []);
    await settle();
    expect(button(card(ro.root, "li"), /评论/)?.disabled).toBe(true);
  });

  it("最新只认产物的最新指针：指针移回 v1 后，创建最晚的 v2 成了旧版本，v1 不再标旧", async () => {
    const { root, bed } = await setup("v1");
    await settle();
    expect(root.textContent).toContain("正在看旧版本");
    const listArtifacts = bed.transport.listArtifacts.bind(bed.transport);
    bed.transport.listArtifacts = async () =>
      (await listArtifacts()).map((a) => ({
        ...a,
        latest: { ...a.latest, at: a.latest?.at ?? "", versionId: "v1" },
      }));
    bed.transport.emit("version.created", { versionId: "v2" });
    await settle();
    expect(root.textContent).not.toContain("正在看旧版本");
  });

  it("卸载时把界面一起拿掉", async () => {
    const { root, dispose } = await setup();
    await settle();
    dispose();
    expect(root.children.length).toBe(0);
  });

  it("出场插槽：没有贡献时卡片里不占位，字段照常显示", async () => {
    const { root } = await setup("v2");
    await settle();
    expect(root.querySelector(".be-appear")).toBeNull();
    expect(card(root, "li")?.querySelector<HTMLElement>('dt[data-field="出场"]')?.hidden).toBe(
      false,
    );
  });

  it("出场插槽：贡献挂在字段表下面、提意见上面，拿到这张卡的实体；hideField 藏那一行，Dispose 与卸下恢复", async () => {
    const owners: EntityAppearancesOwner[] = [];
    let restore: (() => void) | undefined;
    const contributor = stubContributor([{ slot: APPEARANCES_SLOT, id: "shots" }], {
      surfaces: {
        shots: ((_ctx: unknown, el: HTMLElement, props: { owner: EntityAppearancesOwner }) => {
          owners.push(props.owner);
          el.textContent = `出场 ${props.owner.id}`;
          if (props.owner.id === "li") restore = props.owner.hideField("出场");
          return () => undefined;
        }) as never,
      },
    });
    const { root, dispose } = await setup("v2", ["comment"], [contributor]);
    await settle();
    const li = card(root, "li");
    const kids = [...(li?.querySelector(".be-body")?.children ?? [])].map(
      (n) => n.tagName.toLowerCase() + (n.className ? `.${n.className}` : ""),
    );
    expect(kids.slice(-3)).toEqual(["dl", "div.be-appear", "div.be-foot"]);
    expect(li?.querySelector(".be-appear")?.textContent).toBe("出场 li");
    expect(owners.find((o) => o.id === "li")).toMatchObject({
      artifactId: "cast",
      versionId: "v2",
      path: "cast.json",
      entityType: "character",
      title: "李老师",
      fields: [
        ["年龄", "35"],
        ["种类", "人"],
        ["出场", "镜头 1、2"],
      ],
    });
    const row = (name: string) =>
      [...(li?.querySelectorAll<HTMLElement>(`[data-field="${name}"]`) ?? [])].map((n) => n.hidden);
    expect(row("出场")).toEqual([true, true]);
    expect(row("种类")).toEqual([false, false]);
    restore?.();
    expect(row("出场")).toEqual([false, false]);
    dispose();
    expect(root.children.length).toBe(0);
  });
});

describe("C20 实体图片大图", () => {
  it("图片用原生按钮打开共用大图；Esc 关闭并返回触发焦点", async () => {
    const { root } = await setup();
    await settle();
    const open = root.querySelector<HTMLButtonElement>('button[aria-label="放大李老师图片"]');
    expect(open).not.toBeNull();
    open?.focus();
    open?.click();
    expect(root.querySelector('[aria-label="实体图片大图"]')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(root.querySelector('[aria-label="实体图片大图"]')).toBeNull();
    expect(document.activeElement).toBe(open);
  });

  it("评论模式点击图片仍选中实体，不打开大图", async () => {
    const { root, bed, selection } = await setup();
    await settle();
    bed.ctx(TESTBED_LOCKED).anchors.annotating.set(true);
    const open = root.querySelector<HTMLButtonElement>('button[aria-label="放大李老师图片"]');
    expect(open).not.toBeNull();
    open?.click();
    expect(root.querySelector('[aria-label="实体图片大图"]')).toBeNull();
    expect(selection.get()).toMatchObject({
      kind: "entity",
      entityType: "character",
      id: "li",
      artifactId: "cast",
    });
  });

  it("换集合收起大图；图片解码失败时不留放大入口", async () => {
    const { root } = await setup("v2", ["comment"], [], true);
    await settle();
    const open = root.querySelector<HTMLButtonElement>('button[aria-label="放大李老师图片"]');
    open?.click();
    expect(root.querySelector('[aria-label="实体图片大图"]')).not.toBeNull();
    button(root, /^crew.json$/)?.click();
    await settle();
    expect(root.querySelector('[aria-label="实体图片大图"]')).toBeNull();
    button(root, /^cast.json$/)?.click();
    await settle();
    root.querySelector<HTMLImageElement>(".be-card img")?.dispatchEvent(new Event("error"));
    expect(root.querySelector('button[aria-label="放大李老师图片"]')).toBeNull();
    expect(card(root, "li")?.dataset.image).toBeUndefined();
  });

  it("前一张缩略图异步失败时先关闭大图，按原清单返回当前图片焦点", async () => {
    const { root } = await setup("v2", [], [], false, true);
    await settle();
    const second = root.querySelector<HTMLButtonElement>('button[aria-label="放大小林图片"]');
    second?.click();
    expect(root.querySelector('[aria-label="实体图片大图"]')).not.toBeNull();
    card(root, "li")?.querySelector("img")?.dispatchEvent(new Event("error"));
    expect(root.querySelector('[aria-label="实体图片大图"]')).toBeNull();
    expect(document.activeElement).toBe(second);
    second?.click();
    expect(root.querySelector('[aria-label="实体图片大图"]')?.textContent).toContain("小林");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.activeElement).toBe(second);
  });

  it("旧卡片迟到的坏图回调不关闭重画后的大图", async () => {
    const { root } = await setup("v2", [], [], true);
    await settle();
    const oldImage = card(root, "li")?.querySelector("img");
    button(root, /^crew.json$/)?.click();
    await settle();
    button(root, /^cast.json$/)?.click();
    await settle();
    root.querySelector<HTMLButtonElement>('button[aria-label="放大李老师图片"]')?.click();
    expect(root.querySelector('[aria-label="实体图片大图"]')).not.toBeNull();
    oldImage?.dispatchEvent(new Event("error"));
    expect(root.querySelector('[aria-label="实体图片大图"]')).not.toBeNull();
    expect(card(root, "li")?.dataset.image).toBe("true");
  });

  it("版本事件重画底层卡片时保留大图，Esc 返回新卡片上的同一图片", async () => {
    const { root, bed } = await setup();
    await settle();
    const oldButton = root.querySelector<HTMLButtonElement>('button[aria-label="放大李老师图片"]');
    oldButton?.click();
    const layer = root.querySelector('[aria-label="实体图片大图"]');
    expect(layer).not.toBeNull();
    const stage = document.activeElement;
    bed.transport.emit("version.created", { versionId: "v2" });
    await settle();
    expect(root.querySelector('[aria-label="实体图片大图"]')).toBe(layer);
    expect(document.activeElement).toBe(stage);
    const newButton = root.querySelector<HTMLButtonElement>('button[aria-label="放大李老师图片"]');
    expect(newButton).not.toBe(oldButton);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(root.querySelector('[aria-label="实体图片大图"]')).toBeNull();
    expect(document.activeElement).toBe(newButton);
  });

  it.each(["v1", "v2"] as const)("%s 只读仍可看图，卸载收掉大图", async (shown) => {
    const { root, dispose } = await setup(shown, []);
    await settle();
    const open = root.querySelector<HTMLButtonElement>('button[aria-label="放大李老师图片"]');
    expect(open).not.toBeNull();
    open?.click();
    expect(root.querySelector('[aria-label="实体图片大图"]')).not.toBeNull();
    dispose();
    expect(root.querySelector('[aria-label="实体图片大图"]')).toBeNull();
  });
});
