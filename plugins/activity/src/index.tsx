/**
 * 官方插件 activity：动态，新的在前。产物弹窗右栏与项目页用同一个时间线组件（./timeline.tsx），
 * 只差范围：放在一份产物的右栏里（`PanelTab.artifactId`）时看这一份，其余地方看整个项目。
 * 放在标签页里时（`PanelOwner.tab`）不画自己的标题。
 */
import { reactMount } from "@kanyun-ai-infra/band-plugin-react";
import {
  type PanelOwner,
  type ProjectCtx,
  type SurfaceProps,
  definePlugin,
} from "@kanyun-ai-infra/band-plugin-sdk";
import { PaneHeader } from "band-design";
import "./activity.css";
import { Timeline } from "./timeline";

export default definePlugin({
  surfaces: {
    activity: reactMount<ProjectCtx, SurfaceProps<PanelOwner>>((ctx, props) => {
      const tab = props.owner?.tab;
      // 在产物右栏里（产物弹窗）只看这一份；标签页外的面板自己画标题
      return tab?.artifactId ? (
        <Timeline ctx={ctx} scope={{ artifactId: tab.artifactId }} compare={tab.compare} />
      ) : (
        <section className="band-activity-pane" aria-label="动态">
          {!tab && <PaneHeader title="动态" />}
          <Timeline ctx={ctx} scope="project" />
        </section>
      );
    }),
  },
});
