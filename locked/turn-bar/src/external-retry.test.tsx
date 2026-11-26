import {
  FIRST_DELIVERY_LABEL,
  FIRST_DELIVERY_PICK,
  FIRST_DELIVERY_REMOVE,
  FIRST_DELIVERY_REPLACED,
  FIRST_DELIVERY_SUBMIT,
  firstDeliveryFilesText,
  firstDeliveryNotStoreNote,
} from "@kanyun-ai-infra/band-plugin-react/first-delivery";
// @vitest-environment jsdom
import type { LockedProjectCtx } from "@kanyun-ai-infra/band-plugin-sdk";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TurnBar } from "./index";

afterEach(cleanup);
function fixture(can = true) {
  const rerun = vi.fn(async () => {});
  const ctx = {
    events: { subscribe: () => () => {} },
    turns: { state: async () => ({ current: null, last: null, queue: [] }) },
    members: { list: async () => [] },
    selection: { get: () => null, subscribe: () => () => {} },
    version: { current: () => null, subscribe: () => () => {} },
    artifacts: { list: async () => [] },
    member: { can: () => can },
    stages: {
      list: async () => [
        { stage: "publish", name: "发布", kind: "external", status: "failed", retryExternal: true },
        { stage: "done", name: "已完成", kind: "external", status: "approved" },
      ],
      rerun,
    },
  } as unknown as LockedProjectCtx;
  return { ctx, rerun };
}

it("没有 agent 回合也显示外部失败阶段，点击走同输入重试", async () => {
  const { ctx, rerun } = fixture();
  render(<TurnBar ctx={ctx} />);
  const button = await screen.findByRole("button", { name: "重试" });
  expect(screen.getByText("发布失败")).toBeTruthy();
  expect(screen.queryByText("已完成失败")).toBeNull();
  fireEvent.click(button);
  await waitFor(() => expect(rerun).toHaveBeenCalledWith("publish"));
});

it("没有 submit-change 权限不能点；失败原因留在栏里", async () => {
  const { ctx, rerun } = fixture(false);
  render(<TurnBar ctx={ctx} />);
  const button = await screen.findByRole("button", { name: "重试" });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button);
  expect(rerun).not.toHaveBeenCalled();
});

