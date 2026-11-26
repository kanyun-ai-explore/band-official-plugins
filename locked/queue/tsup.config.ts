import { defineConfig } from "tsup";
import { injectCss } from "../../scripts/tsup-inject-css";

export default defineConfig({
  entry: { index: "src/index.tsx" },
  format: ["esm"],
  dts: true,
  clean: true,
  external: ["react", "react-dom"],
  // 样式随模块注入（spec §3.6），宿主不用另引样式表
  onSuccess: async () => injectCss(),
});
