import { Fragment, type ReactNode, type Ref } from "react";
import { Check, Search } from "lucide-react";

import { buildSessionTree } from "@/components/session-tree";
import { displayName } from "@/lib/account-display";
import type { AccountMeta, Session } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * 「新增关联会话」弹窗的**三步向导**骨架（006）：步骤模型、筛选、批量勾选作用域、
 * 请求代号守卫与三块布局（固定头部 / 单一滚动区 / 固定底部）。
 *
 * 为什么单独成模块：`add-linked-session-dialog.tsx` 已经在 `docs/ARCHITECTURE.md` 的
 * >500 行豁免表里，向导的纯逻辑与可复用的展示件搬到这里，弹窗只留「接线 + 状态机」。
 * 纯函数（步骤导航、筛选、批量作用域、请求代号）都可以直接用单测锁住，不必挂载整个
 * 弹窗——`DialogContent` 在关闭时不挂载，端到端渲染代价大且脆弱。
 */

/** 向导步骤序号：0 来源会话 / 1 目标账号 / 2 确认关联。 */
export type LinkedWizardStep = 0 | 1 | 2;

/** 一步的元数据：`step` 同时充当数组下标与「回看」判断依据。 */
export interface LinkedWizardStepMeta {
  step: LinkedWizardStep;
  key: "source" | "targets" | "confirm";
  label: string;
}

/**
 * 头部步骤指示的文案与顺序（与已确认原型一致）。
 *
 * 顺序即流程：来源会话（选来源 + 勾会话）→ 目标账号 → 确认关联（预览 / 迁移 / 执行）。
 */
export const LINKED_WIZARD_STEPS: readonly LinkedWizardStepMeta[] = [
  { step: 0, key: "source", label: "来源会话" },
  { step: 1, key: "targets", label: "目标账号" },
  { step: 2, key: "confirm", label: "确认关联" },
];

/** 最后一步（确认关联）的序号。单测断言它等于 `LINKED_WIZARD_STEPS.length - 1`。 */
export const LINKED_WIZARD_LAST_STEP: LinkedWizardStep = 2;

/** 步骤在头部指示里的状态：已走过 / 当前 / 未到。 */
export type LinkedWizardStepState = "done" | "current" | "todo";

/** 某一步在头部指示里的状态（纯比较，不读任何外部状态）。 */
export function wizardStepState(index: LinkedWizardStep, current: LinkedWizardStep): LinkedWizardStepState {
  if (index < current) return "done";
  if (index === current) return "current";
  return "todo";
}

/**
 * 头部步骤能否点击跳转。
 *
 * 只允许**回看已经走过的步骤**：往前必须走「下一步」，因为那一步有前置校验
 * （至少勾一个会话 / 至少选一个目标），从头部直跳会绕过校验落到一个空页面上。
 */
export function canJumpToStep(index: LinkedWizardStep, current: LinkedWizardStep): boolean {
  return index < current;
}

/** 步骤导航的动作：往前（下一步）或往后（上一步）。 */
export type LinkedWizardNavAction = "next" | "back";

/**
 * 步骤导航判定：返回要去的步骤；`null` = 这一步走不了（状态不变）。
 *
 * 三条规则：
 * - `busy`（正在搬运会话）时任何切步都拒绝——中途换步骤会让人以为可以改勾选；
 * - 往前需要 `canAdvance`（当前步骤的前置条件已满足），并且不能越过最后一步；
 * - 往后（上一步）始终允许，**不清任何选择**——「返回保留有效选择」。
 */
export function resolveWizardNavigation(input: {
  step: LinkedWizardStep;
  action: LinkedWizardNavAction;
  busy: boolean;
  /** 当前步骤能否进入下一步（步骤 0 = 有来源且勾了会话；步骤 1 = 至少一个目标）。 */
  canAdvance: boolean;
}): LinkedWizardStep | null {
  const { step, action, busy, canAdvance } = input;
  if (busy) return null;
  if (action === "back") {
    if (step === 0) return null;
    return step === 2 ? 1 : 0;
  }
  if (!canAdvance) return null;
  if (step === 0) return 1;
  if (step === 1) return 2;
  return null;
}

/**
 * 在步骤一里重新挑来源账号时，是否要作废已有选择。
 *
 * 选回**同一个**账号 = 用户只是想回看会话树，已有勾选仍然有效，保留；
 * 换一个账号 = 旧勾选在新来源里没有意义（甚至 id 根本不认识），必须整批作废。
 */
export function sourcePickResetsSelection(currentSourceId: string, nextSourceId: string): boolean {
  return currentSourceId !== nextSourceId;
}

