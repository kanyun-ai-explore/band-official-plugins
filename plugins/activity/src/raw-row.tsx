/** 动态的一行：意见行点了打开那条意见，交付行点了在详情弹窗里看那一版，其余不能点。项目动态与产物右栏的原始记录共用。 */
import {
  VersionReference,
  type VersionReferences,
  versionReferenceLabel,
} from "@kanyun-ai-infra/band-plugin-react";
import type { ActivityItem, ProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk";

export function RawRow({
  ctx,
  item: a,
  versions,
}: { ctx: ProjectCtx; item: ActivityItem; versions: VersionReferences | undefined }) {
  const open = action(ctx, a);
  // 服务端通常已给人话；历史动态带原始版本 id 时按同一份索引替换。
  const label = a.versionId
    ? a.text.replaceAll(a.versionId, versionReferenceLabel(versions, a.versionId))
    : a.text;
  return open ? (
    <button type="button" className="band-activity-link" onClick={open}>
      <VersionReference label={label} />
    </button>
  ) : (
    <span>{label}</span>
  );
}

/** 这一行点了做什么：意见行打开那条意见；交付行开详情弹窗看那一版；其余不能点。 */
function action(ctx: ProjectCtx, a: ActivityItem): (() => void) | null {
  const { threadId, artifactId, versionId } = a;
  if (threadId)
    return () => {
      if (artifactId) ctx.selection.set({ kind: "artifact", artifactId });
      ctx.threads.open(threadId);
    };
  if (artifactId && versionId)
    return () => {
      const dialog = ctx.services.find("@kanyun-ai-infra/band-project/artifact-dialog");
      // 部署方案里没有弹窗服务（老版本的 band-project）时退回换主区的选中
      if (dialog) dialog.open({ artifactId, versionId });
      else ctx.selection.set({ kind: "artifact", artifactId });
    };
  return null;
}
