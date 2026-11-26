// 导出门禁里按官方身份跑 band check（只在门禁里，不改 sdk 的装配守卫和 cli 的 checkPluginRepo）。
//
// 独立插件仓库的 `band check .` 把根上的插件当工坊插件装配，`@kanyun-ai-infra/band-` 前缀判红
// （plugin-sdk assembly 的 official-name）。这条守卫要留着：放宽它等于谁都能自称官方。
// 官方插件的导出树是门禁自己从 band 仓库 plugins/ 拼的，门禁知道它是官方的，于是分两步查：
//
// 1. 公开 band-cli 照常 `band check .`：插件清单、只用公开 ctx（不能用内核）、夹具工坊能编译这三项要过
//    （输出里有 `✓ plugin.yaml（<包名>）` 与 `✓ dev/workshop.yaml`），装配这一项只许有本插件自己的官方名
//    判红和由它带出的「找不到或有歧义」；
// 2. 把公开 band-cli 复制一份（同一个 node_modules 下，依赖照常解析），随包官方插件里同名的那一份换成导出树的
//    package.json 与 plugin.yaml，再用这份 cli 对「只有夹具工坊」的临时工坊仓库跑 `band check`：插件以官方身份
//    （origin = official）进装配，夹具 views 的引用解析到它。
//
// 公开 band-cli 随包的官方插件里没有这个包名时不按官方身份查，单元判红：门禁只替换 cli 已经认作官方的插件。
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { parse as parseYaml } from "yaml";

const OFFICIAL_NAME_LINE = /前缀只留给 Band 官方插件/;

