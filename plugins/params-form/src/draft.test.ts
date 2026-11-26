/**
 * 草稿状态机（draft.ts）：事件顺序 × 字段状态的表驱动用例 + 随机事件序列的性质测试。
 * 不变量：异步数据只在「读取成功」且「用户还没动过这个字段」时替换表单值；读失败、读到旧版本、用户改过的字段，
 * 一律不碰可见值；「有新版本」提示（moved）只由身份变化与是否动过决定，与表单值无关。
 */
import { describe, expect, it } from "vitest";
import {
  type Draft,
  type Remote,
  acceptLatest,
  ack,
  applyRemote,
  edit,
  identityChanged,
  landed,
  makeDraft,
} from "./draft";

type Ev =
  | { t: "ok"; v: string; vals: Record<string, unknown> }
  | { t: "fail" }
  | { t: "edit"; k: string; val: unknown }
  | { t: "ack"; k: string; on: boolean }
  | { t: "submit" }
  | { t: "click" }
  | { t: "land" }
  | { t: "bump"; v: string }
  | { t: "accept" };

interface World {
  d: Draft;
  cur: string;
  /** 点了提交、请求还在途：点那一刻的草稿。 */
  atClick?: Draft | undefined;
  /** 上一次落版时「没交出去」的字段（在途改的、或点了之后又改过值）：落版后必须仍算动过。 */
  unsent?: ReadonlySet<string>;
}

const DEFAULTS = { build: "OLD", notes: "n0" };
const id = (v: string) => JSON.stringify(v);
const fresh = (cur: string) => () => makeDraft({ values: { ...DEFAULTS }, seen: id(cur) });
const start = (): World => ({ d: fresh("v1")(), cur: "v1" });

function step(w: World, e: Ev): World {
  const { d, cur, atClick, unsent } = w;
  // atClick / unsent 要跨事件带着走：丢了的话「点了提交」这一步就白记了，在途改的字段会被当成交出去过
  const keep = { atClick, unsent };
  switch (e.t) {
    case "ok":
      return { d: applyRemote(d, { ok: true, version: e.v, values: e.vals }, cur), cur, ...keep };
    case "fail":
      return { d: applyRemote(d, { ok: false }, cur), cur, ...keep };
    case "edit":
      return { d: edit(d, e.k, e.val), cur, ...keep };
    case "ack":
      return { d: ack(d, e.k, e.on), cur, ...keep };
    case "submit":
      return { d: landed(d, d, cur), cur };
    case "click":
      return { d, cur, atClick: d, unsent };
    case "land": {
      const at = atClick ?? d;
      // 落版前把「没交出去」的字段算出来：在途新动的，或点了之后又改了值的
      const notSent = new Set(
        [...d.touched].filter((k) => !at.touched.has(k) || !Object.is(d.values[k], at.values[k])),
      );
      return { d: landed(at, d, cur), cur, unsent: notSent };
    }
    case "bump":
      return {
        d: identityChanged(d, id(e.v), { fresh: fresh(e.v), keepValues: true }),
        cur: e.v,
        ...keep,
      };
    case "accept":
      return { d: acceptLatest(d), cur, ...keep };
  }
}
const run = (evs: Ev[], from = start()) => evs.reduce(step, from);

const ok = (v: string, vals: Record<string, unknown>): Ev => ({ t: "ok", v, vals });

