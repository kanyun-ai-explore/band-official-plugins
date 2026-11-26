/**
 * 官方插件 comment-matrix：意见 × 版本。
 *
 * 一行一条意见，一列是某个产物的一版。格子只从线程里的评论算（`./matrix.ts`，判据同一份记录：引擎的
 * `threadVersionMatrix`），不落库、不由 Agent 维护。按哪个产物的版本分列、行怎么归组写在工坊 `views` 的
 * 面板项配置里（`{ comment-matrix: { artifact: app, groupBy: openedOn } }`），不进工坊协议。
 *
 * 只读：格子不能点着改状态，点一行请锁定的评论框打开那条意见，确认、打回在那里做。不用琥珀色
 * （views 装进来的面板，DESIGN.md「颜色」）。
 */
import {
  agentLabel,
  memberName,
  reactMount,
  readComments,
  useCtxData,
  useMembers,
  versionLabel,
} from "@kanyun-ai-infra/band-plugin-react";
import type {
  Actor,
  ArtifactView,
  Comment,
  MemberView,
  PanelOwner,
  PanelTab,
  ProjectCtx,
  SurfaceProps,
  ThreadView,
  Version,
} from "@kanyun-ai-infra/band-plugin-sdk";
import { definePlugin } from "@kanyun-ai-infra/band-plugin-sdk";
import { shortTime } from "band-design";
import { ErrorNote, PaneHeader } from "band-design/components";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import {
  type MatrixCell,
  type MatrixGroup,
  latestCounts,
  matrixGroups,
  matrixRows,
  sortVersions,
} from "./matrix";
import "./comment-matrix.css";

/** 缺省最多画几列（版本多了横向太长）；「全部 N 版」展开。 */
export const MAX_COLUMNS = 8;

export default definePlugin({
  surfaces: {
    "comment-matrix": reactMount<ProjectCtx, SurfaceProps<PanelOwner>>((ctx, props) => (
      <CommentMatrix ctx={ctx} config={props.config} tab={props.owner?.tab} />
    )),
  },
});

interface Loaded {
  artifact: ArtifactView | undefined;
  versions: Version[];
  threads: ThreadView[];
  comments: Record<string, Comment[]>;
}

export function CommentMatrix({
  ctx,
  config,
  tab,
}: {
  ctx: ProjectCtx;
  config: Record<string, unknown>;
  tab?: PanelTab;
}) {
  const artifactType = typeof config.artifact === "string" ? config.artifact.trim() : "";
  const groupBy = config.groupBy === "openedOn" ? "openedOn" : "none";
  const [all, setAll] = useState(false);
  const members = useMembers(ctx);
  // 同一个阶段里扇出成几份时先看主键那份；没有 main 就是第一份
  const { data, error, reload } = useCtxData<Loaded>(
    ctx,
    async () => {
      const arts = await ctx.artifacts.list();
      const artifact = pickArtifact(arts, artifactType);
      if (!artifact) return { artifact: undefined, versions: [], threads: [], comments: {} };
      const [versions, threads] = await Promise.all([
        ctx.version.list(artifact.id),
        ctx.threads.list({ artifactId: artifact.id }),
      ]);
      const comments =
        threads.length > 0
          ? await readComments(
              ctx,
              threads.map((t) => t.id),
            )
          : {};
      return { artifact, versions: sortVersions(versions), threads, comments };
    },
    [artifactType],
    ["thread.*", "comment.*", "version.*"],
  );
  const openCount = data ? data.threads.filter((t) => t.status !== "resolved").length : null;
  useEffect(() => {
    tab?.setCount(openCount);
  }, [tab, openCount]);
  // 面板卸下时标签上不留旧数
  useEffect(() => () => tab?.setCount(null), [tab]);

  const head = !tab && <PaneHeader title="意见 × 版本" />;
  const pane = (children: ReactNode) => (
    <section className="band-comment-matrix-pane" aria-label="意见 × 版本">
      {head}
      <div className="band-comment-matrix">{children}</div>
    </section>
  );

  if (error) return pane(<ErrorNote retry={reload}>{error}</ErrorNote>);
  // 还没读回来：只占住面板
  if (!data) return pane(null);
  if (!artifactType)
    return pane(
      <p className="band-comment-matrix-hint">
        这个面板还没配按哪个产物分列。请在工坊的 views 里写成
        {" { comment-matrix: { artifact: <产物类型> } } "}
        （产物类型写 artifactTypes 的键，如 app）。
      </p>,
    );
  if (!data.artifact)
    return pane(<p className="band-comment-matrix-hint">还没有「{artifactType}」这个产物。</p>);
  if (!ctx.project.canReadThreads)
    return pane(<p className="band-comment-matrix-hint">你看不到这个项目的意见。</p>);
  if (data.versions.length === 0)
    return pane(<p className="band-comment-matrix-hint">「{data.artifact.name}」还没有版本。</p>);
  if (data.threads.length === 0)
    return pane(<p className="band-comment-matrix-hint">「{data.artifact.name}」上还没有意见。</p>);

  return pane(
    <Table
      ctx={ctx}
      artifact={data.artifact}
      versions={data.versions}
      threads={data.threads}
      comments={data.comments}
      groupBy={groupBy}
      all={all}
      onAll={setAll}
      members={members}
    />,
  );
}

