// Bundles the app. AIRVITE_TEST=1 builds AirVite Test, the beta (src/variant.ts): chosen here, never at runtime.
import { build } from "esbuild";

await build({
  entryPoints: ["src/main.ts", "src/preload.ts"],
  bundle: true,
  minify: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron", "bufferutil", "utf-8-validate"],
  outdir: "dist",
  outExtension: { ".js": ".cjs" },
  define: { TEST_BUILD: String(process.env.AIRVITE_TEST === "1") },
});
