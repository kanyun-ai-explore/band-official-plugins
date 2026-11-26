import type { Actor, Comment, ThreadView, Version } from "@kanyun-ai-infra/band-plugin-sdk";
import { describe, expect, it } from "vitest";
import { type MatrixRow, latestCounts, matrixGroups, matrixRows, sortVersions } from "./matrix";

const zhou = (): Actor => ({ kind: "human", id: "zhou" });
const chen = (): Actor => ({ kind: "human", id: "chen" });
const wang = (): Actor => ({ kind: "human", id: "wang" });
const rondo = (): Actor => ({ kind: "agent", id: "rondo" });

const day = (n: number) => `2026-11-${String(10 + n).padStart(2, "0")}T08:00:00.000Z`;

const version = (n: number, author: Actor = zhou()): Version =>
  ({
    id: `v${n}`,
    artifactId: "a1",
    hash: String(n).repeat(64),
    entries: [
      {
        path: "app.txt",
        sha256: "a".repeat(64),
        size: 1,
        mime: "text/plain",
        storage: "store",
        ref: `r${n}`,
      },
    ],
    provenance: [{ inputs: [], at: day(n) }],
    author,
    createdAt: day(n),
  }) as Version;

const thread = (
  mark: number,
  anchorVersion: string,
  status: ThreadView["status"] = "open",
): ThreadView =>
  ({
    id: `t${mark}`,
    projectId: "p1",
    runId: "r1",
    artifactId: "a1",
    anchorId: `an${mark}`,
    mark,
    status,
    createdBy: wang(),
    createdAt: "2026-11-11T09:00:00.000Z",
    updatedAt: "2026-11-11T09:00:00.000Z",
    anchor: { id: `an${mark}`, versionId: anchorVersion, kind: "artifact", payload: {} },
    excerpt: `意见 ${mark}`,
  }) as ThreadView;

const comment = (id: string, threadId: string, at: string, extra: Partial<Comment> = {}): Comment =>
  ({
    id,
    threadId,
    kind: "comment",
    author: chen(),
    body: id,
    mentions: [],
    createdAt: at,
    ...extra,
  }) as Comment;

/** 人交新版本时带的回执（changed + 版本）。 */
const humanReceipt = (
  id: string,
  threadId: string,
  versionId: string,
  at: string,
  by: Actor = zhou(),
  summary = "已处理",
): Comment =>
  comment(id, threadId, at, {
    kind: "receipt",
    author: by,
    body: summary,
    receipt: { outcome: "changed", files: [], versionId },
  });

/** 引擎写的确认 / 打回 / 撤回 / 关闭 / 重开的系统评论。 */
const system = (
  id: string,
  threadId: string,
  at: string,
  by: Actor,
  event: Comment["system"],
): Comment => comment(id, threadId, at, { kind: "system", author: by, system: event });

const statuses = (rows: readonly (MatrixRow | undefined)[]) => rows[0]?.cells.map((c) => c.status);

