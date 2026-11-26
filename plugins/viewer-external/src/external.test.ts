import { describe, expect, it } from "vitest";
import { blockKind, blockOf, parseSnapshot, placeBlock, snapshotPaths } from "../external";

const snap = (blocks: unknown[], source: unknown = { platform: "shimo" }) =>
  JSON.stringify({ source, blocks });

describe("外部文档快照", () => {
  it("解析来源和块；不认识的块类型照存，显示时按段落", () => {
    const s = parseSnapshot(
      snap(
        [
          { id: "b1", kind: "heading", text: "标题" },
          { id: "b2", kind: "table", text: "x" },
        ],
        { platform: "shimo", url: "https://shimo.im/d/1", title: "海报" },
      ),
      "copy.json",
    );
    expect(s.source).toEqual({ platform: "shimo", url: "https://shimo.im/d/1", title: "海报" });
    expect(s.blocks.map((b) => [b.id, blockKind(b.kind)])).toEqual([
      ["b1", "heading"],
      ["b2", "paragraph"],
    ]);
  });

  it("格式不对时报出文件名、位置和原因", () => {
    expect(() => parseSnapshot("{", "a.json")).toThrow("a.json 不是合法的 JSON");
    expect(() => parseSnapshot(JSON.stringify({ blocks: [] }), "a.json")).toThrow(
      "a.json 不是外部文档快照（source）",
    );
    expect(() => parseSnapshot(snap([], {}), "a.json")).toThrow("（source.platform）");
    expect(() => parseSnapshot(snap([{ kind: "x", text: "x" }]), "a.json")).toThrow(
      "（blocks.0.id）",
    );
    expect(() =>
      parseSnapshot(
        snap([
          { id: "b", kind: "paragraph", text: "" },
          { id: "b", kind: "paragraph", text: "" },
        ]),
        "a.json",
      ),
    ).toThrow("块 id b 重复");
  });

  it("只挑外部快照 mime 的条目", () => {
    const entry = (path: string, mime: string) => ({
      path,
      mime,
      sha256: "0".repeat(64),
      size: 1,
      storage: "external" as const,
      ref: "x",
    });
    expect(
      snapshotPaths({
        id: "v",
        artifactId: "a",
        hash: "0".repeat(64),
        entries: [
          entry("copy.json", "application/vnd.band.external+json"),
          entry("data.json", "application/json"),
        ],
        provenance: [],
        author: { kind: "agent", id: "rondo" },
        createdAt: "2026-10-21T00:00:00.000Z",
      }),
    ).toEqual(["copy.json"]);
    expect(snapshotPaths(null)).toEqual([]);
  });

  it("锚点 payload：缺 path/blockId 不认，区间无效时丢掉区间", () => {
    expect(blockOf({ kind: "entity", payload: { path: "a", blockId: "b" } })).toBeNull();
    expect(blockOf({ kind: "external-block", payload: { path: "a" } })).toBeNull();
    expect(
      blockOf({ kind: "external-block", payload: { path: "a", blockId: "b", start: 3, end: 3 } }),
    ).toEqual({ path: "a", blockId: "b" });
    expect(
      blockOf({
        kind: "external-block",
        payload: { path: "a", blockId: "b", start: 0, end: 2, quote: "最好" },
      }),
    ).toEqual({ path: "a", blockId: "b", start: 0, end: 2, quote: "最好" });
  });

  it("落点：块没了是孤儿，原文挪位置跟着挪（唯一才挪），原文改了按块挂", () => {
    const s = parseSnapshot(
      snap([{ id: "b", kind: "paragraph", text: "全网最低价，买到就是赚到" }]),
      "c.json",
    );
    const p = { path: "c.json", blockId: "b" };
    expect(placeBlock({ ...p, blockId: "gone" }, s)).toBeNull();
    expect(placeBlock(p, s)).toEqual({ blockId: "b", changed: false });
    expect(placeBlock({ ...p, start: 0, end: 5, quote: "全网最低价" }, s)).toEqual({
      blockId: "b",
      start: 0,
      end: 5,
      changed: false,
    });
    expect(placeBlock({ ...p, start: 2, end: 7, quote: "买到就是赚" }, s)).toEqual({
      blockId: "b",
      start: 6,
      end: 11,
      changed: false,
    });
    const twice = parseSnapshot(
      snap([{ id: "b", kind: "paragraph", text: "限时：保证有效，100%保证" }]),
      "c.json",
    );
    // 原来在第二个「保证」（10），前面加了「限时：」后块里有两处：认不出是哪一处，只挂整块，不猜
    expect(placeBlock({ ...p, start: 10, end: 12, quote: "保证" }, twice)).toEqual({
      blockId: "b",
      changed: false,
    });
    expect(placeBlock({ ...p, start: 0, end: 4, quote: "国家级" }, s)).toEqual({
      blockId: "b",
      changed: true,
    });
  });
});
