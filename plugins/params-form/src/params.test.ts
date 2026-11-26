import { describe, expect, it } from "vitest";
import { initialValues, needsConfirm, submittedValues } from "./index";

describe("参数表单的纯函数", () => {
  it("初值取上次参数，其次 default；confirm 只在打开或改离默认值时要", () => {
    const s = {
      stage: "d",
      status: "approved" as const,
      paramsSchema: {
        type: "object" as const,
        properties: {
          a: { type: "string" as const, default: "x" },
          b: { type: "number" as const },
          c: { type: "boolean" as const, default: false },
        },
      },
      params: { a: "y" },
    };
    expect(initialValues(s)).toEqual({ a: "y", c: false });
    const pub = { type: "boolean" as const, confirm: "不能关" };
    expect(needsConfirm(pub, true)).toBe(true);
    expect(needsConfirm(pub, false)).toBe(false);
    const db = { type: "string" as const, enum: ["own", "reuse"], default: "own", confirm: "共用" };
    expect(needsConfirm(db, "own")).toBe(false);
    expect(needsConfirm(db, "reuse")).toBe(true);
    expect(needsConfirm({ type: "string" }, "x")).toBe(false);
    // 没有 default 的 enum 不因为「选了任何值」就要确认；confirmOn 只点名有风险的值
    expect(needsConfirm({ type: "string", enum: ["a", "b"], confirm: "c" }, "a")).toBe(false);
    const three = { type: "string" as const, enum: ["new", "reuse", "none"], default: "new" };
    const only = { ...three, confirm: "线上数据", confirmOn: ["reuse"] };
    expect(needsConfirm(only, "none")).toBe(false);
    expect(needsConfirm(only, "reuse")).toBe(true);
    expect(submittedValues({ a: 1, b: undefined, c: "", d: false })).toEqual({ a: 1, d: false });
  });
});
