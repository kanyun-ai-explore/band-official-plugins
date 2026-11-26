/**
 * 记忆页的纯逻辑：文件排序与命名、草稿合成保存请求、每个文件最近是谁写的、
 * 版本的说明文字、按行比较。界面在 index.tsx。
 */
import {
  MEMORY_INDEX,
  MEMORY_LIMITS,
  type MemoryFile,
  type MemoryVersion,
  memoryProblem,
} from "@kanyun-ai-infra/band-contracts";

/** 一个文件没保存的改动：改了正文，或者标了删除；`created` 是这次新建的。 */
export interface Draft {
  content: string;
  removed?: boolean;
  created?: boolean;
}

export type Drafts = ReadonlyMap<string, Draft>;

/** 文件顺序：索引 `MEMORY.md` 在最前，其余按名字。 */
export function sortPaths(paths: Iterable<string>): string[] {
  return [...new Set(paths)].sort((a, b) =>
    a === MEMORY_INDEX ? -1 : b === MEMORY_INDEX ? 1 : a.localeCompare(b),
  );
}

/** 列表里要显示的文件：当前版的加上新建的草稿。 */
export function visiblePaths(files: readonly MemoryFile[], drafts: Drafts): string[] {
  return sortPaths([...files.map((f) => f.path), ...drafts.keys()]);
}

/** 草稿和当前内容一样（改回去了）就不算改动。 */
export function isDirty(path: string, files: readonly MemoryFile[], drafts: Drafts): boolean {
  const d = drafts.get(path);
  if (!d) return false;
  const now = files.find((f) => f.path === path);
  if (d.removed) return now !== undefined;
  return now === undefined || now.content !== d.content;
}

export function dirtyPaths(files: readonly MemoryFile[], drafts: Drafts): string[] {
  return sortPaths([...drafts.keys()].filter((p) => isDirty(p, files, drafts)));
}

/** 保存请求：改了、新建的进 `files`，标了删除的进 `removed`。 */
export function saveInput(
  files: readonly MemoryFile[],
  drafts: Drafts,
): { files: MemoryFile[]; removed: string[] } {
  const out: MemoryFile[] = [];
  const removed: string[] = [];
  for (const path of dirtyPaths(files, drafts)) {
    const d = drafts.get(path);
    if (!d) continue;
    if (d.removed) removed.push(path);
    else out.push({ path, content: d.content });
  }
  return { files: out, removed };
}

/** 存了以后会是什么样：用来事先核上限（`memoryProblem`）和算占用。 */
export function mergedFiles(files: readonly MemoryFile[], drafts: Drafts): MemoryFile[] {
  const next = new Map(files.map((f) => [f.path, f.content]));
  for (const [path, d] of drafts) {
    if (d.removed) next.delete(path);
    else next.set(path, d.content);
  }
  return sortPaths(next.keys()).map((path) => ({ path, content: next.get(path) ?? "" }));
}

export function byteSize(files: readonly MemoryFile[]): number {
  const enc = new TextEncoder();
  return files.reduce((n, f) => n + enc.encode(f.content).byteLength, 0);
}

/** 「3 个文件 · 2.1 KB / 50 KB」。 */
export function usageText(files: readonly MemoryFile[]): string {
  const kb = byteSize(files) / 1024;
  const shown = kb === 0 ? "0" : kb < 0.1 ? "0.1" : kb.toFixed(1).replace(/\.0$/, "");
  return `${files.length} 个文件 · ${shown} KB / ${MEMORY_LIMITS.maxTotalBytes / 1024} KB`;
}

export { memoryProblem };

/**
 * 新建文件时人填的名字 → 文件名。去掉首尾空白和 `.md`、转小写、空格换连字符；不合规则时给一句话。
 */
export function fileName(
  input: string,
  taken: readonly string[],
): { ok: true; path: string } | { ok: false; message: string } {
  const base = input.trim().replace(/\.md$/i, "").toLowerCase().replace(/\s+/g, "-");
  if (!base) return { ok: false, message: "写个文件名" };
  const path = base === "memory" ? MEMORY_INDEX : `${base}.md`;
  if (!/^(MEMORY|[a-z0-9-]+)\.md$/.test(path)) {
    return { ok: false, message: "文件名只用小写字母、数字和连字符" };
  }
  if (taken.includes(path)) return { ok: false, message: `已经有 ${path} 了` };
  return { ok: true, path };
}

