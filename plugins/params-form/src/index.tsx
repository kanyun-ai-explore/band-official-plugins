/**
 * 官方插件 params-form：阶段参数表单。按 `StageRunSummary.paramsSchema` 渲染，
 * 提交走 `ctx.stages.start(stage, params)`；能不能启动由内核与服务端判，表单只按 submit-change 把提交置灰。配置 `{ stage }` 指定阶段；
 * 不写就取第一个有参数的阶段。字段带 `confirm` 时，选到要确认的值（`confirmOn`）要先勾「我已知晓」。
 * schema 先过 `ParamsSchemaSchema`：不合法就报错，不猜着渲染。
 * 新建项目页（band-workshops）复用这里的 `ParamFields` 画表单（C21），不另写一套。
 */
import {
  type PluginState,
  ReceiptSection,
  STAGE_EVENTS,
  createState,
  reactMount,
  receiptItems,
  receiptSectionOf,
  useCtxData,
  useStateOf,
  useUnsavedGuard,
  withImeGuard,
} from "@kanyun-ai-infra/band-plugin-react";
import {
  type ParamField,
  type ParamsSchema,
  ParamsSchemaSchema,
  type ProjectCtx,
  type StageOwner,
  type StageRunSummary,
  type SurfaceProps,
  definePlugin,
  defineScopeState,
  isNarrow,
} from "@kanyun-ai-infra/band-plugin-sdk";
import { ErrorNote, PaneHeader, errorText } from "band-design";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useAutoSize } from "./autosize";
import {
  type Draft,
  type Remote,
  acceptLatest,
  ack as ackField,
  applyRemote,
  edit as editField,
  identityChanged,
  landed,
  makeDraft,
} from "./draft";
import "./params-form.css";

export default definePlugin({
  surfaces: {
    "params-form": reactMount<ProjectCtx, SurfaceProps>((ctx, props) => (
      <ParamsForm
        ctx={ctx}
        stage={typeof props.config.stage === "string" ? props.config.stage : undefined}
      />
    )),
    // 停靠区里的阶段界面：工坊没给这个阶段贡献界面时，有参数的阶段由表单接手（点流程条上的「发布」打开）
    "stage-params": reactMount<ProjectCtx, SurfaceProps<StageOwner>>((ctx, props) => (
      <ParamsForm ctx={ctx} stage={props.owner.stage} inDock />
    )),
  },
  select: {
    "stage-params": (owner) =>
      (owner as StageOwner).hasParams ? (owner as StageOwner).stage : null,
  },
});

type Values = Record<string, unknown>;

/** 表单初值：上次运行用的参数，没有就用 schema 的 default。 */
export function initialValues(s: StageRunSummary): Values {
  return schemaInitialValues(s.paramsSchema ?? { type: "object", properties: {} }, s.params ?? {});
}

/**
 * 上一版交的表单：读阶段最新版本里的 `form.json`（`submitForm` 落的那条）。读不到（没有这个读口的旧宿主、
 * 版本里没有 `form.json`、不是 JSON 对象）一律当没有，表单照旧用阶段参数与 default 起——预填是便利，不挡提交。
 */
async function readPreviousForm(ctx: ProjectCtx, versionId: string): Promise<Values | null> {
  try {
    const bytes = await ctx.version?.readFile("form.json", { versionId });
    if (!bytes) return null;
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Values)
      : null;
  } catch {
    return null;
  }
}

/** 单选的值得是选项之一：工坊把 default 写成选项外的值、或上次的参数在新版里没了这个选项，都当没选。 */
function inOptions(f: ParamField | undefined, v: unknown): boolean {
  return f?.enum === undefined || f.enum.some((x) => x === v);
}

/** 按 schema 取表单初值：上次用的参数优先，其次字段的 default（新建项目页没有上次的参数，传空）。 */
export function schemaInitialValues(schema: ParamsSchema, params?: Values): Values {
  const out: Values = {};
  for (const [k, f] of Object.entries(schema.properties)) {
    // 和原来的 `params?.[k] ?? f.default` 一个次序（null 也往下落），只是选项外的值不要
    const v = [params?.[k], f.default].find((x) => x != null && inOptions(f, x)) ?? f.default;
    if (v !== undefined && inOptions(f, v)) out[k] = v;
  }
  return out;
}

/**
 * 这个取值要不要二次确认：写了 `confirmOn` 按它；否则 boolean 指打开，enum 指改离 default
 * （没有 default 就不确认，免得安全的选项也弹确认）。
 */
