// @vitest-environment jsdom
/**
 * 记忆分区：两道门（plugins/memory note）与设置骨架的三种地址形态。
 *
 * 两道门：读不了意见的人看不到记忆，宿主没开记忆时也看不到。两屏只有标题与一句话，没有列表也没有返回——返回由设置
 * 骨架画（`ProjectSettings` 在带 item 的页上统一画「‹ 分区名」），所以这里只钉两屏自己的文案与结构。
 *
 * 地址形态：`/settings/memory` 是列表、`/settings/memory/<文件>`
 * 是详情、`/settings/memory/new` 是新增（走查 M14：这个地址原来被当成一个叫 `new` 的文件，「这个文件不在了」）。
 *
 * 当前内核里 `ctx.memory` 是无条件赋的（`packages/kernel/src/project.ts`），第二道门只有旧宿主才走得到，
 * 端到端碰不上；这一层用直接给 ctx 的方式把它盖住。
 */

import type { MemoryApi, MemoryFile, ProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryTab, default as plugin } from "./index";

const ctx = (o: {
  canReadThreads: boolean;
  memory?: boolean;
  deleted?: { restoreUntil: string };
}) =>
  fakeProjectCtx({
    project: {
      id: "prj_poster",
      workshop: "illustration",
      canReadThreads: o.canReadThreads,
      ...(o.deleted ? { deleted: o.deleted } : {}),
    },
    ...(o.memory === false ? {} : { memory: {} }),
  });

const mounted: HTMLElement[] = [];

function mount(c: ProjectCtx): HTMLElement {
  const el = document.createElement("div");
  document.body.append(el);
  mounted.push(el);
  const mountTab = plugin.surfaces?.tab as unknown as (
    ctx: ProjectCtx,
    el: HTMLElement,
    props: unknown,
  ) => () => void;
  let off: () => void = () => {};
  act(() => {
    off = mountTab(c, el, {});
  });
  return el;
}

afterEach(() => {
  cleanup();
  // `mount` 自己往 body 里加的元素不归 RTL 管：留着会让下一组按整页查 h1 时撞到前一屏
  for (const el of mounted.splice(0)) el.remove();
  sessionStorage.clear();
});

describe("记忆分区的两道门", () => {
  it("读不了意见：写「看不到这个项目的记忆」，说清为什么", () => {
    const el = mount(ctx({ canReadThreads: false, memory: true }));
    expect(el.textContent).toContain("看不到这个项目的记忆");
    expect(el.textContent).toContain("记忆是从意见和回合里攒出来的");
    expect(el.querySelector(".band-settings-no-access")).not.toBeNull();
  });

  it("项目已删除：写「项目已删除，<期限> 前可以恢复」，不写「看不到这个项目的记忆」（走查分诊 R01b）", () => {
    const el = mount(
      ctx({
        canReadThreads: false,
        memory: true,
        deleted: { restoreUntil: "2999-11-19T11:31:57Z" },
      }),
    );
    expect(el.textContent).toMatch(/项目已删除，.+ 前可以恢复/);
    expect(el.textContent).toContain("恢复后才能看记忆");
    expect(el.textContent).not.toContain("看不到这个项目的记忆");
    expect(el.textContent).not.toContain("能读意见的人才能看");
  });

  it("项目已删除、部署又没开记忆：先说部署没开（恢复也不会有记忆，sparring #1687 r1 ②）", () => {
    const el = mount(
      ctx({
        canReadThreads: false,
        memory: false,
        deleted: { restoreUntil: "2999-11-19T11:31:57Z" },
      }),
    );
    expect(el.textContent).toContain("这个部署没有开项目记忆");
    expect(el.textContent).not.toContain("恢复后才能看记忆");
  });

  it("宿主没开记忆：写「这个部署没有开项目记忆」，不画列表也不画编辑器", () => {
    const el = mount(ctx({ canReadThreads: true, memory: false }));
    expect(el.textContent).toContain("这个部署没有开项目记忆");
    expect(el.querySelector(".band-settings-no-access")).not.toBeNull();
    expect(el.querySelector(".band-sf-rows")).toBeNull();
    expect(el.querySelector("textarea")).toBeNull();
  });
});

