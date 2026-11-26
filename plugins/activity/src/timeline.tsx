/**
 * 「动态」时间线：一个组件，两种范围。
 * - 一份产物（产物弹窗右栏，`PanelTab.artifactId`）：只看这份产物的版本，版本头写「第 N 版」，
 *   多「正在看」「对比」，「看这一版」换主区的版本（`ctx.version.show`）。
 * - 整个项目（项目页右栏）：所有产物的版本排成一条线，版本头写产物名（点了开产物弹窗）+ 第 N 版，
 *   同一回合一起交出的几份第一版合成一段。
 *
 * 两种范围共用同一份数据整理（./by-version.ts 的 `projectLine`：版本、批准、意见归版）、同一套卡片与收起规则：
 * 「还在处理」置顶先给 3 条，每一版先给 2 张意见卡，整条线先给 6 段，原始流水收进「看原始记录」。
 * 设计依据：内部设计稿。
 */
import type { Actor, Version } from "@kanyun-ai-infra/band-contracts";
import {
  THREAD_EVENTS,
  agentLabel,
  memberName,
  readComments,
  threadChip,
  useCtxData,
  useMembers,
  useVersionReferences,
} from "@kanyun-ai-infra/band-plugin-react";
import type { ActivityItem, ProjectCtx, ThreadView } from "@kanyun-ai-infra/band-plugin-sdk";
import { Avatar, ErrorNote, durationText, shortTime } from "band-design";
import { useEffect, useState } from "react";
import {
  type LineArtifact,
  type LineSegment,
  type VersionGroup,
  projectLine,
  whereOf,
} from "./by-version";
import { RawRow } from "./raw-row";
import { RawStream } from "./raw-stream";

/** 「还在处理」先给几条。 */
export const PENDING_CAP = 3;
/** 每一版先给几张意见卡。 */
export const CARD_CAP = 2;
/** 整条线首屏与每点一次「更早」多给几段。 */
export const SEGMENT_PAGE = 6;
/** 批准行与一份产物的原始记录从最近多少条项目动态里取。 */
export const ACTIVITY_LIMIT = 200;

/** 看哪个范围：一份产物，或整个项目。 */
export type TimelineScope = { artifactId: string } | "project";

type Who = (a: Actor) => string;

interface TimelineData {
  segments: LineSegment[];
  pending: ThreadView[];
  /** 范围里的线程（一份产物时含回执写着它的项目级需求）：原始记录据此筛。 */
  threads: ThreadView[];
  names: ReadonlyMap<string, string>;
  activity: ActivityItem[];
}

/** 读一个范围的数据，整理成版本线。只用已有读口，不加服务端接口。 */
async function load(ctx: ProjectCtx, scope: TimelineScope): Promise<TimelineData> {
  const one = scope === "project" ? undefined : scope.artifactId;
  // 产物目录、某份产物的版本、项目动态读不到时少画那一块，不让整条线连同「还在处理」一起没了
  const [artifacts, own, project, activity] = await Promise.all([
    ctx.artifacts.list().catch(() => []),
    ctx.threads.list(one ? { artifactId: one } : undefined),
    // 首条需求挂在项目上（不挂产物）：它的回执写着交出的是哪份产物的第一版
    one ? ctx.threads.list({ anchorKind: "project" }) : Promise.resolve([] as ThreadView[]),
    ctx.activity.list({ limit: ACTIVITY_LIMIT }).catch(() => [] as ActivityItem[]),
  ]);
  // 过程文档不收意见、不进门禁，是 Agent 的中间稿：不进项目的版本线（单看一份时照常）
  const shown = one
    ? artifacts.filter((a) => a.id === one)
    : artifacts.filter((a) => a.role !== "process");
  const extra = project.filter((t) => !own.some((o) => o.id === t.id));
  const [versions, comments] = await Promise.all([
    Promise.all(shown.map((a) => ctx.version.list(a.id).catch(() => [] as Version[]))),
    readComments(
      ctx,
      [...own, ...extra].map((t) => t.id),
    ),
  ]);
  const versionsOf = Object.fromEntries(shown.map((a, i) => [a.id, versions[i] ?? []]));
  // 项目级线程只在回执写着交出的是这份产物的某一版时才算它的；别的产物的需求不进「还在处理」
  const mine = new Set(Object.values(versionsOf).flatMap((vs) => vs.map((v) => v.id)));
  const threads = [
    ...own,
    ...extra.filter((t) =>
      (comments[t.id] ?? []).some((c) => {
        const vid = c.receipt?.versionId;
        return vid !== undefined && mine.has(vid);
      }),
    ),
  ];
  const line: LineArtifact[] = shown.map((a) => ({
    id: a.id,
    name: a.name,
    stage: a.stage,
    latestId: a.latest?.versionId,
  }));
  // 批准是项目往下走的节点，只在整个项目的线上画：动态行的 `stage` 是阶段显示名，
  // 对不上产物的阶段 id，单看一份时不去猜哪次批准是它的
  const gates = one ? [] : activity;
  return {
    ...projectLine(line, versionsOf, threads, comments, gates),
    threads,
    names: new Map(line.map((a) => [a.id, a.name])),
    activity,
  };
}

