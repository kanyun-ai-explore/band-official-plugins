import { defineConfig } from "vitest/config";

// 不从仓根的 vitest.shared 派生：这个插件要能单独导出到公开仓、只靠自己目录里装的依赖跑测试
// （开源拆分 note 第 6 条：要导出的插件不走出自己的目录）。cli 提供测试预设后改回用预设。
// 需要 DOM 的用例在文件头写 `@vitest-environment jsdom`，其余跑在 node。
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "src/**/*.integration.test.ts"],
    environment: "node",
  },
});