// ─── 设置页的地址形态（列表 / 详情 / 新增）───────────────────────────────────────

const navigate = vi.fn();

/** 记忆分区的完整 ctx：够列表、详情、新增三种形态跑起来（settings 骨架不在这一层）。 */
function ctxWith(
  o: {
    item?: string;
    access?: "member" | "viewer";
    files?: MemoryFile[];
  } = {},
): ProjectCtx {
  const route = {
    path: "/w/illustration/prj_poster/settings/memory",
    params: o.item === undefined ? {} : { item: o.item },
  };
  const files = o.files ?? [{ path: "MEMORY.md", content: "# 记忆\n" }];
  const memory: MemoryApi = {
    current: async () => ({ version: 1, files }),
    versions: async () => [],
    version: async () => ({ version: {} as never, files: [], changes: [] }),
    save: vi.fn(async () => ({ ok: true as const, version: 2, unchanged: false })),
    revert: vi.fn(async () => ({ ok: true as const, version: 2, unchanged: false })),
    restore: vi.fn(async () => ({ ok: true as const, version: 2, unchanged: false })),
  };
  return fakeProjectCtx({
    app: {
      navigate,
      route: () => route,
      subscribeRoute: () => () => {},
    },
    events: { subscribe: () => () => {} },
    members: { list: async () => [] },
    member: { id: "wang", displayName: "王敏", roles: [], can: () => false },
    project: {
      id: "prj_poster",
      slug: "prj_poster",
      workshop: "illustration",
      name: "海报",
      views: {},
      access: o.access ?? "member",
      canReadThreads: true,
      agent: "rondo",
      status: async () => "active",
    },
    memory,
  });
}

describe("地址形态", () => {
  it("列表：有「记忆」标题和一句说明（走查 L8）", async () => {
    render(<MemoryTab ctx={ctxWith()} />);
    expect(await screen.findByRole("heading", { level: 1, name: "记忆" })).toBeTruthy();
    expect(screen.getByText("Agent 在这个项目里记下的文件。可以改、看历史、撤回。")).toBeTruthy();
  });

  it("列表：页头「新建文件」是跳 /new 的链接，列表里没有行内表单；非成员没有这个入口", async () => {
    navigate.mockClear();
    const { unmount } = render(<MemoryTab ctx={ctxWith()} />);
    const link = await screen.findByRole("link", { name: "新建文件" });
    expect(link.getAttribute("href")).toMatch(/\/settings\/memory\/new$/);
    expect(screen.queryByRole("button", { name: "新建文件" })).toBeNull();
    fireEvent.click(link);
    expect(navigate).toHaveBeenCalledWith({
      page: "@kanyun-ai-infra/band-settings/settings",
      params: { project: "prj_poster", workshop: "illustration", tab: "memory", item: "new" },
    });
    expect(screen.queryByRole("textbox", { name: /新文件名/ })).toBeNull();
    unmount();
    render(<MemoryTab ctx={ctxWith({ access: "viewer" })} />);
    await screen.findByRole("heading", { level: 1, name: "记忆" });
    expect(screen.queryByRole("link", { name: "新建文件" })).toBeNull();
  });

  it("新增（/settings/memory/new）：画「新建文件」和名字输入，不把它当成不存在的文件", async () => {
    render(<MemoryTab ctx={ctxWith({ item: "new" })} />);
    // 走查 M14：原来这里画的是 h1「new」+「这个文件不在了；可能已经被删掉」
    expect(await screen.findByRole("heading", { level: 1, name: "新建文件" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /新文件名/ })).toBeTruthy();
    expect(screen.queryByText(/这个文件不在了/)).toBeNull();
    expect(screen.queryByRole("heading", { level: 1, name: "new" })).toBeNull();
  });

  it("新增：填名字建好，进这个文件的编辑页", async () => {
    navigate.mockClear();
    render(<MemoryTab ctx={ctxWith({ item: "new" })} />);
    fireEvent.change(await screen.findByRole("textbox", { name: /新文件名/ }), {
      target: { value: "Conventions" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "新建" }));
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({
        page: "@kanyun-ai-infra/band-settings/settings",
        params: {
          project: "prj_poster",
          workshop: "illustration",
          tab: "memory",
          item: "conventions.md",
        },
      }),
    );
  });

  it("新增：取消回记忆列表", async () => {
    navigate.mockClear();
    render(<MemoryTab ctx={ctxWith({ item: "new" })} />);
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    expect(navigate).toHaveBeenCalledWith({
      page: "@kanyun-ai-infra/band-settings/settings",
      params: { project: "prj_poster", workshop: "illustration", tab: "memory" },
    });
  });

  it("新增：不是成员时写清谁能新建，不画表单", async () => {
    render(<MemoryTab ctx={ctxWith({ item: "new", access: "viewer" })} />);
    expect(await screen.findByRole("heading", { level: 1, name: "新建文件" })).toBeTruthy();
    expect(screen.getByText("只有项目成员能新建记忆文件。")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /新文件名/ })).toBeNull();
  });
});

