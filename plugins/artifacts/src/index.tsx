/**
 * 官方插件 artifacts：产物列表。点一个产物写进共享选中（kind: "artifact"），
 * 查看器、意见栏跟着换。
 *
 * 扩展插槽（spec §10.2）：
 * - `item.badges`：产物名右边的角标（「3 处风险」「已上线」），每行可以不同。
 * - `item.columns`：版本名左边多出的列（教具的「发布环境」），一条贡献一列，各行对齐（行用 subgrid 共用列宽）。
 * 两个都可写 `artifact-type` 只挂在这类产物上；列在别类产物那行留空格，列照样对齐。
 * 整行可点（按钮的点击区铺满整行），角标与列浮在上面，里面可以有自己的按钮；列的内容念给读屏（进 aria-describedby）。
 */
import {
  Mount,
  entriesFor,
  reactMount,
  useCtxData,
  useSelectedArtifact,
  useSlotEntries,
} from "@kanyun-ai-infra/band-plugin-react";
import {
  type ArtifactBadgeOwner,
  type ArtifactColumnOwner,
  type ProjectCtx,
  type SurfaceProps,
  definePlugin,
} from "@kanyun-ai-infra/band-plugin-sdk";
import { ErrorNote, PaneHeader } from "band-design";
import "./artifacts.css";
import { type CSSProperties, useId } from "react";

export const BADGES_SLOT = "@kanyun-ai-infra/band-artifacts/item.badges";
export const COLUMNS_SLOT = "@kanyun-ai-infra/band-artifacts/item.columns";

// owner 类型的定义在协议包，这里 re-export，旧引用路径照旧可用。
export type { ArtifactBadgeOwner, ArtifactColumnOwner };

declare module "@kanyun-ai-infra/band-plugin-sdk" {
  interface SlotMap {
    "@kanyun-ai-infra/band-artifacts/item.badges": {
      kind: "list";
      scope: "project";
      owner: ArtifactBadgeOwner;
    };
    "@kanyun-ai-infra/band-artifacts/item.columns": {
      kind: "list";
      scope: "project";
      owner: ArtifactColumnOwner;
    };
  }
}

export default definePlugin({
  surfaces: { artifacts: reactMount<ProjectCtx, SurfaceProps>((ctx) => <Artifacts ctx={ctx} />) },
});

export function Artifacts({ ctx }: { ctx: ProjectCtx }) {
  const { data, error, reload } = useCtxData(ctx, () => ctx.artifacts.list(), [], "version.*");
  const selected = useSelectedArtifact(ctx);
  const badges = useSlotEntries(ctx, BADGES_SLOT);
  const columns = useSlotEntries(ctx, COLUMNS_SLOT);
  // 版本名在按钮外面（角标夹在中间），用 aria-describedby 念给读屏；同一页可能有两份产物面板，id 带前缀，
  // 后缀用序号（产物 id 可能含空格，而 aria-describedby 按空格分隔）
  const uid = useId();
  if (error) return <ErrorNote retry={reload}>{error}</ErrorNote>;
  const list = data ?? [];
  const current = selected ?? list[0]?.id ?? null;
  return (
    <section aria-label="产物">
      <PaneHeader title="产物" />
      <div
        className="band-artifacts"
        data-band-guide-keep=""
        data-cols={columns.length > 0 ? "" : undefined}
        style={
          columns.length > 0
            ? ({ "--band-artifacts-cols": columns.length } as CSSProperties)
            : undefined
        }
      >
        {list.map((a, i) => {
          const mine = entriesFor(badges, "artifact-type", a.artifactType);
          const owner: ArtifactColumnOwner = {
            projectId: ctx.project.id,
            artifactId: a.id,
            artifactType: a.artifactType,
          };
          const label = `${uid}-${i}`;
          // 列的格子在版本名前面念：读屏听到「说明书，预发 v2」
          const describedBy = [...columns.map((_, c) => `${label}-c${c}`), label].join(" ");
          return (
            <div
              key={a.id}
              className="band-artifacts-row"
              data-current={current === a.id ? "" : undefined}
            >
              <span className="band-artifacts-main">
                <button
                  type="button"
                  className="band-artifacts-item"
                  // 新用户指引第 4 步：查看器没有标注入口时贴产物行
                  data-band-guide="artifact"
                  aria-current={current === a.id}
                  aria-describedby={describedBy}
                  onClick={() => ctx.selection.set({ kind: "artifact", artifactId: a.id })}
                >
                  {a.name}
                </button>
                {mine.length > 0 && (
                  <span className="band-artifacts-badges">
                    {mine.map((e) => (
                      <Mount
                        key={e.key}
                        className="band-artifacts-badge"
                        data-band-slot={BADGES_SLOT}
                        data-band-item={e.key}
                        mount={(el) => ctx.slots.mount(el, BADGES_SLOT, { key: e.key, owner })}
                        deps={[ctx, e.key, a.id, a.artifactType]}
                      />
                    ))}
                  </span>
                )}
              </span>
              {columns.map((e, c) => (
                // 写了 artifact-type 的列在别类产物那行也留一格（空的），列才对得齐；id 在外层（Mount 不收 id）
                <div key={e.key} id={`${label}-c${c}`} className="band-artifacts-col">
                  {entriesFor([e], "artifact-type", a.artifactType).length > 0 && (
                    <Mount
                      className="band-artifacts-cell"
                      data-band-slot={COLUMNS_SLOT}
                      data-band-item={e.key}
                      mount={(el) => ctx.slots.mount(el, COLUMNS_SLOT, { key: e.key, owner })}
                      deps={[ctx, e.key, a.id, a.artifactType]}
                    />
                  )}
                </div>
              ))}
              <span id={label} className="band-artifacts-label">
                {a.latest?.label ?? "—"}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