/**
 * 最新优先的请求代号（竞态守卫）。
 *
 * 预览 / 会话读取 / 复制都可能被下一次操作打断：勾选变化很快、关窗后又重开、换目标账号
 * 时上一发还在路上。用**同一套**代号机制取代散落的 `ref += 1`，晚到的旧响应一律丢弃，
 * 不会覆盖新判定，也不会写回下一次打开的弹窗。
 */
export interface RequestSequencer {
  /** 开始一次新请求并返回它的代号：此前所有在途请求同时失效。 */
  start(): number;
  /** 作废全部在途请求（关窗 / 换来源 / 新预填时用）。 */
  invalidate(): void;
  /** 该代号是否仍是最新一次请求（= 结果可以落地）。 */
  isCurrent(token: number): boolean;
}

/** 造一个请求代号守卫（见 {@link RequestSequencer}）。 */
export function createRequestSequencer(): RequestSequencer {
  let latest = 0;
  return {
    start: () => {
      latest += 1;
      return latest;
    },
    invalidate: () => {
      latest += 1;
    },
    isCurrent: (token) => token === latest,
  };
}

/**
 * 账号搜索：按**显示名**（备注 / 昵称 / 邮箱 / uid，口径统一在 `displayName`）匹配，
 * 大小写不敏感、忽略首尾空白。空查询返回全部（保持原顺序）。
 */
export function filterAccountsByQuery(accounts: readonly AccountMeta[], query: string): AccountMeta[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...accounts];
  return accounts.filter((account) => displayName(account).toLowerCase().includes(needle));
}

/**
 * 会话搜索：标题 / 工作目录 / 空间名任一包含关键词即命中，大小写不敏感。
 *
 * 连工作目录与空间名一起匹配是为了让「搜项目名把该项目下的会话都找出来」可行——
 * 会话行本身只显示标题，只搜标题会让这类查询看起来「找不到东西」。
 */
export function filterSessionsByQuery(sessions: readonly Session[], query: string): Session[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...sessions];
  return sessions.filter((session) => {
    const title = session.title.toLowerCase();
    const cwd = session.cwd.trim().toLowerCase();
    const spaceName = (session.spaceName ?? "").toLowerCase();
    return title.includes(needle) || cwd.includes(needle) || spaceName.includes(needle);
  });
}

/** 会话勾选的批量动作。 */
export type SessionBatchAction = "all" | "invert" | "clear";

/**
 * 会话批量勾选：**作用域只有 `scopeIds`（= 当前筛选结果）**。
 *
 * 作用域外的勾选一条都不动（筛选后点「反选」不该把看不见的勾选也翻掉，「清空」也不该
 * 悄悄清掉筛选外的选择）。空查询时作用域就是全部会话，行为与「全选 / 反选 / 清空全部」
 * 一致。
 */
export function applyBatchSelection(
  scopeIds: readonly string[],
  current: ReadonlySet<string>,
  action: SessionBatchAction,
): Set<string> {
  const next = new Set(current);
  if (action === "all") {
    for (const id of scopeIds) next.add(id);
    return next;
  }
  if (action === "clear") {
    for (const id of scopeIds) next.delete(id);
    return next;
  }
  for (const id of scopeIds) {
    if (next.has(id)) next.delete(id);
    else next.add(id);
  }
  return next;
}

/**
 * 会话树里的全部分组键（任务 / 空间 两个种类 + 每个空间分组）。
 *
 * 搜索命中后用它把分组默认展开：不展开的话搜索结果全藏在折叠的组里，用户会以为
 * 「搜不到」。复用 `buildSessionTree` 保证键与树本身同源。
 */
export function treeGroupKeys(sessions: readonly Session[]): string[] {
  return buildSessionTree([...sessions]).flatMap((kind) => [
    kind.key,
    ...(kind.spaces?.map((space) => space.key) ?? []),
  ]);
}

/** 头部步骤指示（三步 + 连接线；走过的步骤可点击回看）。 */
export function LinkedWizardSteps({
  step,
  onSelect,
  disabled = false,
}: {
  step: LinkedWizardStep;
  onSelect?: (target: LinkedWizardStep) => void;
  disabled?: boolean;
}) {
  return (
    <nav
      data-slot="linked-wizard-steps"
      aria-label="关联步骤"
      className="flex min-w-0 items-center gap-1 pt-1 sm:gap-2"
    >
      {LINKED_WIZARD_STEPS.map((meta, index) => {
        const state = wizardStepState(meta.step, step);
        const clickable = !disabled && canJumpToStep(meta.step, step) && onSelect !== undefined;
        return (
          <Fragment key={meta.key}>
            {index > 0 && <span aria-hidden className="h-px min-w-2 flex-1 bg-border" />}
            <button
              type="button"
              data-slot="linked-wizard-step"
              data-step={meta.key}
              data-state={state}
              aria-current={state === "current" ? "step" : undefined}
              disabled={!clickable}
              onClick={() => {
                if (clickable) onSelect?.(meta.step);
              }}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded text-xs font-medium disabled:cursor-default sm:text-sm",
                state === "todo" ? "text-muted-foreground" : "text-primary",
              )}
            >
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] leading-none",
                  state === "current"
                    ? "bg-primary text-primary-foreground"
                    : state === "done"
                      ? "bg-primary/15 text-primary"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {state === "done" ? <Check className="size-3" aria-hidden /> : index + 1}
              </span>
              <span className="whitespace-nowrap">{meta.label}</span>
            </button>
          </Fragment>
        );
      })}
    </nav>
  );
}

