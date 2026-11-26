// @vitest-environment jsdom
/**
 * 队列的撤回与焦点：点了撤回整行立即移除、后台逐个撤，没撤成的线程回到行里并写清是哪一条；
 * 「队列已清空」只回应本人这次撤回、只接掉到 body 上的焦点，队列又有了就把焦点交给新按钮；它不是 live 区域。
 * 夹具 transport 撤回是即时的，造不出「撤回途中」与部分失败，这里手搭一个 ctx，撤回由用例逐条放行。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ThreadView, TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeLockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NETWORK_LOST_CODE } from "band-design/display";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Queue, workText } from "./index";

afterEach(cleanup);

const AT = "2026-10-28T09:00:00.000Z";
const entry = (cr: string, threadIds: string[], by = "wang") => ({
  changeRequestId: cr,
  threadIds,
  agent: "rondo",
  by: { kind: "human" as const, id: by },
  at: AT,
});
const thread = (id: string, excerpt: string) => ({ id, excerpt }) as unknown as ThreadView;
const THREADS = [
  thread("t1", "标题再短一点"),
  thread("t2", "第 3 段换个例子"),
  thread("t3", "结尾加一句总结"),
  thread("t4", "配图换成彩色"),
  thread("t5", "第 2 张图换成横版"),
];

/** 手搭的 ctx：队列可改、改完推事件；每次撤回挂起，由用例 `pass` / `fail` 放行。 */
function setup(queue: TurnState["queue"], can = true, threads: readonly ThreadView[] = THREADS) {
  const state: TurnState = { current: null, last: null, queue };
  const subs = new Set<() => void>();
  const calls: {
    id: string;
    settled: boolean;
    resolve: () => void;
    reject: (e: unknown) => void;
  }[] = [];
  const withdraw = vi.fn(
    (id: string) =>
      new Promise<void>((resolve, reject) => {
        calls.push({ id, settled: false, resolve, reject });
      }),
  );
  const ctx = fakeLockedProjectCtx({
    events: {
      subscribe: (_p: string, fn: () => void) => {
        subs.add(fn);
        return () => subs.delete(fn);
      },
    },
    turns: { state: async () => structuredClone(state) },
    threads: { list: async () => threads, open: vi.fn() },
    members: { list: async () => [] },
    member: { id: "wang", can: () => can },
    project: { slug: "test-project", agent: "rondo" },
    stages: { list: async () => [{ stage: "storyboard", status: "ready", name: "分镜" }] },
    collab: { withdraw, stopTurn: withdraw },
  });
  /** 服务端的队列变了（本人撤成了、别人排了一条……），推一次事件。 */
  const push = async (next: TurnState["queue"]) => {
    state.queue = next;
    await act(async () => {
      for (const fn of [...subs]) fn();
    });
  };
  /** 对 `id` 最近一次还没放行的撤回（同一条线程重撤时，打到的是新的那次）。 */
  const call = (id: string) => {
    const c = calls.findLast((x) => x.id === id && !x.settled);
    if (!c) throw new Error(`没有对 ${id} 还在路上的撤回`);
    c.settled = true;
    return c;
  };
  /** 放行对 `id` 的撤回：服务端从队列里拿掉它；`lag` 时状态推送晚到，由用例自己 `push`。 */
  const pass = async (id: string, lag = false) => {
    await act(async () => call(id).resolve());
    if (lag) return;
    await push(
      state.queue
        .map((q) => ({ ...q, threadIds: q.threadIds.filter((t) => t !== id) }))
        .filter((q) => q.threadIds.length > 0),
    );
  };
  /** 撤回被拒：给字符串是服务端的原话（包成 Error），其余照原样抛（空串、null、undefined 照实到 failedBecause）。 */
  const fail = async (id: string, ...rest: readonly unknown[]) => {
    const reason = rest.length > 0 ? rest[0] : "回合已经开始，撤不回了";
    await act(async () => call(id).reject(typeof reason === "string" ? new Error(reason) : reason));
  };
  return { ctx, withdraw, push, pass, fail };
}

