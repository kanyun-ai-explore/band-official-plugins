import { makeVitestConfig } from "../../vitest.shared";

// 需要 DOM 的用例在文件头写 `@vitest-environment jsdom`，其余跑在 node。
export default makeVitestConfig({ include: ["src/**/*.test.{ts,tsx}"] });
