/** 单选的值得是选项之一：选项外的 default、上次参数里新版已没有的选项，初值不取、提交按没填算。 */
import type { ParamsSchema } from "@kanyun-ai-infra/band-plugin-sdk";
import { expect, it } from "vitest";
import { missingRequiredFields, schemaInitialValues } from "./index";

const schema = {
  type: "object",
  properties: {
    docType: { type: "string", title: "文档类型", enum: ["report", "notice"], default: "memo" },
    title: { type: "string", title: "标题", default: "周报" },
  },
  required: ["docType"],
} as ParamsSchema;

it("选项外的 default 不进初值；不是单选的 default 照旧", () => {
  expect(schemaInitialValues(schema)).toEqual({ title: "周报" });
});

it("上次参数里的值不在新版选项里：落回 default，default 也无效就空着", () => {
  const fixed = {
    ...schema,
    properties: {
      ...schema.properties,
      docType: { ...schema.properties.docType, default: "report" },
    },
  } as ParamsSchema;
  expect(schemaInitialValues(fixed, { docType: "gone" }).docType).toBe("report");
  expect(schemaInitialValues(schema, { docType: "gone" }).docType).toBeUndefined();
  expect(schemaInitialValues(schema, { docType: "notice" }).docType).toBe("notice");
});

it("必填单选的值不在选项里：按没填算", () => {
  expect(missingRequiredFields(schema, { docType: "memo" })).toEqual(["docType"]);
  expect(missingRequiredFields(schema, { docType: "notice" })).toEqual([]);
});