async function mount(queue: TurnState["queue"], can = true) {
  const s = setup(queue, can);
  render(<Queue ctx={s.ctx} />);
  await screen.findByRole("button", { name: /^排队 \d+ 条$/ });
  return s;
}

async function openSheet(n: number) {
  fireEvent.click(screen.getByRole("button", { name: `排队 ${n} 条` }));
  return screen.findByRole("dialog", { name: `排队 ${n} 条` });
}

function withdrawRow(i: number) {
  const rows = screen.getAllByRole("listitem");
  const row = rows[i];
  if (!row) throw new Error(`没有第 ${i + 1} 行`);
  fireEvent.click(row.querySelector("button.btn") as HTMLButtonElement);
}

const cleared = () => screen.queryByText("队列已清空");

/** 面板关着、只有一条没撤成：按钮旁边一行直接写原句（不套 ErrorNote），完整句也在 title 上。 */
function expectInline(sentence: string) {
  const alerts = screen.getAllByRole("alert");
  expect(alerts).toHaveLength(1);
  const alert = alerts[0] as HTMLElement;
  expect(alert.closest(".band-queue-alert-inline")).not.toBeNull();
  // 单行省略靠这个类，要落在 alert 本身上
  expect(alert.classList.contains("band-queue-alert-text")).toBe(true);
  expect(alert.closest(".band-plugin-react-error")).toBeNull();
  expect(alert.textContent).toBe(sentence);
  expect(alert.getAttribute("title")).toBe(sentence);
  expect(screen.queryByRole("button", { name: "查看" })).toBeNull();
}

/** 没撤成的提示：焦点不一定在它上面，所以是 alert，而且同一时刻只有这一处；按行比。 */
function expectAlert(...lines: string[]) {
  const alerts = screen.getAllByRole("alert");
  expect(alerts).toHaveLength(1);
  const got = [...(alerts[0]?.querySelectorAll(".band-queue-alert-line") ?? [])];
  expect(got.map((l) => l.textContent)).toEqual(lines);
}

describe("条数", () => {
  it("「条」数的是意见：一个修改请求带两条意见，按钮和面板标题都写排队 2 条", async () => {
    await mount([entry("cr-1", ["t1", "t2"])]);
    expect(await screen.findByRole("button", { name: "排队 2 条" })).toBeTruthy();
    await openSheet(2);
    // 面板里一行一个回合，行文接着数意见
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("listitem").textContent).toContain("标题再短一点 等 2 条");
  });

  it("只剩一行、这一行带两条：撤了它队列就空了，焦点交给「队列已清空」", async () => {
    const s = await mount([entry("cr-1", ["t1", "t2"])]);
    await openSheet(2);
    withdrawRow(0);
    expect(document.activeElement).toBe(cleared());
    await s.pass("t1");
    await s.pass("t2");
    expect(cleared()).not.toBeNull();
  });
});

