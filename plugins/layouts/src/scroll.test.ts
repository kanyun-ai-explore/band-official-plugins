import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 栏里的条目按内容高（`flex: none`），本身没东西可滚；条目上再写 `overscroll-behavior: contain`，
 * 新版 Chrome 会把滚轮、触摸的滚动链截在条目上，传不到能滚的左右栏：手机「流程」栏、矮窗口的左栏滚不动，
 * 最后几个产物压在回合栏下面点不到。滚动链只在栏（region）这一层截住，不往外层页面漏。
 * 打包的 Chromium 141 复现不了（Chrome 157 复现），所以这里钉样式规则本身。
 */
const css = readFileSync(new URL("./layouts.css", import.meta.url), "utf8");
const block = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf("}", at));
};

describe("栏与条目的滚动链", () => {
  it("条目不截滚动链：没写 overscroll-behavior: contain", () => {
    expect(block(".band-layouts-item")).not.toMatch(/overscroll-behavior\s*:\s*contain/);
  });

  it("左右栏照旧截住，滚到头不带着外层页面滚", () => {
    expect(css).toMatch(
      /\.band-layouts-left,\s*\.band-layouts-right\s*\{[^}]*overscroll-behavior:\s*contain/,
    );
  });
});
