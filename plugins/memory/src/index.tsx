/**
 * 官方插件 `@kanyun-ai-infra/band-memory`：项目记忆页。
 * 往项目设置页的 `tabs` 贡献「记忆」分区：
 * 列表（`/settings/memory`）→ 详情（`/settings/memory/<文件名>`，编辑与保存）→ 历史（`/settings/memory/v<版本号>`，
 * 看每一版改了什么，撤回或恢复）。回执里「记下了」点开直接进那一版。
 * 数据全走 `ctx.memory`（全部插件可调用，写入仍受服务端权限与版本检查约束）；冲突不替人合，只说清楚谁改了什么、让人选。
 */
import {
  deletedProjectText,
  memberName,
  memoryItem,
  parseMemoryItem,
  reactMount,
  useCtxData,
  useMembers,
  useRoute,
  withImeGuard,
} from "@kanyun-ai-infra/band-plugin-react";
import type {
  MemberView,
  MemoryApi,
  MemoryFile,
  MemorySaveResult,
  MemoryVersion,
  ProjectCtx,
} from "@kanyun-ai-infra/band-plugin-sdk";
import { definePlugin, projectPath } from "@kanyun-ai-infra/band-plugin-sdk";
import {
  Avatar,
  ErrorNote,
  SettingsActions,
  SettingsField,
  SettingsForm,
  SettingsNoAccess,
  instrumentOf,
  memberOrder,
} from "band-design";
import { Markdown, MarkdownInput } from "band-design/markdown";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type DiffBlock,
  type Draft,
  actionText,
  dirtyPaths,
  fileName,
  foldDiff,
  isDirty,
  lastWriters,
  lineDiff,
  memoryProblem,
  mergedFiles,
  overlapping,
  saveInput,
  stamp,
  usageText,
  visiblePaths,
} from "./model";
import { Empty, Loading, PageHead, Row, Rows } from "./ui";
import "./memory.css";

const PAGE = "@kanyun-ai-infra/band-settings/settings";
const SECTION = "memory";
const DESC = "Agent 在这个项目里记下的文件。可以改、看历史、撤回。";
/** 新增文件的地址（`/settings/memory/new`，骨架 §3 的「新增」形状）：只填名字，建好进文件页写内容。 */
const NEW_ITEM = "new";

export default definePlugin({
  surfaces: {
    tab: reactMount<ProjectCtx, unknown>((ctx) => <MemoryTab ctx={ctx} />),
  },
});

function params(ctx: ProjectCtx, item?: string) {
  return {
    project: ctx.project.id,
    ...(ctx.project.workshop ? { workshop: ctx.project.workshop } : {}),
    tab: SECTION,
    ...(item ? { item } : {}),
  };
}

function href(ctx: ProjectCtx, item?: string) {
  return projectPath(ctx.project, "settings", ...(item ? [SECTION, item] : [SECTION]));
}

const DIR = ".agent/memory/";
/** 找每个文件最近是谁写的，最多往回翻这么多版（每版一次读取）。 */
const WRITER_LOOKBACK = 30;
const WRITER_BATCH = 6;
const UPDATED = "memory.updated";

export function MemoryTab({ ctx }: { ctx: ProjectCtx }) {
  if (!ctx.memory) {
    return (
      <>
        <PageHead title="记忆" desc={DESC} />
        <SettingsNoAccess title="这个部署没有开项目记忆">
          要用的话，请联系 Band 管理员。
        </SettingsNoAccess>
      </>
    );
  }
  // 已删除：按事实说删了、到什么时候能恢复，不说「看不到 / 没权限」（走查分诊 R01b）
  if (ctx.project.deleted) {
    return (
      <>
        <PageHead title="记忆" desc={DESC} />
        <SettingsNoAccess title={deletedProjectText(ctx.project.deleted)}>
          记忆跟着项目一起停用了，恢复后才能看记忆。
        </SettingsNoAccess>
      </>
    );
  }
  if (!ctx.project.canReadThreads) {
    return (
      <>
        <PageHead title="记忆" desc={DESC} />
        <SettingsNoAccess title="看不到这个项目的记忆">
          记忆是从意见和回合里攒出来的，能读意见的人才能看。
        </SettingsNoAccess>
      </>
    );
  }
  return <Memory ctx={ctx} api={ctx.memory} />;
}

function Rest({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="band-memory-state rest">
      <i />
      <b>{title}</b>
      {children && <span>{children}</span>}
    </div>
  );
}