export function needsConfirm(f: ParamField, v: unknown): boolean {
  if (!f.confirm || v === undefined) return false;
  if (f.confirmOn) return f.confirmOn.some((x) => x === v);
  if (f.type === "boolean") return v === true;
  return f.default !== undefined && v !== f.default;
}

/** 提交用的参数：去掉清空了的字段（键在、值是 undefined 与没填不是一回事）。 */
export function submittedValues(values: Values): Values {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && v !== ""));
}

/** 缺了哪些必填字段。 */
export function missingRequired(s: StageRunSummary, values: Values): string[] {
  return missingRequiredFields(s.paramsSchema ?? { type: "object", properties: {} }, values);
}

/** 按 schema 缺了哪些必填字段（新建项目页没有 StageRunSummary，用这份）。 */
export function missingRequiredFields(schema: ParamsSchema, values: Values): string[] {
  return (schema.required ?? []).filter((k) => {
    const v = values[k];
    return v === undefined || v === "" || !inOptions(schema.properties[k], v);
  });
}

export function ParamsForm({
  ctx,
  stage,
  inDock = false,
}: { ctx: ProjectCtx; stage: string | undefined; inDock?: boolean }) {
  const stages = useCtxData(ctx, () => ctx.stages.list(), [], STAGE_EVENTS);
  const s = (stages.data ?? []).find((x) =>
    stage ? x.stage === stage : x.paramsSchema !== undefined,
  );
  if (stages.error) return <ErrorNote retry={stages.reload}>{stages.error}</ErrorNote>;
  if (!s?.paramsSchema) return null;
  const valid = ParamsSchemaSchema.safeParse(s.paramsSchema);
  if (!valid.success) {
    return (
      <ErrorNote>
        {s.name ?? s.stage} 的参数 schema 不是表单支持的平铺格式，交给工坊的阶段插件处理
      </ErrorNote>
    );
  }
  return <Form key={s.stage} ctx={ctx} s={s} inDock={inDock} />;
}

/**
 * 每个项目作用域、每个阶段一份草稿：同一阶段在侧栏和停靠区各开一份表单时填的是同一份；
 * 关掉停靠区的标签再打开，写了一半的内容还在。
 */
const drafts = defineScopeState(() => new Map<string, PluginState<Draft | null>>());

function draftOf(ctx: ProjectCtx, stage: string): PluginState<Draft | null> {
  let map: Map<string, PluginState<Draft | null>>;
  try {
    map = drafts.of(ctx);
  } catch {
    // 作用域已经关了（页面卸载途中阶段列表才到，表单晚挂了一拍）：这份表单马上跟着卸，草稿不用留
    return createState<Draft | null>(null);
  }
  let state = map.get(stage);
  if (!state) {
    state = createState<Draft | null>(null);
    map.set(stage, state);
  }
  return state;
}

/** 去掉 required 键而不是置 undefined：exactOptionalPropertyTypes 开着时前者才合法。 */
function withoutRequired(schema: ParamsSchema): ParamsSchema {
  const { required: _drop, ...rest } = schema;
  return rest;
}

/** 按钮旁写的提交快捷键：苹果设备 ⌘ Enter，其余 Ctrl Enter。 */
export const SUBMIT_SHORTCUT =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)
    ? "⌘ Enter"
    : "Ctrl Enter";

/**
 * 参数表单、新建项目表单的回车键位，挂在表单外层：`onKeyDown={withImeGuard((e) => commandEnter(e, submit))}`
 * （走查 walk-1330 B-07）。回车一律不提交——单行框、单选上的回车拦下浏览器的隐式提交，多行框里回车照常换行；
 * 只有 ⌘ / Ctrl + Enter 调 `submit`。提交会建项目、起付费回合，按回车想换行就建出去的代价太大。
 * `submit` 自己判按钮置灰的那些条件，这里不管。输入法组字中的回车由外层的 `withImeGuard` 挡掉。
 */
export function commandEnter(e: KeyboardEvent<HTMLElement>, submit: () => void): void {
  if (e.key !== "Enter") return;
  if (e.metaKey || e.ctrlKey) {
    e.preventDefault();
    submit();
    return;
  }
  if (e.target instanceof HTMLInputElement) e.preventDefault();
}

/**
 * 有默认值、而且人清不空的字段（单选、开关）：一定有值，不用标「必填」。文字、数字的默认值能被删掉，照标。
 * 单选的默认值不在选项里（工坊写错了）时一个也选不中，照标。
 */
