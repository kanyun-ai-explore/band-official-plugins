import { stoppedTurnText } from "band-design";
/** 回合栏收起时的上一回合：按 `outcome` 分交付 / 失败，旧宿主不给时写中性的。 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LastChip, LastLine } from "./index";

const base = { number: 3, summary: "交了 作品 第 2 版", at: "2026-10-25T00:00:00Z" };

describe("上一回合", () => {
  it("已交付优先于 stoppedBy：outcome 是 delivered 时写「已交付」，不写停下的说法（分支顺序）", () => {
    const html = renderToStaticMarkup(
      <LastChip last={{ ...base, outcome: "delivered", stoppedBy: "li" }} />,
    );
    expect(html).toContain("回合 #3 已交付");
    expect(html).not.toContain(stoppedTurnText(3));
  });

  it("交付了：绿 chip", () => {
    const html = renderToStaticMarkup(<LastChip last={{ ...base, outcome: "delivered" }} />);
    expect(html).toContain("s-done");
    expect(html).toContain("回合 #3 已交付");
  });

  it("失败了：红 chip", () => {
    const last = { ...base, outcome: "failed" as const, summary: "阶段「工作」还没有产出" };
    const html = renderToStaticMarkup(<LastChip last={last} />);
    expect(html).toContain("s-failed");
    expect(html).toContain("回合 #3 没做完");
  });

  it("旧宿主不给结果：中性的「上一回合」", () => {
    expect(renderToStaticMarkup(<LastChip last={base} />)).toBe(
      '<span class="chip">上一回合 #3</span>',
    );
  });

  it("还没有回合", () => {
    expect(renderToStaticMarkup(<LastChip last={null} />)).toContain("还没有回合");
  });
});

describe("上一回合那一行", () => {
  const text = (last: Parameters<typeof LastLine>[0]["last"]) =>
    renderToStaticMarkup(<LastLine last={last} />).replace(/<[^>]+>/g, "");

  it("没做成、宿主给了原因：时间 · 原因（同主区第一版说明的那一句）", () => {
    const last = {
      ...base,
      outcome: "failed" as const,
      summary: "没有写回执",
      reason: "没有写回执",
    };
    expect(text(last)).toMatch(/ · 没有写回执$/);
  });

  it("没做成、宿主没给原因：只写时间，不写 summary 里的占位，也不留「·」", () => {
    const last = { ...base, outcome: "failed" as const, summary: "原因不明" };
    expect(text(last)).not.toContain("原因不明");
    expect(text(last)).not.toContain("·");
  });

  it("人停下的写 stoppedTurnText，交付了的照写 summary", () => {
    const stopped = {
      ...base,
      outcome: "failed" as const,
      summary: "李老师 停下了这一回合",
      stoppedBy: "li",
    };
    const line = renderToStaticMarkup(<LastLine last={stopped} stoppedByName="李老师" />);
    expect(line.replace(/<[^>]+>/g, "")).toMatch(new RegExp(` · ${stoppedTurnText(3, "李老师")}$`));
    expect(text({ ...base, outcome: "delivered" })).toMatch(/ · 交了 作品 第 2 版$/);
  });
});
