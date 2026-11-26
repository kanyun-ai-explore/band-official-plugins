import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ManifestSchema } from "@kanyun-ai-infra/band-plugin-sdk";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import tsup from "../tsup.config";
import plugin from "./index";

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
