/**
 * 锁定插件 turn-bar：回合栏与流水。
 *
 * 显示当前 Agent、回合号、步骤进度、Rondo 现在在做什么（状态消息的同一句话与已用时间）、可展开的流水；
 * 交付后收成一行摘要。排队的条数和列表归队列（`band-queue`）：它的「排队 N 条」按钮排在这一行末尾。
 * 上一回合失败而宿主给了 `retryStage`（平台侧失败不自动重排、自动重排停下）时给「重试」，由人决定要不要再跑。
 * 第一版交付前不给：那时项目页主区写着回合停下或没做成并放了「重试」，一件事一个按钮，回合栏只写状态。
 * 回合在跑时给「停止」（1.25.0）：点了先在栏里说清停下的代价，再点一次才停；停下要等 agent 托管平台收尾，期间写「正在停下」。
 * 对话流的状态消息旁也有「停止」，它不是锁定插件，经内核请求 `turn.stop` 请这里停。
 * 改意见的回合失败、线程回到待处理（宿主给了 `handBack`）时，宿主同时给 `retryStage` 就放「重试」（重派的就是这批意见，
 * 同一阶段的 `ctx.stages.rerun`）；没给（旧宿主、阶段已过期）原因后面接「可以在这条意见上再交给 Rondo」，
 * 「交给 Rondo」就是线程上那个按钮（同一个 `ctx.propose.changeRequest`、同一套权限）。
 */
import {
  FirstDeliveryAction,
  Retry,
  StopTurn,
  agentLabel,
  canStopTurn,
  firstDeliveryEntry,
  memberName,
  queuedMessages,
  reactMount,
  useCtxData,
  useMembers,
  useSelectedArtifact,
} from "@kanyun-ai-infra/band-plugin-react";
import {
  type LockedProjectCtx,
  type MemberView,
  type ProjectCtx,
  type TurnAction,
  type TurnState,
  type Version,
  definePlugin,
  projectPath,
} from "@kanyun-ai-infra/band-plugin-sdk";
import {
  ErrorNote,
  Icon,
  durationText,
  failureReason,
  shortTime,
  stallNoteOf,
  stoppedTurnText,
  useElapsed,
  useNow,
  useTurnStatusOnPage,
  usualDurationText,
} from "band-design";
import { Ellipsis } from "lucide-react";
import "./turn-bar.css";
import { type ReactNode, useEffect, useState } from "react";

/** 没拿到 `collab`：部署方案没把锁定角色指派给本插件，宁可报清楚也不在 `undefined` 上崩。 */
const NOT_ASSIGNED =
  "没有 collab：部署方案（band.profiles.yaml）没把锁定角色 turn-bar 指派给 @kanyun-ai-infra/band-turn-bar";

const ACTION_NAMES = new Map<TurnAction["kind"], string>([
  ["read", "读取文件"],
  ["write", "写入文件"],
  ["edit", "编辑文件"],
  ["search", "查找文件"],
  ["command", "执行命令"],
  ["lookup", "查找资料"],
  ["delegate", "分头处理"],
  ["plan", "更新计划"],
  ["instructions", "读取说明"],
  ["other", "调用工具"],
]);

/**
 * 认领 `turn.stop`：对话流这类不是锁定插件的官方面板请回合栏停回合（`ctx.turns.requestStop`）。发起方已经问过人，
 * 这里直接停，停完调 `done`，停不了把服务端的原因交回去，由发起方写在自己的「停止」旁边。
 */
export function claimTurnStop(ctx: LockedProjectCtx) {
  return ctx.collab.requests.handle("turn.stop", (r) => {
    ctx.collab.stopTurn(r.changeRequestId).then(
      () => r.done(),
      (e: unknown) => r.done(e instanceof Error ? e.message : String(e)),
    );
  });
}

