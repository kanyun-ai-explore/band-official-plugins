/**
 * 预先构建的插件与界面包的样式跟着模块走（spec §3.6）：tsup 构建完成后，把每个入口的 `dist/<入口>.css`
 * 内联进对应的 `dist/<入口>.js`，模块求值时插一个 `<style data-band-style="…">`，宿主不用另引样式表，
 * 换宿主样式也在。
 *
 * - 插在 `<head>` 最前面：宿主自己的样式表在后，同等优先级时宿主可以覆盖。
 * - 同名的 `<style>` 已经在（热更新、同一模块求值两次）时只换内容，不重复插。
 * - 没有 `document` 或 `<head>`（Node 里 import 构建产物跑测试）时什么也不做。
 * - 包名从当前目录的 `package.json` 读。样式按入口分：`index` 的标记就是包名（宿主与已有测试按它找），
 *   其余入口是 `<包名>/<入口>`。多入口共用的 CSS chunk（`dist` 里除这些之外还有 `.css`）不支持，报错。
 *
 * 不用 tsup 自带的 `injectStyle`：它和 CSS Modules（`local-css` 加载器）一起用时拿不到类名映射。
 */
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MARK = "/* band:inject-css */";

export function injectCss(distDir = "dist", entries: readonly string[] = ["index"]): void {
  const { name } = JSON.parse(readFileSync("package.json", "utf8")) as { name: string };
  for (const entry of entries) {
    const cssPath = join(distDir, `${entry}.css`);
    if (!existsSync(cssPath)) continue;
    const jsPath = join(distDir, `${entry}.js`);
    if (!existsSync(jsPath))
      throw new Error(`${name}：有 dist/${entry}.css 却没有 dist/${entry}.js`);
    const css = readFileSync(cssPath, "utf8").replace(/\/\*# sourceMappingURL=.*\*\/\s*$/, "");
    // index 的样式标记沿用包名：宿主与测试按包名找这一份
    const id = JSON.stringify(entry === "index" ? name : `${name}/${entry}`);
    const snippet = [
      `${MARK} /* ${entry === "index" ? name : `${name}/${entry}`} 的样式（scripts/tsup-inject-css.ts） */`,
      'if (typeof document !== "undefined" && document.head) {',
      `  const css = ${JSON.stringify(css)};`,
      `  let el = document.head.querySelector(${JSON.stringify(`style[data-band-style=${id}]`)});`,
      "  if (!el) {",
      '    el = document.createElement("style");',
      `    el.setAttribute("data-band-style", ${id});`,
      "    document.head.prepend(el);",
      "  }",
      "  el.textContent = css;",
      "}",
      `${MARK}`,
      "",
    ].join("\n");
    let js = readFileSync(jsPath, "utf8");
    // 已经注入过（同一份产物再跑一次）：换掉旧的一段，不叠两份
    if (js.startsWith(MARK)) js = js.slice(js.indexOf(`\n${MARK}\n`) + MARK.length + 2);
    writeFileSync(jsPath, snippet + js);
    rmSync(cssPath);
    rmSync(`${cssPath}.map`, { force: true });
  }
  const others = readdirSync(distDir).filter((f) => f.endsWith(".css"));
  if (others.length > 0) {
    throw new Error(
      `${name}：dist 里还有 ${others.join("、")}。要么这个入口没写进 injectCss 的 entries，要么它是几个入口共用的 CSS chunk（不支持，拆成各入口自己的样式）`,
    );
  }
}
