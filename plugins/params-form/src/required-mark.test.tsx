// @vitest-environment jsdom
/** 「必填」标：有默认值的必填项（单选预先选好）不会空着交出去，不标；没有默认值的照标。 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ParamFields } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("有默认值的必填单选不标「必填」，没有默认值的必填文字项照标", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <ParamFields
        schema={{
          type: "object",
          properties: {
            docType: {
              type: "string",
              title: "文档类型",
              enum: ["report", "notice"],
              default: "report",
            },
            title: { type: "string", title: "文档标题" },
          },
          required: ["docType", "title"],
        }}
        values={{ docType: "report" }}
        acked={new Set()}
        onChange={vi.fn()}
        onAck={vi.fn()}
      />,
    ),
  );
  const labels = [...host.querySelectorAll(".band-params-form-label")].map((l) => l.textContent);
  expect(labels).toEqual(["文档类型", "文档标题必填"]);
  await act(async () => root.unmount());
  host.remove();
});

it("单选的默认值不在选项里（工坊写错了）：一个也选不中，照标「必填」", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <ParamFields
        schema={{
          type: "object",
          properties: {
            docType: {
              type: "string",
              title: "文档类型",
              enum: ["report", "notice"],
              default: "memo",
            },
          },
          required: ["docType"],
        }}
        values={{}}
        acked={new Set()}
        onChange={vi.fn()}
        onAck={vi.fn()}
      />,
    ),
  );
  const labels = [...host.querySelectorAll(".band-params-form-label")].map((l) => l.textContent);
  expect(labels).toEqual(["文档类型必填"]);
  await act(async () => root.unmount());
  host.remove();
});