function preset(f: ParamField): boolean {
  if (f.default === undefined || f.default === null) return false;
  if (f.enum !== undefined) return f.enum.some((v) => v === f.default);
  return f.type === "boolean";
}

/**
 * 参数字段这一段：项目里的阶段参数表单、新建项目页的表单共用（C21），不另写一套。谁渲染谁管字段值、
 * 确认勾选（`acked`）与「必填」标，提交按钮和页面结构各归各的。样式（`band-params-form-*`）在本包的
 * css 里，随模块注入。
 */

export function ParamFields({
  schema,
  values,
  acked,
  disabled = false,
  /** 提交后仍缺必填或类型不对的键：画红圈（aria-invalid），不传就不画。 */
  invalidKeys,
  onChange,
  onAck,
}: {
  schema: ParamsSchema;
  values: Values;
  /** 已经勾了「我已知晓」的键。 */
  acked: ReadonlySet<string>;
  disabled?: boolean;
  invalidKeys?: ReadonlySet<string>;
  onChange(k: string, v: unknown): void;
  onAck(k: string, checked: boolean): void;
}) {
  const properties = schema.properties;
  const fields = Object.entries(properties);
  const required = new Set(schema.required ?? []);
  return (
    <>
      {fields.map(([k, f]) => (
        <div key={k} className="band-params-form-field">
          <span className="band-params-form-label">
            {f.title ?? k}
            {/* 预先选好的单选、开关不会空着交出去：不标「必填」 */}
            {required.has(k) && !preset(f) && (
              <span className="band-params-form-required">必填</span>
            )}
          </span>
          <FieldInput
            name={k}
            field={f}
            value={values[k]}
            required={required.has(k)}
            disabled={disabled}
            invalid={invalidKeys?.has(k)}
            onChange={(v) => onChange(k, v)}
          />
          {f.description && <span className="band-params-form-hint">{f.description}</span>}
          {needsConfirm(f, values[k]) && (
            <label className="choice band-params-form-confirm">
              <input
                className="checkbox"
                type="checkbox"
                checked={acked.has(k)}
                disabled={disabled}
                onChange={(e) => onAck(k, e.target.checked)}
              />
              <span>{f.confirm}；我已知晓</span>
            </label>
          )}
        </div>
      ))}
    </>
  );
}

