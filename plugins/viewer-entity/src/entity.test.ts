import { describe, expect, it } from "vitest";
import { collectionPaths, entityOf, parseCollection } from "../entity";

describe("实体集合格式", () => {
  it("解析 items：标题缺省用 id，fields 只留字符串和数字；布尔为真进 tags（显示字段名），为假不显示", () => {
    const c = parseCollection(
      JSON.stringify({
        entityType: "character",
        items: [
          {
            id: "li",
            title: "李老师",
            summary: "班主任",
            image: "li.png",
            fields: { 年龄: 35, 主角: true, 反派: false, 配角: "否", x: {} },
          },
          { id: "xiao" },
        ],
      }),
      "cast.json",
    );
    expect(c).toEqual({
      entityType: "character",
      items: [
        {
          id: "li",
          title: "李老师",
          summary: "班主任",
          image: "li.png",
          tags: ["主角"],
          fields: [
            ["年龄", "35"],
            ["配角", "否"],
          ],
        },
        { id: "xiao", title: "xiao", tags: [], fields: [] },
      ],
    });
  });

  it("entityType 不写时用文件名", () => {
    expect(parseCollection('{"items":[]}', "band/shots.json").entityType).toBe("shots");
  });

  it("格式错误给出能看懂的原因", () => {
    expect(() => parseCollection("{", "a.json")).toThrow("a.json 不是合法的 JSON");
    expect(() => parseCollection("{}", "a.json")).toThrow("缺少 items 数组");
    expect(() => parseCollection('{"items":[{}]}', "a.json")).toThrow("第 1 项缺少 id");
    expect(() => parseCollection('{"items":[{"id":"a"},{"id":"a"}]}', "a.json")).toThrow(
      "id a 重复",
    );
  });

  it("只取 JSON 条目；entity 锚点 payload 要三个字段齐全", () => {
    const entry = (path: string, mime: string) => ({
      path,
      mime,
      sha256: "",
      size: 1,
      storage: "git" as const,
      ref: "",
    });
    expect(
      collectionPaths({
        id: "v",
        artifactId: "a",
        hash: "",
        entries: [
          entry("cast.json", "application/json"),
          entry("li.png", "image/png"),
          entry("x.json", "text/plain"),
        ],
        provenance: [],
        author: { kind: "agent", id: "rondo" },
        createdAt: "",
      }),
    ).toEqual(["cast.json", "x.json"]);
    expect(
      entityOf({ kind: "entity", payload: { path: "a.json", entityType: "c", id: "li" } }),
    ).toEqual({
      path: "a.json",
      entityType: "c",
      id: "li",
    });
    expect(entityOf({ kind: "entity", payload: { id: "li" } })).toBeNull();
    expect(entityOf({ kind: "timecode", payload: {} })).toBeNull();
  });
});