describe("表驱动：r1–r3 的场景与相邻格", () => {
  const cases: {
    name: string;
    evs: Ev[];
    values: Record<string, unknown>;
    moved?: boolean;
    /** 断言「已知晓」的勾选还在（确认针对的是用户看到的值，新版本不动它）。 */
    acked?: string[];
  }[] = [
    {
      name: "r1：先输入、预填晚到 → 输入不被冲掉，没碰过的字段换上预填，无提示",
      evs: [{ t: "edit", k: "build", val: "mine" }, ok("v1", { build: "b-42", notes: "p" })],
      values: { build: "mine", notes: "p" },
      moved: false,
    },
    {
      name: "r2：预填到达后读失败 → 值不变",
      evs: [ok("v1", { build: "b-42" }), { t: "fail" }],
      values: { build: "b-42", notes: "n0" },
    },
    {
      name: "r2：勾「已知晓」之后预填到 → 勾过的字段不动，没碰过的换上",
      evs: [{ t: "ack", k: "build", on: true }, ok("v1", { build: "b-42", notes: "p" })],
      values: { build: "OLD", notes: "p" },
    },
    {
      name: "r3：交一版后新版本读失败 → 停在刚交的值",
      evs: [
        ok("v1", { build: "b-42" }),
        { t: "edit", k: "build", val: "b-50" },
        { t: "submit" },
        { t: "bump", v: "v2" },
        { t: "fail" },
      ],
      values: { build: "b-50", notes: "n0" },
      moved: false,
    },
    {
      name: "r3：交一版后迟到的旧版本读 → 不盖刚交的值",
      evs: [{ t: "edit", k: "build", val: "b-50" }, { t: "submit" }, ok("v1", { build: "b-42" })],
      values: { build: "b-50", notes: "n0" },
    },
    {
      name: "交一版、新版本到了又读到 → 换成新版本的表单，无提示",
      evs: [
        { t: "edit", k: "build", val: "b-50" },
        { t: "submit" },
        { t: "bump", v: "v2" },
        ok("v1", { build: "b-42" }),
        ok("v2", { build: "b-99" }),
      ],
      values: { build: "b-99", notes: "n0" },
      moved: false,
    },
    {
      name: "没动过 + 新版本读到 → 跟上；新版本读不到 → 值留着",
      evs: [ok("v1", { build: "b-42" }), { t: "bump", v: "v2" }, { t: "fail" }],
      values: { build: "b-42", notes: "n0" },
      moved: false,
    },
    {
      name: "动过 + 新版本 → 只置 moved、值不动；新版本读到后只换没碰过的字段",
      evs: [
        { t: "edit", k: "build", val: "mine" },
        { t: "bump", v: "v2" },
        ok("v2", { build: "b-99", notes: "p2" }),
      ],
      values: { build: "mine", notes: "p2" },
      moved: true,
    },
    {
      name: "动过 + 新版本 + 点「用最新版本」→ 新版本的表单铺满，提示消失",
      evs: [
        { t: "edit", k: "build", val: "mine" },
        { t: "bump", v: "v2" },
        { t: "accept" },
        ok("v2", { build: "b-99", notes: "p2" }),
      ],
      values: { build: "b-99", notes: "p2" },
      moved: false,
    },
    {
      name: "点「用最新版本」时新版本读不到 → 现值留着（读失败不碰可见值）",
      evs: [
        { t: "edit", k: "build", val: "mine" },
        { t: "bump", v: "v2" },
        { t: "accept" },
        { t: "fail" },
      ],
      values: { build: "mine", notes: "n0" },
      moved: false,
    },
    {
      name: "读到的是别的版本（不是当前版本）→ 不生效",
      evs: [ok("v0", { build: "stale" })],
      values: { build: "OLD", notes: "n0" },
    },
    {
      name: "同一版读两次（事件重读）→ 第二次不盖用户之后的改动之外的值",
      evs: [
        ok("v1", { build: "b-42" }),
        { t: "edit", k: "notes", val: "mine" },
        ok("v1", { build: "b-43" }),
      ],
      values: { build: "b-42", notes: "mine" },
    },
    {
      name: "提交在途时补写另一个字段 → 落版后那笔还在（不是没动过），仍是 dirty",
      evs: [
        ok("v1", { build: "b-42" }),
        { t: "edit", k: "build", val: "b-50" },
        { t: "click" },
        { t: "edit", k: "notes", val: "等提交时补写的说明" },
        { t: "land" },
      ],
      values: { build: "b-50", notes: "等提交时补写的说明" },
    },
    {
      name: "提交在途时补写的字段，落版后新版本的预填不冲掉它（只换没碰过的）",
      evs: [
        ok("v1", { build: "b-42" }),
        { t: "edit", k: "build", val: "b-50" },
        { t: "click" },
        { t: "edit", k: "notes", val: "在途补写" },
        { t: "land" },
        { t: "bump", v: "v2" },
        ok("v2", { build: "b-99", notes: "p2" }),
      ],
      values: { build: "b-99", notes: "在途补写" },
      moved: true,
    },
    {
      name: "落版正常（在途没改）：touched 清空，之后新版本的预填照常铺上",
      evs: [
        ok("v1", { build: "b-42" }),
        { t: "edit", k: "build", val: "b-50" },
        { t: "click" },
        { t: "land" },
        { t: "bump", v: "v2" },
        ok("v2", { build: "b-99", notes: "p2" }),
      ],
      values: { build: "b-99", notes: "p2" },
      moved: false,
    },
    {
      name: "点了提交、还在途时又改了同一个字段：落版后它仍算没交出去，新版本的预填不许盖",
      evs: [
        ok("v1", { build: "b-42" }),
        { t: "edit", k: "build", val: "b-50" },
        { t: "click" },
        { t: "edit", k: "build", val: "b-60" },
        { t: "land" },
        { t: "bump", v: "v2" },
        ok("v2", { build: "b-99" }),
      ],
      values: { build: "b-60", notes: "n0" },
      moved: true,
    },
    {
      name: "交出去的那版带了「我已知晓」，新版本来了而表单读不到 → 值留着，勾选清掉（确认针对的是旧值）",
      evs: [
        ok("v1", { build: "b-42" }),
        { t: "ack", k: "build", on: true },
        { t: "submit" },
        { t: "bump", v: "v2" },
        { t: "fail" },
      ],
      values: { build: "b-42", notes: "n0" },
      acked: [],
      moved: false,
    },
  ];
  for (const c of cases) {
    it(c.name, () => {
      const w = run(c.evs);
      expect(w.d.values).toEqual(c.values);
      if (c.moved !== undefined) expect(w.d.moved).toBe(c.moved);
      if (c.acked !== undefined) expect([...w.d.acked].sort()).toEqual(c.acked);
    });
  }

  it("上一版 form.json 里留着当前 schema 已没有的键：不铺进表单（铺了界面不渲染、交出去会被服务端整次拒掉）", () => {
    const allowed = new Set(["build"]);
    const d = makeDraft({ values: { build: "d" }, seen: id("v1") });
    const after = applyRemote(
      d,
      { ok: true, version: "v1", values: { build: "b-42", gone: "旧键的值" } },
      "v1",
      allowed,
    );
    expect(after.values).toEqual({ build: "b-42" });
    expect("gone" in after.values).toBe(false);
  });
});

