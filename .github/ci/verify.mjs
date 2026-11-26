// 公开仓 CI 的校验脚本：只用 registry.npmjs.org 上的公开包，逐单元跑 install / tsc / build / test / band check。
// 这份文件由 Band 主仓的导出脚本原样拷进公开仓的 `.github/ci/verify.mjs`，在公开仓里不要直接改（改了下次导出会被盖掉）。
// 单元清单、band-cli 版本与钉住的 npm 版本读同目录的 export.json，也是导出时写的。
//
// 用法（仓根）：node .github/ci/verify.mjs [--only <单元目录>]
// 退出码：0 = 全部单元通过；1 = 有单元没过；2 = 环境错误（npm 装不上、清单不对）。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const REGISTRY = "https://registry.npmjs.org/";

/** 读 export.json 并核字段：版本、完整性、单元目录都要是预期的形状。返回清单或抛环境错误。 */
export function readManifest(text) {
  const m = JSON.parse(text);
  const bad = [];
  if (typeof m.bandCli !== "string" || !/^\d+\.\d+\.\d+/.test(m.bandCli)) bad.push("bandCli");
  if (typeof m.npm?.version !== "string" || typeof m.npm?.integrity !== "string") bad.push("npm");
  if (!Array.isArray(m.units)) bad.push("units");
  for (const u of m.units ?? [])
    if (
      !["plugin", "example"].includes(u?.type) ||
      typeof u.dir !== "string" ||
      !/^(plugins|locked|examples)\/[A-Za-z0-9._-]+$/.test(u.dir)
    )
      bad.push(`units[${JSON.stringify(u?.dir)}]`);
  if (bad.length > 0) throw envError(`export.json 字段不对：${bad.join("、")}`);
  return m;
}

/** 树里有、清单里没有的单元目录（plugins/、locked/、examples/ 下一层）：有就判红，免得新单元悄悄不进 CI。 */
export function unlistedUnitDirs(listDir, units) {
  const listed = new Set(units.map((u) => u.dir));
  const found = [];
  for (const top of ["plugins", "locked", "examples"])
    for (const name of listDir(top)) found.push(`${top}/${name}`);
  return found.filter((d) => !listed.has(d)).sort();
}

/** 一个单元要跑的步骤（名字与命令）；band check 由调用方按单元类型接在后面。 */
export function unitSteps(unit) {
  if (unit.type !== "plugin") return [];
  return [
    ["install", "npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund"]],
    ["tsc", "npx", ["--no-install", "tsc", "-p", "tsconfig.json", "--noEmit"]],
    ["build", "npm", ["run", "build", "--if-present"]],
    ["test", "npm", ["test", "--if-present"]],
  ];
}

function envError(msg) {
  return Object.assign(new Error(msg), { exitCode: 2 });
}

/** 不读机器上的 npm 配置：空的 userconfig / globalconfig、只认公开 registry、独立缓存。 */
function cleanEnv(work) {
  const empty = join(work, ".empty-npmrc");
  const emptyGlobal = join(work, ".empty-global-npmrc");
  writeFileSync(empty, "");
  writeFileSync(emptyGlobal, "");
  const env = {
    PATH: process.env.PATH,
    HOME: join(work, "home"),
    npm_config_registry: REGISTRY,
    npm_config_userconfig: empty,
    npm_config_globalconfig: emptyGlobal,
    npm_config_cache: join(work, "npm-cache"),
    npm_config_audit: "false",
    npm_config_fund: "false",
    npm_config_update_notifier: "false",
    NODE_ENV: "development",
    CI: "1",
  };
  mkdirSync(env.HOME, { recursive: true });
  return env;
}

function sh(cmd, args, cwd, env) {
  const r = spawnSync(cmd, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout: 600_000,
    maxBuffer: 1 << 26,
  });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const tail = out.split("\n").filter(Boolean).slice(-12).join("\n");
  return { ok: r.status === 0, status: r.status, tail, out };
}

/** 取钉住版本的 npm tarball，自算 sha512 与清单里的比，对上了才装；之后 PATH 最前面是它。 */
function withPinnedNpm(work, env, pin) {
  const dir = join(work, "npm-cli");
  const packDir = join(dir, "tarball");
  mkdirSync(packDir, { recursive: true });
  writeFileSync(join(dir, "package.json"), '{"name":"npm-cli","private":true}\n');
  const spec = `npm@${pin.version}`;
  const pack = sh("npm", ["pack", spec, "--pack-destination", packDir], dir, env);
  const tgz = readdirSync(packDir).filter((f) => f.endsWith(".tgz"));
  if (!pack.ok || tgz.length !== 1) throw envError(`取 ${spec} 失败：\n${pack.tail}`);
  const tarball = join(packDir, tgz[0]);
  const got = `sha512-${createHash("sha512").update(readFileSync(tarball)).digest("base64")}`;
  if (got !== pin.integrity) throw envError(`${spec} 的完整性 ${got} 不等于钉的 ${pin.integrity}`);
  const r = sh(
    "npm",
    ["install", "--ignore-scripts", "--no-audit", "--no-fund", tarball],
    dir,
    env,
  );
  if (!r.ok) throw envError(`装 ${spec} 失败：\n${r.tail}`);
  const bin = join(dir, "node_modules/.bin");
  const pinned = { ...env, PATH: env.PATH ? `${bin}${delimiter}${env.PATH}` : bin };
  const v = spawnSync("npm", ["--version"], { env: pinned, encoding: "utf8" });
  if (v.status !== 0 || v.stdout.trim() !== pin.version)
    throw envError(`PATH 上的 npm 报 ${v.stdout?.trim() || "缺"}，不是钉的 ${pin.version}`);
  console.log(`校验用 npm：${spec}`);
  return pinned;
}