/** 谁存的：人写名字，Agent 写名字（Rondo 等）。 */
function authorName(members: readonly MemberView[], v: MemoryVersion): string {
  return memberName(members, v.author.id);
}

/** 草稿基于的那一版：版本号与那时每个文件的正文（用来判断别人后来改了哪些）。 */
interface Base {
  version: number;
  files: Map<string, string>;
}

type Notice = { tone: "ok" | "bad"; text: string } | null;

interface Kept {
  drafts: Map<string, Draft>;
  base: Base | null;
}

/**
 * 没保存的草稿和它基于的那一版存本标签页的 sessionStorage（按项目一份）：设置页换分区、回项目页再回来、
 * 刷新都会整页连同项目作用域重挂，作用域状态留不住。存不了（无痕、被禁）就只在内存里。
 * 关掉标签页才丢，所以有改动时 beforeunload 仍问一句。
 */
const KEPT_PREFIX = "band-memory:draft:";

function readKept(projectId: string): Kept {
  try {
    const raw = globalThis.sessionStorage?.getItem(KEPT_PREFIX + projectId);
    if (raw) {
      const j = JSON.parse(raw) as {
        drafts: [string, Draft][];
        base: { version: number; files: [string, string][] } | null;
      };
      return {
        drafts: new Map(j.drafts),
        base: j.base ? { version: j.base.version, files: new Map(j.base.files) } : null,
      };
    }
  } catch {
    // 读不了或内容坏了：当没有草稿
  }
  return { drafts: new Map(), base: null };
}

function writeKept(projectId: string, k: Kept): void {
  try {
    if (k.drafts.size === 0 && !k.base) {
      globalThis.sessionStorage?.removeItem(KEPT_PREFIX + projectId);
      return;
    }
    globalThis.sessionStorage?.setItem(
      KEPT_PREFIX + projectId,
      JSON.stringify({
        drafts: [...k.drafts],
        base: k.base ? { version: k.base.version, files: [...k.base.files] } : null,
      }),
    );
  } catch {
    // 存储满了或被禁：草稿只留在内存里
  }
}

function useKept(projectId: string): [Kept, (f: (k: Kept) => Kept) => void] {
  const [k, setK] = useState<Kept>(() => readKept(projectId));
  const update = (f: (k: Kept) => Kept) =>
    setK((cur) => {
      const next = f(cur);
      writeKept(projectId, next);
      return next;
    });
  return [k, update];
}

