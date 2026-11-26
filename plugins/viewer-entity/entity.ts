/**
 * 实体集合文件的格式与纯函数（不碰 DOM）。
 *
 * 一份实体集合是一个 JSON 文件：
 * ```json
 * { "entityType": "character", "items": [{ "id": "li", "title": "李老师", "summary": "…", "image": "li.png", "fields": { "年龄": 35 } }] }
 * ```
 * - `entityType` 对应 workshop.yaml 的 `entities` 键；不写时用文件名（去掉扩展名）。
 * - `id` 在集合内唯一、跨版本稳定：意见按 `id` 挂，新版本里同 id 的实体接住意见，没了就是孤儿。
 * - `image` 是同一版本里的文件路径。`fields` 只显示标量值：字符串、数字原样显示；布尔值为真时显示字段名
 *   （`主角: true` 显示成「主角」小标），为假时不显示，界面上不出现 true / false。
 */
import type { Anchor, Version } from "@kanyun-ai-infra/band-plugin-sdk";

export interface EntityItem {
  id: string;
  title: string;
  summary?: string;
  image?: string;
  /** 值为 `true` 的布尔字段名，按文件里的顺序；`false` 的不收。 */
  tags: string[];
  /** 字符串、数字字段，值转成文字。 */
  fields: [string, string][];
}

export interface EntityCollection {
  entityType: string;
  items: EntityItem[];
}

/** 实体锚点 payload：哪个文件里、哪种实体、哪一个。 */
export interface EntityPayload {
  path: string;
  entityType: string;
  id: string;
  /** 标记时实体内容的哈希；这个查看器还不写，读别人写的 */
  hash?: string;
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v : undefined;

/** 解析集合文件。格式不对时抛错，错误信息直接给作者看。 */
export function parseCollection(text: string, path: string): EntityCollection {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`${path} 不是合法的 JSON`);
  }
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { items?: unknown }).items)) {
    throw new Error(`${path} 缺少 items 数组`);
  }
  const r = raw as { entityType?: unknown; items: unknown[] };
  const entityType = str(r.entityType) ?? baseName(path);
  const seen = new Set<string>();
  const items: EntityItem[] = [];
  r.items.forEach((it, i) => {
    const o = (it ?? {}) as Record<string, unknown>;
    const id = str(o.id);
    if (!id) throw new Error(`${path} 第 ${i + 1} 项缺少 id`);
    if (seen.has(id)) throw new Error(`${path} 里 id ${id} 重复`);
    seen.add(id);
    const tags: string[] = [];
    const fields: [string, string][] = [];
    if (o.fields && typeof o.fields === "object") {
      for (const [k, v] of Object.entries(o.fields as Record<string, unknown>)) {
        if (v === true) tags.push(k);
        else if (typeof v === "string" || typeof v === "number") fields.push([k, String(v)]);
      }
    }
    const summary = str(o.summary);
    const image = str(o.image);
    items.push({
      id,
      title: str(o.title) ?? id,
      ...(summary ? { summary } : {}),
      ...(image ? { image } : {}),
      tags,
      fields,
    });
  });
  return { entityType, items };
}

function baseName(path: string): string {
  const name = path.split("/").at(-1) ?? path;
  return name.replace(/\.[^.]+$/, "");
}

/** 版本里的集合文件：JSON 条目。 */
export function collectionPaths(version: Version | null): string[] {
  return (version?.entries ?? [])
    .filter((e) => e.mime === "application/json" || e.path.endsWith(".json"))
    .map((e) => e.path);
}

export function entityOf(anchor: Pick<Anchor, "kind" | "payload">): EntityPayload | null {
  if (anchor.kind !== "entity") return null;
  const { path, entityType, id, hash } = anchor.payload;
  return typeof path === "string" && typeof entityType === "string" && typeof id === "string"
    ? { path, entityType, id, ...(typeof hash === "string" ? { hash } : {}) }
    : null;
}