export function Timeline({
  ctx,
  scope,
  compare,
}: {
  ctx: ProjectCtx;
  scope: TimelineScope;
  /** 一份产物的右栏里能并排对比时有。 */
  compare?: ((against: Version) => void) | undefined;
}) {
  const one = scope === "project" ? undefined : scope.artifactId;
  const members = useMembers(ctx);
  const { data, error, reload } = useCtxData(
    ctx,
    () => load(ctx, scope),
    [one],
    ["version.*", "gate.*", ...THREAD_EVENTS],
  );
  // 一份产物时：主区正在看的那一版（「正在看」「对比」的参照）
  const [current, setCurrent] = useState<Version | null>(ctx.version.current());
  useEffect(() => ctx.version.subscribe(setCurrent), [ctx]);
  const [segments, setSegments] = useState(SEGMENT_PAGE);
  const [raw, setRaw] = useState(false);
  if (error) return <ErrorNote retry={reload}>{error}</ErrorNote>;
  if (!data) return <output className="band-activity-empty">正在读动态…</output>;
  const who: Who = (a) =>
    a.kind === "agent" ? agentLabel(members, a.id) : memberName(members, a.id);
  const latest = data.segments.flatMap((s) =>
    s.kind === "version" && s.group.latest ? [s.group.version] : [],
  )[0];
  // 正在看：只在一份产物的范围里有；没在看这份时当作在看最新
  const shown = one ? (current?.artifactId === one ? current : (latest ?? null)) : null;
  const openDialog = (artifactId: string, versionId?: string) => {
    const dialog = ctx.services.find("@kanyun-ai-infra/band-project/artifact-dialog");
    // 部署方案里没有弹窗服务（老版本的 band-project）时退回换主区的选中
    if (dialog) dialog.open(versionId ? { artifactId, versionId } : { artifactId });
    else ctx.selection.set({ kind: "artifact", artifactId });
  };
  const view: SegmentView = {
    ctx,
    who,
    named: !one,
    shownId: shown?.id,
    look: one
      ? ctx.version.show
        ? (g) => ctx.version.show?.(g.latest ? null : g.version)
        : undefined
      : (g) => openDialog(g.version.artifactId, g.version.id),
    openArtifact: (id) => openDialog(id),
    compare: compare && shown ? (g) => compare(g.version) : undefined,
  };
  const page = data.segments.slice(0, segments);
  // 没有版本、也没有在处理的意见时照样画底栏：失败的回合、已关的意见这些原始记录要进得去
  return (
    <div className="band-activity band-activity-versions">
      {data.pending.length > 0 && <Pending view={view} threads={data.pending} names={data.names} />}
      {data.segments.length === 0 && data.pending.length === 0 && (
        <span className="band-activity-empty band-activity-indent">
          还没有版本。交出第一版后，每一版改了什么记在这里。
        </span>
      )}
      {page.map((s) => (
        <Segment key={segmentKey(s)} view={view} segment={s} />
      ))}
      <div className="band-activity-foot">
        {segments < data.segments.length && (
          <button
            type="button"
            className="btn ghost sm band-activity-earlier"
            onClick={() => setSegments((n) => n + SEGMENT_PAGE)}
          >
            更早
          </button>
        )}
        {one ? (
          <ArtifactRaw ctx={ctx} artifactId={one} data={data} open={raw} toggle={setRaw} />
        ) : (
          <>
            <button type="button" className="band-activity-vlink" onClick={() => setRaw(!raw)}>
              {raw ? "收起原始记录" : "看原始记录"}
            </button>
            {raw && <RawStream ctx={ctx} className="band-activity-rawlog" />}
          </>
        )}
      </div>
    </div>
  );
}

/** 一段画什么、点了做什么：两种范围在这里分开，组件本身不认范围。 */
interface SegmentView {
  ctx: ProjectCtx;
  who: Who;
  /** 版本头写不写产物名（整个项目时写）。 */
  named: boolean;
  /** 正在看的那一版（只在一份产物时有）。 */
  shownId: string | undefined;
  /** 「看这一版」：一份产物时换主区版本，整个项目时开弹窗；没有就不给。 */
  look: ((g: VersionGroup) => void) | undefined;
  openArtifact(artifactId: string): void;
  compare: ((g: VersionGroup) => void) | undefined;
}