function Memory({ ctx, api }: { ctx: ProjectCtx; api: MemoryApi }) {
  const members = useMembers(ctx);
  const route = useRoute(ctx);
  const item = route.params.item;
  const linked = parseMemoryItem(item);
  const creating = item === NEW_ITEM;
  const opened = !creating && item !== undefined && linked === null ? item : null;
  const snap = useCtxData(ctx, () => api.current(), [api], UPDATED);
  const versions = useCtxData(ctx, () => api.versions(), [api], UPDATED);
  const [{ drafts, base }, updateKept] = useKept(ctx.project.id);
  const setDrafts = (next: Map<string, Draft> | ((m: Map<string, Draft>) => Map<string, Draft>)) =>
    updateKept((k) => ({ ...k, drafts: typeof next === "function" ? next(k.drafts) : next }));
  const setBase = (next: Base | null) => updateKept((k) => ({ ...k, base: next }));
  const [notice, setNotice] = useState<Notice>(null);
  const [lockedOut, setLockedOut] = useState(false);
  const [busy, setBusy] = useState(false);
  const member = ctx.project.access === "member";
  const readOnly = !member || lockedOut;

  const files = snap.data?.files ?? NO_FILES;
  const paths = visiblePaths(files, drafts);
  const dirty = dirtyPaths(files, drafts);
  const merged = mergedFiles(files, drafts);
  const problem = dirty.length > 0 ? memoryProblem(merged) : null;
  const stale = base !== null && dirty.length > 0 && (snap.data?.version ?? 0) > base.version;
  const clashes = stale && base ? overlapping(base.files, files, dirty) : [];

  // 每个文件最近一次是哪一版写的：从新到旧读版本详情，找齐当前文件就停
  const currentPaths = files.map((f) => f.path).join("\n");
  const writers = useCtxData(
    ctx,
    async () => {
      const list = (await api.versions()).slice(0, WRITER_LOOKBACK);
      const want = currentPaths ? currentPaths.split("\n") : [];
      const found: { version: MemoryVersion; changed: string[] }[] = [];
      const left = new Set(want);
      // 从新到旧一批一批并行读，找齐就停
      for (let i = 0; i < list.length && left.size > 0; i += WRITER_BATCH) {
        const batch = list.slice(i, i + WRITER_BATCH);
        const details = await Promise.all(batch.map((v) => api.version(v.version)));
        details.forEach((d, j) => {
          const v = batch[j];
          if (!v) return;
          const changed = d.changes.map((c) => c.path);
          for (const p of changed) left.delete(p);
          found.push({ version: v, changed });
        });
      }
      return lastWriters(found, want);
    },
    [api, currentPaths],
    UPDATED,
    // 按路径取：增删、保存文件时上一份对没变的文件仍然对，留着免得每个文件的「谁写的」闪空
    { keepPrevious: true },
  );

  // 有没保存的改动时离开页面先问一句
  const hasDirty = dirty.length > 0;
  // 改回原样以后不再有草稿：基于的版本跟着放掉，下次再改从那时的最新版算起，不误报「对方也改了」
  const loaded = Boolean(snap.data);
  const hasBase = base !== null;
  useEffect(() => {
    if (loaded && !hasDirty && hasBase) updateKept((k) => ({ ...k, base: null }));
  });
  useEffect(() => {
    if (!hasDirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDirty]);

  // 成功提示几秒后收起；失败的留着直到下一个动作
  useEffect(() => {
    if (notice?.tone !== "ok") return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const startBase = () => {
    if (base || !snap.data) return;
    setBase({ version: snap.data.version, files: new Map(files.map((f) => [f.path, f.content])) });
  };

  const edit = (path: string, next: Draft | null) => {
    startBase();
    setNotice(null);
    setDrafts((m) => {
      const out = new Map(m);
      if (next) out.set(path, next);
      else out.delete(path);
      return out;
    });
  };

  const goList = () => ctx.app.navigate({ page: PAGE, params: params(ctx) });
  const goFile = (path: string) => ctx.app.navigate({ page: PAGE, params: params(ctx, path) });
  const goHistory = (version?: number) =>
    ctx.app.navigate({
      page: PAGE,
      params: params(ctx, memoryItem(version ?? versions.data?.[0]?.version ?? 1)),
    });
  /** 新建一个文件：先放一份草稿，再进这个文件的编辑页（列表上的「新建文件」与 `/new` 同一条路）。 */
  const newFile = (path: string) => {
    edit(path, { content: `# ${path.replace(/\.md$/, "")}\n\n`, created: true });
    goFile(path);
  };

  const settle = (r: MemorySaveResult, ok: (version: number, unchanged: boolean) => string) => {
    snap.reload();
    versions.reload();
    if (r.ok) {
      setNotice({ tone: "ok", text: ok(r.version, r.unchanged) });
      return true;
    }
    if (r.code === "CONFLICT") {
      setNotice({
        tone: "bad",
        text: `没存上：这期间记忆已经到第 ${r.latestVersion} 版了。你的修改还在，看清上面的提示再存。`,
      });
    } else if (r.code === "INVALID") {
      setNotice({ tone: "bad", text: `没存上：${r.message}` });
    } else {
      setLockedOut(true);
      setNotice({ tone: "bad", text: "项目已归档或你已不是成员，记忆现在只读。" });
    }
    return false;
  };

  const save = async (path: string) => {
    if (!snap.data || busy || readOnly || dirty.length === 0 || problem) return;
    const removedNow = drafts.get(path)?.removed === true;
    setBusy(true);
    try {
      const r = await api.save({
        baseVersion: base?.version ?? snap.data.version,
        ...saveInput(files, drafts),
      });
      if (
        settle(r, (v, unchanged) =>
          unchanged ? "内容和现在一样，没有存新版本" : `已存为第 ${v} 版`,
        )
      ) {
        setDrafts(new Map());
        setBase(null);
        if (removedNow) goList();
      }
    } catch (e) {
      setNotice({ tone: "bad", text: `没存上：${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  };

  const act = async (kind: "revert" | "restore", v: number) => {
    if (busy || readOnly) return;
    setBusy(true);
    try {
      const r = kind === "revert" ? await api.revert(v) : await api.restore(v);
      settle(r, (nv, unchanged) =>
        unchanged
          ? "内容和现在一样，没有存新版本"
          : kind === "revert"
            ? `已撤回第 ${v} 版的改动，存为第 ${nv} 版`
            : `已恢复到第 ${v} 版，存为第 ${nv} 版`,
      );
    } catch (e) {
      setNotice({ tone: "bad", text: `没成功：${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  };

  const notes = (
    <>
      {readOnly && !lockedOut && (
        <output className="band-memory-note">这个项目现在只能查看，记忆改不了。</output>
      )}
      {stale && base && snap.data && (
        <div className="band-memory-stale" role="alert">
          <b>
            你改的时候，记忆存到了第 {snap.data.version} 版
            {snap.data.latest ? `（${authorName(members, snap.data.latest)}）` : ""}。
          </b>
          <span>
            {clashes.length > 0
              ? `${clashes.join("、")} 对方也改了，在最新版上继续会用你的内容覆盖它。`
              : "你改的文件对方没动，可以在最新版上继续。"}
          </span>
          <span className="band-memory-stale-acts">
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setDrafts(new Map());
                setBase(null);
                setNotice(null);
              }}
            >
              丢掉我的修改
            </button>
            <button
              type="button"
              className="btn primary sm"
              onClick={() => {
                setBase({
                  version: snap.data?.version ?? 0,
                  files: new Map(files.map((f) => [f.path, f.content])),
                });
                setNotice(null);
              }}
            >
              在最新版上继续
            </button>
          </span>
        </div>
      )}
      {notice && (
        <output className={`band-memory-notice ${notice.tone}`} aria-live="polite">
          {notice.text}
        </output>
      )}
    </>
  );

  if (!snap.data) {
    return (
      <>
        <PageHead title="记忆" desc={DESC} />
        {snap.error ? (
          <ErrorNote retry={snap.reload}>记忆没取到：{snap.error}</ErrorNote>
        ) : (
          <Loading text="正在读取项目记忆…" />
        )}
      </>
    );
  }

  // ── 历史（`/settings/memory/v<版本号>`）──────────────────────────────────────
  if (linked !== null) {
    return (
      <>
        <PageHead title="记忆的历史" desc="每存一次是一版；撤回和恢复都会存成新的一版。" />
        {notes}
        <History
          api={api}
          ctx={ctx}
          members={members}
          versions={versions.data}
          error={versions.error}
          reload={versions.reload}
          initial={linked}
          canWrite={!readOnly}
          busy={busy}
          onAct={act}
        />
      </>
    );
  }

  // ── 新增（`/settings/memory/new`）：只填名字，建好进这个文件写内容 ────────────────
  if (creating) {
    return (
      <>
        <PageHead title="新建文件" desc="只填名字；建好后在这个文件里写内容。" />
        {readOnly ? (
          <p className="band-sf-muted">
            {lockedOut ? "项目已归档或你已不是成员，记忆只读。" : "只有项目成员能新建记忆文件。"}
          </p>
        ) : (
          <NewFile taken={paths} onCreate={newFile} onCancel={goList} />
        )}
      </>
    );
  }

  // ── 详情（`/settings/memory/<文件名>`）──────────────────────────────────────
  if (opened !== null) {
    const draft = drafts.get(opened);
    const file = files.find((f) => f.path === opened);
    if (!draft && !file) {
      return (
        <>
          <PageHead title={opened} desc={`位置 ${DIR} · 项目里的 Agent 共用`} />
          <p className="band-sf-muted">这个文件不在了；可能已经被删掉。回到列表看现在的文件。</p>
        </>
      );
    }
    const value = draft && !draft.removed ? draft.content : (file?.content ?? "");
    const writer = writers.data?.get(opened);
    return (
      <>
        <PageHead title={opened} desc={`位置 ${DIR} · 项目里的 Agent 共用`} />
        {notes}
        <Editor
          key={opened}
          path={opened}
          value={value}
          removed={draft?.removed === true}
          created={draft?.created === true}
          dirty={isDirty(opened, files, drafts)}
          meta={
            writer
              ? `最近由 ${authorName(members, writer)} 写入 · ${stamp(writer.createdAt)}`
              : draft?.created
                ? "新文件，还没保存"
                : ""
          }
          readOnly={readOnly}
          busy={busy}
          problem={problem}
          dirtyCount={dirty.length}
          onChange={(content) =>
            edit(
              opened,
              file?.content === content && !draft?.created ? null : { ...draft, content },
            )
          }
          onDiscard={() => edit(opened, null)}
          onRemove={() => edit(opened, { content: value, removed: true })}
          onSave={() => void save(opened)}
        />
        <SettingsActions>
          <button
            type="button"
            className="btn"
            onClick={() => goHistory()}
            disabled={(versions.data?.length ?? 0) === 0}
          >
            看历史与差异{versions.data?.length ? ` · ${versions.data.length} 版` : ""}
          </button>
        </SettingsActions>
      </>
    );
  }

  // ── 列表（`/settings/memory`）───────────────────────────────────────────────
  // 入口只有这一条：跳 `/settings/memory/new`（和成员页「添加成员」同一模式），列表里不展开表单
  const addAction = readOnly ? undefined : (
    <a
      className="btn primary"
      href={href(ctx, NEW_ITEM)}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        ctx.app.navigate({ page: PAGE, params: params(ctx, NEW_ITEM) });
      }}
    >
      新建文件
    </a>
  );
  const versionCount = versions.data?.length ?? 0;
  return (
    <>
      <PageHead title="记忆" desc={DESC} action={paths.length === 0 ? undefined : addAction} />
      {notes}
      {paths.length === 0 ? (
        <Empty action={addAction}>
          还没有记忆。项目跑起来以后，Agent
          会把大家的沟通习惯、约定和术语自己记下来，下次工作时先读。你不用做什么。
        </Empty>
      ) : (
        <>
          <Rows label="记忆文件">
            {paths.map((p) => {
              const d = drafts.get(p);
              const w = writers.data?.get(p);
              const changed = isDirty(p, files, drafts);
              const state = d?.removed
                ? "保存后删除"
                : d?.created
                  ? "新建 · 没保存"
                  : changed
                    ? "改了 · 没保存"
                    : w
                      ? `${authorName(members, w)} · ${stamp(w.createdAt)}`
                      : "";
              return (
                <Row
                  key={p}
                  title={p}
                  mono
                  href={href(ctx, p)}
                  meta={state ? [state] : undefined}
                  onOpen={() => goFile(p)}
                />
              );
            })}
          </Rows>
          <div className="band-memory-hint">
            <span>
              位置 <code>{DIR}</code> · 项目里的 Agent 共用
            </span>
            <span className={problem ? "band-memory-over" : undefined}>{usageText(merged)}</span>
            <button
              type="button"
              className="band-memory-link"
              onClick={() => goHistory()}
              disabled={versionCount === 0}
            >
              历史{versionCount ? ` · ${versionCount} 版` : ""}
            </button>
          </div>
          <p className="band-sf-muted">只属于这个项目，换项目不带过去；别写密码和个人隐私。</p>
        </>
      )}
    </>
  );
}

const NO_FILES: MemoryFile[] = [];

function NewFile({
  taken,
  onCreate,
  onCancel,
}: {
  taken: readonly string[];
  onCreate(path: string): void;
  onCancel(): void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);

  const submit = () => {
    const r = fileName(name, taken);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    onCreate(r.path);
  };

  return (
    <SettingsForm onSubmit={submit}>
      <SettingsField label="新文件名" required error={error}>
        {(field) => (
          <span className="field-group field-host">
            <input
              {...field}
              ref={input}
              className="field bare band-memory-newinput"
              value={name}
              placeholder="例如 conventions"
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              onKeyDown={withImeGuard((e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  onCancel();
                }
              })}
            />
            <span className="field-affix" aria-hidden="true">
              .md
            </span>
          </span>
        )}
      </SettingsField>
      <SettingsActions end>
        <button type="button" className="btn ghost" onClick={onCancel}>
          取消
        </button>
        <button type="submit" className="btn primary">
          新建
        </button>
      </SettingsActions>
    </SettingsForm>
  );
}

function Editor({
  path,
  value,
  removed,
  created,
  dirty,
  meta,
  readOnly,
  busy,
  problem,
  dirtyCount,
  onChange,
  onDiscard,
  onRemove,
  onSave,
}: {
  path: string;
  value: string;
  removed: boolean;
  created: boolean;
  dirty: boolean;
  meta: string;
  readOnly: boolean;
  busy: boolean;
  problem: string | null;
  dirtyCount: number;
  onChange(content: string): void;
  onDiscard(): void;
  onRemove(): void;
  onSave(): void;
}) {
  const id = useId();
  const onKeyDown = withImeGuard((e: ReactKeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      onSave();
    }
  });
  const saveLabel = dirtyCount > 1 ? `保存 ${dirtyCount} 个文件` : "保存";
  return (
    <section className="band-memory-edit" aria-labelledby={id}>
      <div className="band-memory-edithead">
        <code id={id}>
          {DIR}
          {path}
        </code>
        {meta && <span>{meta}</span>}
      </div>
      {removed ? (
        <div className="band-memory-removed">
          <b>保存后会删掉这个文件</b>
          <span>删之前的内容留在历史里，需要时可以恢复。</span>
          <button type="button" className="btn sm" onClick={onDiscard}>
            不删了
          </button>
        </div>
      ) : readOnly ? (
        /* 只读时按 Markdown 显示（M3-47）：与编辑时的预览同参（breaks + document），写的和看的是同一副样子 */
        <div className="band-memory-view">
          <Markdown text={value} breaks density="document" />
        </div>
      ) : (
        /* ⌘S 保存挂在包裹层：键盘事件从 MarkdownInput 的文本框冒泡上来（它自己的 onKeyDown 只管 ⌘⇧P 切预览） */
        <div onKeyDown={onKeyDown}>
          <MarkdownInput
            value={value}
            onChange={onChange}
            label={`${path} 的内容`}
            minRows={10}
            breaks
            density="document"
          />
        </div>
      )}
      {problem && (
        <span className="band-memory-err" role="alert">
          存不下：{problem}
        </span>
      )}
      {!readOnly && (
        <div className="band-memory-editfoot">
          {!created && !removed && (
            <button type="button" className="btn ghost sm danger" onClick={onRemove}>
              删除文件
            </button>
          )}
          <span className="band-memory-spacer" />
          <button
            type="button"
            className="btn ghost sm"
            onClick={onDiscard}
            disabled={!dirty && !created}
          >
            {created ? "不要这个文件" : "撤销修改"}
          </button>
          <button
            type="button"
            className="btn primary sm"
            onClick={onSave}
            disabled={busy || dirtyCount === 0 || problem !== null}
            title="⌘S / Ctrl+S"
          >
            {busy ? "保存中…" : saveLabel}
          </button>
        </div>
      )}
    </section>
  );
}

// ─── 历史 ─────────────────────────────────────────────────────────────────────

function History({
  api,
  ctx,
  members,
  versions,
  error,
  reload,
  initial,
  canWrite,
  busy,
  onAct,
}: {
  api: MemoryApi;
  ctx: ProjectCtx;
  members: readonly MemberView[];
  versions: readonly MemoryVersion[] | undefined;
  error: string | null;
  reload(): void;
  /** 一进来先看哪一版；没有这一版时看最新的。 */
  initial: number | null;
  canWrite: boolean;
  busy: boolean;
  onAct(kind: "revert" | "restore", version: number): void;
}) {
  const [picked, setPicked] = useState<number | null>(initial);
  const latest = versions?.[0]?.version;
  const shown = picked !== null && versions?.some((v) => v.version === picked) ? picked : latest;
  const detail = useCtxData(
    ctx,
    async () => (shown === undefined ? null : api.version(shown)),
    [api, shown],
    UPDATED,
  );
  const order = useMemo(() => memberOrder(members), [members]);
  const agents = useMemo(
    () => members.filter((m) => m.actor.kind === "agent").map((m) => m.actor.id),
    [members],
  );
  const list = useRef<HTMLUListElement>(null);

  const onHistoryKey = withImeGuard((e: ReactKeyboardEvent) => {
    if (!versions?.length || shown === undefined) return;
    const i = versions.findIndex((v) => v.version === shown);
    const j =
      e.key === "ArrowDown"
        ? Math.min(versions.length - 1, i + 1)
        : e.key === "ArrowUp"
          ? Math.max(0, i - 1)
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? versions.length - 1
              : -1;
    if (j < 0) return;
    e.preventDefault();
    const v = versions[j]?.version;
    if (v === undefined) return;
    setPicked(v);
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(`[data-version="${v}"]`)?.focus(),
    );
  });

  return (
    <div className="band-memory-history">
      {!versions ? (
        error ? (
          <ErrorNote retry={reload}>历史没取到：{error}</ErrorNote>
        ) : (
          <Loading text="正在读取历史…" />
        )
      ) : versions.length === 0 ? (
        <Rest title="还没有历史">第一次有人或 Agent 写入记忆以后，每存一次是一版。</Rest>
      ) : (
        <div className="band-memory-grid">
          <ul
            ref={list}
            className="band-memory-versions"
            aria-label="版本"
            onKeyDown={onHistoryKey}
          >
            {versions.map((v) => (
              <li key={v.version}>
                <button
                  type="button"
                  className="band-memory-version"
                  data-version={v.version}
                  aria-current={v.version === shown}
                  tabIndex={v.version === shown ? 0 : -1}
                  onClick={() => setPicked(v.version)}
                >
                  <Avatar
                    id={v.author.id}
                    name={authorName(members, v)}
                    agent={v.author.kind === "agent"}
                    {...(v.author.kind === "agent"
                      ? { instrument: instrumentOf(v.author.id, agents) }
                      : {})}
                    order={order}
                    size="xs"
                    decorative
                  />
                  <span className="band-memory-fname">
                    <span>
                      第 {v.version} 版{v.version === latest ? " · 当前" : ""}
                    </span>
                    <span>
                      {authorName(members, v)} {actionText(v)} · {stamp(v.createdAt)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {/* 读失败走全站同一个出口；它自己是 alert，不放进 polite 的区块，免得念两遍 */}
          {detail.error && (!detail.data || detail.data.version.version !== shown) ? (
            <div className="band-memory-edit">
              <ErrorNote retry={detail.reload}>这一版没取到：{detail.error}</ErrorNote>
            </div>
          ) : (
            <section className="band-memory-edit" aria-live="polite">
              {!detail.data || detail.data.version.version !== shown ? (
                <Loading text="正在读取这一版…" />
              ) : (
                <>
                  <div className="band-memory-edithead">
                    <b>
                      第 {detail.data.version.version} 版 ·{" "}
                      {authorName(members, detail.data.version)} {actionText(detail.data.version)}
                    </b>
                    <span>{stamp(detail.data.version.createdAt)}</span>
                  </div>
                  {detail.data.version.rejectedFiles && (
                    <output className="band-memory-note">
                      这次回合还改了 {detail.data.version.rejectedFiles.join("、")}
                      ，和别的改动撞了，没采用；它交回的内容只留在这一版的记录里。
                    </output>
                  )}
                  {detail.data.changes.length === 0 ? (
                    <span className="band-memory-faint">这一版文件内容没有变化。</span>
                  ) : (
                    detail.data.changes.map((c) => (
                      <div key={c.path} className="band-memory-change">
                        <div className="band-memory-changehead">
                          <code>{c.path}</code>
                          <span>{CHANGE_TEXT[c.change]}</span>
                        </div>
                        <Diff blocks={foldDiff(lineDiff(c.before, c.after))} />
                      </div>
                    ))
                  )}
                  {canWrite && (
                    <div className="band-memory-editfoot">
                      <span className="band-memory-faint">
                        撤回和恢复都会存成新的一版，原来的版本还在。
                      </span>
                      <span className="band-memory-spacer" />
                      <button
                        type="button"
                        className="btn ghost sm"
                        disabled={busy}
                        onClick={() => detail.data && onAct("revert", detail.data.version.version)}
                      >
                        撤回这一版的改动
                      </button>
                      {detail.data.version.version !== latest && (
                        <button
                          type="button"
                          className="btn sm"
                          disabled={busy}
                          onClick={() =>
                            detail.data && onAct("restore", detail.data.version.version)
                          }
                        >
                          恢复到这一版
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

const CHANGE_TEXT = { added: "新建", modified: "修改", removed: "删除" } as const;

function Diff({ blocks }: { blocks: DiffBlock[] }) {
  return (
    <div className="band-memory-diff">
      {blocks.map((b, i) =>
        b.kind === "fold" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: 折叠块没有身份，位置就是身份
          <div key={i} className="band-memory-fold">
            … {b.count} 行没变
          </div>
        ) : (
          b.lines.map((l, j) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: 同一段 diff 里的行按位置区分
              key={`${i}-${j}`}
              className={`band-memory-line ${l.kind}`}
            >
              <span aria-hidden="true">
                {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
              </span>
              <span className="sr-only">
                {l.kind === "add" ? "加了：" : l.kind === "del" ? "删了：" : ""}
              </span>
              <span>{l.text || " "}</span>
            </div>
          ))
        ),
      )}
    </div>
  );
}