/** 配置的产物类型 → 这一次流程实例里的那一份产物。 */
export function pickArtifact(
  artifacts: readonly ArtifactView[],
  artifactType: string,
): ArtifactView | undefined {
  if (!artifactType) return undefined;
  const ofType = artifacts.filter((a) => a.artifactType === artifactType);
  return ofType.find((a) => (a.key ?? "main") === "main") ?? ofType[0];
}

function Table({
  ctx,
  artifact,
  versions,
  threads,
  comments,
  groupBy,
  all,
  onAll,
  members,
}: {
  ctx: ProjectCtx;
  artifact: ArtifactView;
  versions: Version[];
  threads: readonly ThreadView[];
  comments: Record<string, Comment[]>;
  groupBy: "none" | "openedOn";
  all: boolean;
  onAll: (on: boolean) => void;
  members: readonly MemberView[];
}) {
  const columns = all || versions.length <= MAX_COLUMNS ? versions : versions.slice(-MAX_COLUMNS);
  const rows = useMemo(
    () => matrixRows(columns, threads, comments, versions),
    [columns, threads, comments, versions],
  );
  const groups = useMemo(() => matrixGroups(rows, versions, groupBy), [rows, versions, groupBy]);
  const counts = latestCounts(rows);
  const nameOf = (actor: Actor) =>
    actor.kind === "agent" ? agentLabel(members, actor.id) : memberName(members, actor.id);
  const versionOf = new Map(versions.map((v) => [v.id, v]));
  const latest = columns.at(-1);
  const open = (threadId: string) => {
    try {
      ctx.threads.open(threadId);
    } catch {
      // 页面上没有锁定的评论框（例如只读分享）时点了不炸，什么也不做
    }
  };
  return (
    <>
      <div className="band-comment-matrix-sum">
        <p className="band-comment-matrix-sub">
          {`一行一条意见，一列是「${artifact.name}」的一版。格子从意见上的回执和确认记录算出，点开回到原意见。`}
        </p>
        {versions.length > MAX_COLUMNS && (
          <button type="button" className="btn sm" aria-pressed={all} onClick={() => onAll(!all)}>
            {all ? `只看最近 ${MAX_COLUMNS} 版` : `全部 ${versions.length} 版`}
          </button>
        )}
      </div>
      {latest && columns.length > 1 && (
        <p className="band-comment-matrix-delta">
          {versionLabel(latest)}：说处理了 {counts.claimed} · 确认 {counts.confirmed} · 还没好{" "}
          {counts.rejected} · 待处理 {counts.todo}
        </p>
      )}
      <div className="tbl-wrap">
        <table className="tbl dense band-comment-matrix-tbl">
          <caption className="sr-only">
            {artifact.name}每条意见在每一版的状态；点一条意见打开它
          </caption>
          <thead>
            <tr>
              <th scope="col">意见</th>
              <th scope="col">提出人</th>
              {columns.map((v) => (
                <th key={v.id} scope="col">
                  {versionLabel(v)}
                  <span className="band-comment-matrix-th-sub">
                    {nameOf(v.author)} 交的 · {shortTime(v.createdAt)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.key} className="band-comment-matrix-group">
              {groupBy === "openedOn" && (
                <GroupHead group={group} versionOf={versionOf} span={2 + columns.length} />
              )}
              {group.rows.map((row) => (
                <tr key={row.thread.id}>
                  <td className="band-comment-matrix-issue">
                    <button
                      type="button"
                      className="band-comment-matrix-open"
                      title={row.thread.excerpt}
                      onClick={() => open(row.thread.id)}
                    >
                      <span className="band-comment-matrix-mark">#{row.thread.mark}</span>
                      <span className="band-comment-matrix-excerpt">{row.thread.excerpt}</span>
                    </button>
                  </td>
                  <td className="band-comment-matrix-author">{nameOf(row.thread.createdBy)}</td>
                  {row.cells.map((cell) => (
                    <td key={cell.versionId}>
                      <Cell cell={cell} nameOf={nameOf} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </>
  );
}

function GroupHead({
  group,
  versionOf,
  span,
}: {
  group: MatrixGroup;
  versionOf: ReadonlyMap<string, Version>;
  span: number;
}) {
  const version = group.versionId ? versionOf.get(group.versionId) : undefined;
  return (
    <tr className="band-comment-matrix-group-row">
      {/* 一组一个 tbody，这行是这组行（rowgroup）的标题 */}
      <th scope="rowgroup" colSpan={span}>
        {version ? `${versionLabel(version)} 提的` : "更早的版本提的"}
        <span className="band-comment-matrix-th-sub">{group.rows.length} 条</span>
      </th>
    </tr>
  );
}

function Cell({ cell, nameOf }: { cell: MatrixCell; nameOf: (actor: Actor) => string }) {
  const who = cell.submittedBy ? nameOf(cell.submittedBy) : undefined;
  const decided = cell.decidedBy ? nameOf(cell.decidedBy) : undefined;
  const by = decided ? ` · ${decided}` : "";
  switch (cell.status) {
    case "before":
      return (
        <span className="band-comment-matrix-none" aria-label="这一版还没有这条意见">
          —
        </span>
      );
    case "settled":
      return (
        <span className="band-comment-matrix-none" aria-label="这一版之前这条意见已经解决">
          —
        </span>
      );
    case "new":
      return <span className="chip plain">新出现</span>;
    case "unhandled":
      return <span className="chip">待处理</span>;
    case "awaiting_confirm":
      return (
        <span className="chip s-awaiting">
          {who ? `${who} 说处理了 · 待确认` : "说处理了 · 待确认"}
        </span>
      );
    case "confirmed":
      return (
        <span className="chip s-approved">
          确认{by}
          {cell.forWhom && `（代${nameOf(cell.forWhom)}）`}
        </span>
      );
    case "rejected":
      return (
        <span className="chip s-failed" title={cell.reason}>
          还没好{by}
        </span>
      );
    case "withdrawn":
      return <span className="chip plain">已撤回{by}</span>;
    case "closed":
      return <span className="chip s-approved">已关闭{by}</span>;
    case "reopened":
      return <span className="chip plain">重开{by}</span>;
    case "unrecorded":
      return (
        <span className="chip plain" title="这一版处理过，之后这条意见又有新的记录；点开看现状">
          说处理过
        </span>
      );
  }
}
