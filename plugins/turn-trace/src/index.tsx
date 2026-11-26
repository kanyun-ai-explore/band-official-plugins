/**
 * 官方插件 turn-trace：回合轨迹（展示）。轨迹本体是 `@kanyun-ai-infra/band-plugin-react` 的
 * `AgentTrace` 组件（`./components` 子路径，视图模型 `trailOf` + 画法共用）；插件只做接线：经 ctx 读
 * `TurnState`（`ctx.turns.state`）与阶段的只读列表（门禁那一步要知道等的是哪个阶段）、算已用时间、
 * 画花费归属那一行、空态与读失败。
 *
 * 只显示、不请求：停止与重试是锁定插件 turn-bar 的按钮，这里不复刻它们，组件里只写「在回合栏点重试」这几个字。
 * 有几处和样张不一样，都是数据或设计规则逼出来的（见 AgentTrace 头注）。
 */
import {
  STAGE_EVENTS,
  memberName,
  reactMount,
  useCtxData,
  useMembers,
} from "@kanyun-ai-infra/band-plugin-react";
import {
  type PanelOwner,
  type ProjectCtx,
  type StageRunSummary,
  type SurfaceProps,
  type TurnState,
  definePlugin,
} from "@kanyun-ai-infra/band-plugin-sdk";
import { ErrorNote, PaneHeader, useElapsed } from "band-design";
import { AgentTrace } from "band-design/components";
import "./turn-trace.css";
import { spendText } from "./spend";

export default definePlugin({
  surfaces: {
    "turn-trace": reactMount<ProjectCtx, SurfaceProps<PanelOwner>>((ctx, props) => (
      <TurnTrace ctx={ctx} titled={!props.owner?.tab} />
    )),
  },
});

export function TurnTrace({ ctx, titled }: { ctx: ProjectCtx; titled: boolean }) {
  const turn = useCtxData<TurnState>(ctx, () => ctx.turns.state(), [], STAGE_EVENTS);
  // 门禁那一步要知道等的是哪个阶段；读不到（旧宿主、没权限）只是不画那一行，不影响轨迹本身
  const stages = useCtxData<StageRunSummary[]>(ctx, () => ctx.stages.list(), [], STAGE_EVENTS);
  const members = useMembers(ctx);
  const elapsed = useElapsed(turn.data?.current?.startedAt);
  const head = titled && <PaneHeader title="轨迹" />;
  // 凭分享链接进来的人读不到回合记录：`canReadThreads` 缺省同 `access === "member"`，`access` 自己缺省 member
  const readable = ctx.project.canReadThreads ?? (ctx.project.access ?? "member") === "member";

  if (turn.error) {
    return (
      <section className="band-turn-trace-pane" aria-label="轨迹">
        {head}
        <div className="band-turn-trace">
          {/* 读不了回合记录的人拿到的是空回合、不会走到这里；能到这里的是传输错误，给「重试」 */}
          <ErrorNote retry={turn.reload}>{turn.error}</ErrorNote>
        </div>
      </section>
    );
  }

  const data = turn.data;
  const modelSource = data?.current ? data.current.modelSource : data?.last?.modelSource;
  // 刚打开、还没读回来：占住面板，别让标签页里空一块
  if (!data) return <section className="band-turn-trace-pane" aria-label="轨迹" />;

  const stageName = (id: string) => stages.data?.find((s) => s.stage === id)?.name ?? id;
  // 交付了、人还没批的门禁：轨迹最后一行写它在等谁（判据同流程条：有门禁且待评审）
  const gate = data.current
    ? undefined
    : stages.data?.find((s) => s.gated && s.status === "in_review");

  return (
    <section className="band-turn-trace-pane" aria-label="轨迹">
      {head}
      <div className="band-turn-trace">
        {modelSource && <p className="band-turn-trace-spend">{spendText(modelSource)}</p>}
        <AgentTrace
          turn={data}
          elapsed={elapsed}
          name={(id) => memberName(members, id)}
          stageName={stageName}
          {...(gate ? { gate: gate.stage } : {})}
          {...(gate && stages.data?.at(-1)?.stage === gate.stage ? { gateFinal: true } : {})}
          empty={
            !readable ? (
              // 凭分享链接进来的看不到回合记录：说清找谁，不装成「还没有回合」
              <p className="band-turn-trace-empty">
                没有权限看回合记录。要看的话，请项目成员把你加进项目。
              </p>
            ) : (
              <p className="band-turn-trace-empty">
                还没有回合。提一条意见交给 Rondo，这里会画出它的步骤、每一步在做什么和一共用了多久。
              </p>
            )
          }
        />
      </div>
    </section>
  );
}