describe("整行撤回", () => {
  it("全撤成：点了这一行立即没了（撤回还在路上），后台逐个撤", async () => {
    const s = await mount([entry("cr-1", ["t1", "t2"]), entry("cr-2", ["t3"])]);
    await openSheet(3);
    withdrawRow(0);
    expect(await screen.findByRole("dialog", { name: "排队 1 条" })).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("listitem").textContent).toContain("结尾加一句总结");
    // 逐个撤：第一条落地之后才撤第二条
    expect(s.withdraw.mock.calls.map((c) => c[0])).toEqual(["t1"]);
    await s.pass("t1");
    expect(s.withdraw.mock.calls.map((c) => c[0])).toEqual(["t1", "t2"]);
    // 中间那一刻这一行不会以「第 3 段换个例子」的样子回来
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    await s.pass("t2");
    expect(screen.getByRole("button", { name: "排队 1 条" })).toBeTruthy();
    expect(screen.queryByText(/没撤成/)).toBeNull();
  });

  it("全失败：两条都回到行里，提示写出两条各是哪一条", async () => {
    const s = await mount([entry("cr-1", ["t1", "t2"]), entry("cr-2", ["t3"])]);
    await openSheet(3);
    withdrawRow(0);
    await s.fail("t1");
    await s.fail("t2");
    const sheet = await screen.findByRole("dialog", { name: "排队 3 条" });
    expect(screen.getAllByRole("listitem")[0]?.textContent).toContain("标题再短一点 等 2 条");
    // 面板开着：提示在面板里，用 ErrorNote
    expect(sheet.querySelector("[role=alert] .band-plugin-react-error")).not.toBeNull();
    expectAlert("「标题再短一点」、「第 3 段换个例子」没撤成：回合已经开始，撤不回了");
  });

  it("部分失败：撤成的不回来，只把没撤成的那条放回行里，提示只写它", async () => {
    const s = await mount([entry("cr-1", ["t1", "t2"]), entry("cr-2", ["t3"])]);
    await openSheet(3);
    withdrawRow(0);
    // 第一条撤成了，但服务端的状态推送还没到
    await s.pass("t1", true);
    await s.fail("t2");
    await screen.findByRole("dialog", { name: "排队 2 条" });
    const first = screen.getAllByRole("listitem")[0]?.textContent ?? "";
    expect(first).toContain("第 3 段换个例子");
    expect(first).not.toContain("标题再短一点");
    expectAlert("「第 3 段换个例子」没撤成：回合已经开始，撤不回了");
  });

  it("撤空了又失败：按钮回来、焦点从「队列已清空」交给按钮，提示写在按钮旁边", async () => {
    const s = await mount([entry("cr-1", ["t1"])]);
    await openSheet(1);
    withdrawRow(0);
    expect(document.activeElement).toBe(cleared());
    await s.fail("t1");
    const button = await screen.findByRole("button", { name: "排队 1 条" });
    expect(document.activeElement).toBe(button);
    expect(cleared()).toBeNull();
    // 面板关着、只有一条：按钮旁边直接写原句，一行
    expectInline("「标题再短一点」没撤成：回合已经开始，撤不回了");
  });

  it("断网没撤成：写全站同一句「网络断了」，接这一处的下一步", async () => {
    const s = await mount([entry("cr-1", ["t1"]), entry("cr-2", ["t2"])]);
    await openSheet(2);
    withdrawRow(0);
    fireEvent.pointerDown(document.body);
    await s.fail("t1", Object.assign(new Error("Failed to fetch"), { code: NETWORK_LOST_CODE }));
    expectInline("「标题再短一点」没撤成：网络断了，再点一次撤回");
  });

  it("一行里两条失败原因不同：分句写，一条的原因不盖住另一条", async () => {
    const s = await mount([entry("cr-1", ["t1", "t2"]), entry("cr-2", ["t3"])]);
    await openSheet(3);
    withdrawRow(0);
    await s.fail("t1");
    await s.fail("t2", "网络中断");
    expectAlert(
      "「标题再短一点」没撤成：回合已经开始，撤不回了",
      "「第 3 段换个例子」没撤成：网络中断",
    );
  });

  it("连点两行撤回都失败：两行的失败都写在同一个提示里，不互相覆盖", async () => {
    const s = await mount([entry("cr-1", ["t1"]), entry("cr-2", ["t2"]), entry("cr-3", ["t3"])]);
    await openSheet(3);
    withdrawRow(0);
    withdrawRow(0);
    await screen.findByRole("dialog", { name: "排队 1 条" });
    await s.fail("t1");
    await s.fail("t2", "网络中断");
    await screen.findByRole("dialog", { name: "排队 3 条" });
    expectAlert(
      "「标题再短一点」没撤成：回合已经开始，撤不回了",
      "「第 3 段换个例子」没撤成：网络中断",
    );
    // 再撤其中一条：撤回在路上时它不再算没撤成，另一条的提示还在
    withdrawRow(0);
    expectAlert("「第 3 段换个例子」没撤成：网络中断");
    // 重撤又失败：它重新写进提示（原因相同，并成一行）
    await s.fail("t1", "网络中断");
    expectAlert("「第 3 段换个例子」、「标题再短一点」没撤成：网络中断");
    // 第三次撤成了：只剩另一条
    withdrawRow(0);
    await s.pass("t1");
    expect(s.withdraw.mock.calls.map((c) => c[0])).toEqual(["t1", "t2", "t1", "t1"]);
    expectAlert("「第 3 段换个例子」没撤成：网络中断");
    // 那条线程后来不在队列里了（别人撤走、或交给了回合）：提示不再提它
    await s.push([entry("cr-3", ["t3"])]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("三种原因：只写两行，其余写「还有 N 条没撤成」，不把面板撑满", async () => {
    const s = await mount([entry("cr-1", ["t1", "t2", "t3", "t4"]), entry("cr-2", ["t5"])]);
    await openSheet(5);
    withdrawRow(0);
    await s.fail("t1");
    await s.fail("t2", "网络中断");
    await s.fail("t3", "没有权限");
    await s.fail("t4", "没有权限");
    expectAlert(
      "「标题再短一点」没撤成：回合已经开始，撤不回了",
      "「第 3 段换个例子」没撤成：网络中断",
      "还有 2 条没撤成",
    );
  });
});

describe("面板关着时按钮旁的提示：只占一行", () => {
  it("多条：写「N 条没撤成 · 查看」，读屏念完整句；点「查看」打开面板，焦点落到第一条没撤成的行", async () => {
    const s = await mount([entry("cr-1", ["t1", "t2"]), entry("cr-2", ["t3"], "li")]);
    await openSheet(3);
    withdrawRow(0);
    // 别处点一下，面板关了，撤回还在路上
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
    await s.fail("t1");
    await s.fail("t2", "网络中断");
    const alert = screen.getByRole("alert");
    expect(alert.closest(".band-queue-alert-inline")).not.toBeNull();
    expect(alert.querySelector("[aria-hidden=true]")?.textContent).toBe("2 条没撤成");
    const sentence =
      "「标题再短一点」没撤成：回合已经开始，撤不回了；「第 3 段换个例子」没撤成：网络中断";
    expect(alert.querySelector(".sr-only")?.textContent).toBe(sentence);
    expect(alert.getAttribute("title")).toBe(sentence);
    expect(alert.querySelectorAll(".band-queue-alert-line")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "查看" }));
    const sheet = await screen.findByRole("dialog", { name: "排队 3 条" });
    const firstFailed = sheet.querySelector("li .band-queue-entry");
    expect(firstFailed?.textContent).toContain("标题再短一点 等 2 条");
    expect(document.activeElement).toBe(firstFailed);
    // 面板开着：提示回到面板里，照旧按原因分行
    expectAlert(
      "「标题再短一点」没撤成：回合已经开始，撤不回了",
      "「第 3 段换个例子」没撤成：网络中断",
    );
    // 从「查看」打开的面板，Esc 关掉后焦点同样回到「排队 N 条」按钮
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "排队 3 条" }));
  });

  it("「查看」的焦点落到没撤成的那一行，不是第一行", async () => {
    const s = await mount([
      entry("cr-1", ["t3"], "li"),
      entry("cr-2", ["t1"]),
      entry("cr-3", ["t2"]),
    ]);
    await openSheet(3);
    withdrawRow(1);
    withdrawRow(1);
    fireEvent.pointerDown(document.body);
    await s.fail("t1");
    await s.fail("t2");
    fireEvent.click(screen.getByRole("button", { name: "查看" }));
    const sheet = await screen.findByRole("dialog", { name: "排队 3 条" });
    const rows = sheet.querySelectorAll("li .band-queue-entry");
    expect(document.activeElement).toBe(rows[1]);
  });

  it("三种原因、面板关着：读屏念的完整句不截成两行，也不写「还有 N 条」", async () => {
    const s = await mount([entry("cr-1", ["t1", "t2", "t3"])]);
    await openSheet(3);
    withdrawRow(0);
    await s.fail("t1");
    await s.fail("t2", "网络中断");
    await s.fail("t3", "没有权限");
    const alert = screen.getByRole("alert");
    expect(alert.querySelector("[aria-hidden=true]")?.textContent).toBe("3 条没撤成");
    expect(alert.querySelector(".sr-only")?.textContent).toBe(
      "「标题再短一点」没撤成：回合已经开始，撤不回了；「第 3 段换个例子」没撤成：网络中断；「结尾加一句总结」没撤成：没有权限",
    );
  });

  it("单条长原因：仍是一行（单行省略），完整句在 title 与 alert 的文字里", async () => {
    const s = await mount([entry("cr-1", ["t1"])]);
    await openSheet(1);
    withdrawRow(0);
    const long = `服务端拒绝：${"这条线程所在的修改请求已经被别人交给了回合，".repeat(4)}请刷新后再看`;
    await s.fail("t1", long);
    expectInline(`「标题再短一点」没撤成：${long}`);
  });

  it("单行靠样式：按钮旁这条不折行，太长的文字单行省略", () => {
    const css = readFileSync(join(import.meta.dirname, "queue.css"), "utf8");
    const rule = (sel: string) => css.slice(css.indexOf(`${sel} {`)).split("}")[0] ?? "";
    expect(rule(".band-queue-alert-inline")).toContain("white-space: nowrap");
    expect(rule(".band-queue-alert-inline")).toMatch(/max-width: /);
    expect(rule(".band-queue-alert-text")).toContain("text-overflow: ellipsis");
    expect(rule(".band-queue-alert-text")).toContain("overflow: hidden");
  });
});

