// @vitest-environment jsdom
/** 回合栏的「模型：…」一行：三种来源、无权限、历史回合。 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type TurnState, projectPath } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeLockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ModelSource, TurnBar, modelSourceText } from "./index";

afterEach(cleanup);

const current: NonNullable<TurnState["current"]> = {
  changeRequestId: "cr-4",
  number: 3,
  agent: "rondo",
  threadIds: [],
  summary: "处理意见 #4",
  steps: [],
  step: 0,
  log: [],
};
const last: NonNullable<TurnState["last"]> = {
  number: 2,
  summary: "交了 作品 第 2 版",
  at: "2026-10-28T00:00:00Z",
  outcome: "delivered",
};

function bar(state: Pick<TurnState, "current" | "last">) {
  const full = { queue: [], releases: [], ...state } as unknown as TurnState;
  const ctx = fakeLockedProjectCtx({
    events: { subscribe: () => () => {} },
    stages: { list: async () => [] },
    turns: { state: async () => full },
    artifacts: { list: async () => [] },
    members: { list: async () => [] },
    selection: { get: () => null, subscribe: () => () => {} },
    version: { current: () => null, subscribe: () => () => {} },
    member: { can: () => true },
    project: { id: "pj1", slug: "test-project", workshop: "wk", agent: "rondo" },
  });
  render(<TurnBar ctx={ctx} />);
}

describe("modelSourceText", () => {
  it("三种来源直白写", () => {
    expect(modelSourceText({ kind: "personal", name: "工作号", mine: true })).toBe(
      "你的配置「工作号」",
    );
    expect(modelSourceText({ kind: "personal", name: "工作号", ownerDisplayName: "李然" })).toBe(
      "「李然」的配置「工作号」",
    );
    expect(modelSourceText({ kind: "project", name: "团队号" })).toBe("项目的配置「团队号」");
    expect(modelSourceText({ kind: "platform" })).toBe("平台提供");
    // 平台提供的不写内部模型 id（走查 B4）：这一行说的是「花谁的 key」，不是「用的哪个模型」
    expect(modelSourceText({ kind: "platform", model: "model-deepseek-v4.1-flash" })).toBe(
      "平台提供",
    );
  });

  it("无权限：只有 kind，不写配置名与属主", () => {
    expect(modelSourceText({ kind: "personal" })).toBe("成员自己的配置");
  });

  it("配置被删了", () => {
    expect(modelSourceText({ kind: "personal", deleted: true, ownerDisplayName: "李然" })).toBe(
      "「李然」的已删除的配置",
    );
  });
});

describe("回合栏的模型来源", () => {
  it("窄屏「⋯」可展开和收起来源", () => {
    render(<ModelSource source={{ kind: "project", name: "团队号" }} />);
    const summary = screen.getByLabelText("这一回合的模型与排障");
    const details = summary.closest("details");
    expect(details?.open).toBe(false);
    fireEvent.click(summary);
    expect(details?.open).toBe(true);
    fireEvent.click(summary);
    expect(details?.open).toBe(false);
  });
  it("在跑回合：写「模型：…」", async () => {
    bar({
      current: { ...current, modelSource: { kind: "personal", name: "工作号", mine: true } },
      last: null,
    });
    expect(await screen.findByText("模型：你的配置「工作号」")).toBeTruthy();
    // 窄屏不画「模型」那颗：一行的宽度先给「在做什么」（走查 R2 P1-4）
    expect(document.querySelector(".band-turn-bar-model-mobile")).toBeNull();
  });

  it("上一回合：窄屏的「⋯」是一颗幽灵按钮，不是带三角的折叠段落", async () => {
    bar({ current: null, last: { ...last, modelSource: { kind: "project", name: "团队号" } } });
    const summary = (await screen.findByLabelText("这一回合的模型与排障")).closest("summary");
    expect(summary?.className).toBe("btn ghost sm");
    const css = readFileSync(resolve(process.cwd(), "src/turn-bar.css"), "utf8");
    expect(css).toMatch(/\.band-turn-bar-model-mobile > summary \{\s*list-style: none;/);
    expect(css).toMatch(
      /\.band-turn-bar-model-mobile > summary::-webkit-details-marker \{\s*display: none;/,
    );
  });

  it("上一回合：无权限者只看到成员自己的配置", async () => {
    bar({ current: null, last: { ...last, modelSource: { kind: "personal" } } });
    // 宽屏行里一处、窄屏「⋯」里一处（同一句，各自按宽度显示）
    expect(await screen.findAllByText("模型：成员自己的配置")).toHaveLength(2);
  });

  it("历史回合没有该字段：不画", async () => {
    bar({ current: null, last });
    await screen.findByText(/交了 作品/);
    expect(screen.queryByText(/模型：/)).toBeNull();
  });
});

it("永久失败给出宿主裁剪过的个人配置恢复入口", async () => {
  bar({
    current: null,
    last: {
      ...last,
      outcome: "failed",
      reason: "该模型暂无价目，换一个模型",
      recovery: { href: "/settings/models/mc_one", label: "修改这份模型配置" },
    },
  });
  const link = await screen.findByRole("link", { name: "修改这份模型配置" });
  expect(link.getAttribute("href")).toBe("/settings/models/mc_one");
  expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
});

it("永久失败给「改用别的模型配置」主入口：地址是本项目设置里的模型与凭据，次入口仍在", async () => {
  bar({
    current: null,
    last: {
      ...last,
      outcome: "failed",
      reason: "该模型暂无价目，换一个模型",
      recoverySwitch: { label: "改用别的模型配置" },
      recovery: { href: "/settings/models/mc_one", label: "修改这份模型配置" },
    },
  });
  const primary = await screen.findByRole("link", { name: "改用别的模型配置" });
  // 地址的分区名是设置插件注册的 tab（不是贡献 id `project-models`），写成字面量，不跟着实现互证
  const tab = "models";
  // band 仓里有设置插件的 plugin.yaml 时再对一遍注册的 tab；单独导出的插件仓库里没有这个兄弟目录
  const settings = resolve(process.cwd(), "../settings/plugin.yaml");
  if (existsSync(settings)) {
    const yaml = readFileSync(settings, "utf8");
    expect(/id: project-models\n\s+tab: (\w+)/.exec(yaml)?.[1]).toBe(tab);
  }
  expect(primary.getAttribute("href")).toBe(`/w/wk/test-project/settings/${tab}`);
  expect(screen.getByRole("link", { name: "修改这份模型配置" })).toBeTruthy();
});

it("旧宿主不给 recoverySwitch：不画主入口", async () => {
  bar({ current: null, last: { ...last, outcome: "failed", reason: "x" } });
  await screen.findByText(/x/);
  expect(screen.queryByRole("link", { name: "改用别的模型配置" })).toBeNull();
});
