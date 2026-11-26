/**
 * 外部文档快照的读法与锚点落点（不碰 DOM）。快照格式是平台的（`@kanyun-ai-infra/band-contracts` 的
 * `ExternalSnapshotSchema`，条目 mime `EXTERNAL_SNAPSHOT_MIME`），这里只管查看器怎么用它。
 *
 * `external-block` 锚点 payload：`{ path, blockId, start?, end?, quote?, label? }`。`start`/`end` 是块内字符区间，
 * `quote` 是当时选中的原文；新快照里块还在、但原文对不上时按块挂并标「原文已改」。
 */

import {
  type Anchor,
  EXTERNAL_BLOCK_KINDS,
  EXTERNAL_SNAPSHOT_MIME,
  type ExternalSnapshot,
  ExternalSnapshotSchema,
  type Version,
} from "@kanyun-ai-infra/band-plugin-sdk";
import { relocateExternalBlock } from "@kanyun-ai-infra/band-plugin-sdk/relocate";

export { EXTERNAL_SNAPSHOT_MIME };

export type BlockKind = (typeof EXTERNAL_BLOCK_KINDS)[number];

export interface ExternalBlockPayload {
  path: string;
  blockId: string;
  start?: number;
  end?: number;
  quote?: string;
}

const KINDS = new Set<string>(EXTERNAL_BLOCK_KINDS);

/** 不认识的块类型按段落显示（连接器可以写新的，查看器不必跟着升级）。 */
export function blockKind(kind: string): BlockKind {
  return KINDS.has(kind) ? (kind as BlockKind) : "paragraph";
}

/** 解析快照。格式不对时抛错，错误信息带文件名和出错位置，直接给作者看。 */
export function parseSnapshot(text: string, path: string): ExternalSnapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`${path} 不是合法的 JSON`);
  }
  const r = ExternalSnapshotSchema.safeParse(raw);
  if (!r.success) {
    const issue = r.error.issues[0];
    const at = issue?.path.length ? `（${issue.path.join(".")}）` : "";
    throw new Error(`${path} 不是外部文档快照${at}：${issue?.message ?? "格式不对"}`);
  }
  return r.data;
}

/** 版本里的外部文档快照条目。 */
export function snapshotPaths(version: Version | null): string[] {
  return (version?.entries ?? [])
    .filter((e) => e.mime === EXTERNAL_SNAPSHOT_MIME)
    .map((e) => e.path);
}

export function blockOf(anchor: Pick<Anchor, "kind" | "payload">): ExternalBlockPayload | null {
  if (anchor.kind !== "external-block") return null;
  const { path, blockId, start, end, quote } = anchor.payload;
  if (typeof path !== "string" || typeof blockId !== "string") return null;
  const range =
    typeof start === "number" && typeof end === "number" && 0 <= start && start < end
      ? { start, end }
      : {};
  return { path, blockId, ...range, ...(typeof quote === "string" ? { quote } : {}) };
}

/**
 * 锚点在这份快照里落在哪（引擎的 `relocateExternalBlock`）：块不在 → null（孤儿）；原文还在块里 → 原位，
 * 原偏移处是原文或原文在块里唯一才给区间，出现多处只挂整块；原文没了 → `{ changed: true }`，按块挂。
 */
export function placeBlock(
  p: ExternalBlockPayload,
  snapshot: ExternalSnapshot,
): { blockId: string; start?: number; end?: number; changed: boolean } | null {
  const block = snapshot.blocks.find((b) => b.id === p.blockId);
  const placed = relocateExternalBlock(p, block?.text ?? null);
  if (!block) return null;
  if (placed.status !== "in-place") {
    return placed.status === "changed" ? { blockId: block.id, changed: true } : null;
  }
  return {
    blockId: block.id,
    ...(placed.start !== undefined && placed.end !== undefined
      ? { start: placed.start, end: placed.end }
      : {}),
    changed: false,
  };
}
