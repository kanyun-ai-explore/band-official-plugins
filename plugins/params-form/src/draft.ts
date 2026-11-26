/**
 * 参数表单的草稿状态机（纯函数，不碰 React 与 ctx）。
 *
 * 不变量（三轮评审的同一处争议收敛到这一条）：**异步来的数据只在「读取成功」并且「用户还没动过这个字段」时替换表单值；
 * 读失败、读到旧数据（不是当前版本的）、用户已经改过的字段，一律不碰可见值。**
 * 「有新版本」提示（`moved`）只看服务端给的版本号 / 参数（`seen`），不看表单值。
 *
 * 所有异步写表单的地方只经过 {@link applyRemote}；其余操作（改值、勾确认、交出、身份变化、点「用最新版本」）都是用户或服务端
 * 身份的事件，不读异步数据。
 */

export type Values = Record<string, unknown>;

export interface Draft {
  /** 此刻画出来的值。 */
  values: Values;
  /** 用户动过的字段（改值、勾「我已知晓」）：异步数据不覆盖它们。 */
  touched: ReadonlySet<string>;
  /** 已经勾了「我已知晓」的键。 */
  acked: ReadonlySet<string>;
  /** 动过表单、还没提交：`touched` 非空。 */
  readonly dirty: boolean;
  /** 填的时候阶段身份变了（新版本 / 新参数），而表单有人动过：提示，不冲掉正在填的内容。 */
  moved: boolean;
  /** 草稿是照着哪一次的阶段身份起的；只有它变了才算「阶段变了」。 */
  seen: string;
  /** 已经消化过预填的版本（成功读到并铺过，或是自己交出去的那一版）；同一版的读不再生效。 */
  applied: string | undefined;
}

/** 一次异步读的结果：读到了哪个版本的表单，或没读到（失败 / 没有这个文件 / 还在读都算没读到）。 */
export type Remote = { ok: true; version: string; values: Values } | { ok: false };

export function makeDraft(init: {
  values: Values;
  touched?: ReadonlySet<string>;
  acked?: ReadonlySet<string>;
  moved?: boolean;
  seen: string;
  applied?: string | undefined;
}): Draft {
  const touched = init.touched ?? new Set<string>();
  return {
    values: init.values,
    touched,
    acked: init.acked ?? new Set(),
    get dirty() {
      return this.touched.size > 0;
    },
    moved: init.moved ?? false,
    seen: init.seen,
    applied: init.applied,
  };
}

function copy(d: Draft, patch: Partial<Omit<Draft, "dirty">>): Draft {
  return makeDraft({
    values: patch.values ?? d.values,
    touched: patch.touched ?? d.touched,
    acked: patch.acked ?? d.acked,
    moved: patch.moved ?? d.moved,
    seen: patch.seen ?? d.seen,
    applied: "applied" in patch ? patch.applied : d.applied,
  });
}

/**
 * 唯一的异步写入口。`currentVersion` 是服务端此刻给的阶段最新版本号：`result.version` 不是它（读到的是旧版本）、
 * 这一版已经消化过、读失败，都原样返回同一个草稿对象；否则只替换没动过的字段（并清掉这些字段上的「已知晓」，
 * 值换了，确认就不算数了），记下这一版已消化。
 *
 * `allowed` 是当前 schema 的字段表：外部来的内容一律按它收窄，schema 里没有的键**不进** `values`。上一版
 * `form.json` 可能留着这次 schema 已删掉的键，铺进来界面又不渲染它，用户改不掉，交出去被服务端
 * `paramsProblems` 判「不在表单里」整次拒掉——那等于把这个阶段的表单锁死。
 */
export function applyRemote(
  d: Draft,
  result: Remote,
  currentVersion: string | undefined,
  allowed?: ReadonlySet<string>,
): Draft {
  if (!result.ok) return d;
  if (result.version !== currentVersion) return d;
  if (result.version === d.applied) return d;
  const values: Values = { ...d.values };
  const acked = new Set(d.acked);
  for (const [k, v] of Object.entries(result.values)) {
    if (allowed && !allowed.has(k)) continue;
    if (d.touched.has(k)) continue;
    values[k] = v;
    acked.delete(k);
  }
  return copy(d, { values, acked, applied: result.version });
}

/** 用户改了字段 `k`。 */
export function edit(d: Draft, k: string, v: unknown): Draft {
  const acked = new Set(d.acked);
  acked.delete(k);
  return copy(d, { values: { ...d.values, [k]: v }, touched: new Set(d.touched).add(k), acked });
}

/** 用户勾 / 取消「我已知晓」：这个字段算用户动过的。 */
export function ack(d: Draft, k: string, checked: boolean): Draft {
  const acked = new Set(d.acked);
  if (checked) acked.add(k);
  else acked.delete(k);
  return copy(d, { acked, touched: new Set(d.touched).add(k) });
}

/**
 * 提交落地：`atClick` 是点提交那一刻的草稿（交出去的就是它的值），`now` 是落地时的草稿（请求回来之前可能又改了别的字段）。
 * 只有 `atClick` 里已经动过的字段算「交出去了」：这些字段不再算动过，`applied` 记成交出时的版本，之后对这一版
 * （或更早版本）的读都不盖刚交的值。**提交在途期间新动过的字段仍留在 `touched` 里**——它们没交出去，
 * 新版本的预填不许把它们冲掉，用户看得到自己刚写的字，再点提交带的就是它。
 */
export function landed(atClick: Draft, now: Draft, currentVersion: string | undefined): Draft {
  // 在途期间新动过的字段（新加的 touched），以及点提交之后又改过一次的字段（值已不是交出去的那个）
  const inFlight = new Set(
    [...now.touched].filter(
      (k) => !atClick.touched.has(k) || !Object.is(now.values[k], atClick.values[k]),
    ),
  );
  return copy(now, { touched: inFlight, moved: false, applied: currentVersion });
}

/**
 * 阶段身份变了（`identity`：fillable 阶段是最新版本号，其余是参数）。
 * 有人动过 ⇒ 只置 `moved`，值不动；没动过 ⇒ `fresh()` 起新草稿，但 `keepValues`（fillable：新版本的表单还没读到，
 * 读失败也不能退回阶段旧参数）时保留可见值、只换身份并把 `applied` 清掉，等 {@link applyRemote} 铺新版本的预填。
 */
export function identityChanged(
  d: Draft,
  identity: string,
  o: { fresh: () => Draft; keepValues: boolean },
): Draft {
  if (d.seen === identity) return d;
  if (d.dirty) return copy(d, { moved: true, seen: identity });
  if (o.keepValues) return copy(d, { seen: identity, moved: false, acked: new Set() });
  return o.fresh();
}

/** 点「用最新版本」：放弃改动，由 {@link applyRemote} 把当前版本的预填铺上（读不到就留着现在的值）。 */
export function acceptLatest(d: Draft): Draft {
  return copy(d, { touched: new Set(), acked: new Set(), moved: false, applied: undefined });
}