function Form({ ctx, s, inDock }: { ctx: ProjectCtx; s: StageRunSummary; inDock: boolean }) {
  // 挂上时取一次（Form 按阶段 key），之后的重渲染不再去碰作用域状态
  const [store] = useState(() => draftOf(ctx, s.stage));
  const stored = useStateOf(store);
  // 「这次处理了哪些意见」的勾选（只在「填好交出」时有；提交后清掉）
  const [picked, setPicked] = useState<Map<string, string>>(() => new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 人工阶段不能由 Band 开工（服务端回 409）；宿主支持按表单交版本（`submit-form`）且这是**人工产出**阶段时，
  // 这张表就是人交这一版的地方（表单型工坊的试用项目在这里补填表单）。检查类人工阶段
  // （`concept: check`，如 `type: review`）服务端 `submit-form` 必拒，不给提交；宿主没给 concept（旧宿主）
  // 按不知道处理，同样不给。其余只给人看参数、该人做的事走阶段自己的上传、交付入口。
  const submitForm = ctx.stages.submitForm;
  const fillable = s.kind === "human" && s.concept === "produce" && submitForm !== undefined;
  const manual = s.kind === "human" && !fillable;
  // 改了再交：阶段已有版本时预填上一版交的表单（新版本落下来重读）
  const latestVersion = fillable ? s.versionId : undefined;
  const loaded = useCtxData(
    ctx,
    async () => (latestVersion === undefined ? null : readPreviousForm(ctx, latestVersion)),
    [latestVersion],
    "version.*",
  ).data;
  // 异步来的预填只经 `applyRemote`（见 draft.ts 的不变量）：读到了才算 ok，读失败 / 没有文件 / 还在读都是 { ok: false }
  const remote: Remote =
    loaded && latestVersion !== undefined
      ? { ok: true, version: latestVersion, values: loaded }
      : { ok: false };
  // 阶段身份：fillable 阶段只看服务端给的版本号，其余看参数；预填内容不进来
  const identity = fillable
    ? JSON.stringify(latestVersion ?? null)
    : JSON.stringify(s.params ?? null);
  const fresh = (): Draft => makeDraft({ values: initialValues(s), seen: identity });
  // 别人（或自己）出了新版本 / 按新参数启动后：没动过表单就跟上；动过就提示，不冲掉正在填的内容
  let draft = identityChanged(stored ?? fresh(), identity, { fresh, keepValues: fillable });
  // 预填按当前 schema 收窄：上一版 form.json 里留着已删掉的字段时不铺进来（铺了界面不渲染、用户改不掉，
  // 交出去会被服务端判「不在表单里」整次拒掉）
  draft = applyRemote(
    draft,
    remote,
    latestVersion,
    new Set(Object.keys(s.paramsSchema?.properties ?? {})),
  );
  const { values, acked, moved } = draft;
  // 把推出来的草稿落进作用域状态：「已消化哪一版的预填」「身份」要跨渲染留着，否则下一次渲染从 stored 为空重起，
  // 读失败时就退回阶段旧参数（applyRemote 在没变化时返回同一个对象，这里不会循环）
  useEffect(() => {
    if (draft !== stored) store.set(draft);
  });
  // TODO: 守卫只跟 Form 挂载；关掉停靠标签后 Form 卸载、scope 里的 dirty 草稿还在，此时自动刷新看不到它。
  // 要登记到 scope/activate 层按阶段给一个「dirty 就返回 false」的 flusher（本次不做）
  useUnsavedGuard(draft.dirty);
  const reset = () => store.set(fillable ? acceptLatest(draft) : fresh());
  const set = (k: string, v: unknown) => store.set(editField(draft, k, v));
  // 只在人交这一版（fillable）时有回执段；宿主没给 humanReceipt（旧宿主、工坊关了、没有候选意见）整段不画
  const receiptView = fillable ? receiptSectionOf(s) : null;
  const fieldsSchema = s.paramsSchema ?? { type: "object" as const, properties: {} };
  const running = s.status === "in_progress";
  const blocked = s.status === "blocked";
  // 流程入口没权限置灰、title 写原因（DESIGN.md「没权限：藏还是置灰」）。权限与 `stages` 插件「交新版本」
  // 同一条：工坊写了 `submitBy` 只认那批角色，没写照旧 `submit-change`；
  // 服务端 `mustSubmit` 每次都再判一遍
  const can =
    s.submitBy !== undefined
      ? ctx.member.roles.some((r) => s.submitBy?.includes(r))
      : ctx.member.can("submit-change");
  const unacked = Object.entries(s.paramsSchema?.properties ?? {}).filter(
    ([k, f]) => needsConfirm(f, values[k]) && !acked.has(k),
  );
  const missing = missingRequired(s, values);
  // 开过工没有按阶段状态判（就绪、等上游 = 还没开过）：真服务端每个阶段都带 params（还没开过是空对象），不能拿有没有 params 判
  const ran = s.status !== "ready" && s.status !== "blocked";
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (fillable) {
        const receipt = receiptItems(receiptView, picked);
        const form = submittedValues(values);
        // 没勾就不带第三个参数：旧宿主的 submitForm 不认 receipt
        await (receipt.length > 0
          ? submitForm.call(ctx.stages, s.stage, form, { receipt })
          : submitForm.call(ctx.stages, s.stage, form));
        setPicked(new Map());
      } else await ctx.stages.start(s.stage, submittedValues(values));
      // 交出去的只有点提交那一刻的字段；请求在途时新改的仍算没交出去（新版本的预填不许冲掉它们）
      store.set(landed(draft, store.get() ?? draft, latestVersion));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const submitBlocked =
    !can || busy || running || blocked || unacked.length > 0 || missing.length > 0;
  // 按钮灰着时读屏要知道为什么：「还差…没填」那一句挂在按钮的描述上
  const missingId = useId();
  return (
    <section
      className="band-params-form"
      aria-label={`${s.name ?? s.stage} 参数`}
      onKeyDown={withImeGuard((e) =>
        commandEnter(e, () => {
          if (!manual && !submitBlocked) void submit();
        }),
      )}
    >
      {/* 停靠区的标签已经写了阶段名 */}
      {!inDock && <PaneHeader title={<>{s.name ?? s.stage} · 参数</>} />}
      <div className="band-params-form-body">
        {moved && (
          <div className="band-params-form-moved">
            <span className="band-params-form-moved-text">
              {fillable
                ? "这个阶段有了新版本，你改的还没提交"
                : "这个阶段已按新参数启动，你改的还没提交"}
            </span>
            <button type="button" className="btn ghost sm" onClick={reset}>
              {fillable ? "用最新版本" : "用最新参数"}
            </button>
          </div>
        )}
        <ParamFields
          schema={
            manual
              ? // 只读参数不标「必填」：这里没有要填的东西
                withoutRequired(fieldsSchema)
              : fieldsSchema
          }
          values={values}
          acked={acked}
          disabled={running || manual}
          onChange={set}
          onAck={(k, checked) => store.set(ackField(draft, k, checked))}
        />
        {receiptView && (
          <ReceiptSection
            view={receiptView}
            picked={picked}
            disabled={busy || running}
            onChange={setPicked}
          />
        )}
        <ErrorNote>{error}</ErrorNote>
        {!manual && (
          <div className="band-params-form-actions">
            <button
              type="button"
              className="btn primary sm"
              disabled={submitBlocked}
              aria-describedby={missing.length > 0 ? missingId : undefined}
              title={
                can
                  ? undefined
                  : s.submitBy !== undefined
                    ? `这一步只有 ${s.submitBy.join("、")} 能交`
                    : "没有提交修改的权限"
              }
              onClick={submit}
            >
              {fillable ? "填好交出" : running ? "进行中…" : ran ? "按新参数重新运行" : "开始"}
            </button>
            {/* 手机、触屏没有键盘快捷键，不写「⌘ Enter」（走查 r2 P1-3） */}
            {!submitBlocked && !isNarrow() && (
              <span className="band-params-form-hint">{SUBMIT_SHORTCUT} 提交</span>
            )}
            {blocked && <span className="band-params-form-hint">等上游阶段完成</span>}
            {missing.length > 0 && (
              <span className="band-params-form-hint" id={missingId}>
                还差
                {missing.map((k) => s.paramsSchema?.properties[k]?.title ?? k).join("、")}没填
              </span>
            )}
            {!can && s.submitBy !== undefined && (
              <span className="band-params-form-hint">这一步只有 {s.submitBy.join("、")} 能交</span>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function FieldInput({
  name,
  field: f,
  value,
  required,
  disabled,
  invalid,
  onChange,
}: {
  name: string;
  field: ParamField;
  value: unknown;
  required: boolean;
  disabled: boolean;
  invalid?: boolean;
  onChange: (v: unknown) => void;
}) {
  const label = f.title ?? name;
  if (f.enum) {
    // 选项块：整块可点，单选框照常吃方向键；选中的块用 Agent 蓝
    return (
      <div
        className="band-params-form-options"
        role="radiogroup"
        aria-label={label}
        aria-required={required || undefined}
        aria-invalid={invalid || undefined}
      >
        {f.enum.map((opt, i) => (
          <label
            key={String(opt)}
            className={`band-params-form-option${value === opt ? " on" : ""}`}
          >
            <input
              className="radio"
              type="radio"
              name={name}
              checked={value === opt}
              disabled={disabled}
              onChange={() => onChange(opt)}
            />
            {f.enumNames?.[i] ?? String(opt)}
          </label>
        ))}
      </div>
    );
  }
  if (f.type === "boolean") {
    return (
      <label className="choice band-params-form-toggle">
        <input
          className="switch"
          type="checkbox"
          role="switch"
          aria-label={label}
          aria-invalid={invalid || undefined}
          aria-checked={value === true}
          checked={value === true}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        {value === true ? "开" : "关"}
      </label>
    );
  }
  // string 字段一行起、随内容长高：圈归 .field-host，里面的输入写 .field.bare
  if (f.type === "string") {
    return <StringField {...{ name, label, value, required, disabled, invalid, onChange }} />;
  }
  return (
    <div className="band-params-form-input-host field-host">
      <input
        className="field bare"
        aria-label={label}
        aria-required={required || undefined}
        aria-invalid={invalid || undefined}
        type="number"
        value={value === undefined ? "" : String(value)}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
      />
    </div>
  );
}

function StringField({
  name,
  label,
  value,
  required,
  disabled,
  invalid,
  onChange,
}: {
  name: string;
  label: string;
  value: unknown;
  required: boolean;
  disabled: boolean;
  invalid?: boolean;
  onChange: (v: unknown) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const text = value === undefined ? "" : String(value);
  useAutoSize(ref, text);
  return (
    <div className="band-params-form-input-host band-params-form-text-host field-host">
      <textarea
        ref={ref}
        className="field bare"
        name={name}
        rows={1}
        aria-label={label}
        aria-required={required || undefined}
        aria-invalid={invalid || undefined}
        value={text}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
