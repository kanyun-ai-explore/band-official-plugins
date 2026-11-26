import type { MemoryVersion } from "@kanyun-ai-infra/band-contracts";
import { describe, expect, it } from "vitest";
import {
  type Draft,
  actionText,
  dirtyPaths,
  fileName,
  foldDiff,
  lastWriters,
  lineDiff,
  memoryProblem,
  mergedFiles,
  overlapping,
  saveInput,
  usageText,
  visiblePaths,
} from "./model";

const files = [
  { path: "glossary.md", content: "# 术语\n" },
  { path: "MEMORY.md", content: "# 项目记忆\n" },
  { path: "conventions.md", content: "# 约定\n" },
];
const drafts = (entries: [string, Draft][]) => new Map(entries);

describe("草稿", () => {
  it("索引排最前；改回原样的不算改动；新建、删除各进保存请求的两边", () => {
    const d = drafts([
      ["glossary.md", { content: "# 术语\n" }],
      ["conventions.md", { content: "# 约定\n\n- 周二提意见\n" }],
      ["MEMORY.md", { content: "", removed: true }],
      ["build.md", { content: "# 构建\n", created: true }],
    ]);
    expect(visiblePaths(files, d)).toEqual([
      "MEMORY.md",
      "build.md",
      "conventions.md",
      "glossary.md",
    ]);
    expect(dirtyPaths(files, d)).toEqual(["MEMORY.md", "build.md", "conventions.md"]);
    expect(saveInput(files, d)).toEqual({
      files: [
        { path: "build.md", content: "# 构建\n" },
        { path: "conventions.md", content: "# 约定\n\n- 周二提意见\n" },
      ],
      removed: ["MEMORY.md"],
    });
    expect(mergedFiles(files, d).map((f) => f.path)).toEqual([
      "build.md",
      "conventions.md",
      "glossary.md",
    ]);
  });

  it("占用按字节算；超上限时 memoryProblem 给一句话", () => {
    expect(usageText(files)).toBe("3 个文件 · 0.1 KB / 50 KB");
    expect(usageText([])).toBe("0 个文件 · 0 KB / 50 KB");
    const big = mergedFiles(files, drafts([["big.md", { content: "x".repeat(51 * 1024) }]]));
    expect(memoryProblem(big)).toMatch(/50 KB/);
  });

  it("别人在我基于的那一版之后也改了的文件才算撞车", () => {
    const base = new Map(files.map((f) => [f.path, f.content]));
    const now = files.map((f) => (f.path === "glossary.md" ? { ...f, content: "# 术语表\n" } : f));
    expect(overlapping(base, now, ["glossary.md", "conventions.md", "new.md"])).toEqual([
      "glossary.md",
    ]);
    // 我新建的文件，对方也建了同名的
    const both = [...now, { path: "new.md", content: "# 对方的\n" }];
    expect(overlapping(base, both, ["new.md"])).toEqual(["new.md"]);
  });
});

describe("新建文件的名字", () => {
  it("去掉 .md、转小写、空格换连字符；memory 落到索引；重名和怪字符拒", () => {
    expect(fileName("  Build Notes.md ", [])).toEqual({ ok: true, path: "build-notes.md" });
    expect(fileName("memory", [])).toEqual({ ok: true, path: "MEMORY.md" });
    expect(fileName("术语", [])).toEqual({
      ok: false,
      message: "文件名只用小写字母、数字和连字符",
    });
    expect(fileName("glossary", ["glossary.md"])).toEqual({
      ok: false,
      message: "已经有 glossary.md 了",
    });
    expect(fileName(" ", [])).toEqual({ ok: false, message: "写个文件名" });
  });
});

const v = (version: number, action: MemoryVersion["action"], extra = {}): MemoryVersion => ({
  version,
  author: { kind: "agent", id: "rondo" },
  action,
  files: [],
  createdAt: "2026-10-20T10:00:00.000Z",
  ...extra,
});

describe("历史", () => {
  it("每个文件取最近改它的那一版", () => {
    const w = lastWriters(
      [
        { version: v(1, "edit"), changed: ["MEMORY.md", "glossary.md"] },
        { version: v(3, "turn", { turnId: "t3" }), changed: ["glossary.md"] },
        { version: v(2, "edit"), changed: ["conventions.md"] },
      ],
      ["MEMORY.md", "glossary.md", "conventions.md", "build.md"],
    );
    expect(Object.fromEntries([...w].map(([p, x]) => [p, x.version]))).toEqual({
      "glossary.md": 3,
      "conventions.md": 2,
      "MEMORY.md": 1,
    });
  });

  it("动作说明", () => {
    expect(actionText(v(1, "turn"))).toBe("在回合里写入");
    expect(actionText(v(2, "edit"))).toBe("编辑");
    expect(actionText(v(3, "revert", { revertsVersion: 2 }))).toBe("撤回第 2 版的改动");
    expect(actionText(v(4, "restore", { revertsVersion: 1 }))).toBe("恢复到第 1 版");
  });

  it("按行比较，没变的只留前后两行，中间折起来", () => {
    const before = ["# 课堂", "", "a", "b", "c", "d", "e", "f"].join("\n");
    const after = ["# 课堂", "", "a", "b", "c", "d", "e", "F", "g"].join("\n");
    const lines = lineDiff(before, after);
    expect(lines.filter((l) => l.kind !== "same")).toEqual([
      { kind: "del", text: "f" },
      { kind: "add", text: "F" },
      { kind: "add", text: "g" },
    ]);
    const blocks = foldDiff(lines);
    expect(blocks[0]).toEqual({ kind: "fold", count: 5 });
    expect(blocks[1]?.kind === "lines" && blocks[1].lines.map((l) => l.text)).toEqual([
      "d",
      "e",
      "f",
      "F",
      "g",
    ]);
    expect(lineDiff(undefined, "x\n")).toEqual([{ kind: "add", text: "x" }]);
    expect(lineDiff("x", undefined)).toEqual([{ kind: "del", text: "x" }]);
  });
});