describe("性质：随机事件序列", () => {
  // 固定种子的线性同余，失败可复现
  function rng(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
  }
  const KEYS = ["build", "notes"];
  const VERS = ["v0", "v1", "v2", "v3"];
  function gen(r: () => number): Ev {
    const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)] as T;
    switch (Math.floor(r() * 8)) {
      case 0:
        return {
          t: "ok",
          v: pick(VERS),
          vals: { build: `b${Math.floor(r() * 9)}`, notes: `p${Math.floor(r() * 9)}` },
        };
      case 1:
        return { t: "fail" };
      case 2:
        return { t: "edit", k: pick(KEYS), val: `e${Math.floor(r() * 9)}` };
      case 3:
        return { t: "ack", k: pick(KEYS), on: r() < 0.6 };
      case 4:
        return { t: "submit" };
      case 5:
        return { t: "bump", v: pick(VERS) };
      case 6:
        // 一半走「点提交 → 在途改 → 落版」这条真实时序，一半是瞬时落版
        return r() < 0.5 ? { t: "click" } : { t: "land" };
      default:
        return { t: "accept" };
    }
  }

  it("2000 条序列：读失败不改可见值、touched 字段不被覆盖、旧版本的读不生效、身份变化不改值、moved 只在动过时出现、在途改的字段落版后仍算动过", () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const r = rng(seed);
      let w = start();
      for (let i = 0; i < 30; i++) {
        const e = gen(r);
        const before = w;
        w = step(w, e);
        const ctx = `seed=${seed} step=${i} ev=${JSON.stringify(e)}`;
        if (e.t === "fail") {
          expect(w.d, ctx).toBe(before.d);
        }
        if (e.t === "ok") {
          for (const k of before.d.touched) {
            expect(w.d.values[k], ctx).toBe(before.d.values[k]);
          }
          if (e.v !== before.cur) expect(w.d, ctx).toBe(before.d);
        }
        if (e.t === "submit" || e.t === "bump" || e.t === "land") {
          expect(w.d.values, ctx).toEqual(before.d.values);
        }
        if (e.t === "bump" && e.v !== JSON.parse(before.d.seen)) {
          expect(w.d.moved, ctx).toBe(before.d.dirty || before.d.moved);
        }
        if (e.t === "submit") expect(w.d.dirty, ctx).toBe(false);
        if (e.t === "land") {
          // 落版不许把「没交出去的字段」变成没动过：在途新动的、点了之后又改了值的，落版后仍算动过、值也不变
          const at = before.atClick ?? before.d;
          const notSent = [...before.d.touched].filter(
            (k) => !at.touched.has(k) || !Object.is(before.d.values[k], at.values[k]),
          );
          for (const k of notSent) {
            expect(w.d.touched.has(k), ctx).toBe(true);
            expect(w.d.values[k], ctx).toBe(before.d.values[k]);
          }
          // 交出去的那些不再算动过（除去没交出去的）
          for (const k of at.touched) {
            if (notSent.includes(k)) continue;
            expect(w.d.touched.has(k), ctx).toBe(false);
          }
        }
      }
    }
  });

  it("Remote 的失败分支永远是恒等", () => {
    const d = edit(start().d, "build", "x");
    const bad: Remote = { ok: false };
    expect(applyRemote(d, bad, "v1")).toBe(d);
  });
});
