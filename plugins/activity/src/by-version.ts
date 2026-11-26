/**
 * 产物右栏的「动态」按版本分组：每一版一段，写谁交的、
 * 按几条意见改的、用了多久；下面每条意见一张卡。纯函数，只读已有的版本列表、线程与线程里的回执，不加读口。
 *
 * 意见归哪一版只认回执上写的版本（`receipt.versionId`）：回合交付时回执落进它处理的每条线程，带交出的那一版。
 * 不按时间先后去猜——晚提的意见可能排进早开的回合，按时间会把它算进错的一版。
 */
import type { Anchor, Comment, Version } from "@kanyun-ai-infra/band-contracts";
import { versionLabel } from "@kanyun-ai-infra/band-plugin-react";
import type { ActivityItem, ThreadView } from "@kanyun-ai-infra/band-plugin-sdk";

export interface VersionGroup {
  version: Version;
  /**
   * 这份产物的第几版：取版本自己的显示名（`meta.label` 的 vN，宿主按全部版本补的），
   * 读到的列表不全时也和流程卡、弹窗写的号一致；版本没写才按读到的列表里的先后数，从 1 起。
   */
  number: number;
  /** 版本头写的名字：「第 N 版」；显示名不是 vN 这种形状时就写显示名本身。 */
  name: string;
  /**
   * 是不是这份产物的第一版：显示名是 v1，或版本没写显示名、在读到的列表里排第一。
   * 显示名不是 vN（如「定稿」）时认不出来，一律不算，免得被当成第一版合进「N 份第一版」。
   */
  first: boolean;
  latest: boolean;
  /** 回执写着交出这一版的意见，按意见编号从小到大。 */
  threads: ThreadView[];
  /** 这一版的回合用时：回执里的 `durationMs`，同一版几条回执取最大的（同一回合各条相同）。没有就是 undefined。 */
  durationMs?: number;
}

export interface ByVersion {
  /** 新建的在前（按创建先后倒排；哪一版是最新看 `latest`，不看位置）。 */
  groups: VersionGroup[];
  /** 还没进哪一版、也还没了结的意见（在排、在改、等回复），按编号从小到大。 */
  pending: ThreadView[];
}

