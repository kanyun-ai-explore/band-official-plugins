/**
 * 回合详情那一行花费归属：三档来源、看得见与看不见配置名的人、Band 代开与手填。
 * 数据形状照 `TurnModelSourceViewSchema`（宿主已按查看者裁剪过）。
 */
import { describe, expect, it } from "vitest";
import { spendText } from "./spend";

describe("spendText", () => {
  it("团队 key 与项目配置：只说花费记在哪一类 key 上", () => {
    expect(spendText({ kind: "platform" })).toBe("花费记在工坊的 key 上");
    expect(spendText({ kind: "platform", model: "m" })).toBe("花费记在工坊的 key 上");
    expect(spendText({ kind: "project", name: "项目配置" })).toBe("花费记在项目配置的 key 上");
  });

  it("自己的手填 key：写你自己的配置名", () => {
    expect(spendText({ kind: "personal", mine: true, name: "工作号" })).toBe(
      "花费记在你的个人额度，用的是你的模型配置「工作号」",
    );
    expect(spendText({ kind: "personal", mine: true, name: "工作号", deleted: true })).toBe(
      "花费记在你的个人额度，用的是你的已删除的模型配置",
    );
  });

  it("自己的 Band 代开 key：用决定 3 的固定名字", () => {
    expect(
      spendText({
        kind: "personal",
        mine: true,
        name: "由 Band 为你开通的 ExampleGateway",
        provisioned: true,
      }),
    ).toBe("花费记在你的个人额度，用的是由 Band 为你开通的模型服务");
  });

  it("自己的 key 且宿主也带了显示名：仍写「你」，不写自己的名字", () => {
    expect(
      spendText({ kind: "personal", mine: true, ownerDisplayName: "周航", name: "日常" }),
    ).toBe("花费记在你的个人额度，用的是你的模型配置「日常」");
  });

  it("别人的 key（有 project.manage 才看得到名字）：带主人显示名", () => {
    expect(spendText({ kind: "personal", ownerDisplayName: "周航", name: "日常" })).toBe(
      "花费记在周航的个人额度，用的是周航的模型配置「日常」",
    );
    expect(spendText({ kind: "personal", ownerDisplayName: "周航", provisioned: true })).toBe(
      "花费记在周航的个人额度，用的是由 Band 为周航开通的模型服务",
    );
  });

  it("只拿到 kind 的成员：只说花费记在配置主人的个人额度，不提来历", () => {
    expect(spendText({ kind: "personal" })).toBe("花费记在配置主人的个人额度");
  });

  it("替换过代开那把 key 之后（记录转 released，名字还是那个固定名）：不写「你自己填的」，不自己表态", () => {
    // 这一态正是 sparring r1 #1 指出的自相矛盾：`provisioned` 不再下发，但凭据行名字没变
    expect(
      spendText({ kind: "personal", mine: true, name: "由 Band 为你开通的 ExampleGateway" }),
    ).toBe("花费记在你的个人额度，用的是你的模型配置「由 Band 为你开通的 ExampleGateway」");
  });
});