/** 步骤内的搜索框（会话搜索 / 账号搜索共用，样式随主题）。 */
export function LinkedWizardSearch({
  value,
  onChange,
  placeholder,
  label,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** 无障碍名（输入框没有可见 label）。 */
  label: string;
  disabled?: boolean;
}) {
  return (
    <label
      data-slot="linked-wizard-search"
      className="flex min-w-0 items-center gap-2 rounded-[9px] border border-input bg-background px-2.5 py-1.5 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30"
    >
      <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <input
        type="search"
        className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground disabled:opacity-60 sm:text-sm"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

/** 批量操作栏里的一个动作（全选 / 反选 / 清空）。 */
export interface LinkedWizardBatchAction {
  key: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

/**
 * 批量操作栏：候选计数 + 批量动作 + 已选计数。
 *
 * `scopeNote` 是**作用范围说明**：筛选生效时必须显示「批量操作只作用于当前筛选结果」，
 * 否则用户会以为「清空」清掉的是全部勾选（实际只清筛选出来的那批）。
 */
export function LinkedWizardBatchBar({
  countText,
  selectedText,
  scopeNote,
  actions = [],
}: {
  countText: string;
  selectedText: string;
  scopeNote?: string | null;
  actions?: readonly LinkedWizardBatchAction[];
}) {
  return (
    <div data-slot="linked-wizard-batch" className="space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
        <span className="tabular-nums">{countText}</span>
        <span className="flex items-center gap-2">
          {actions.map((action) => (
            <button
              key={action.key}
              type="button"
              className="cursor-pointer tabular-nums hover:text-foreground disabled:cursor-default disabled:opacity-50 disabled:hover:text-muted-foreground"
              disabled={action.disabled}
              onClick={action.onClick}
            >
              {action.label}
            </button>
          ))}
          <span className="tabular-nums font-medium text-foreground">{selectedText}</span>
        </span>
      </div>
      {scopeNote ? (
        <p data-slot="linked-wizard-batch-scope" className="text-[11px] text-warning">
          {scopeNote}
        </p>
      ) : null}
    </div>
  );
}

/**
 * 三步向导的骨架：**固定头部 + 固定底部 + 中间唯一滚动区**。
 *
 * 为什么中间只有这一个滚动容器：弹窗高度固定后，头部（标题 / 步骤）与底部（摘要 / 按钮）
 * 不参与滚动，中间只有一个 `overflow-y-auto`；会话树自己不再设 `max-height`（见
 * `SessionTreeList` 的 `scrollable` prop），因此不会出现嵌套双滚动条，切步时也不会
 * 因为内容变高把整窗顶下去。
 */
export function LinkedWizardLayout({
  header,
  toolbar,
  footer,
  scrollRef,
  children,
}: {
  header: ReactNode;
  /** 步骤内的工具区（标题 / 搜索 / 批量栏）：同样固定在滚动区之上。 */
  toolbar?: ReactNode;
  footer: ReactNode;
  /** 中间滚动区（切步时调用方把它 `scrollTop` 归零，回到顶部）。 */
  scrollRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div data-slot="linked-wizard" className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        data-slot="linked-wizard-header"
        className="shrink-0 space-y-2 border-b border-border/60 px-5 pt-4 pb-3 sm:px-6"
      >
        {header}
      </div>
      {toolbar ? (
        <div data-slot="linked-wizard-toolbar" className="shrink-0 space-y-2 px-5 pt-3 pb-1 sm:px-6">
          {toolbar}
        </div>
      ) : null}
      <div
        data-slot="linked-wizard-scroll"
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-3 sm:px-6"
      >
        {children}
      </div>
      <div
        data-slot="linked-wizard-footer"
        className="shrink-0 border-t border-border/60 px-5 py-3 sm:px-6"
      >
        {footer}
      </div>
    </div>
  );
}