describe("意见 × 版本的格子", () => {
  it("回执算说处理了；确认（代确认记下默认确认人）；提出那一版是新出现", () => {
    const versions = [version(1), version(2)];
    const t = thread(1, "v1", "resolved");
    const comments = {
      t1: [
        comment("body", "t1", "2026-11-11T09:00:00.000Z"),
        humanReceipt("r1", "t1", "v2", "2026-11-12T09:00:00.000Z"),
        system("s1", "t1", "2026-11-12T10:00:00.000Z", chen(), {
          type: "receipt.confirmed",
          receiptCommentId: "r1",
          versionId: "v2",
          by: "chen",
          for: wang(),
        }),
      ],
    };
    const [row] = matrixRows(versions, [t], comments);
    expect(statuses([row])).toEqual(["new", "confirmed"]);
    expect(row?.cells[1]?.submittedBy).toEqual(zhou());
    expect(row?.cells[1]?.decidedBy).toEqual(chen());
    expect(row?.cells[1]?.forWhom).toEqual(wang());
  });

  it("本人确认时系统记录里的 for 就是他自己：不算代，forWhom 为空（与真实代人成对照）", () => {
    const versions = [version(1), version(2)];
    const t = thread(1, "v1", "resolved");
    const comments = {
      t1: [
        humanReceipt("r1", "t1", "v2", "2026-11-12T09:00:00.000Z"),
        // 引擎在本人确认时也写 for（默认确认人），写侧不改，读侧判「是不是代」
        system("s1", "t1", "2026-11-12T10:00:00.000Z", wang(), {
          type: "receipt.confirmed",
          receiptCommentId: "r1",
          versionId: "v2",
          by: "wang",
          for: wang(),
        }),
      ],
    };
    const [row] = matrixRows(versions, [t], comments);
    expect(statuses([row])).toEqual(["new", "confirmed"]);
    expect(row?.cells[1]?.decidedBy).toEqual(wang());
    expect(row?.cells[1]?.forWhom).toBeUndefined();
  });

  it("Agent 交付即关闭时写侧也带 for：读侧不算代（没有谁被代）", () => {
    const versions = [version(1), version(2)];
    const t = thread(1, "v1", "resolved");
    const comments = {
      t1: [
        humanReceipt("r1", "t1", "v2", "2026-11-12T09:00:00.000Z"),
        system("s1", "t1", "2026-11-12T10:00:00.000Z", rondo(), {
          type: "receipt.confirmed",
          receiptCommentId: "r1",
          versionId: "v2",
          by: "rondo",
          for: wang(),
        }),
      ],
    };
    const [row] = matrixRows(versions, [t], comments);
    expect(statuses([row])).toEqual(["new", "confirmed"]);
    expect(row?.cells[1]?.forWhom).toBeUndefined();
  });

  it("打回写下理由与打回的人；撤回后是「说处理过」而不是待确认", () => {
    const versions = [version(1), version(2), version(3)];
    const t = thread(1, "v1", "open");
    const comments = {
      t1: [
        humanReceipt("r1", "t1", "v2", "2026-11-12T09:00:00.000Z"),
        system("s1", "t1", "2026-11-12T10:00:00.000Z", wang(), {
          type: "receipt.rejected",
          receiptCommentId: "r1",
          versionId: "v2",
          by: "wang",
        }),
        comment("why", "t1", "2026-11-12T10:00:01.000Z", {
          author: wang(),
          body: "按钮还是点不动",
        }),
        humanReceipt("r2", "t1", "v3", "2026-11-13T10:00:00.000Z"),
        system("s2", "t1", "2026-11-13T11:00:00.000Z", zhou(), {
          type: "receipt.withdrawn",
          receiptCommentId: "r2",
          versionId: "v3",
          by: "zhou",
        }),
      ],
    };
    const [row] = matrixRows(versions, [t], comments);
    expect(statuses([row])).toEqual(["new", "rejected", "withdrawn"]);
    expect(row?.cells[1]?.reason).toBe("按钮还是点不动");
    expect(row?.cells[2]?.decidedBy).toEqual(zhou());
  });

  it("AI 回执算说处理了；needs-input 不算", () => {
    const versions = [version(1), version(2)];
    const t = thread(1, "v1", "awaiting_confirm");
    const asked = comment("r1", "t1", "2026-11-12T09:00:00.000Z", {
      kind: "receipt",
      author: rondo(),
      receipt: {
        turnId: "u1",
        outcome: "needs-input",
        files: [],
        versionId: "v2",
        question: "要哪种按钮？",
      },
    });
    const [only] = matrixRows(versions, [t], { t1: [asked] });
    expect(statuses([only])).toEqual(["new", "unhandled"]);
    const changed = comment("r2", "t1", "2026-11-12T10:00:00.000Z", {
      kind: "receipt",
      author: rondo(),
      receipt: { turnId: "u1", outcome: "changed", files: [], versionId: "v2" },
    });
    const [row] = matrixRows(versions, [t], { t1: [asked, changed] });
    expect(statuses([row])).toEqual(["new", "awaiting_confirm"]);
    expect(row?.cells[1]?.submittedBy).toEqual(rondo());
  });

  it("AI 回执的 no-change 同样算说处理了", () => {
    const versions = [version(1), version(2)];
    const noChange = comment("r1", "t1", "2026-11-12T09:00:00.000Z", {
      kind: "receipt",
      author: rondo(),
      receipt: { turnId: "u1", outcome: "no-change", files: [], versionId: "v2" },
    });
    expect(
      statuses(matrixRows(versions, [thread(1, "v1", "awaiting_confirm")], { t1: [noChange] })),
    ).toEqual(["new", "awaiting_confirm"]);
  });

  it("提出意见的那一版是「新出现」，更早的列不适用（不写成待处理）", () => {
    const versions = [version(1), version(2), version(3)];
    const t = thread(2, "v2");
    const [row] = matrixRows(versions, [t], {});
    expect(statuses([row])).toEqual(["before", "new", "unhandled"]);
  });

  it("新版本上直接关闭旧意见：当前列记关闭，旧回执列不伪报待确认（同引擎用例）", () => {
    const versions = [version(1), version(2), version(3)];
    const t = thread(1, "v1", "resolved");
    const comments = {
      t1: [
        humanReceipt("r1", "t1", "v2", "2026-11-12T09:00:00.000Z"),
        system("s1", "t1", "2026-11-13T09:00:00.000Z", wang(), {
          type: "thread.closed",
          versionId: "v3",
          by: "wang",
        }),
      ],
    };
    const [row] = matrixRows(versions, [t], comments);
    expect(statuses([row])).toEqual(["new", "unrecorded", "closed"]);
    expect(statuses([row])?.includes("awaiting_confirm")).toBe(false);
  });

  it("同版本的重开覆盖之前的确认（引擎用例的另一半）", () => {
    const versions = [version(1), version(2)];
    const t = thread(1, "v1", "open");
    const comments = {
      t1: [
        humanReceipt("r1", "t1", "v2", "2026-11-12T09:00:00.000Z"),
        system("s1", "t1", "2026-11-12T10:00:00.000Z", wang(), {
          type: "receipt.confirmed",
          receiptCommentId: "r1",
          versionId: "v2",
          by: "wang",
        }),
        system("s2", "t1", "2026-11-12T11:00:00.000Z", wang(), {
          type: "thread.reopened",
          versionId: "v2",
          by: "wang",
        }),
      ],
    };
    expect(statuses(matrixRows(versions, [t], comments))).toEqual(["new", "reopened"]);
  });

  it("解决之后的版本画 —（settled），不把早就关掉的意见在每一版都写成待处理", () => {
    const versions = [version(1), version(2), version(3), version(4)];
    const t = thread(1, "v1", "resolved");
    const comments = {
      t1: [
        humanReceipt("r1", "t1", "v2", "2026-11-12T09:00:00.000Z"),
        system("s1", "t1", "2026-11-12T10:00:00.000Z", wang(), {
          type: "receipt.confirmed",
          receiptCommentId: "r1",
          versionId: "v2",
          by: "wang",
        }),
      ],
    };
    expect(statuses(matrixRows(versions, [t], comments))).toEqual([
      "new",
      "confirmed",
      "settled",
      "settled",
    ]);
    // 只画最近一列时，按全部版本判「解决在它之前」：不是待处理
    expect(statuses(matrixRows([version(4)], [t], comments, versions))).toEqual(["settled"]);
  });

  it("resolved 但读不到确认/关闭记录（改选落定、外部阶段转绿、上溯这类引擎自动关闭）时不落待处理", () => {
    const versions = [version(1), version(2), version(3)];
    const t = thread(1, "v1", "resolved");
    const comments = {
      t1: [comment("body", "t1", "2026-11-11T09:00:00.000Z", { author: wang() })],
    };
    const rows = matrixRows(versions, [t], comments);
    // 没有可读的解决记录，按线程已解决画（连提出那一列也不写「新出现」），顶部不算待处理
    expect(statuses(rows)).toEqual(["settled", "settled", "settled"]);
    expect(latestCounts(rows).todo).toBe(0);
  });

  it("锚点就是最后一列、resolved、读不到记录：那一格必须是 settled，不许落成新出现再被算进待处理", () => {
    // 引擎自动关闭不产生新版本，所以最容易出现的就是「提出那一版就是最后一列」
    const comments = {
      t1: [comment("body", "t1", "2026-11-11T09:00:00.000Z", { author: wang() })],
    };
    const single = matrixRows([version(1)], [thread(1, "v1", "resolved")], comments);
    expect(statuses(single)).toEqual(["settled"]);
    expect(latestCounts(single).todo).toBe(0);
    const three = matrixRows(
      [version(1), version(2), version(3)],
      [thread(1, "v3", "resolved")],
      comments,
    );
    expect(statuses(three)).toEqual(["before", "before", "settled"]);
    expect(latestCounts(three).todo).toBe(0);
  });

  it("解决记录读得到时，解决之前的列仍按当时的样子：没人动的还是待处理", () => {
    const versions = [version(1), version(2), version(3)];
    const t = thread(1, "v1", "resolved");
    const comments = {
      t1: [
        system("s1", "t1", "2026-11-13T09:00:00.000Z", wang(), {
          type: "thread.closed",
          versionId: "v3",
          by: "wang",
        }),
      ],
    };
    expect(statuses(matrixRows(versions, [t], comments))).toEqual(["new", "unhandled", "closed"]);
  });

  it("同毫秒创建的两版按 id 定序（引擎还看自己的 versionOrder，插件读不到；钉住这条兜底）", () => {
    const at = "2026-11-20T08:00:00.000Z";
    const a = { ...version(1), id: "v1", createdAt: at } as Version;
    const b = { ...version(2), id: "v2", createdAt: at } as Version;
    expect(sortVersions([b, a]).map((v) => v.id)).toEqual(["v1", "v2"]);
  });

  it("行按编号排；分组时新的版本在前，不在版本里的行放最后", () => {
    const versions = [version(1), version(2)];
    const rows = matrixRows(versions, [thread(3, "v1"), thread(1, "v2"), thread(2, "v2")], {});
    expect(rows.map((r) => r.thread.mark)).toEqual([1, 2, 3]);
    const groups = matrixGroups(rows, versions, "openedOn");
    expect(groups.map((g) => g.versionId)).toEqual(["v2", "v1"]);
    expect(groups.map((g) => g.rows.map((r) => r.thread.mark))).toEqual([[1, 2], [3]]);
    expect(matrixGroups(rows, versions, "none")).toEqual([{ key: "all", rows }]);
  });

  it("顶部计数：已解决意见的「新出现」不算待处理（兜底直接喂行）", () => {
    const row: MatrixRow = {
      thread: thread(1, "v1", "resolved"),
      openedOn: "v1",
      cells: [{ versionId: "v1", status: "new" }],
    };
    expect(latestCounts([row])).toEqual({ claimed: 0, confirmed: 0, rejected: 0, todo: 0 });
  });

  it("最新一版的条数按状态数", () => {
    const versions = [version(1), version(2)];
    const rows = matrixRows(
      versions,
      [thread(1, "v1", "awaiting_confirm"), thread(2, "v1", "resolved"), thread(3, "v1")],
      {
        t1: [humanReceipt("r1", "t1", "v2", "2026-11-12T09:00:00.000Z")],
        t2: [
          humanReceipt("r2", "t2", "v2", "2026-11-12T09:00:00.000Z"),
          system("s2", "t2", "2026-11-12T10:00:00.000Z", wang(), {
            type: "receipt.confirmed",
            receiptCommentId: "r2",
            versionId: "v2",
            by: "wang",
          }),
        ],
      },
    );
    expect(latestCounts(rows)).toEqual({ claimed: 1, confirmed: 1, rejected: 0, todo: 1 });
  });
});
