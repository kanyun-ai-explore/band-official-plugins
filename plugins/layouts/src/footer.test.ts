import type { PlacedItem } from "@kanyun-ai-infra/band-plugin-sdk";
import { describe, expect, it } from "vitest";
import { splitFooter } from ".";

const CHAT = "@kanyun-ai-infra/band-chat/chat";
const panel = (key: string): PlacedItem => ({ kind: "panel", ref: key, key, title: key });
const composer = (follows?: string): PlacedItem => ({
  kind: "locked",
  ref: "comment/chat-composer",
  slot: "collab.composer",
  ...(follows ? { follows } : {}),
});

describe("区域末尾的发送框贴底", () => {
  it("跟着本区对话流的发送框贴底，前面的面板留给标签页", () => {
    const { body, footer } = splitFooter([panel(CHAT), panel("threads"), composer(CHAT)]);
    expect(body.map((x) => x.ref)).toEqual([CHAT, "threads"]);
    expect(footer).toHaveLength(1);
  });

  it("对话流在别的区域：发送框不贴底；没装对话流时单独的发送框照样贴底", () => {
    expect(splitFooter([panel("threads"), composer(CHAT)]).footer).toEqual([]);
    expect(splitFooter([panel("threads"), composer()]).footer).toHaveLength(1);
  });

  it("夹在中间的锁定条目（批准面板）不贴底", () => {
    const approval: PlacedItem = { kind: "locked", ref: "approval", slot: "collab.approval" };
    const { body, footer } = splitFooter([panel(CHAT), approval, panel("threads"), composer(CHAT)]);
    expect(body).toHaveLength(3);
    expect(footer).toHaveLength(1);
    expect(splitFooter([panel("threads"), approval]).footer).toEqual([]);
  });
});