/** 版本详情里改了哪些文件（`changes` 的 path）：按版本从新到旧找每个文件最近一次被改的那一版。 */
export function lastWriters(
  details: readonly { version: MemoryVersion; changed: readonly string[] }[],
  paths: readonly string[],
): Map<string, MemoryVersion> {
  const out = new Map<string, MemoryVersion>();
  const sorted = [...details].sort((a, b) => b.version.version - a.version.version);
  for (const d of sorted) {
    for (const p of d.changed) {
      if (paths.includes(p) && !out.has(p)) out.set(p, d.version);
    }
  }
  return out;
}

/** 历史里一版的说明：「在回合里写入」「编辑」「撤回第 3 版的改动」「恢复到第 2 版」。 */
export function actionText(v: Pick<MemoryVersion, "action" | "revertsVersion">): string {
  switch (v.action) {
    case "turn":
      return "在回合里写入";
    case "edit":
      return "编辑";
    case "revert":
      return `撤回第 ${v.revertsVersion} 版的改动`;
    case "restore":
      return `恢复到第 ${v.revertsVersion} 版`;
  }
}

export interface DiffLine {
  kind: "same" | "add" | "del";
  text: string;
}

/** 超过这么多行不逐行比，整段算删了再加（记忆文件上限 50 KB，平常远到不了）。 */
const DIFF_MAX_LINES = 800;

/** 按行比较（最长公共子序列）。正文末尾的换行不算一行。 */
export function lineDiff(before: string | undefined, after: string | undefined): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);
  if (a.length * b.length > DIFF_MAX_LINES * DIFF_MAX_LINES) {
    return [
      ...a.map((text) => ({ kind: "del" as const, text })),
      ...b.map((text) => ({ kind: "add" as const, text })),
    ];
  }
  const n = a.length;
  const m = b.length;
  // lcs[i][j]：a[i..] 与 b[j..] 的最长公共子序列长度
  const lcs: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const row = lcs[i] as Uint16Array;
    const below = lcs[i + 1] as Uint16Array;
    for (let j = m - 1; j >= 0; j--) {
      row[j] = a[i] === b[j] ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] as string });
      i++;
      j++;
    } else if ((lcs[i + 1]?.[j] ?? 0) >= (lcs[i]?.[j + 1] ?? 0)) {
      out.push({ kind: "del", text: a[i++] as string });
    } else {
      out.push({ kind: "add", text: b[j++] as string });
    }
  }
  while (i < n) out.push({ kind: "del", text: a[i++] as string });
  while (j < m) out.push({ kind: "add", text: b[j++] as string });
  return out;
}

function splitLines(s: string | undefined): string[] {
  if (s === undefined || s === "") return [];
  return s.replace(/\n$/, "").split("\n");
}

export type DiffBlock = { kind: "lines"; lines: DiffLine[] } | { kind: "fold"; count: number };

/** 没变的行只留改动前后各 `context` 行，中间折成「… N 行没变」。 */
export function foldDiff(lines: readonly DiffLine[], context = 2): DiffBlock[] {
  const keep = lines.map(() => false);
  lines.forEach((l, i) => {
    if (l.kind === "same") return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) {
      keep[k] = true;
    }
  });
  const out: DiffBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    if (keep[i]) {
      const run: DiffLine[] = [];
      while (i < lines.length && keep[i]) run.push(lines[i++] as DiffLine);
      out.push({ kind: "lines", lines: run });
    } else {
      let count = 0;
      while (i < lines.length && !keep[i]) {
        count++;
        i++;
      }
      out.push({ kind: "fold", count });
    }
  }
  return out;
}

/** 草稿基于的那一版之后，别人（回合、别的成员）也改了的文件：保存会用你的覆盖它们。 */
export function overlapping(
  base: ReadonlyMap<string, string>,
  files: readonly MemoryFile[],
  dirty: readonly string[],
): string[] {
  const now = new Map(files.map((f) => [f.path, f.content]));
  return dirty.filter((p) => base.get(p) !== now.get(p));
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 「10-23 18:02」，按本地时区。 */
export function stamp(iso: string): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "";
  return `${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
}