it("失败了但不能重试：栏里写宿主给的下一步，没有「重试」", async () => {
  const next = "宿主给的下一步C";
  const ctx = {
    events: { subscribe: () => () => {} },
    turns: { state: async () => ({ current: null, last: null, queue: [] }) },
    members: { list: async () => [] },
    selection: { get: () => null, subscribe: () => () => {} },
    version: { current: () => null, subscribe: () => () => {} },
    artifacts: { list: async () => [] },
    member: { can: () => true },
    stages: {
      list: async () => [
        {
          stage: "publish",
          name: "发布",
          kind: "external",
          status: "failed",
          failure: { repairable: true, next },
        },
      ],
      rerun: vi.fn(),
    },
  } as unknown as LockedProjectCtx;
  render(<TurnBar ctx={ctx} />);
  expect(await screen.findByText(next)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
});

function withFirstDelivery(can: boolean, fd: unknown, retryExternal = false) {
  const repair = vi.fn(async () => {});
  const ctx = {
    events: { subscribe: () => () => {} },
    turns: { state: async () => ({ current: null, last: null, queue: [] }) },
    members: { list: async () => [] },
    selection: { get: () => null, subscribe: () => () => {} },
    version: { current: () => null, subscribe: () => () => {} },
    artifacts: { list: async () => [] },
    member: { can: () => can },
    stages: {
      list: async () => [
        {
          stage: "build",
          name: "构建",
          kind: "external",
          status: "failed",
          retryExternal,
          failure: { repairable: true, next: "下一步", firstDelivery: fd },
        },
      ],
      rerun: vi.fn(),
      repair,
    },
  } as unknown as LockedProjectCtx;
  return { ctx, repair };
}

it("从没产出的失败阶段：有权限画「手动交第一版」，选齐文件才能提交，按类型分组提交", async () => {
  const { ctx, repair } = withFirstDelivery(
    true,
    {
      state: "open",
      expected: [
        { type: "out", label: "产出" },
        { type: "log", label: "日志" },
      ],
    },
    true,
  );
  render(<TurnBar ctx={ctx} />);
  fireEvent.click(await screen.findByRole("button", { name: FIRST_DELIVERY_LABEL }));
  expect(await screen.findByRole("button", { name: "重试" })).toBeTruthy();
  expect(screen.getByText("还缺：产出、日志")).toBeTruthy();
  const submit = (await screen.findByRole("button", {
    name: FIRST_DELIVERY_SUBMIT,
  })) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  const pick = (label: string, name: string) =>
    fireEvent.change(screen.getByLabelText(label), {
      target: { files: [new File(["x"], name)] },
    });
  pick("产出", "o.txt");
  expect(screen.getByText("还缺：日志")).toBeTruthy();
  pick("日志", "l.txt");
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  await waitFor(() => expect(repair).toHaveBeenCalledTimes(1));
  const [stage, artifacts] = repair.mock.calls[0] as unknown as [string, { type: string }[]];
  expect(stage).toBe("build");
  expect(artifacts.map((a) => a.type)).toEqual(["out", "log"]);
});

it("没有 submit-change：不画「手动交第一版」", async () => {
  const { ctx } = withFirstDelivery(false, { state: "open", expected: [] });
  render(<TurnBar ctx={ctx} />);
  expect(await screen.findByText("下一步")).toBeTruthy();
  expect(screen.queryByRole("button", { name: FIRST_DELIVERY_LABEL })).toBeNull();
});

it("上游不满足：置灰，title 写原因", async () => {
  const { ctx } = withFirstDelivery(true, {
    state: "blocked",
    blocked: "上游还没批准",
    expected: [],
  });
  render(<TurnBar ctx={ctx} />);
  const button = (await screen.findByRole("button", {
    name: FIRST_DELIVERY_LABEL,
  })) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(button.title).toBe("上游还没批准");
});

it("非 store：不画入口，只写说明，仍留「重试」", async () => {
  const { ctx } = withFirstDelivery(
    true,
    { state: "not_store", nonStoreType: "代码", expected: [] },
    true,
  );
  render(<TurnBar ctx={ctx} />);
  expect(await screen.findByText(firstDeliveryNotStoreNote("代码"))).toBeTruthy();
  expect(screen.queryByRole("button", { name: FIRST_DELIVERY_LABEL })).toBeNull();
  expect(await screen.findByRole("button", { name: "重试" })).toBeTruthy();
});

it("选文件：隐藏原生文件框，按钮写「选择文件」，显示文件名和大小，可移除；多个折成「N 个文件」可逐个移除", async () => {
  const { ctx } = withFirstDelivery(true, {
    state: "open",
    expected: [{ type: "out", label: "产出" }],
  });
  const { container } = render(<TurnBar ctx={ctx} />);
  fireEvent.click(await screen.findByRole("button", { name: FIRST_DELIVERY_LABEL }));
  expect(screen.getAllByRole("button", { name: FIRST_DELIVERY_PICK })).toHaveLength(1);
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  expect(input.hidden).toBe(true);
  const pick = (...files: File[]) => fireEvent.change(input, { target: { files } });
  pick(new File(["x".repeat(2048)], "a.txt"));
  expect(screen.getByText("a.txt")).toBeTruthy();
  expect(screen.getByText("2.0 KB")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: `${FIRST_DELIVERY_REMOVE} a.txt` }));
  expect(screen.queryByText("a.txt")).toBeNull();
  expect(screen.getByText("还缺：产出")).toBeTruthy();
  pick(new File(["1"], "a.txt"), new File(["22"], "b.txt"));
  expect(screen.queryByText("b.txt")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: firstDeliveryFilesText(2) }));
  fireEvent.click(screen.getByRole("button", { name: `${FIRST_DELIVERY_REMOVE} a.txt` }));
  expect(screen.getByText("b.txt")).toBeTruthy();
  expect(screen.queryByText("还缺：产出")).toBeNull();
});

it("同一格再选同名文件：替换旧的，那一行标「已替换」；同名同大小也不丢新文件", async () => {
  const { ctx, repair } = withFirstDelivery(true, {
    state: "open",
    expected: [{ type: "out", label: "产出" }],
  });
  const { container } = render(<TurnBar ctx={ctx} />);
  fireEvent.click(await screen.findByRole("button", { name: FIRST_DELIVERY_LABEL }));
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  const pick = (...files: File[]) => fireEvent.change(input, { target: { files } });
  const older = new File(["aaaa"], "report.txt", { lastModified: 1 });
  const newer = new File(["bbbb"], "report.txt", { lastModified: 2 });
  pick(older);
  expect(screen.queryByText(FIRST_DELIVERY_REPLACED)).toBeNull();
  pick(newer);
  expect(screen.getAllByText("report.txt")).toHaveLength(1);
  expect(screen.getByText(FIRST_DELIVERY_REPLACED)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: FIRST_DELIVERY_SUBMIT }));
  await waitFor(() => expect(repair).toHaveBeenCalledTimes(1));
  const [, artifacts] = repair.mock.calls[0] as unknown as [string, { files: { data: File }[] }[]];
  expect(artifacts[0]?.files).toHaveLength(1);
  expect(artifacts[0]?.files[0]?.data).toBe(newer);
});