export default definePlugin({
  scopes: {
    // 作用域一打开就认领 turn.stop，不等回合栏第一次挂上
    project(ctx: ProjectCtx) {
      const locked = ctx as LockedProjectCtx;
      if (!locked.collab) throw new Error(NOT_ASSIGNED);
      claimTurnStop(locked);
      return undefined;
    },
  },
  surfaces: {
    "turn-bar": reactMount<LockedProjectCtx, unknown>((ctx) => <TurnBar ctx={ctx} />),
  },
});

function useTurn(ctx: LockedProjectCtx) {
  return useCtxData<TurnState>(ctx, () => ctx.turns.state(), [], "*");
}

export function TurnBar({ ctx }: { ctx: LockedProjectCtx }) {
  return (
    <>
      <ExternalRetries ctx={ctx} />
      <AgentTurnBar ctx={ctx} />
    </>
  );
}

function ExternalRetries({ ctx }: { ctx: LockedProjectCtx }) {
  const { data, error, reload } = useCtxData(ctx, () => ctx.stages.list(), [], "*");
  if (error) return <ErrorNote retry={reload}>外部阶段没读出来：{error}</ErrorNote>;
  return (
    <>
      {data
        ?.filter((s) => s.retryExternal || s.failure)
        .map((s) => {
          const entry = firstDeliveryEntry(s.failure, { submitChange: true });
          return (
            <div className="band-turn-bar" key={s.stage}>
              <span className="chip s-failed">{s.name ?? s.stage}失败</span>
              <span>{s.failure?.next ?? "用相同输入再试一次"}</span>
              {s.retryExternal && <Retry ctx={ctx} stage={s.stage} />}
              <FirstDeliveryAction ctx={ctx} stage={s} />
              {!entry.draw && entry.note && (
                <span className="band-turn-bar-note">{entry.note}</span>
              )}
            </div>
          );
        })}
    </>
  );
}

