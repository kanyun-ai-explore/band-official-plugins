/**
 * 意见 × 版本的格子：只从线程里的评论算，不落库、不由 Agent 维护。
 *
 * 判据与引擎的 `Engine.threadVersionMatrix`（packages/engine/src/engine.ts）同一套：某版上最新一条回执
 * （`receipt.versionId` 对上该版、结论 `changed` / `no-change`）算「说处理了」；它之后、同一版上的
 * 确认 / 打回 / 撤回系统记录（`receiptCommentId` 对上这条回执）与关闭 / 重开记录决定格子状态；
 * 回执不在待确认、又没有对上它的决定时记 `unrecorded`（说处理过，但已经不是当前状态）。
 * 插件只能读公开 ctx，这里按同一份记录重算一遍；引擎那份是服务端用例的判据，两边对不上时以引擎为准。
 *
 * 比引擎多三处，只影响显示：比这条意见的锚点版本更早的列画 `before`（那时这条意见还不存在）；
 * 提出意见的那一版画 `new`（新出现），不写成「待处理」；已经解决（确认或关闭）之后的列画 `settled`，
 * 不把一条早就解决的意见在后面的每一版都写成「待处理」。
 *
 * 解决记录读不到时也按 `settled` 画：引擎有几条路把一个线程直接标成 resolved 却不写 system 记录
 * （改选落定、撤回选用、外部阶段转绿、上溯），这时线程状态是唯一的线索；不这么做，这些线程会在
 * 解决之后的每一版都落成「待处理」，与界面写的「待处理 = 还没人动」相反。这类线程连提出那一列也画
 * `settled`（自动关闭通常就发生在锚点那一版，那一列写成「新出现」会盖掉「已经解决」）。
 *
 * 「代谁」不直接读 `system.for`：引擎在本人确认时也写 `for`（那是默认确认人）、`confirmBy: ai` 交付即关闭时
 * 写的是 Agent，两种都没有谁被代。判据复用 `@kanyun-ai-infra/band-plugin-react` 的 `receiptDecisionOf`
 * （锁定评论框、意见栏、对话流画同一行也用那一份），这里只在它判出「真代了别人」之后才把 for 填进格子。
 */
import { receiptDecisionOf } from "@kanyun-ai-infra/band-plugin-react";
import type { Actor, Comment, ThreadView, Version } from "@kanyun-ai-infra/band-plugin-sdk";

/** 一个格子的状态。`before` / `new` / `settled` 是三个只在界面上用的状态（见文件头）。 */
export type MatrixCellStatus =
  | "before"
  | "new"
  | "settled"
  | "unhandled"
  | "awaiting_confirm"
  | "confirmed"
  | "rejected"
  | "withdrawn"
  | "closed"
  | "reopened"
  | "unrecorded";

export interface MatrixCell {
  versionId: string;
  status: MatrixCellStatus;
  /** 这一版上那条回执评论的 id。 */
  receiptCommentId?: string;
  /** 交这一版时写了「处理了」的人（或 Agent）。 */
  submittedBy?: Actor;
  /** 确认 / 打回 / 关闭 / 重开的人。 */
  decidedBy?: Actor;
  /** 代确认时，真正被代的人（提意见的默认确认人）；本人确认、Agent 交付即关闭时没有（读侧判，判据同上）。 */
  forWhom?: Actor;
  /** 打回的理由：那条系统记录之后紧跟的评论正文。 */
  reason?: string;
}

export interface MatrixRow {
  thread: ThreadView;
  /** 锚点上的版本：这条意见提在哪一版。 */
  openedOn: string | undefined;
  cells: MatrixCell[];
}

