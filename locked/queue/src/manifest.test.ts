import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ManifestSchema, type ThreadView } from "@kanyun-ai-infra/band-plugin-sdk";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import tsup from "../tsup.config";
import plugin, { entryText } from "./index";

const yaml = ManifestSchema.parse(
  parse(readFileSync(new URL("../plugin.yaml", import.meta.url), "utf8")),
);

describe("plugin.yaml（协议 1.0）", () => {
  it("过 ManifestSchema；每条贡献都有同名挂载函数，没有多余的", () => {
    const ids = (yaml.contributes ?? []).map((c) => c.id).sort();
    expect(Object.keys(plugin.surfaces ?? {}).sort()).toEqual(ids);
  });

  it("钩子与 activation 一致", () => {
    const activation = yaml.activation ?? [];
    expect(activation.includes("app")).toBe(plugin.activate !== undefined);
    expect(activation.includes("project")).toBe(plugin.scopes?.project !== undefined);
  });

  it("entry 落到本包 tsup 的 dist/index.js，且 tsup 真有这个入口", () => {
    expect(Object.keys((tsup as { entry: Record<string, string> }).entry)).toEqual(["index"]);
    expect(fileURLToPath(new URL(yaml.entry, new URL("../plugin.yaml", import.meta.url)))).toBe(
      fileURLToPath(new URL("../dist/index.js", import.meta.url)),
    );
  });
});

describe("entryText", () => {
  const t = (id: string, mark: number, excerpt: string) =>
    ({ id, mark, excerpt }) as unknown as ThreadView;
  const threads = [t("a", 4, "投递按钮在手机上太小"), t("b", 5, "颜色太淡")];

  it("不写意见编号：行首已经是排队序号", () => {
    expect(entryText(threads, ["a"])).toBe("投递按钮在手机上太小");
    expect(entryText(threads, ["a", "b"])).toBe("投递按钮在手机上太小 等 2 条");
  });

  it("线程还没载入：空", () => {
    expect(entryText(undefined, ["a"])).toBe("");
  });
});