// ─── 详情：编辑器（M3-47 写 / 预览与只读显示）────────────────────────────────────

describe("详情：编辑器", () => {
  const FILE = { path: "MEMORY.md", content: "# 记忆\n" };

  it("成员打开文件：写 / 预览往返，预览按 Markdown 渲染、原文不变", async () => {
    render(<MemoryTab ctx={ctxWith({ item: "MEMORY.md", files: [FILE] })} />);
    const box = await screen.findByRole("textbox", { name: "MEMORY.md 的内容" });
    const source = "# 记忆\n\n- **术语**要统一";
    fireEvent.change(box, { target: { value: source } });
    fireEvent.click(screen.getByRole("button", { name: "预览" }));
    expect(screen.getByText("术语").tagName).toBe("STRONG");
    expect(screen.queryByRole("button", { name: "继续写" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "继续写" }));
    expect(
      (screen.getByRole("textbox", { name: "MEMORY.md 的内容" }) as HTMLTextAreaElement).value,
    ).toBe(source);
  });

  it("只读（非成员）：不画输入件，按 Markdown 显示，HTML 丢弃", async () => {
    render(
      <MemoryTab
        ctx={ctxWith({
          item: "MEMORY.md",
          access: "viewer",
          files: [
            { path: "MEMORY.md", content: "# 记忆\n\n**术语**统一 与 <script>alert(1)</script>" },
          ],
        })}
      />,
    );
    expect(await screen.findByRole("heading", { level: 3, name: "记忆" })).toBeTruthy();
    expect(screen.getByText("术语").tagName).toBe("STRONG");
    expect(screen.queryByRole("textbox", { name: /内容/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "预览" })).toBeNull();
    // 标签丢弃、元素不出；标签之间的字保留为纯文本（29 的语义，不执行）
    expect(document.querySelector("script")).toBeNull();
    expect(document.querySelector(".band-memory-view")?.innerHTML).not.toMatch(/<\/?(script|b)\b/);
  });

  it("写态里 ⌘S 保存还灵：快捷键从输入框冒泡到包裹层", async () => {
    const files = [{ path: "MEMORY.md", content: "# 记忆\n" }];
    const memory: MemoryApi = {
      current: async () => ({ version: 1, files }),
      versions: async () => [],
      version: async () => ({ version: {} as never, files: [], changes: [] }),
      save: vi.fn(async () => ({ ok: true as const, version: 2, unchanged: false })),
      revert: vi.fn(async () => ({ ok: true as const, version: 2, unchanged: false })),
      restore: vi.fn(async () => ({ ok: true as const, version: 2, unchanged: false })),
    };
    const c = fakeProjectCtx({
      ...ctxWith({ item: "MEMORY.md", files }),
      memory,
    });
    render(<MemoryTab ctx={c} />);
    const box = await screen.findByRole("textbox", { name: "MEMORY.md 的内容" });
    fireEvent.change(box, { target: { value: "# 改过\n" } });
    fireEvent.keyDown(box, { key: "s", metaKey: true });
    await waitFor(() => expect(memory.save).toHaveBeenCalledTimes(1));
  });
});
