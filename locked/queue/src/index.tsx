/**
 * 锁定插件 queue：Agent 队列。
 *
 * 一个项目同时只跑一个回合；之后交给 AI 的意见先到先排，提交人或负责人可以撤回。阶段就绪时 Band 自己排的首次产出、
 * 重生成没有线程，写成「「阶段」首次产出」一行，有 submit-change 的人能停止（撤出队列）。正在跑的回合由回合栏
 * （`band-turn-bar`）显示，这里只管等着的：回合栏那一行末尾一个「排队 N 条」按钮，点开在它正上方弹出队列，
 * 平时不常驻（对话里每条已经写着「排队 · 第 N 位」）。
 */
import {
  agentLabel,
  memberName,
  popoverLeft,
  reactMount,
  useCtxData,
  useMembers,
  withImeGuard,
} from "@kanyun-ai-infra/band-plugin-react";
import {
  type LockedProjectCtx,
  type QueueEntry,
  type StageRunSummary,
  type ThreadView,
  type TurnState,
  definePlugin,
} from "@kanyun-ai-infra/band-plugin-sdk";
import { ErrorNote, failedBecause, shortTime } from "band-design";
import { markdownPlainText } from "band-design/markdown";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import "./queue.css";

export default definePlugin({
  surfaces: { queue: reactMount<LockedProjectCtx, unknown>((ctx) => <Queue ctx={ctx} />) },
});

/**
 * 一批线程的写法：`投递按钮在手机上太小…`；多条时 `投递按钮在手机上太小… 等 2 条`。不写意见编号 #4：
 * 行首已经是排队序号，两个数字挨着容易看混。正文可能带 Markdown 标记，一行只去标记
 * 显示纯文本（M3-01）。
 */
export function entryText(
  threads: readonly ThreadView[] | undefined,
  ids: readonly string[],
): string {
  const ts = ids.map((id) => threads?.find((t) => t.id === id)).filter((t) => t !== undefined);
  const first = ts[0];
  if (!first) return "";
  const text = markdownPlainText(first.excerpt);
  return ts.length === 1 ? text : `${text} 等 ${ts.length} 条`;
}

/**
 * 没有线程的一项（Band 自己排的工作）写成哪个阶段的哪种工作：`「分镜」首次产出`、`「分镜」按上游的新版重做`。
 * 阶段名取工坊里的显示名，没有用 id；旧宿主不给阶段与种类时写「排着的一轮工作」。
 */
export function workText(
  stages: readonly StageRunSummary[] | undefined,
  q: Pick<QueueEntry, "stage" | "kind">,
): string {
  if (q.stage === undefined) return "排着的一轮工作";
  // 阶段名来自工坊定义，不是人写的 Markdown 正文：不过摘要函数，原样显示
  // （markdownPlainText 会吃掉 `分镜*粗*稿` 里的星号）
  const name = `「${stages?.find((x) => x.stage === q.stage)?.name ?? q.stage}」`;
  if (q.kind === "produce") return `${name}首次产出`;
  if (q.kind === "upstream-change") return `${name}按上游的新版重做`;
  return `${name}排着的一轮工作`;
}

function useTurn(ctx: LockedProjectCtx) {
  return useCtxData<TurnState>(ctx, () => ctx.turns.state(), [], "*");
}

/**
 * 没撤成的那几条（线程 → 原因）：写清是哪一条（线程首条摘要），不让人以为一条都没撤。
 * 原因相同的合成一行，不同的各一行，免得一条的原因盖住另一条；最多 `max` 行（面板里两行），再多的写「还有 N 条没撤成」，
 * 不把面板撑满。读屏念的完整句不限行数。
 */
export function withdrawError(
  threads: readonly ThreadView[] | undefined,
  failed: readonly (readonly [string, string])[],
  max = 2,
  works: ReadonlyMap<string, string> = new Map(),
): string[] {
  const byReason = new Map<string, string[]>();
  // 没有线程的一项按「停止」停的，写「没停成」，和行上的按钮同名
  let stopsOnly = true;
  for (const [id, reason] of failed) {
    // 没有线程的一项按修改请求 id 记，名字是 workText 写的那一行
    const work = works.get(id);
    if (work === undefined) stopsOnly = false;
    const name =
      work ?? `「${markdownPlainText(threads?.find((t) => t.id === id)?.excerpt ?? id)}」`;
    byReason.set(reason, [...(byReason.get(reason) ?? []), name]);
  }
  const verb = stopsOnly && failed.length > 0 ? "没停成" : "没撤成";
  const groups = [...byReason];
  const lines = groups
    .slice(0, max)
    .map(([reason, names]) => `${names.join("、")}${verb}：${reason}`);
  const rest = groups.slice(max).reduce((n, [, names]) => n + names.length, 0);
  return rest > 0 ? [...lines, `还有 ${rest} 条${verb}`] : lines;
}