describe("「队列已清空」的焦点", () => {
  it("本人撤空：面板和按钮一起没了，焦点落在原地的「队列已清空」上，离开就消失", async () => {
    const s = await mount([entry("cr-1", ["t1"])]);
    await openSheet(1);
    withdrawRow(0);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: /^排队/ })).toBeNull();
    expect(document.activeElement).toBe(cleared());
    await s.pass("t1");
    expect(document.activeElement).toBe(cleared());
    act(() => (cleared() as HTMLElement).blur());
    expect(cleared()).toBeNull();
  });

  it("鼠标点别的按钮把焦点带走：这一下点完才消失，按钮不在点击途中挪开", async () => {
    const s = await mount([entry("cr-1", ["t1"])]);
    const other = document.body.appendChild(document.createElement("button"));
    await openSheet(1);
    withdrawRow(0);
    await s.pass("t1");
    fireEvent.pointerDown(other);
    act(() => other.focus());
    expect(cleared()).not.toBeNull();
    fireEvent.pointerUp(other);
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(cleared()).toBeNull();
    other.remove();
  });

  it("撤回途中点进输入框：落地后焦点仍在输入框", async () => {
    const s = await mount([entry("cr-1", ["t1"])]);
    const input = document.body.appendChild(document.createElement("textarea"));
    await openSheet(1);
    withdrawRow(0);
    act(() => input.focus());
    await s.pass("t1");
    expect(document.activeElement).toBe(input);
    expect(cleared()).toBeNull();
    input.remove();
  });

  it("焦点在队列之外时撤空（读屏浏览模式点的撤回）：焦点不动，不出现「队列已清空」", async () => {
    await mount([entry("cr-1", ["t1"])]);
    await openSheet(1);
    const input = document.body.appendChild(document.createElement("textarea"));
    act(() => input.focus());
    withdrawRow(0);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(cleared()).toBeNull();
    expect(document.activeElement).toBe(input);
    input.remove();
  });

  it("焦点交给新按钮之后，别人又把队列清空：不再接焦点（标记随队列非空复位）", async () => {
    const s = await mount([entry("cr-1", ["t1"])]);
    await openSheet(1);
    withdrawRow(0);
    await s.pass("t1");
    await s.push([entry("cr-2", ["t3"], "li")]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "排队 1 条" }));
    await s.push([]);
    expect(cleared()).toBeNull();
  });

  it("别人清空队列（事件推来的）：不出现「队列已清空」，焦点不动", async () => {
    const s = await mount([entry("cr-1", ["t1"], "li")]);
    const input = document.body.appendChild(document.createElement("textarea"));
    act(() => input.focus());
    await s.push([]);
    expect(screen.queryByRole("button", { name: /^排队/ })).toBeNull();
    expect(cleared()).toBeNull();
    expect(document.activeElement).toBe(input);
    input.remove();
  });

  it("本人撤空后别人又排一条、再被别人撤走：不再接焦点（标记已复位）", async () => {
    const s = await mount([entry("cr-1", ["t1"])]);
    await openSheet(1);
    withdrawRow(0);
    await s.pass("t1");
    const input = document.body.appendChild(document.createElement("textarea"));
    act(() => input.focus());
    await s.push([entry("cr-2", ["t3"], "li")]);
    await s.push([]);
    expect(cleared()).toBeNull();
    expect(document.activeElement).toBe(input);
    input.remove();
  });

  it("焦点在「队列已清空」上时别人排了一条：焦点交给新出现的按钮，不掉到 body", async () => {
    const s = await mount([entry("cr-1", ["t1"])]);
    await openSheet(1);
    withdrawRow(0);
    await s.pass("t1");
    expect(document.activeElement).toBe(cleared());
    await s.push([entry("cr-2", ["t3"], "li")]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "排队 1 条" }));
  });

  it("队列先空、再非空、再被本人撤空：照常接焦点", async () => {
    const s = await mount([entry("cr-1", ["t3"], "li")]);
    await s.push([]);
    await s.push([entry("cr-2", ["t1"])]);
    await openSheet(1);
    withdrawRow(0);
    expect(document.activeElement).toBe(cleared());
  });

  it("「队列已清空」不是 live 区域：读屏只靠焦点念一次", async () => {
    await mount([entry("cr-1", ["t1"])]);
    await openSheet(1);
    withdrawRow(0);
    const el = cleared() as HTMLElement;
    expect(document.activeElement).toBe(el);
    expect(el.tagName).toBe("SPAN");
    expect(el.getAttribute("tabindex")).toBe("-1");
    expect(
      document.querySelectorAll("output, [role=status], [role=alert], [aria-live]"),
    ).toHaveLength(0);
  });
});

