// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type LockedProjectCtx,
  ManifestSchema,
  type Version,
} from "@kanyun-ai-infra/band-plugin-sdk";
import {
  TESTBED_LOCKED,
  TESTBED_PROJECT,
  type Testbed,
  createTestbed,
} from "@kanyun-ai-infra/band-plugin-testbed";
import type { FixtureData } from "@kanyun-ai-infra/band-plugin-testbed/fixture";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import plugin from "../index";
import { LINK_CARD_MIME, formatSize, timecodeLabel } from "../link";

const manifest = ManifestSchema.parse(
  parse(readFileSync(join(dirname(import.meta.dirname), "plugin.yaml"), "utf8")),
);
const packageJson = JSON.parse(
  readFileSync(join(dirname(import.meta.dirname), "package.json"), "utf8"),
);

const version = (id: string, paths: string[]): Version => ({
  id,
  artifactId: "film",
  hash: id.padStart(64, "0"),
  entries: paths.map((path) => ({
    path,
    mime: LINK_CARD_MIME,
    sha256: "0".repeat(64),
    size: 1,
    storage: "store" as const,
    ref: id,
  })),
  provenance: [{ inputs: [], at: "2026-11-02T10:00:00.000Z" }],
  author: { kind: "agent", id: "rondo" },
  createdAt: "2026-11-02T10:00:00.000Z",
});

const v1 = version("v1", ["ep3.bandlink", "bad.bandlink", "still.bandlink"]);
const data: FixtureData = {
  projectId: "p",
  runId: "r",
  versions: [v1],
  files: {
    v1: {
      "ep3.bandlink": JSON.stringify({
        url: "https://pan.example.com/s/ep3.mp4",
        title: "第 3 集成片（团队网盘）",
        mime: "video/mp4",
        size: 734003200,
        checkedAt: "2026-11-02T18:00:00+08:00",
        note: "按导演要求只放链接",
      }),
      "bad.bandlink": JSON.stringify({ url: "http://pan.example.com/s/ep3.mp4" }),
      "still.bandlink": JSON.stringify({
        url: "https://pan.example.com/s/still.png",
        mime: "image/png",
      }),
    },
  },
  threads: [],
};

let bed: Testbed | undefined;
afterEach(() => {
  bed?.dispose();
  bed = undefined;
  vi.restoreAllMocks();
});

async function setup(permissions = ["comment"]) {
  const b = await createTestbed({
    plugins: [{ packageJson, manifest, module: plugin }],
    data,
    member: { permissions },
    version: v1,
  });
  expect(b.diagnostics.filter((d) => d.level === "error")).toEqual([]);
  const root = b.mount("@kanyun-ai-infra/band-project/viewers", {
    key: "external",
    owner: {
      projectId: TESTBED_PROJECT,
      artifactId: "film",
      artifactType: "film",
      versionId: "v1",
    },
    version: v1,
  });
  bed = b;
  return { root, settle: b.settle, b };
}

const buttonOf = (root: HTMLElement, text: RegExp) =>
  [...root.querySelectorAll("button")].find((b) => text.test(b.textContent ?? ""));

describe("链接卡查看", () => {
  it("显示卡片、内嵌视频、打开链接；时间点意见的锚点标「外部内容可能已变」", async () => {
    const { root, settle, b } = await setup();
    await settle();
    const card = root.querySelector("section");
    const text = card?.textContent ?? "";
    expect(text).toContain("第 3 集成片（团队网盘）");
    expect(text).toContain("pan.example.com");
    expect(text).toContain("700 MB");
    expect(text).toContain("检查于 2026-11-02 18:00");
    expect(text).toContain("按导演要求只放链接");
    expect(text).toContain("外部内容可能已变");
    const video = card?.querySelector("video");
    expect(video?.getAttribute("src")).toBe("https://pan.example.com/s/ep3.mp4");
    const open = [...(card?.querySelectorAll("a") ?? [])].find((a) => a.textContent === "打开链接");
    expect(open?.getAttribute("href")).toBe("https://pan.example.com/s/ep3.mp4");
    expect(open?.rel).toBe("noopener noreferrer");
    expect(open?.target).toBe("_blank");

    // 时间点意见：锚点是内置 timecode，标签带提醒；查看器登记了宿主，评论插件能定位
    if (video) Object.defineProperty(video, "currentTime", { value: 72, writable: true });
    const comment = buttonOf(root, /评论/);
    expect(comment?.disabled).toBe(false);
    comment?.click();
    const req = b.requests.find((x) => x.type === "thread.openAt");
    const anchor = req?.type === "thread.openAt" ? req.anchor : undefined;
    expect(anchor).toMatchObject({
      kind: "timecode",
      payload: {
        path: "ep3.bandlink",
        seconds: 72,
        label: "ep3.bandlink 1:12（外部内容可能已变）",
      },
    });
    const host = (b.ctx(TESTBED_LOCKED) as LockedProjectCtx).collab.anchors
      .hosts()
      .find((h) => h.plugin === packageJson.name);
    expect(host?.kinds).toEqual(["timecode"]);
    if (anchor) expect(host?.locate(anchor).at).toBe("rects");

    // 对方不让内嵌：退成只给链接，时间点意见按钮跟着收起
    video?.dispatchEvent(new Event("error"));
    expect(root.querySelector("video")).toBeNull();
    const shown = [...root.querySelectorAll("p")].find(
      (p) => p.textContent === "对方不允许在这里播放或显示，请打开链接看",
    );
    expect(shown?.hidden).toBe(false);
    expect(buttonOf(root, /评论/)?.hidden).toBe(true);
    // 已有的时间点意见画不出来：交给评论插件列成找不到原位置，不一直等
    if (anchor) expect(host?.locate(anchor).at).toBe("none");
  });

  it("卡片不合格（http）：只报原因，不给链接", async () => {
    const { root, settle } = await setup();
    await settle();
    buttonOf(root, /^bad\.bandlink$/)?.click();
    await settle();
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      "bad.bandlink 这张链接卡不能用：链接只收 https",
    );
    expect(root.querySelector("a")).toBeNull();
    expect(root.querySelector("video")).toBeNull();
  });

  it("换卡之后上一张图片的 error 迟到：不动这一张的播放器和按钮", async () => {
    const { root, settle } = await setup();
    await settle();
    buttonOf(root, /^still\.bandlink$/)?.click();
    await settle();
    const img = root.querySelector("img");
    expect(img?.getAttribute("src")).toBe("https://pan.example.com/s/still.png");
    buttonOf(root, /^ep3\.bandlink$/)?.click();
    await settle();
    img?.dispatchEvent(new Event("error"));
    expect(root.querySelector("video")).not.toBeNull();
    expect(buttonOf(root, /评论/)?.hidden).toBe(false);
    const fallback = [...root.querySelectorAll("p")].find((p) =>
      p.textContent?.includes("对方不允许"),
    );
    expect(fallback?.hidden).toBe(true);
  });

  it("没有提意见权限：时间点意见按钮不可用", async () => {
    const { root, settle } = await setup([]);
    await settle();
    expect(buttonOf(root, /评论/)?.disabled).toBe(true);
  });

  it("大小与标签格式", () => {
    expect(formatSize(512)).toBe("512 B");
    expect(formatSize(1536)).toBe("1.5 KB");
    expect(timecodeLabel("a/ep3.bandlink", 3725)).toBe("ep3.bandlink 1:02:05（外部内容可能已变）");
  });
});