function AgentTurnBar({ ctx }: { ctx: LockedProjectCtx }) {
  const { data: turn, error, reload } = useTurn(ctx);
  const members = useMembers(ctx);
  const [logOpen, setLogOpen] = useState(false);
  // 对话流 / 评论框里已有带「停止」的状态消息：那里说在做什么、给停止，这里只留回合号、用时和过程记录
  const statusOnPage = useTurnStatusOnPage(turn?.current?.changeRequestId ?? "");
  // 一版都还没有时主区（项目页的第一版说明）放了「重试」，这里不再放。产物还没读回来或读不出来时照旧放：
  // 主区这时也还没画出第一版说明，不能让整页一个「重试」都没有（主区和这里读同一份视图，同一拍翻转）
  const arts = useCtxData(ctx, () => ctx.artifacts.list(), [], "version.*");
  const mainHasRetry = arts.data ? arts.data.every((a) => a.latest === undefined) : false;
  const elapsed = useElapsed(turn?.current?.startedAt);
  // 「上一版」说的是正看着的这份产物：取它的最新版，不取项目级 turn.last——项目里别的阶段交过什么版
  // 与这份产物无关，说了就是假信息。正在看旧版（版本切换）时也不说，那一版不是「上一版」；
  // 版本切换只动内核 focus、不发服务端事件，所以这里用 version.subscribe 同步（写法同 version-switch），
  // 不能用 useCtxData 只挂 version.* 事件——那要等下一次版本事件才追上，切换后旧值一直留着。
  const selectedArtifactId = useSelectedArtifact(ctx);
  const [viewed, setViewed] = useState<Version | null>(() => ctx.version.current());
  useEffect(() => ctx.version.subscribe(setViewed), [ctx]);
  const selectedArtifact = (arts.data ?? []).find((a) => a.id === selectedArtifactId);
  const latest = selectedArtifact?.latest;
  const viewingOld = viewed !== null && latest !== undefined && viewed.id !== latest.versionId;
  // 选中的产物不在本回合在做的阶段时不说：那一版不会被这个回合改，
  // 「上一版」读起来像是这个回合的上一版。旧宿主不给 `current.stage` 时照旧
  const turnStage = turn?.current?.stage;
  const otherStage =
    turnStage !== undefined &&
    selectedArtifact?.stage !== undefined &&
    selectedArtifact.stage !== turnStage;
  const prevDelivery =
    latest !== undefined && !viewingOld && !otherStage ? previousDeliveryText(latest) : undefined;
  // 长回合的表（note 决定 3）：与「已用」同一只表、同一拍。放在所有早退之前——hook 的调用顺序不能跟着数据变
  // （`useElapsed` 早就在这儿；跟着回合有没有 `stall` 决定要不要走表，但不能改成条件调用）。
  const stallNow = useNow(turn?.current?.stall !== undefined);
  if (error) return <ErrorNote retry={reload}>{error}</ErrorNote>;
  if (!turn) return null;
  const t = turn.current;
  if (!t) {
    const last = turn.last;
    return (
      // data-band-guide：新用户指引第 3、6 步贴回合栏；`busy` 表示 Agent 正在做
      <div className="band-turn-bar" data-band-guide="turn">
        <Releases releases={turn.releases} />
        <LastChip last={last} />
        {last && <LastRow key={last.number} ctx={ctx} last={last} members={members} />}
        {/* 主入口：在本项目里给 agent 改用别的模型配置；次入口：被拒的那份配置的详情。旧宿主两个都不给 */}
        {last?.recoverySwitch && (
          <a
            className="band-turn-bar-recovery band-turn-bar-recovery-switch"
            href={projectPath(ctx.project, "settings", "models")}
          >
            {last.recoverySwitch.label}
          </a>
        )}
        {last?.recovery && (
          <a className="band-turn-bar-recovery" href={last.recovery.href}>
            {last.recovery.label}
          </a>
        )}
        <TraceLink url={last?.traceUrl} wide />
        {last?.connectors && <Connectors connectors={last.connectors} />}
        <ModelSource source={last?.modelSource} traceUrl={last?.traceUrl} />
        {/* 重试靠右：停下之后手还在右边「确定停下」那里，不用横跨一整行去找 */}
        {last?.retryStage && !mainHasRetry && (
          <>
            <span className="band-turn-bar-spacer" />
            <Retry ctx={ctx} stage={last.retryStage} />
          </>
        )}
      </div>
    );
  }
  const note = t.stopping || statusOnPage ? undefined : t.activity?.note;
  // 「比平时久」：已用时间超过同阶段历史中位数的 2 倍才说，说事实不吓人
  const slow =
    t.usualMs !== undefined && elapsed !== null && elapsed > 2 * t.usualMs
      ? `比平时久（通常${t.usualMs < 60_000 ? "不到 1 分钟" : `约 ${usualDurationText(t.usualMs)}`}）`
      : undefined;
  // 长回合（note 决定 3）：很久没有新进展时换掉「比平时久」——那句话说的是「比平时慢」，这句说的是「可能卡住了」，
  // 两句话都留会让这一行挤成两句意思相近的提示。正在停下时不提示。
  const stall = t.stopping ? undefined : stallNoteOf(t, stallNow);
  return (
    <>
      <div className="band-turn-bar" data-band-guide="turn" data-band-guide-busy="">
        <Releases releases={turn.releases} />
        <span className="chip s-running">
          {memberName(members, t.agent)} · 回合 #{t.number}
        </span>
        {t.autoAttempt !== undefined && (
          <span className="band-turn-bar-attempt">{retryingText(t.autoAttempt, turn.last)}</span>
        )}
        {/* 有了「在做什么」就不写摘要：改意见回合的摘要只是意见编号（「#2」），挨着「回合 #2」像重复，和状态消息同一条规矩 */}
        {!statusOnPage && !t.activity && t.summary && <span>{t.summary}</span>}
        {/* 正在停下时不写上一句话，动作留着：停下那句在停止按钮的位置，和状态消息一致 */}
        {!statusOnPage && (note || t.activity?.action) && (
          <span className="band-turn-bar-now">
            {note}
            {note && t.activity?.action && " · "}
            {t.activity?.action && <code>{t.activity.action}</code>}
          </span>
        )}
        {!statusOnPage &&
          (stall ? (
            <span className="band-turn-bar-slow">{stall}</span>
          ) : (
            slow && <span className="band-turn-bar-slow">{slow}</span>
          ))}
        {t.connectors && <Connectors connectors={t.connectors} />}
        {elapsed !== null && (
          <span className="band-turn-bar-last band-turn-bar-elapsed" aria-hidden="true">
            已用 {durationText(elapsed)}
          </span>
        )}
        {/* 正看着的产物已经有上一回合交的版本：说明页面上的版本是哪一版、什么时候交的（本回合还在做，做出来的会更新它） */}
        {prevDelivery && (
          <span className="band-turn-bar-last band-turn-bar-prev">{prevDelivery}</span>
        )}
        {!statusOnPage && (
          <div className="band-turn-bar-steps">
            {t.steps.map((s, i) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: 步骤名可以重复，顺序就是身份。
                key={i}
                className={`band-turn-bar-step${i < t.step ? " done" : i === t.step ? " now" : ""}`}
              >
                {s}
              </span>
            ))}
          </div>
        )}
        <span className="band-turn-bar-spacer" />
        <ModelSource source={t.modelSource} narrow={false} />
        <TraceLink url={t.traceUrl} />
        {/* 有状态消息时也挂着：没点的「停止」由 Stop 自己收起，已经点开的确认行留到人答完（见 StopTurn 的 elsewhere）。
            按回合换实例，上一回合点开的确认行不带进下一回合 */}
        <Stop
          key={t.changeRequestId}
          ctx={ctx}
          current={t}
          queued={queuedMessages(turn.queue)}
          stoppingBy={t.stopping && memberName(members, t.stopping.by)}
          elsewhere={statusOnPage}
        />
        {(t.log.length > 0 || (t.actions?.length ?? 0) > 0) && (
          <button
            type="button"
            className="btn ghost sm"
            aria-expanded={logOpen}
            onClick={() => setLogOpen(!logOpen)}
          >
            {logOpen ? "收起过程" : "查看过程"}
          </button>
        )}
      </div>
      {logOpen && (
        <>
          {(t.actions?.length ?? 0) > 0 && (
            <div className="band-turn-bar-actions">
              <div className="band-turn-bar-note">已观察到的动作，最多记录前 50 项</div>
              <ol aria-label="动作记录">
                {t.actions?.map((action) => (
                  <li key={action.id}>
                    <span>{ACTION_NAMES.get(action.kind) ?? "调用工具"}</span>
                    {action.target && <code>{action.target}</code>}
                    {action.observedAt && (
                      <time dateTime={action.observedAt}>{shortTime(action.observedAt)}</time>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          )}
          {t.log.length > 0 && (
            <ol className="band-turn-bar-log" aria-label="过程记录">
              {t.log.map((line, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 过程记录只追加，同一句可以重复，顺序就是身份。
                <li key={i}>{line}</li>
              ))}
            </ol>
          )}
        </>
      )}
    </>
  );
}

/**
 * 自动工作（首次产出、重生成）第 N 次尝试时说清前面没交成、这次是 Band 自动重试的（只写「第 2 次尝试」用户只觉得慢）。
 * 宿主第 1 次不给 `autoAttempt`，这里只会收到 2 起。
 */
export function retryingText(attempt: number, last?: TurnState["last"]): string {
  // 上一回合没做完：写是哪一回合、为什么，再说在自动重试——不然页面上只多出一个新回合号，看不出它为什么来
  if (last?.outcome === "failed" && !last.stoppedBy) {
    const reason = failureReason(last);
    return `回合 #${last.number} 没做完${reason ? `（${reason}）` : ""}，正在自动重试`;
  }
  return attempt <= 2 ? "第一次没交成，正在自动重试" : `前 ${attempt - 1} 次没交成，正在自动重试`;
}

/**
 * 本回合在跑时，正看着的产物上一回合交的那一版：「上一版 v1（11-11 16:27 交付）」，人交的写「提交」。不再写回合号，免得和
 * 前面的「回合 #3」串；`label` 是那份产物最新版的显示名（没有就只说「上一版」）。取的是这份产物自己的版本，
 * 不是项目级 turn.last——别的阶段交的版与这份产物无关。
 */
export function previousDeliveryText(latest: {
  label?: string;
  at: string;
  author?: { kind: string };
}): string {
  // 人交的（建项目时填的需求、上传的稿子）写「提交」，Agent 交的写「交付」
  const verb = latest.author?.kind === "human" ? "提交" : "交付";
  return `上一版${latest.label ? ` ${latest.label}` : ""}（${shortTime(latest.at)} ${verb}）`;
}

/**
 * 排障链接（可观测 O6）：宿主按部署配置拼好了这一回合的 trace 深链（`traceUrl`）才显示，插件不自己拼地址、
 * 不按 `traceId` 猜；没配平台地址的部署、旧宿主都不给，就什么都不画。新窗口打开，不带来源。
 */
export function TraceLink({ url, wide }: { url: string | undefined; wide?: boolean }) {
  if (!url) return null;
  return (
    <a
      // `wide`：窄屏收进「⋯」（见 ModelSource），这一处只在宽屏画
      className={wide ? "band-turn-bar-trace band-turn-bar-wide" : "band-turn-bar-trace"}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title="在可观测平台上看这一回合的 trace（要另行登录）"
    >
      排障链接
    </a>
  );
}

/**
 * 这一回合的会话带了哪些 Band 连接器（连接器 note 2026-11-17 决定 6）：写显示名并带上身份「GitLab（工坊的连接）」，
 * 宿主没给或没绑就不出现。第一批只有工坊级的连接，有 `id`（连接器还在）的都写工坊的连接；
 * 断开后又重连换了凭据的，宿主给「已断开的连接」，没有 `id`，不拼身份。
 */
type TurnConnector = NonNullable<NonNullable<TurnState["last"]>["connectors"]>[number];
export const connectorLabel = (c: TurnConnector) =>
  c.id === undefined ? c.label : `${c.label}（工坊的连接）`;
export function Connectors({ connectors }: { connectors: readonly TurnConnector[] }) {
  if (connectors.length === 0) return null;
  return (
    <span className="band-turn-bar-last band-turn-bar-connectors">
      连接器 {connectors.map(connectorLabel).join("、")}
    </span>
  );
}

/**
 * 这一回合花的是谁的模型 key：「模型：…」一行，三种来源直白写。宿主按权限裁剪过：没有权限看配置名的人只拿到 `kind`，
 * 写「成员自己的配置」；这里不猜名字、不补任何值。没有记录的历史回合、旧宿主不给，就什么都不画。
 *
 * 平台提供的不写内部模型 id（`m.model` 是工坊「已配模型」记录里的模型名，如 `model-glm-5.3`）：用户认不出它，
 * 也与「模型：<配置名>」这一行的意思不一致（走查 B4）。字段照旧留在契约里给别的界面用。
 */
type ModelSourceView = NonNullable<NonNullable<TurnState["last"]>["modelSource"]>;
export function modelSourceText(m: ModelSourceView): string {
  if (m.kind === "platform") return "平台提供";
  const config = m.deleted ? "已删除的配置" : m.name ? `配置「${m.name}」` : "配置";
  if (m.kind === "project") return m.name || m.deleted ? `项目的${config}` : "项目的配置";
  if (m.mine) return `你的${config}`;
  if (!m.name && !m.deleted) return "成员自己的配置";
  return m.ownerDisplayName ? `「${m.ownerDisplayName}」的${config}` : `成员的${config}`;
}
/**
 * 窄屏把这一回合的次要信息（模型来源、排障链接）收进一颗「⋯」幽灵按钮（和「停止」「查看过程」同一种），点开往上弹。
 * 次要动作窄档进「⋯」（DESIGN.md「动作放哪」）：走查 R4 P1-10 里常驻的蓝字「排障链接」和看不出能点的灰字「模型」都收进这里。
 * `narrow={false}`：回合在跑时窄屏不画这一颗，一行的宽度先给「在做什么」（走查 R2 P1-4：挤成「Ron…」）。
 */
export function ModelSource({
  source,
  traceUrl,
  narrow = true,
}: {
  source: ModelSourceView | undefined;
  /** 窄屏「⋯」里一并放的排障链接；宽屏它在行里另画（`TraceLink`） */
  traceUrl?: string;
  narrow?: boolean;
}) {
  if (!source && !traceUrl) return null;
  return (
    <>
      {source && (
        <span className="band-turn-bar-last band-turn-bar-model-source">
          模型：{modelSourceText(source)}
        </span>
      )}
      {narrow && (
        <details className="band-turn-bar-model-mobile">
          <summary className="btn ghost sm" aria-label="这一回合的模型与排障" title="模型与排障">
            <Icon icon={Ellipsis} />
          </summary>
          <span>
            {source && <span>模型：{modelSourceText(source)}</span>}
            {traceUrl && <TraceLink url={traceUrl} />}
          </span>
        </details>
      )}
    </>
  );
}

/**
 * MR 由仓库维护者合并；这里仅显示发布状态和去 GitLab 的链接。说法与项目头、侧栏一致（「MR 待合入」「正在开 MR」
 * 「MR 没开成」）；Band 还收不到合并事件，开了的 MR 用中性色，不用表示完成的绿。
 */
export function Releases({ releases }: { releases: TurnState["releases"] }) {
  if (!releases?.length) return null;
  return (
    <div className="band-turn-bar-releases" aria-live="polite">
      {releases.map((release) => (
        <div key={release.repo} className="band-turn-bar-release">
          {releases.length > 1 && <span>{release.repo} · </span>}
          {release.status === "created" ? (
            <>
              <span className="chip">MR 待合入 !{release.iid}</span>{" "}
              <a href={release.url} target="_blank" rel="noopener noreferrer">
                在 GitLab 查看
              </a>
            </>
          ) : release.status === "failed" ? (
            <>
              <span className="chip s-failed">MR 没开成</span> <span>{release.reason}</span>
            </>
          ) : (
            <span>正在开 MR…</span>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * 上一回合那一行，连同改意见回合失败后的「交给 Rondo」。交回失败的提示是个 `div`，不能进这一行的 `span`，
 * 放在栏一级。提示的状态在这里：回合栏以回合号作 key，换了回合 React 重置状态，旧回合的提示不会留到新回合旁边。
 */
function LastRow({
  ctx,
  last,
  members,
}: {
  ctx: Pick<LockedProjectCtx, "member" | "propose" | "project">;
  last: NonNullable<TurnState["last"]>;
  members: readonly MemberView[];
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <LastLine last={last} stoppedByName={memberName(members, last.stoppedBy ?? "")}>
        {/* 宿主同时给了 retryStage 就只放右边的「重试」：它重派的就是这批意见，一件事一个按钮 */}
        {last.handBack && !last.retryStage && (
          <HandBack
            ctx={ctx}
            threadIds={last.handBack}
            agent={agentLabel(members, ctx.project.agent)}
            onError={setError}
          />
        )}
      </LastLine>
      {error && <ErrorNote>{error}</ErrorNote>}
    </>
  );
}

/**
 * 改意见的回合失败后：「，可以在这条意见上再交给 Rondo」。点「交给 Rondo」和点线程上的那个按钮是同一个动作
 * （`ctx.propose.changeRequest`），没有 submit-change 的人置灰，同线程上的按钮。
 * 交回失败的提示经 `onError` 交给 `LastRow`，由它放在栏一级。
 */
export function HandBack({
  ctx,
  threadIds,
  agent,
  onError,
}: {
  ctx: Pick<LockedProjectCtx, "member" | "propose">;
  threadIds: readonly string[];
  agent: string;
  onError: (message: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const can = ctx.member.can("submit-change");
  const which = threadIds.length === 1 ? "这条意见" : `这 ${threadIds.length} 条意见`;
  const hand = async () => {
    setBusy(true);
    onError(null);
    try {
      await ctx.propose.changeRequest([...threadIds]);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      ，可以在{which}上再
      <button
        type="button"
        className="band-turn-bar-hand"
        disabled={!can || busy}
        title={can ? undefined : "没有提交修改的权限"}
        onClick={() => void hand()}
      >
        交给 {agent}
      </button>
    </>
  );
}

/**
 * 停下在跑的回合：先问再停，用 plugin-react 共用的 {@link StopTurn}（状态消息也用它）。
 * 已经有人请求停下时（`stoppingBy` 是那个人的称呼）只写「正在停下」，不再给按钮。没有 submit-change 的人看不到「停止」。
 * `elsewhere`：页面上已有这一回合带「停止」的状态消息，「正在停下」和没点的「停止」都交给它，点开了的确认行留到人答完。
 */
export function Stop({
  ctx,
  current,
  queued = 0,
  stoppingBy,
  elsewhere = false,
}: {
  ctx: LockedProjectCtx;
  current: NonNullable<TurnState["current"]>;
  queued?: number;
  stoppingBy?: string | undefined;
  elsewhere?: boolean;
}) {
  if (stoppingBy)
    return elsewhere ? null : (
      <span className="band-turn-bar-last">{stoppingBy} 点了停止，正在停下…</span>
    );
  return (
    <StopTurn
      stop={() => ctx.collab.stopTurn(current.changeRequestId)}
      can={canStopTurn(ctx, current)}
      queued={queued}
      noteClassName="band-turn-bar-last"
      elsewhere={elsewhere}
    />
  );
}

/**
 * 上一回合那一行：时间，加一句话。没做成的（不是人停下的）只写宿主给的原因（`last.reason`），和主区的第一版说明
 * 同走 `failureReason`；没有原因就只写时间，不写「原因不明」这类占位。交付了、旧宿主不给结果的照写 `summary`；人停下的写 `stoppedTurnText`。
 */
export function LastLine({
  last,
  children,
  stoppedByName,
}: {
  last: NonNullable<TurnState["last"]>;
  /** 点停止的人的名字：人停下的回合写「<名字> 停下了回合 #N」，不用服务端存的 summary。 */
  stoppedByName?: string;
  /** 接在这一行后面的动作（改意见回合失败后的「交给 Rondo」）。 */
  children?: ReactNode;
}) {
  const failed = last.outcome === "failed" && !last.stoppedBy;
  const text = failed
    ? failureReason(last)
    : last.stoppedBy
      ? stoppedTurnText(last.number, stoppedByName ?? last.stoppedBy)
      : last.summary;
  // 停派（自动工作连败到上限）：说清几次、自动重试停了，重试入口就在旁边（pm/band-lead 10-30）
  const stalled = last.autoStalled
    ? `已连续失败 ${last.autoAttempts ?? 3} 次，自动重试已停`
    : undefined;
  return (
    <span className="band-turn-bar-last">
      {shortTime(last.at)}
      {text ? ` · ${text}` : ""}
      {last.totalMs !== undefined && ` · 用时 ${durationText(last.totalMs)}`}
      {stalled && <span className="band-turn-bar-stall"> · {stalled}</span>}
      {children}
    </span>
  );
}

/** 上一回合的结果：交付了绿、失败了红、人停下的灰；旧宿主不给结果时写中性的「上一回合」，不猜。 */
export function LastChip({ last }: { last: TurnState["last"] }) {
  if (!last) return <span className="chip">还没有回合</span>;
  if (last.outcome === "delivered")
    return <span className="chip s-done">回合 #{last.number} 已交付</span>;
  if (last.stoppedBy) return <span className="chip">{stoppedTurnText(last.number)}</span>;
  if (last.outcome === "failed")
    return <span className="chip s-failed">回合 #{last.number} 没做完</span>;
  return <span className="chip">上一回合 #{last.number}</span>;
}
