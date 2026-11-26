/**
 * 回合详情那一行花费归属（开通 note 决定 10「回合详情记花费归属」）：这一回合用的是哪把 key、花费记在谁名下。
 *
 * 两句都对着一处已有的说法写，不另造一套：
 * - 「花费记在 <谁> 的个人额度」是决定 10 定的那句，项目设置「模型与凭据」常显的也是它；
 * - 「由 Band 为<谁>开通的……」用固定名字，不在这里复述具体网关名。
 *
 * 只有 `provisioned` 为真时才说「由 Band 开通」：那是宿主按开通记录的行 id 判出来的（决定 4，不按名字猜）。
 * 其余情形只写配置名，**不反过来说「你自己填的」**——`provisioned` 缺席只说明「此刻不在开通记录里」，
 * 主人替换过代开的那把 key 之后记录转 `released`、行列表清空，凭据行却还留着那个固定名
 * 「由 Band 为你开通的……」，那时写「你自己填的 key「由 Band 为你开通的……」」就自相矛盾（sparring r1 #1）。
 *
 * 数据只来自宿主的 `TurnModelSourceView`（已按查看者裁剪）：看得到配置名的人才知道这把 key 的来历，
 * 只拿到 `kind` 的人连名字都看不到，这里也不提来历。
 */
import type { TurnState } from "@kanyun-ai-infra/band-plugin-sdk";

type ModelSource = NonNullable<NonNullable<TurnState["last"]>["modelSource"]>;

export function spendText(m: ModelSource): string {
  if (m.kind === "platform") return "花费记在工坊的 key 上";
  if (m.kind === "project") return "花费记在项目配置的 key 上";
  const who = m.mine ? "你" : (m.ownerDisplayName ?? "配置主人");
  const spend = `花费记在${who}的个人额度`;
  // 宿主的裁剪是「看得到名字才带 name / ownerDisplayName / mine」：一个都没有时只说花费记在哪一类 key 上，不提来历
  if (!m.mine && m.ownerDisplayName === undefined && m.name === undefined) return spend;
  if (m.provisioned) return `${spend}，用的是由 Band ${m.mine ? "为你" : `为${who}`}开通的模型服务`;
  const config = m.deleted ? "已删除的模型配置" : m.name ? `模型配置「${m.name}」` : "模型配置";
  return `${spend}，用的是${m.mine ? "你的" : `${who}的`}${config}`;
}