/**
 * 本人撤空了队列，原地留的这一行：只接掉到 body 上的焦点（焦点已经在别处就不出现，不抢）。读屏靠焦点念一次，
 * 所以它不是 live 区域。被卸载时焦点还在它身上（队列又有了），记到 `handoff`，由新出现的按钮接住。
 */
function Cleared({ onLeave, handoff }: { onLeave: () => void; handoff: { current: boolean } }) {
  const el = useRef<HTMLSpanElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    const down = () => {
      pressed.current = true;
    };
    const up = () => {
      pressed.current = false;
    };
    // 捕获阶段：按下先于失焦
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
    };
  }, []);
  // 鼠标按下把焦点带走时，等这一下点完再收起：它在回合栏最右边，一收，左边的「停止」「日志」跟着右移，
  // 这一下就点空了。键盘移走焦点照旧马上收起
  const leave = () => {
    if (!pressed.current) return onLeave();
    document.addEventListener("pointerup", () => setTimeout(onLeave, 0), { once: true });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在出现与卸载时各判一次焦点
  useLayoutEffect(() => {
    const node = el.current;
    const at = document.activeElement;
    if (node && (at === null || at === document.body)) node.focus();
    else onLeave();
    return () => {
      // 布局清理跑在节点移除之前，此刻还看得到焦点在不在它身上
      if (node && document.activeElement === node) handoff.current = true;
    };
  }, []);
  return (
    <span ref={el} className="band-queue-cleared" tabIndex={-1} onBlur={leave}>
      队列已清空
    </span>
  );
}

