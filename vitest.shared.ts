import { type ViteUserConfig, defineConfig } from "vitest/config";

/**
 * 各包的 vitest 配置都从这里派生，不手抄。前端包传 environment / include 覆盖。
 * 测试分层见 docs/testing.md：`*.integration.test.ts`（真 PGlite、起服务）不进单元层，
 * 由 `integration: true` 的配置单独跑（只有集成测试的包，`vitest.config.ts` 直接用它，脚本叫 `test:integration`）。
 */
export function makeVitestConfig(
  overrides: {
    environment?: "node" | "jsdom";
    include?: string[];
    plugins?: ViteUserConfig["plugins"];
    integration?: boolean;
    setupFiles?: string[];
  } = {},
) {
  const integration = "src/**/*.integration.test.ts";
  return defineConfig({
    plugins: overrides.plugins ?? [],
    test: {
      include: overrides.integration ? [integration] : (overrides.include ?? ["src/**/*.test.ts"]),
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        ...(overrides.integration ? [] : [integration]),
      ],
      environment: overrides.environment ?? "node",
      setupFiles: overrides.setupFiles,
      // PGlite 冷启动加迁移在慢 runner 上会超过默认 10s；用到库的测试一个文件只起一次（@kanyun-ai-infra/band-db openTestDb）。
      hookTimeout: 30_000,
      // 同理：用到库的端到端用例单条就要 4–6s，默认 5s 在 CI 上偶发超时（apps/server e2e）。
      testTimeout: 30_000,
    },
  });
}