/** 随包官方插件目录里包名为 name 的那一份的目录名；没有时 undefined。 */
export function bundledOfficialEntry(officialDir, name) {
  if (!existsSync(officialDir)) return undefined;
  for (const d of readdirSync(officialDir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const pj = join(officialDir, d.name, "package.json");
    if (!existsSync(pj)) continue;
    try {
      if (JSON.parse(readFileSync(pj, "utf8")).name === name) return d.name;
    } catch {}
  }
  return undefined;
}

/**
 * 读公开 cli 对独立插件仓库的 `band check .` 输出：清单、源码、夹具三项必须打 ✓；
 * 「装配错误」只许是本插件的官方名判红，或引用本插件贡献的「找不到或有歧义」。返回问题列表（空 = 通过）。
 */
export function pluginRepoCheckProblems(output, name, contributionIds = []) {
  const ownRefs = new Set(contributionIds.map((id) => `${name}/${id}`));
  const lines = output.split("\n").map((l) => l.trim());
  const problems = [];
  if (!lines.some((l) => l === `✓ plugin.yaml（${name}）`))
    problems.push("插件清单或源码没过（缺 ✓ plugin.yaml）");
  if (!lines.some((l) => l.startsWith("✓ dev/workshop.yaml")))
    problems.push("夹具工坊没过（缺 ✓ dev/workshop.yaml）");
  for (const l of lines) {
    if (!l.startsWith("装配错误：")) continue;
    if (OFFICIAL_NAME_LINE.test(l) && l.startsWith(`装配错误：${name} `)) continue;
    // 只放过引用本插件清单里真实声明的贡献的「找不到或有歧义」（插件被官方名判红下线带出的）；写错的 id 照常判红
    const ref = l.match(/ (\S+) 在装配里找不到或有歧义$/)?.[1];
    if (ref && ownRefs.has(ref)) continue;
    problems.push(l);
  }
  return problems;
}

/**
 * 按官方身份查一个官方插件单元。cliBin 是公开 band-cli 的 dist/bin.js；unitDir 是导出树里这个插件的目录。
 * run(cmd, args, cwd) 返回 { ok, tail, out }。返回 { ok, tail }。
 */
export function checkAsOfficial({ cliBin, unitDir, workDir, run, nodeBin }) {
  const pkg = JSON.parse(readFileSync(join(unitDir, "package.json"), "utf8"));
  const name = pkg.name;
  const cliDir = dirname(dirname(cliBin));
  const entry = bundledOfficialEntry(join(cliDir, "bundled", "official"), name);
  if (!entry)
    return { ok: false, tail: `公开 band-cli 随包的官方插件里没有 ${name}，不按官方身份查` };

  if (!existsSync(join(unitDir, "dev", "workshop.yaml")))
    return { ok: false, tail: "缺 dev/workshop.yaml 夹具工坊，无法按官方身份查" };

  const first = run(nodeBin, [cliBin, "check", "."], unitDir);
  const manifest = parseYaml(readFileSync(join(unitDir, "plugin.yaml"), "utf8")) ?? {};
  const ids = (manifest.contributes ?? []).map((c) => c?.id).filter((id) => typeof id === "string");
  const problems = pluginRepoCheckProblems(first.out, name, ids);
  if (problems.length > 0) return { ok: false, tail: `${problems.join("\n")}\n${first.tail}` };

  // 复制到同一个 node_modules 作用域下（依赖照常向上解析），换掉同名官方插件的声明
  const copy = join(dirname(cliDir), `.band-cli-official-${entry}`);
  rmSync(copy, { recursive: true, force: true });
  cpSync(cliDir, copy, { recursive: true });
  try {
    const target = join(copy, "bundled", "official", entry);
    for (const f of ["package.json", "plugin.yaml"]) cpSync(join(unitDir, f), join(target, f));
    const ws = mkdtempSync(join(workDir, "official-check-"));
    mkdirSync(join(ws, "band"), { recursive: true });
    writeFileSync(
      join(ws, "band", "workshop.yaml"),
      readFileSync(join(unitDir, "dev", "workshop.yaml")),
    );
    const second = run(nodeBin, [join(copy, "dist", "bin.js"), "check", ws], ws);
    if (!second.ok) return { ok: false, tail: second.tail };
    // cli 的工坊检查只报本工坊集的诊断（set 过滤），官方集（global）里本插件的错误要另查：
    // 用公开 cli 依赖的那份 plugin-sdk 编译整个官方集，换前换后各一遍：换进来之后新冒出来的 error 都判红
    // 脚本放进复制的 cli 目录里：裸 import 从那里向上解析到 cli 用的同一份 plugin-sdk 与 yaml
    const script = join(copy, ".official-global-diagnostics.mjs");
    writeFileSync(script, GLOBAL_DIAGNOSTICS_SCRIPT);
    const third = run(nodeBin, [script, name, cliDir], ws);
    return { ok: third.ok, tail: third.ok ? "" : third.tail };
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

/**
 * 在子进程里跑，脚本放在 cli 目录里，argv = [包名]。plugin-sdk 与 yaml 从 cli 目录解析（cli 自己用的那两份），
 * argv 第二个是原样的公开 cli 目录（基线）。随包官方插件（换前、换后各一遍）与部署方案 desktop 的锁定角色，
 * 只编译官方集（不带工坊）；换后比换前多出来的 error 逐条打印并退出 1（不按 set、不按是否点名过滤）；编译本身抛错退出非 0。
 */
export const GLOBAL_DIAGNOSTICS_SCRIPT = `import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compileAssembly } from "@kanyun-ai-infra/band-plugin-sdk";
import { parse } from "yaml";
const [name, baselineCliDir] = process.argv.slice(2);
function compile(cliDir) {
  const official = join(cliDir, "bundled", "official");
  const plugins = [];
  for (const d of readdirSync(official, { withFileTypes: true })) {
    const dir = join(official, d.name);
    if (!d.isDirectory() || !existsSync(join(dir, "plugin.yaml"))) continue;
    plugins.push({
      packageJson: JSON.parse(readFileSync(join(dir, "package.json"), "utf8")),
      manifest: parse(readFileSync(join(dir, "plugin.yaml"), "utf8")),
      origin: "official",
    });
  }
  if (!plugins.some((p) => p.packageJson.name === name)) {
    console.log("官方集里没有 " + name);
    process.exit(1);
  }
  const profiles = parse(readFileSync(join(official, "band.profiles.yaml"), "utf8"));
  const locked = profiles?.profiles?.desktop?.locked ?? {};
  const { diagnostics } = compileAssembly({ profile: { plugins, locked }, workshops: [] });
  return diagnostics
    .filter((d) => d.level === "error")
    .map((d) => (d.code ?? "") + " " + (d.plugin ? d.plugin + " " : "") + d.message);
}
const baseline = new Set(compile(baselineCliDir));
const after = compile(dirname(fileURLToPath(import.meta.url)));
// 换进导出树之后新冒出来的 error 全判红（不管点不点名本插件，也不管挂在哪个 set）；随包官方集原本就有的不算本单元的
const fresh = after.filter((d) => !baseline.has(d));
for (const d of fresh) console.log("官方集装配错误：" + d);
if (fresh.length > 0) process.exit(1);
console.log("✓ 官方集装配（" + name + "）");
`;