export function Queue({ ctx }: { ctx: LockedProjectCtx }) {
  const turn = useTurn(ctx).data;
  const threads = useCtxData(ctx, () => ctx.threads.list(), [], "*").data;
  const stages = useCtxData(ctx, () => ctx.stages.list(), [], "stage.*").data;
  const members = useMembers(ctx);
  // 没撤成的线程 → 原因：按线程记，连点几行撤回各自的失败都留着，不互相覆盖
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  // 正在撤的线程（没有线程的一项记修改请求 id）：点了撤回整行立即移除，后台逐个撤；没撤成的从这里拿掉，回到行里
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  // 本人这次撤回把队列撤空了：原地留「队列已清空」接住焦点。别人清空队列（事件推来的）不置位
  // XXX: 撤回最后一条后把焦点交给对话输入框更顺手，要先在 ctx 上加「把焦点交给谁」的接口（协议面，升版本）；
  // 输入框在 chat 插件里，跨插件按 DOM 找太脆。先用「队列已清空」，接口缺口记在插件协议的待办里。
  const [lastOut, setLastOut] = useState(false);
  const handoff = useRef(false);
  // 按钮旁「查看」打开面板时，焦点落到第一条没撤成的那一行（修改请求 id）；每行的条目按钮按修改请求记下
  const focusRow = useRef<string | null>(null);
  const entries = useRef(new Map<string, HTMLButtonElement>());
  const rows = (turn?.queue ?? []).flatMap((q) => {
    if (q.threadIds.length === 0) return pending.has(q.changeRequestId) ? [] : [q];
    const threadIds = q.threadIds.filter((t) => !pending.has(t));
    return threadIds.length > 0 ? [{ ...q, threadIds }] : [];
  });
  // 没有线程的那几项：修改请求 id → 那一行写的字（没停成的提示里用）
  const works = new Map(
    (turn?.queue ?? [])
      .filter((q) => q.threadIds.length === 0)
      .map((q) => [q.changeRequestId, workText(stages, q)]),
  );
  // 按钮和面板标题写的是同一个数，数的是意见：一行是一个回合，可能带几条意见（「… 等 2 条」），
  // 数行会让人以为两条意见里只排上了一条。没有线程的一项（Band 自己排的工作）算一条
  const total = rows.reduce((n, q) => n + Math.max(q.threadIds.length, 1), 0);
  // 服务端已经不排的线程不用再藏，免得同一条线程以后再排队时被藏住；也不再提它没撤成
  useEffect(() => {
    const queued = new Set(
      turn?.queue.flatMap((q) => (q.threadIds.length > 0 ? q.threadIds : [q.changeRequestId])),
    );
    setPending((p) => {
      const kept = [...p].filter((t) => queued.has(t));
      return kept.length === p.size ? p : new Set(kept);
    });
    setFailures((f) => {
      const kept = [...f].filter(([t]) => queued.has(t));
      return kept.length === f.size ? f : new Map(kept);
    });
  }, [turn]);
  // 面板贴着按钮弹在正上方（DESIGN.md「弹层贴着触发它的元素」，左右按 popoverLeft）：相对按钮的左偏移
  const [offset, setOffset] = useState<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 条数一变按钮变宽，该贴的那一边可能变，要重算
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const el = sheet.current;
      const b = button.current;
      if (!el || !b) return;
      const at = b.getBoundingClientRect();
      setOffset(popoverLeft(at, el.offsetWidth, document.documentElement.clientWidth) - at.left);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open, total]);
  useEffect(() => {
    if (!open) return;
    // 打开时焦点进面板，读屏先念标题；从「查看」打开的，焦点落到第一条没撤成的行。Esc 收起、焦点回按钮；点外面收起
    const row = focusRow.current && entries.current.get(focusRow.current);
    focusRow.current = null;
    (row || sheet.current)?.focus();
    const onKey = withImeGuard((e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      setOpen(false);
      button.current?.focus();
    });
    const onDown = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const empty = !turn || total === 0;
  useEffect(() => {
    if (empty) {
      setOpen(false);
      return;
    }
    // 队列又有了：标记复位；焦点原本在「队列已清空」上，就交给新出现的按钮，不掉到 body
    setLastOut(false);
    if (handoff.current) {
      handoff.current = false;
      button.current?.focus();
    }
  }, [empty]);
  // 没有排队就没有按钮
  if (empty) {
    return lastOut ? <Cleared handoff={handoff} onLeave={() => setLastOut(false)} /> : null;
  }
  /** 撤回线程走 `withdraw`；没有线程的一项按修改请求停止（`stopTurn`，排队中的撤出队列）。 */
  const withdraw = async (ids: readonly string[], stop = false) => {
    // 再撤一次的线程不再算没撤成
    setFailures((f) => new Map([...f].filter(([t]) => !ids.includes(t))));
    // 这一行立即消失，焦点先放回面板，不丢到页面开头；撤的是最后一行，面板也没了，焦点交给「队列已清空」。
    // 焦点在队列之外（读屏在浏览模式下点的撤回不挪焦点）就一律不动
    const at = document.activeElement;
    if (at === null || at === document.body || wrap.current?.contains(at)) sheet.current?.focus();
    setLastOut(rows.length === 1);
    setPending((p) => new Set([...p, ...ids]));
    // 逐个撤，一条失败不停：没试的线程不能一直藏着
    const failed: [string, string][] = [];
    for (const tid of ids) {
      try {
        await (stop ? ctx.collab.stopTurn(tid) : ctx.collab.withdraw(tid));
      } catch (e) {
        // 断网写全站同一句（band-design/display 的 failedBecause），下一步写这里真有的按钮名（行上的「撤回」，没有线程的一行是
        // 「停止」）；别的原因照服务端原话
        const next = stop ? "再点一次停止" : "再点一次撤回";
        const reason = failedBecause(e, next);
        // 空串 reject（Promise.reject("")、空 message 的 Error）过 failedBecause 仍是 ""：门禁在条数不在文字，
        // 提示行不会静默消失，但「没撤成：」后会空着——原因空时兜底写下一步（错误文字保证非空）
        failed.push([tid, reason === "" ? next : reason]);
      }
    }
    if (failed.length === 0) return;
    // 只把没撤成的放回行里，焦点不动；提示面板开着写在面板里，关着写在按钮旁边
    setPending((p) => new Set([...p].filter((t) => !failed.some(([f]) => f === t))));
    setFailures((f) => new Map([...f, ...failed]));
  };
  const title = `排队 ${total} 条`;
  // 没撤成的提示焦点不一定在它上面，用 alert 念出来；面板开着写在面板里，关着写在按钮旁边，同一时刻只有一处
  const failed = [...failures];
  const lines =
    failed.length > 0 &&
    withdrawError(threads, failed, 2, works).map((line) => (
      <div key={line} className="band-queue-alert-line">
        {line}
      </div>
    ));
  // 读屏念的完整句：不限行数
  const full = withdrawError(threads, failed, Number.POSITIVE_INFINITY, works).join("；");
  const view = () => {
    const first = failed[0]?.[0];
    focusRow.current =
      rows.find((q) => first && (q.threadIds.includes(first) || q.changeRequestId === first))
        ?.changeRequestId ?? null;
    setOpen(true);
  };
  return (
    <span className="band-queue" ref={wrap}>
      <button
        ref={button}
        type="button"
        className="chip s-queued band-queue-button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {title}
      </button>
      {!open && failed.length > 0 && (
        // 按钮旁边只占一行，不把回合栏顶高：一条就写原句（太长单行省略，完整句在 title），
        // 多条写「N 条没撤成 · 查看」；读屏从 alert 念完整句
        <span className="band-queue-alert-inline">
          <span role="alert" className="band-queue-alert-text" title={full}>
            {failed.length === 1 ? (
              full
            ) : (
              <>
                <span className="sr-only">{full}</span>
                <span aria-hidden="true">{failed.length} 条没撤成</span>
              </>
            )}
          </span>
          {failed.length > 1 && (
            <>
              <span aria-hidden="true">·</span>
              <button type="button" className="band-queue-alert-view" onClick={view}>
                查看
              </button>
            </>
          )}
        </span>
      )}
      {open && (
        <div
          ref={sheet}
          id={id}
          className="band-queue-sheet"
          style={offset === null ? undefined : { left: offset }}
          // biome-ignore lint/a11y/useSemanticElements: 非模态的锚定弹层；<dialog open> 带一套默认定位与边框，还得全部重置
          role="dialog"
          aria-labelledby={`${id}-title`}
          tabIndex={-1}
        >
          <div id={`${id}-title`} className="band-queue-title">
            {title}
          </div>
          <ol
            className="qlist band-queue-list"
            aria-label={`${agentLabel(members, ctx.project.agent)} 的队列`}
          >
            {rows.map((q, i) => {
              const ref = (el: HTMLButtonElement | null) => {
                if (el) entries.current.set(q.changeRequestId, el);
                else entries.current.delete(q.changeRequestId);
              };
              if (q.threadIds.length === 0) {
                // Band 自己排的工作：没有意见可打开，只写是哪个阶段的哪种工作；停止就是撤出队列
                const text = workText(stages, q);
                // 没有 submit-change（同服务端 stopTurn 的权限）不放「停止」，和回合栏、状态消息一样藏起来。
                // TODO: 带线程的行按「交的人或 publish」置灰
                // （同撤回线程）；两处口径各从插件里推，没有一处来自宿主。宿主在队列条目上给「你能不能停 / 撤」才是一个来源
                const can = ctx.member.can("submit-change");
                return (
                  <li key={q.changeRequestId} className="qitem">
                    <span className="qn">{i + 1}</span>
                    <span className="qt band-queue-entry band-queue-work">
                      {text} ·{" "}
                      <span className="band-queue-by">
                        {q.by.kind === "agent" && q.by.id === "band"
                          ? "Band"
                          : memberName(members, q.by.id)}{" "}
                        {shortTime(q.at).slice(6)} → {memberName(members, q.agent)}
                      </span>
                    </span>
                    {can && (
                      <button
                        ref={ref}
                        type="button"
                        className="btn ghost sm"
                        title="撤出队列，不跑了"
                        aria-label={`停止${text}`}
                        onClick={() => withdraw([q.changeRequestId], true)}
                      >
                        停止
                      </button>
                    )}
                  </li>
                );
              }
              const mine = q.by.id === ctx.member.id || ctx.member.can("publish");
              return (
                <li key={q.changeRequestId} className="qitem">
                  <span className="qn">{i + 1}</span>
                  <button
                    ref={ref}
                    type="button"
                    className="qt band-queue-entry"
                    onClick={() => q.threadIds[0] && ctx.threads.open(q.threadIds[0])}
                  >
                    {entryText(threads, q.threadIds)} ·{" "}
                    <span className="band-queue-by">
                      {memberName(members, q.by.id)} {shortTime(q.at).slice(6)} →{" "}
                      {memberName(members, q.agent)}
                    </span>
                  </button>
                  {mine ? (
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() => withdraw(q.threadIds)}
                    >
                      撤回
                    </button>
                  ) : (
                    <span />
                  )}
                </li>
              );
            })}
          </ol>
          {lines && (
            <div role="alert">
              <ErrorNote>{lines}</ErrorNote>
            </div>
          )}
        </div>
      )}
    </span>
  );
}