function installBandCli(work, env, version) {
  const dir = join(work, "tools");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), '{"name":"tools","private":true}\n');
  const r = sh(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      `@kanyun-ai-infra/band-cli@${version}`,
    ],
    dir,
    env,
  );
  if (!r.ok) throw envError(`装公开的 band-cli@${version} 失败：\n${r.tail}`);
  const bin = join(dir, "node_modules/@kanyun-ai-infra/band-cli/dist/bin.js");
  if (!existsSync(bin)) throw envError("公开的 band-cli 里没有 dist/bin.js");
  console.log(`band-cli：${version}`);
  return bin;
}

async function verifyUnit(unit, { work, env, bandBin }) {
  const cwd = join(root, unit.dir);
  const steps = [];
  for (const [name, cmd, args] of unitSteps(unit)) {
    const r = sh(cmd, args, cwd, env);
    steps.push({ step: name, ok: r.ok, tail: r.tail });
    if (!r.ok) return steps;
  }
  if (unit.type === "plugin") {
    // 官方插件按官方身份查 band check（`@kanyun-ai-infra/band-` 前缀在独立插件仓库里只留给官方插件），见 official-check.mjs。
    // 它的裸 import（yaml）要从装了公开 band-cli 的目录解析：本仓 .github/ci/ 下没有 node_modules，所以先拷过去再 import
    const toolsDir = dirname(dirname(dirname(dirname(dirname(bandBin)))));
    const helper = join(toolsDir, "official-check.mjs");
    copyFileSync(join(here, "official-check.mjs"), helper);
    const { checkAsOfficial } = await import(pathToFileURL(helper).href);
    const r = checkAsOfficial({
      cliBin: bandBin,
      unitDir: cwd,
      workDir: mkdtempSync(join(work, "unit-")),
      nodeBin: process.execPath,
      run: (cmd, args, at) => sh(cmd, args, at, env),
    });
    steps.push({ step: "band-check", ok: r.ok, tail: r.tail });
  } else {
    const r = sh(process.execPath, [bandBin, "check", "."], cwd, env);
    steps.push({ step: "band-check", ok: r.ok, tail: r.tail });
  }
  return steps;
}

export async function main(argv) {
  const only = argv[0] === "--only" ? argv[1] : undefined;
  if (argv.length > 0 && !only)
    throw envError("用法：node .github/ci/verify.mjs [--only <单元目录>]");
  const manifest = readManifest(readFileSync(join(here, "export.json"), "utf8"));
  const listDir = (top) => {
    const d = join(root, top);
    if (!existsSync(d)) return [];
    return readdirSync(d, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  };
  const unlisted = unlistedUnitDirs(listDir, manifest.units);
  if (unlisted.length > 0)
    throw envError(`这些单元目录不在 export.json 里：${unlisted.join("、")}`);
  const missing = manifest.units.filter((u) => !existsSync(join(root, u.dir)));
  if (missing.length > 0)
    throw envError(`export.json 里的单元目录不存在：${missing.map((u) => u.dir).join("、")}`);
  const units = only ? manifest.units.filter((u) => u.dir === only) : manifest.units;
  if (only && units.length === 0) throw envError(`export.json 里没有单元 ${only}`);
  if (units.length === 0) {
    console.log("没有单元，跳过");
    return 0;
  }

  const work = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), "band-ci-"));
  const env = withPinnedNpm(work, cleanEnv(work), manifest.npm);
  const bandBin = installBandCli(work, env, manifest.bandCli);
  const rows = [];
  for (const u of units) {
    console.log(`::group::${u.dir}`);
    const steps = await verifyUnit(u, { work, env, bandBin });
    for (const s of steps) {
      console.log(`${s.ok ? "✓" : "✗"} ${s.step}`);
      if (!s.ok) console.log(s.tail);
    }
    console.log("::endgroup::");
    const bad = steps.find((s) => !s.ok);
    rows.push({ dir: u.dir, ok: !bad, failed: bad?.step });
    if (bad) console.log(`::error title=${u.dir}::${bad.step} 没过`);
  }
  const summary = [
    "| 单元 | 结果 |",
    "| --- | --- |",
    ...rows.map((r) => `| \`${r.dir}\` | ${r.ok ? "✓" : `✗ ${r.failed}`} |`),
    "",
  ].join("\n");
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  return rows.every((r) => r.ok) ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e.message);
      process.exit(e.exitCode ?? 2);
    },
  );
}