/** 版本按创建先后排（同刻按 id 定序；内核给 ctx 的版本已排好，这里再兜一层）。引擎在 createdAt 之后还看它自己的 `versionOrder`，插件读不到。 */
export function sortVersions(versions: readonly Version[]): Version[] {
  return [...versions].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

/**
 * 一条线程在每一版上的格子，以及它在每一版上的原始状态。按引擎的判据逐格算。
 *
 * `columns` 是画出来的那几列（版本多了只画最近几版）；`allVersions` 是这个产物的全部版本，判定用
 * （没有它时按 `columns` 判）：「这一版在这条意见解决之前还是之后」要按全部版本排，不看画出来几列。
 */
export function matrixRows(
  columns: readonly Version[],
  threads: readonly ThreadView[],
  comments: Readonly<Record<string, readonly Comment[]>>,
  allVersions: readonly Version[] = columns,
): MatrixRow[] {
  const all = sortVersions(allVersions);
  const allIndex = new Map(all.map((v, i) => [v.id, i]));
  return [...threads]
    .sort((a, b) => a.mark - b.mark)
    .map((thread) => {
      const list = comments[thread.id] ?? [];
      const openedOn = thread.anchor.versionId;
      const opened = openedOn === undefined ? undefined : allIndex.get(openedOn);
      const settled = settledAt(list, thread, allIndex);
      return {
        thread,
        openedOn,
        cells: sortVersions(columns).map((version) =>
          cellOf(version, thread, list, allIndex.get(version.id), opened, settled),
        ),
      };
    });
}

/** 这条意见在哪一版被解决（确认或直接关闭）；没解决、或解决记录不带版本时是 undefined。 */
function settledAt(
  comments: readonly Comment[],
  thread: ThreadView,
  allIndex: ReadonlyMap<string, number>,
): number | undefined {
  if (thread.status !== "resolved") return undefined;
  let at: number | undefined;
  for (const c of comments) {
    const event = c.system;
    if (!event || event.type === "turn.stopped") continue;
    if (event.type !== "receipt.confirmed" && event.type !== "thread.closed") continue;
    const i = event.versionId === undefined ? undefined : allIndex.get(event.versionId);
    if (i !== undefined) at = i;
  }
  return at;
}

/**
 * 「代谁」只取真代人的情形。`system.for` 在两种情况下也写着，但那都不是代别人做：引擎在本人确认时也写
 * `for`（那是「默认确认人」），`confirmBy: ai` 交付即关闭时写的是 Agent。判据不在本插件里另写一份——`for` 与
 * `by` 相不相同、操作的是不是 Agent，由 `@kanyun-ai-infra/band-plugin-react` 的 `receiptDecisionOf` 一处判
 * （锁定评论框、意见栏、对话流画同一行也用它）；这里只在它判出「真代了人」之后才把那个 actor 填进格子。
 */
function proxyFor(decision: Comment | undefined): Actor | undefined {
  const system = decision?.system;
  if (!decision || system === undefined) return undefined;
  // `for` 只写在确认 / 打回 / 撤回这一支上；关线程、重开、停下回合那几支没有它
  if (!("for" in system)) return undefined;
  return receiptDecisionOf(decision)?.forWhom === undefined ? undefined : system.for;
}

function cellOf(
  version: Version,
  thread: ThreadView,
  comments: readonly Comment[],
  at: number | undefined,
  opened: number | undefined,
  settled: number | undefined,
): MatrixCell {
  // 最新一条回执：带这一版、结论是 changed / no-change（needs-input、upstream 不算处理了）
  const receipt = comments
    .filter(
      (c) =>
        c.receipt?.versionId === version.id &&
        (c.receipt.outcome === "changed" || c.receipt.outcome === "no-change"),
    )
    .at(-1);
  const receiptAt = receipt ? comments.indexOf(receipt) : -1;
  // 回执之后的决定：同版本上的关闭 / 重开，或对上这条回执的确认 / 打回 / 撤回
  let decision: Comment | undefined;
  let decisionAt = -1;
  for (const [i, c] of comments.entries()) {
    const event = c.system;
    if (!event || event.type === "turn.stopped" || i <= receiptAt || event.versionId !== version.id)
      continue;
    const hit =
      event.type === "thread.closed" ||
      event.type === "thread.reopened" ||
      (receipt !== undefined &&
        "receiptCommentId" in event &&
        event.receiptCommentId === receipt.id);
    if (hit) {
      decision = c;
      decisionAt = i;
    }
  }
  const system = decision?.system;
  const type = system?.type;
  let status: MatrixCellStatus;
  if (type === "thread.closed") status = "closed";
  else if (type === "thread.reopened") status = "reopened";
  else if (type === "receipt.confirmed") status = "confirmed";
  else if (type === "receipt.rejected") status = "rejected";
  else if (type === "receipt.withdrawn") status = "withdrawn";
  else if (receipt) {
    // 引擎同一条判据：线程里最新一条回执就是它、且线程还在等确认，才算「说处理了 · 待确认」
    const latest = comments.filter((c) => c.kind === "receipt").at(-1);
    status =
      latest?.id === receipt.id && thread.status === "awaiting_confirm"
        ? "awaiting_confirm"
        : "unrecorded";
  } else status = "unhandled";

  // 只影响显示的三处（见文件头）。resolved 的兜底排在 new 之前：引擎自动关闭最容易发生在「锚点就是最后一列」
  // （自动关闭不产生新版本），new 排在前面的话没有一列会落到 settled，顶部还会把它算进待处理。
  // 有可读解决记录的已解决线程，提出那一列仍算「新出现」：那一列没解决是事实，演示与文档里也是这么写的。
  if (opened !== undefined && at !== undefined && at < opened) status = "before";
  else if (status === "unhandled" && thread.status === "resolved") {
    if (settled === undefined || (at !== undefined && at > settled)) {
      // 读不到解决记录（引擎自动关闭不写 system）时按线程已解决画；否则只画解决之后的列
      status = "settled";
    } else if (thread.anchor.versionId === version.id) status = "new";
  } else if (status === "unhandled" && thread.anchor.versionId === version.id) status = "new";

  const forWhom = proxyFor(decision);
  const reason =
    status === "rejected" && decisionAt >= 0
      ? comments
          .slice(decisionAt + 1)
          .find((c) => c.kind === "comment")
          ?.body.trim()
      : undefined;
  return {
    versionId: version.id,
    status,
    ...(receipt ? { receiptCommentId: receipt.id, submittedBy: receipt.author } : {}),
    ...(decision ? { decidedBy: decision.author } : {}),
    ...(forWhom ? { forWhom } : {}),
    ...(reason ? { reason } : {}),
  };
}

/** 一组行：`openedOn` 分组时每组对应一提意见的版本，`versionId` 为 undefined 的是不在给出的版本里的。 */
export interface MatrixGroup {
  key: string;
  versionId?: string;
  rows: MatrixRow[];
}

/**
 * 行的归组（工坊 `views` 的 `groupBy`）：`none` 一行一条意见；`openedOn` 按意见提出时的那一版分组，
 * 新的版本在前，不在给出的版本里的行放最后一组。
 */
export function matrixGroups(
  rows: readonly MatrixRow[],
  versions: readonly Version[],
  groupBy: "none" | "openedOn",
): MatrixGroup[] {
  if (groupBy === "none") return [{ key: "all", rows: [...rows] }];
  const groups = new Map<string, MatrixRow[]>();
  for (const row of rows) {
    const key = row.openedOn ?? "";
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  const ordered = sortVersions(versions)
    .reverse()
    .flatMap((v): MatrixGroup[] => {
      const list = groups.get(v.id);
      return list ? [{ key: v.id, versionId: v.id, rows: list }] : [];
    });
  const rest = [...groups].filter(([key]) => !versions.some((v) => v.id === key));
  return [...ordered, ...rest.map(([key, list]) => ({ key: key || "other", rows: list }))];
}

/** 最新一版上各状态的条数（面板顶上那一行「这一版：…」）。 */
export function latestCounts(rows: readonly MatrixRow[]): {
  claimed: number;
  confirmed: number;
  rejected: number;
  todo: number;
} {
  const count = (test: (s: MatrixCellStatus, row: MatrixRow) => boolean) =>
    rows.filter((r) => {
      const s = r.cells.at(-1)?.status;
      return s !== undefined && test(s, r);
    }).length;
  return {
    claimed: count((s) => s === "awaiting_confirm"),
    confirmed: count((s) => s === "confirmed"),
    rejected: count((s) => s === "rejected"),
    // 新出现只对还没解决的意见算待处理：已经解决的意见提出来那一列也不该算「还没人动」
    todo: count(
      (s, r) =>
        s === "unhandled" || s === "reopened" || (s === "new" && r.thread.status !== "resolved"),
    ),
  };
}