function segmentKey(s: LineSegment): string {
  if (s.kind === "gate") return s.item.id;
  if (s.kind === "version") return s.group.version.id;
  return s.items.map((i) => i.group.version.id).join("+");
}

/** 一版的说明：谁交的、按几条意见改的。 */
export function versionSummary(g: VersionGroup, author: string): string {
  return g.first
    ? `${author} 交出第一版`
    : g.threads.length > 0
      ? `${author} 按 ${g.threads.length} 条意见改出这一版`
      : `${author} 交了这一版`;
}

/** 「 · 用时 N」：老回执没有用时就不写。 */
export function tookText(g: Pick<VersionGroup, "durationMs">): string {
  return g.durationMs === undefined ? "" : ` · 用时 ${durationText(g.durationMs)}`;
}

function Pending({
  view,
  threads,
  names,
}: {
  view: SegmentView;
  threads: readonly ThreadView[];
  names: ReadonlyMap<string, string>;
}) {
  const [all, setAll] = useState(false);
  const rest = threads.length - PENDING_CAP;
  const list = all || rest <= 0 ? threads : threads.slice(0, PENDING_CAP);
  return (
    <section className="band-activity-vgroup" aria-label="还没进版本的意见">
      <div className="band-activity-vhead">
        <span className="band-activity-vdot" aria-hidden="true" />
        <b>还在处理</b>
        <span className="band-activity-vtime">{threads.length} 条</span>
      </div>
      {list.map((t) => {
        // 整个项目时意见不在哪一版下面：写出挂在哪份产物上（需求挂在项目上，不带产物名）
        const art =
          view.named && t.anchor.kind !== "project" && t.artifactId
            ? names.get(t.artifactId)
            : undefined;
        const where = whereOf(t.anchor);
        return (
          <ThreadCard
            key={t.id}
            ctx={view.ctx}
            thread={t}
            who={view.who}
            where={art ? `${art} · ${where}` : where}
          />
        );
      })}
      {!all && rest > 0 && (
        <button
          type="button"
          className="band-activity-vlink band-activity-fold"
          onClick={() => setAll(true)}
        >
          再看 {rest} 条在处理的
        </button>
      )}
    </section>
  );
}

function Segment({ view, segment: s }: { view: SegmentView; segment: LineSegment }) {
  if (s.kind === "gate") {
    return (
      <section className="band-activity-vgroup" aria-label={s.item.text}>
        <div className="band-activity-mile">
          <span
            className="band-activity-vdot band-activity-mdot"
            data-revoked={s.item.action === "gate.revoked" || undefined}
            aria-hidden="true"
          />
          <span className="band-activity-mtext">{s.item.text}</span>
          <time className="band-activity-vtime" dateTime={s.item.at}>
            {shortTime(s.item.at)}
          </time>
        </div>
      </section>
    );
  }
  if (s.kind === "batch") return <BatchSegment view={view} segment={s} />;
  return <VersionSegment view={view} segment={s} />;
}

function BatchSegment({
  view,
  segment: s,
}: {
  view: SegmentView;
  segment: Extract<LineSegment, { kind: "batch" }>;
}) {
  const first = s.items[0]?.group;
  if (!first) return null;
  const ms = s.items.flatMap((i) => (i.group.durationMs === undefined ? [] : [i.group.durationMs]));
  return (
    <section className="band-activity-vgroup" aria-label={`${s.items.length} 份第一版`}>
      <div className="band-activity-vhead">
        <span className="band-activity-vdot" aria-hidden="true" />
        <b>{s.items.length} 份第一版</b>
        <time className="band-activity-vtime" dateTime={s.at}>
          {shortTime(s.at)}
        </time>
      </div>
      <p className="band-activity-vsub">
        {view.who(first.version.author)} 一次交出：
        {s.items.map((i, n) => (
          // 顿号跟在前一个名字后面、不和它折开（按钮是原子行内盒，单独一个「、」会被折到下一行行首）
          <span key={i.artifact.id} className="band-activity-art-item">
            <button
              type="button"
              className="band-activity-art band-activity-art-inline"
              onClick={() => view.openArtifact(i.artifact.id)}
            >
              {i.artifact.name}
            </button>
            {n < s.items.length - 1 && "、"}
          </span>
        ))}
        {tookText(ms.length ? { durationMs: Math.max(...ms) } : {})}
      </p>
    </section>
  );
}