describe("没有线程的一项", () => {
  const work = {
    ...entry("cr-9", [], "band"),
    by: { kind: "agent" as const, id: "band" },
    stage: "storyboard",
    kind: "produce" as const,
  };

  it("写成「阶段」首次产出，计进条数；点停止按修改请求停，整行立即移除", async () => {
    const s = await mount([entry("cr-1", ["t1"]), work]);
    await openSheet(2);
    expect(await screen.findByText(/「分镜」首次产出/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "停止「分镜」首次产出" }));
    expect(s.withdraw).toHaveBeenCalledWith("cr-9");
    expect(screen.queryByText(/「分镜」首次产出/)).toBeNull();
    await s.pass("cr-9");
    expect(screen.queryByText(/「分镜」首次产出/)).toBeNull();
    expect(screen.getByRole("dialog", { name: "排队 1 条" })).toBeTruthy();
  });

  it("没有 submit-change：这一行照常列出，没有「停止」（和回合栏、状态消息一样藏，不置灰）", async () => {
    await mount([work], false);
    await openSheet(1);
    expect(await screen.findByText(/「分镜」首次产出/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "停止「分镜」首次产出" })).toBeNull();
  });

  it("没停成：回到行里，提示写清是哪一项", async () => {
    const s = await mount([work]);
    await openSheet(1);
    fireEvent.click(await screen.findByRole("button", { name: "停止「分镜」首次产出" }));
    await s.fail("cr-9", "这一批已经开始跑了");
    // 撤的是唯一一行，面板已经收起：提示写在按钮旁边，再打开还是那一行
    expect((await screen.findByRole("alert")).textContent).toBe(
      "「分镜」首次产出没停成：这一批已经开始跑了",
    );
    await openSheet(1);
    expect(await screen.findByRole("button", { name: "停止「分镜」首次产出" })).toBeTruthy();
  });

  it("断网没停成：下一步写这一行的按钮名「停止」，不写「撤回」", async () => {
    const s = await mount([work]);
    await openSheet(1);
    fireEvent.click(await screen.findByRole("button", { name: "停止「分镜」首次产出" }));
    await s.fail("cr-9", Object.assign(new Error("Failed to fetch"), { code: NETWORK_LOST_CODE }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "「分镜」首次产出没停成：网络断了，再点一次停止",
    );
  });
});