export function groupByVersion(
  versions: readonly Version[],
  threads: readonly ThreadView[],
  comments: Readonly<Record<string, readonly Comment[]>>,
  /**
   * 产物的最新指针（`ArtifactView.latest.versionId`）。「最新」只看指针：恢复到旧版后，
   * 最晚建的那一版不是最新。旧宿主不给时退回创建先后。
   */
  latestId?: string,
): ByVersion {
  const sorted = [...versions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const index = new Map(sorted.map((v, i) => [v.id, i]));
  const byVersion = sorted.map(() => ({ threads: [] as ThreadView[], duration: -1 }));
  const placed = new Set<string>();
  for (const t of [...threads].sort((a, b) => a.mark - b.mark)) {
    const seen = new Set<number>();
    for (const c of comments[t.id] ?? []) {
      const vid = c.receipt?.versionId;
      const i = vid === undefined ? undefined : index.get(vid);
      if (i === undefined) continue;
      const slot = byVersion[i];
      if (!slot) continue;
      if (!seen.has(i)) {
        seen.add(i);
        slot.threads.push(t);
      }
      const ms = c.receipt?.durationMs;
      if (ms !== undefined && ms > slot.duration) slot.duration = ms;
      placed.add(t.id);
    }
  }
  const head =
    latestId !== undefined && index.has(latestId) ? latestId : sorted[sorted.length - 1]?.id;
  const groups = sorted.map((version, i) => {
    const slot = byVersion[i];
    return {
      version,
      ...numberOf(version, i),
      latest: version.id === head,
      threads: slot?.threads ?? [],
      ...(slot && slot.duration >= 0 ? { durationMs: slot.duration } : {}),
    };
  });
  return {
    groups: groups.reverse(),
    pending: [...threads]
      .filter((t) => !placed.has(t.id) && t.status !== "resolved")
      .sort((a, b) => a.mark - b.mark),
  };
}

function numberOf(version: Version, i: number): { number: number; name: string; first: boolean } {
  const label = versionLabel(version);
  const n = /^v(\d+)$/.exec(label)?.[1];
  if (n) return { number: Number(n), name: `第 ${n} 版`, first: n === "1" };
  // versionLabel 读不到显示名时退回 id，这时按读到的先后数
  if (label === version.id) return { number: i + 1, name: `第 ${i + 1} 版`, first: i === 0 };
  return { number: i + 1, name: label, first: false };
}

/** 意见挂在哪：需求（项目级）、整份产物，或元素上的标签。 */
export function whereOf(anchor: Pick<Anchor, "kind" | "payload">): string {
  if (anchor.kind === "project") return "需求";
  if (anchor.kind === "artifact") return "整份产物";
  const label = anchor.payload.label;
  return typeof label === "string" && label ? label : "区块";
}

/** 项目级版本线上的一份产物：名字、阶段与最新指针。 */
export interface LineArtifact {
  id: string;
  name: string;
  stage?: string | undefined;
  latestId?: string | undefined;
}

/** 项目级版本线的一段：某份产物的一版、同一回合一起交出的几份第一版，或一次批准 / 撤回批准。 */
export type LineSegment =
  | { kind: "version"; at: string; artifact: LineArtifact; group: VersionGroup }
  | {
      kind: "batch";
      at: string;
      /** 一起交出的几份产物，按交出先后。 */
      items: { artifact: LineArtifact; group: VersionGroup }[];
    }
  | { kind: "gate"; at: string; item: ActivityItem };

export interface ProjectLine {
  /** 新的在前：版本按创建时间，批准按动态时间。 */
  segments: LineSegment[];
  /** 还没进哪一版、也还没了结的意见（整个项目），按编号从小到大。 */
  pending: ThreadView[];
}

/** 几份第一版算「同一回合一起交出」的时间窗：同一作者、同一阶段、都没挂意见，前后不超过一分钟。 */
export const BATCH_WINDOW_MS = 60_000;

/**
 * 项目页的「动态」：所有产物的版本排成一条时间线，新的在前；批准阶段作为里程碑插在中间。
 * 每份产物仍按 {@link groupByVersion} 归版（只认回执写的版本），这里只是把各份的版本拼起来、按时间排。
 * 同一回合交出的几份第一版合成一段（渲染一次出横版、竖版）：读不到回合，就按同一作者、同一阶段、
 * 一分钟内、都没挂意见来判，宁可不合也不错合。
 */
export function projectLine(
  artifacts: readonly LineArtifact[],
  versionsOf: Readonly<Record<string, readonly Version[]>>,
  threads: readonly ThreadView[],
  comments: Readonly<Record<string, readonly Comment[]>>,
  activity: readonly ActivityItem[] = [],
): ProjectLine {
  // 先按回执写的版本把线程分到各份产物，一趟扫完：每份产物只归它自己的线程，
  // 不把整个项目的线程与评论交给每一份各扫一遍
  const ownerOf = new Map<string, string>();
  for (const artifact of artifacts)
    for (const v of versionsOf[artifact.id] ?? []) ownerOf.set(v.id, artifact.id);
  const threadsOf = new Map<string, ThreadView[]>();
  for (const t of threads) {
    const owners = new Set<string>();
    for (const c of comments[t.id] ?? []) {
      const vid = c.receipt?.versionId;
      const owner = vid === undefined ? undefined : ownerOf.get(vid);
      if (owner !== undefined) owners.add(owner);
    }
    for (const owner of owners) {
      const list = threadsOf.get(owner);
      if (list) list.push(t);
      else threadsOf.set(owner, [t]);
    }
  }
  const versions: { at: string; artifact: LineArtifact; group: VersionGroup }[] = [];
  const placed = new Set<string>();
  for (const artifact of artifacts) {
    const { groups } = groupByVersion(
      versionsOf[artifact.id] ?? [],
      threadsOf.get(artifact.id) ?? [],
      comments,
      artifact.latestId,
    );
    for (const group of groups) {
      for (const t of group.threads) placed.add(t.id);
      versions.push({ at: group.version.createdAt, artifact, group });
    }
  }
  versions.sort((a, b) => b.at.localeCompare(a.at));
  const segments: LineSegment[] = [];
  for (const v of versions) {
    const prev = segments[segments.length - 1];
    // 和段里最晚的那份比（段内按先后排，最晚的在段尾）：和最早的比会一份接一份串下去，整段跨度超过一分钟
    const head =
      prev?.kind === "batch"
        ? prev.items[prev.items.length - 1]
        : prev?.kind === "version"
          ? { artifact: prev.artifact, group: prev.group }
          : undefined;
    if (prev && head && batchable(head, v)) {
      const items =
        prev.kind === "batch" ? prev.items : [{ artifact: head.artifact, group: head.group }];
      // 段内按交出先后排（外面是新的在前）
      segments[segments.length - 1] = {
        kind: "batch",
        at: prev.at,
        items: [{ artifact: v.artifact, group: v.group }, ...items],
      };
      continue;
    }
    segments.push({ kind: "version", ...v });
  }
  const gates = activity
    .filter((a) => a.action === "gate.approval" || a.action === "gate.revoked")
    .map((item): LineSegment => ({ kind: "gate", at: item.at, item }));
  return {
    segments: [...segments, ...gates].sort((a, b) => b.at.localeCompare(a.at)),
    pending: threads
      .filter((t) => !placed.has(t.id) && t.status !== "resolved")
      .sort((a, b) => a.mark - b.mark),
  };
}

function batchable(
  a: { artifact: LineArtifact; group: VersionGroup },
  b: { artifact: LineArtifact; group: VersionGroup },
): boolean {
  if (!a.group.first || !b.group.first) return false;
  if (a.group.threads.length > 0 || b.group.threads.length > 0) return false;
  if (a.artifact.stage === undefined || a.artifact.stage !== b.artifact.stage) return false;
  const x = a.group.version.author;
  const y = b.group.version.author;
  if (x.kind !== y.kind || x.id !== y.id) return false;
  const gap = Math.abs(
    Date.parse(a.group.version.createdAt) - Date.parse(b.group.version.createdAt),
  );
  return Number.isFinite(gap) && gap <= BATCH_WINDOW_MS;
}
