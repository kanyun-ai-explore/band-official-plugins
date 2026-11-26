// @vitest-environment jsdom
/**
 * 产物列表不写「未接入」提示（note 2026-11-01-no-connector-hint-on-artifact-rows）：external 产物的导入走
 * 个人连接，不看部署连接器目录，产物行即使带 `sourceMissing` 也不写「这个部署没有接入 X」。
 */

import type { ArtifactView, ProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk";
import { fakeProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk/testing";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { Artifacts } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
});

const list: ArtifactView[] = [
  { id: "brief", name: "需求", artifactType: "brief", storage: "store" },
  {
    id: "doc",
    name: "定稿",
    artifactType: "doc",
    storage: "external",
    source: "docz",
    sourceMissing: { id: "docz", label: "docz" },
  },
];

function ctxWith(artifacts: ArtifactView[]): ProjectCtx {
  return fakeProjectCtx({
    project: { id: "p1", slug: "p1", agent: "rondo" },
    events: { subscribe: () => () => {} },
    artifacts: { list: async () => artifacts },
    selection: { get: () => null, subscribe: () => () => {}, set: () => {} },
    version: { current: () => null, subscribe: () => () => {} },
    slots: { entries: () => [], subscribe: () => () => {} },
  });
}

async function mount(ctx: ProjectCtx): Promise<HTMLElement> {
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  root = createRoot(el);
  await act(async () => {
    root?.render(<Artifacts ctx={ctx} />);
  });
  return el;
}

describe("产物列表：部署没接入的来源连接器", () => {
  it("宿主给了 sourceMissing 也不写提示：导入走个人连接，与部署目录无关", async () => {
    const el = await mount(ctxWith(list));
    const rows = [...el.querySelectorAll(".band-artifacts-row")];
    expect(rows).toHaveLength(2);
    expect(el.textContent).not.toContain("没有接入");
    expect(el.textContent).not.toContain("还没接入");
  });
  it("来源接入了（或宿主没给 sourceMissing）不写提示", async () => {
    const el = await mount(
      ctxWith([
        { id: "doc", name: "定稿", artifactType: "doc", storage: "external", source: "docz" },
      ]),
    );
    expect(el.querySelector(".band-artifacts-note")).toBeNull();
  });
});
