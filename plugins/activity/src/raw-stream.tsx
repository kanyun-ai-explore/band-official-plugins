/**
 * 原始流水：项目动态一条一行，新的在前；首屏取 30 条，还有更早的就给「更早」。
 * 项目页「动态」的「看原始记录」展开的就是它。
 */
import { useCtxData, useVersionReferences } from "@kanyun-ai-infra/band-plugin-react";
import type { ProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk";
import { ErrorNote, shortTime } from "band-design";
import { useState } from "react";
import { RawRow } from "./raw-row";

/** 首屏与每点一次「更早」多取的条数。 */
export const PAGE = 30;

export function RawStream({ ctx, className }: { ctx: ProjectCtx; className?: string }) {
  // 「更早」：每点一次多取一页；取回的条数不满上限就是到头了
  const [limit, setLimit] = useState(PAGE);
  // 加大 limit 时留着上一份（keepPrevious）：点「更早」时列表不闪空
  const { data, error, reload } = useCtxData(
    ctx,
    () => ctx.activity.list({ limit }),
    [limit],
    "*",
    { keepPrevious: true },
  );
  const versions = useVersionReferences(ctx);
  if (error) return <ErrorNote retry={reload}>{error}</ErrorNote>;
  const list = data ?? [];
  const more = data !== undefined && list.length >= limit;
  return (
    <div className={className ?? "band-activity-rawstream"}>
      {data && list.length === 0 && (
        <span className="band-activity-empty">
          还没有动态。提意见、交付新版本、批准都会记在这里。
        </span>
      )}
      {list.map((a) => (
        <div key={a.id} className="band-activity-item">
          <time className="band-activity-time" dateTime={a.at}>
            {shortTime(a.at)}
          </time>
          <RawRow ctx={ctx} item={a} versions={versions.data} />
        </div>
      ))}
      {more && (
        <button
          type="button"
          className="btn ghost sm band-activity-more"
          onClick={() => setLimit((n) => n + PAGE)}
        >
          更早
        </button>
      )}
    </div>
  );
}