function VersionSegment({
  view,
  segment: { artifact, group: g },
}: {
  view: SegmentView;
  segment: Extract<LineSegment, { kind: "version" }>;
}) {
  const [all, setAll] = useState(false);
  const rest = g.threads.length - CARD_CAP;
  const cards = all || rest <= 0 ? g.threads : g.threads.slice(0, CARD_CAP);
  const shown = view.shownId === g.version.id;
  const look = shown ? undefined : view.look;
  const compare = shown ? undefined : view.compare;
  const label = view.named ? `${artifact.name} ${g.name}` : g.name;
  return (
    <section className="band-activity-vgroup" aria-label={label}>
      <div className="band-activity-vhead">
        <span className="band-activity-vdot" data-on={shown || undefined} aria-hidden="true" />
        {view.named ? (
          <>
            <button
              type="button"
              className="band-activity-art"
              title={artifact.name}
              onClick={() => view.openArtifact(artifact.id)}
            >
              {artifact.name}
            </button>
            <span className="band-activity-vn">{g.name}</span>
          </>
        ) : (
          <b>{g.name}</b>
        )}
        {(g.latest || shown) && (
          <span className="chip plain band-activity-vchip">
            {g.latest && shown ? "最新 · 正在看" : shown ? "正在看" : "最新"}
          </span>
        )}
        <time className="band-activity-vtime" dateTime={g.version.createdAt}>
          {shortTime(g.version.createdAt)}
        </time>
        {(look || compare) && (
          <span className="band-activity-vacts">
            {look && (
              <button
                type="button"
                className="band-activity-vlink"
                aria-label={`看${label}`}
                onClick={() => look(g)}
              >
                看这一版
              </button>
            )}
            {compare && (
              <button type="button" className="band-activity-vlink" onClick={() => compare(g)}>
                对比
              </button>
            )}
          </span>
        )}
      </div>
      <p className="band-activity-vsub">
        {versionSummary(g, view.who(g.version.author))}
        <span className="band-activity-when"> · {shortTime(g.version.createdAt)}</span>
        {tookText(g)}
      </p>
      {cards.map((t) => (
        <ThreadCard key={t.id} ctx={view.ctx} thread={t} who={view.who} />
      ))}
      {!all && rest > 0 && (
        <button
          type="button"
          className="band-activity-vlink band-activity-fold"
          onClick={() => setAll(true)}
        >
          再看 {rest} 条意见
        </button>
      )}
    </section>
  );
}

export function ThreadCard({
  ctx,
  thread: t,
  who,
  where = whereOf(t.anchor),
}: {
  ctx: ProjectCtx;
  thread: ThreadView;
  who: Who;
  /** 意见挂在哪：缺省写锚点位置；项目范围的「还在处理」在前面加产物名。 */
  where?: string;
}) {
  const chip = threadChip(t);
  const by = who(t.createdBy);
  return (
    <button
      type="button"
      className="band-activity-tcard"
      aria-label={`意见 #${t.mark}`}
      onClick={() => {
        if (t.artifactId) ctx.selection.set({ kind: "artifact", artifactId: t.artifactId });
        ctx.threads.open(t.id);
      }}
    >
      <span className="band-activity-thead">
        <span className="band-activity-muted">
          #{t.mark} · {where}
        </span>
        <span className={`chip ${chip.className}`}>{chip.text}</span>
      </span>
      {t.excerpt && <span className="band-activity-tquote">{t.excerpt}</span>}
      <span className="band-activity-tsteps">
        <Avatar id={t.createdBy.id} name={by} size="xs" decorative />
        <span>
          {by} {shortTime(t.createdAt)} 提
        </span>
        {t.agent && (
          <span className="band-activity-tstep">
            <span className="band-activity-tline" aria-hidden="true" />
            交给 {who({ kind: "agent", id: t.agent })}
          </span>
        )}
      </span>
    </button>
  );
}

/** 一份产物的原始记录：从最近的项目动态里筛和它有关的几条。 */
function ArtifactRaw({
  ctx,
  artifactId,
  data,
  open,
  toggle,
}: {
  ctx: ProjectCtx;
  artifactId: string;
  data: TimelineData;
  open: boolean;
  toggle(open: boolean): void;
}) {
  const versions = useVersionReferences(ctx);
  const ids = new Set(data.threads.map((t) => t.id));
  const rows = data.activity.filter(
    (a) => a.artifactId === artifactId || (a.threadId && ids.has(a.threadId)),
  );
  if (rows.length === 0) return null;
  return (
    <>
      <button type="button" className="band-activity-vlink" onClick={() => toggle(!open)}>
        {open ? "收起原始记录" : `看原始记录（${rows.length} 条）`}
      </button>
      {open && (
        <ol className="band-activity-rawlog">
          {rows.map((a) => (
            <li key={a.id}>
              <time dateTime={a.at}>{shortTime(a.at)}</time>
              <RawRow ctx={ctx} item={a} versions={versions.data} />
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
