import type { TurnState } from "@kanyun-ai-infra/band-plugin-sdk";
import { describe, expect, it } from "vitest";
import { previousDeliveryText, retryingText } from "./index";

const last = (over: Partial<NonNullable<TurnState["last"]>>): NonNullable<TurnState["last"]> => ({
  number: 2,
  summary: "",
  at: "2026-11-11T08:51:00Z",
  ...over,
});

describe("retryingText：自动重试说明上一回合怎么了", () => {
  it("上一回合没做完且有原因：回合号 + 原因", () => {
    expect(
      retryingText(2, last({ outcome: "failed", reason: "这一轮没有完成，也没有给出原因" })),
    ).toBe("回合 #2 没做完（这一轮没有完成，也没有给出原因），正在自动重试");
  });
  it("没有原因：不留空括号", () => {
    expect(retryingText(2, last({ outcome: "failed" }))).toBe("回合 #2 没做完，正在自动重试");
  });
  it("上一回合不是失败（或读不到）：保持原说法", () => {
    expect(retryingText(2)).toBe("第一次没交成，正在自动重试");
    expect(retryingText(3, last({ outcome: "delivered" }))).toBe("前 2 次没交成，正在自动重试");
    expect(retryingText(2, last({ outcome: "failed", stoppedBy: "alice" }))).toBe(
      "第一次没交成，正在自动重试",
    );
  });
});

describe("previousDeliveryText：写正看着的产物最新版的版本与交付时刻，不写回合号", () => {
  it("有版本名就点名，没有就只说「上一版」", () => {
    expect(previousDeliveryText({ label: "v1", at: "2026-11-11T08:51:00Z" })).toMatch(
      /^上一版 v1（\d{2}-\d{2} \d{2}:\d{2} 交付）$/,
    );
    expect(previousDeliveryText({ at: "2026-11-11T08:51:00Z" })).toMatch(
      /^上一版（\d{2}-\d{2} \d{2}:\d{2} 交付）$/,
    );
  });
});