describe("空原因 reject", () => {
  const work = {
    ...entry("cr-9", [], "band"),
    by: { kind: "agent" as const, id: "band" },
    stage: "storyboard",
    kind: "produce" as const,
  };

  it.each([
    ["undefined", undefined, "undefined"],
    ["空串", "", "再点一次撤回"],
    ["空 message 的 Error", new Error(""), "再点一次撤回"],
    ["null", null, "null"],
  ])("撤回以%s reject：错误行可见、原因非空、可重试", async (_label, rejection, reason) => {
    const s = await mount([entry("cr-1", ["t1"]), entry("cr-2", ["t2"])]);
    await openSheet(2);
    withdrawRow(0);
    await s.fail("t1", rejection);
    // 错误态可见且原因不空着：空串 reject 过 failedBecause 仍是 ""，门禁在条数不在文字、行不会消失，
    // 但「没撤成：」后会空着——原因空时兜底写下一步（错误文字保证非空）
    expectAlert(`「标题再短一点」没撤成：${reason}`);
    // 可重试：撤回回到行上，再点一次、这次放行，提示收掉
    withdrawRow(0);
    await s.pass("t1");
    expect(s.withdraw.mock.calls.map((c) => c[0])).toEqual(["t1", "t1"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("停止以空串 reject：「没停成」的原因同样不空着，下一步写行上的「停止」", async () => {
    const s = await mount([work]);
    await openSheet(1);
    fireEvent.click(await screen.findByRole("button", { name: "停止「分镜」首次产出" }));
    await s.fail("cr-9", "");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "「分镜」首次产出没停成：再点一次停止",
    );
    // 可重试：再点一次停止，这次放行
    await openSheet(1);
    fireEvent.click(await screen.findByRole("button", { name: "停止「分镜」首次产出" }));
    await s.pass("cr-9");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("队列行的一行摘要（M3-01）", () => {
  const MD_THREADS = [
    thread("t1", "**标题再短一点**，两条都要"),
    thread("t2", "- 第一条\n- 第二条"),
  ];

  it("线程行的摘要去掉 Markdown 标记，不带 ** 与列表符", async () => {
    const s = setup([entry("cr-1", ["t1"]), entry("cr-2", ["t2"])], true, MD_THREADS);
    render(<Queue ctx={s.ctx} />);
    fireEvent.click(await screen.findByRole("button", { name: "排队 2 条" }));
    const sheet = await screen.findByRole("dialog", { name: "排队 2 条" });
    const rows = sheet.querySelectorAll("li .band-queue-entry");
    expect(rows[0]?.textContent).toContain("标题再短一点，两条都要 ·");
    expect(rows[1]?.textContent).toContain("第一条 第二条 ·");
    expect(sheet.textContent).not.toContain("**");
    expect(sheet.textContent).not.toContain("- 第一条");
  });

  it("workText 的阶段名原样显示：不过摘要函数（工坊定义的名字不是人写的 Markdown）", () => {
    const stages = [{ stage: "storyboard", status: "ready" as const, name: "分镜*粗*稿" }];
    // markdownPlainText 会吃掉 `分镜*粗*稿` 的星号，阶段名保持原样
    expect(workText(stages, { stage: "storyboard", kind: "produce" })).toBe(
      "「分镜*粗*稿」首次产出",
    );
  });
});
