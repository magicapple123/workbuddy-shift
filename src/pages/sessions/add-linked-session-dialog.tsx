import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Link2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { DemoAction } from "@/components/demo-action";
import { LargeSessionConfirmDialog } from "@/components/switch-account-dialog/large-session-confirm-dialog";
import { needsConfirmOf } from "@/components/switch-account-dialog/large-session-confirm";
import { SessionTreeList } from "@/components/session-tree";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { displayName } from "@/lib/account-display";
import * as api from "@/lib/api";
import { notifyFailure } from "@/lib/failure-notice";
import { toggleGroupSelection, toggleSessionSelection, toggleSetKey } from "@/lib/session-selection";
import { SESSION_USAGE_ATTRIBUTION_TOAST } from "@/lib/session-usage-copy";
import type {
  AccountMeta,
  NeedsConfirmItem,
  Session,
  SessionCopyPreview,
  SessionGroupClient,
  WbVariant,
} from "@/lib/types";
import { useAccountsStore } from "@/stores/accounts";
import { accountVariant } from "@/lib/variant";
import { LINKED_TREE_MIN_H } from "./constants";
import { LinkedAccountGrid } from "./add-linked-account-grid";
import {
  linkedCopyBusyLabel,
  linkedCopyMigrateHint,
  linkedCopyPrimaryLabel,
  linkedCopySubmitSummary,
} from "./add-linked-copy-labels";
import { LinkedReviewStep } from "./add-linked-review-step";
import { LinkedAuxBlocked, LinkedTargetResults } from "./add-linked-target-results";
import {
  LINKED_WIZARD_LAST_STEP,
  LinkedWizardBatchBar,
  LinkedWizardLayout,
  LinkedWizardSearch,
  LinkedWizardSteps,
  applyBatchSelection,
  createRequestSequencer,
  filterAccountsByQuery,
  filterSessionsByQuery,
  resolveWizardNavigation,
  sourcePickResetsSelection,
  treeGroupKeys,
  type LinkedWizardStep,
  type SessionBatchAction,
} from "./add-linked-wizard";
import { shouldAskToDrop, skippedLineNotes, type DamagedLineHint } from "./damaged-line-confirm";
import { SkipDamagedLineDialog } from "./skip-damaged-line-dialog";
import {
  linkedSessionAccountLabel,
  linkedSessionCopyFailureToast,
  linkedSessionCopyKind,
  linkedSessionEditorLabel,
  linkedSessionEmptySessionsHint,
  linkedSessionNeedsRestartPrecheck,
  linkedSessionScopesTargets,
  linkedSessionTargetHint,
  linkedSessionTargetOptions,
} from "./linked-session";
import {
  applyTargetBatch,
  classifyWorkbuddyReport,
  failedTargetResult,
  mergeTargetResults,
  migratableIds,
  migrateDisabledReason,
  pruneMigrateIds,
  toggleTarget,
  type TargetBatchAction,
  type TargetCopyResult,
} from "./add-linked-targets";

/** 预览汇总与用量归属说明的实现在 `./add-linked-review-step`，这里原样转出。 */
export { SessionUsageAttributionNote, copyPlanSummary } from "./add-linked-review-step";

/**
 * 右上角「新增关联会话」弹窗（与切号弹窗同构）：三步向导——
 * ① 来源会话（直接列来源账号 → 可搜索会话树 + 批量勾选）→
 * ② 目标账号（双列账号网格、搜索、全选 / 反选 / 清空，筛选后批量只作用于当前筛选结果）→
 * ③ 确认关联（真实来源 / 目标 / 数量 + 新增 · 复用 · 待核验预览 + 迁移勾选 + 附加内容）。
 *
 * 头部（标题 + 步骤）与底部（摘要 + 按钮）固定，中间只有一条纵向滚动区（会话树不再自带
 * 滚动，见 `SessionTreeList` 的 `scrollable`），切步时滚动区回到顶部、整窗高度不变。
 * 「返回保留有效选择；换来源作废失效选择；改目标重新校验预览；旧预览响应不得覆盖新结果」。
 *
 * 四个客户端都开放这个入口，但后端入口分三类（见 `./linked-session`）：
 * - WorkBuddy 走 `copySessionsCross`（按账号档位选库，源与目标都可跨档）；
 * - CodeBuddy IDE 走 `copyLinkedSessions` + `variantScope`（两个 IDE 共用一棵会话树，
 *   档位决定关联命名空间；IDE 运行中直接拒绝，不参与「关闭并重开」）；
 * - VS Code / JetBrains 插件走 `copyLinkedSessions`，运行中需「关闭并重开宿主」授权。
 *
 * 三个入口都会在复制后建立关联：不做「只复制不建关联」的降级——关联断了用户会以为同步成功。
 */
export function AddLinkedSessionDialog({ client, variantScope, disabled, onDone, requestRestartConfirm, prefill, onPrefillConsumed }: {
  client: SessionGroupClient;
  /** 仅 CodeBuddy IDE 使用：当前页面选中的档位（其余客户端忽略）。 */
  variantScope?: WbVariant;
  disabled: boolean;
  onDone: () => void;
  /** 插件侧运行中：请求页面统一的「关闭并重开」确认框；用户确认后执行 `run`。 */
  requestRestartConfirm: (actionLabel: string, run: () => Promise<void>) => void;
  /**
   * 外部预填（issue #3 的「重新复制并重建关联」用）：非空时自动打开弹窗并预选来源 / 目标账号；
   * `null` / 省略 = 走原有的手动路径（点页头按钮打开）。
   *
   * 只预选账号，**不预选会话**：复制哪几个会话必须由用户自己勾选，这里不替他决定。
   */
  prefill?: { sourceAccountId: string; targetAccountId: string } | null;
  /** 弹窗关闭时通知调用方清空预填，避免下一次手动打开还带着上一次的账号。 */
  onPrefillConsumed?: () => void;
}) {
  const accounts = useAccountsStore((state) => state.accounts);
  const [open, setOpen] = useState(false);
  /** 向导当前步骤：0 来源会话 / 1 目标账号 / 2 确认关联。 */
  const [step, setStep] = useState<LinkedWizardStep>(0);
  /** 步骤一里的子视图：`true` = 在账号网格里挑来源，`false` = 已选好来源、在勾会话。 */
  const [pickingSource, setPickingSource] = useState(true);
  /** 两个搜索框（换步时清空：新的一步是另一批候选）。 */
  const [sessionQuery, setSessionQuery] = useState("");
  const [targetQuery, setTargetQuery] = useState("");
  /** 中间滚动区：切步时把 `scrollTop` 归零，避免上一页的滚动位置带过来。 */
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [sourceAccountId, setSourceAccountId] = useState("");
  /** 目标账号勾选集合（ISS-08）：WorkBuddy 可多选，按勾选顺序逐目标复制；其余客户端单选。 */
  const [targetAccountIds, setTargetAccountIds] = useState<string[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState("");
  /** 插件侧数据目录：`null` = 未找到（与「该账号无会话」区分）；`undefined` = 返回未携带该字段。 */
  const [dataRoot, setDataRoot] = useState<string | null | undefined>(undefined);
  /** 勾选 / 展开集合由调用方持有（会话树契约），执行时一次提交全部勾选。 */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  /**
   * 账本写入失败（可显式忽略）：`count` 是可忽略的会话数。
   * 忽略是**不可逆**选择——副本永久不含用量与中断记录，不做后台补写，所以必须点一次确认。
   */
  const [auxBlocked, setAuxBlocked] = useState<{ count: number; retryTargetId?: string } | null>(null);
  /** 逐目标回执（ISS-08）：每个目标一份独立结果，失败项可单独重试。 */
  const [targetResults, setTargetResults] = useState<TargetCopyResult[]>([]);
  /**
   * 「同时复制工作记忆（MEMORY.md）」（issue #209）：**按操作勾选、默认不勾**。
   * 不勾时后端连源文件都不读，报告里也不会出现 `memory` 字段。
   */
  const [copyMemory, setCopyMemory] = useState(false);
  /**
   * 复制 / 迁移预览（issue #59）：后端判定"这次会复用还是新增"以及逐条能否迁移。
   *
   * `null` = 还没有可展示的判定（未选目标 / 未勾选 / 插件客户端不适用 / 预览失败 / 正在核验）。
   * 预览只读且**不阻断**复制：拿不到判定时仍可照旧复制，后端执行时会逐条再校验。
   */
  const [copyPreview, setCopyPreview] = useState<SessionCopyPreview | null>(null);
  /** 预览请求在途（第三步据此显示「正在核验这次会怎样…」而不是"拿不到预览"）。 */
  const [previewLoading, setPreviewLoading] = useState(false);
  /** 预览请求代号：勾选 / 目标变化很快，晚到的旧结果不得覆盖新判定。 */
  const previewSeq = useRef(createRequestSequencer());
  /** 源会话读取代号：换来源后晚到的旧响应不得写进新来源的会话树。 */
  const sessionsSeq = useRef(createRequestSequencer());
  /** 复制请求代号：关窗换代后，晚到的结果不得再关闭或改写当前这次弹窗。 */
  const copySeq = useRef(createRequestSequencer());
  /**
   * 用户逐条勾选「迁移」的会话（默认空 = 只复制）。
   *
   * 只有 `migration.allowed` 的项能进这个集合：预览变化时按最新判定重建，绝不让一个
   * 已经变成"待核验"的会话继续留在迁移勾选里。
   */
  const [migrateIds, setMigrateIds] = useState<Set<string>>(new Set());
  /**
   * 「跳过坏行」的二次确认（方案 T1d 第 3 条）：`null` = 没有待确认项。
   *
   * 只有后端诊断能被 `parseDamagedLine` 解析出**行号 + 该行字节数**且不是末行时才置位；
   * 解析不出来就不弹框（保持原来的错误提示），宁可少一个入口也不要误导用户去丢数据。
   * `retry` 是「同一次复制 + dropDamagedLines」的闭包，取消时直接丢弃、不发任何请求。
   */
  const [dropConfirm, setDropConfirm] = useState<{ hint: DamagedLineHint; retry: () => void } | null>(null);
  /**
   * 大文件预检二次确认（ISS-04）：`null` = 没有待确认项。
   *
   * 回执有待确认项时拦下，`retry` 是「同一次复制 + confirmLargeSessions=true」的闭包；
   * 取消时直接丢弃、不发第二次请求。
   */
  const [largeConfirm, setLargeConfirm] = useState<{ items: NeedsConfirmItem[]; retry: () => void } | null>(null);
  // WorkBuddy 国际版暂不支持会话复制（ISS-04）：国际版账号不出现在来源/目标候选中。
  const hasWorkbuddyAiAccount = client === "workbuddy" && accounts.some((account) => accountVariant(account) === "ai");
  const workbuddyAccounts = client === "workbuddy"
    ? accounts.filter((account) => accountVariant(account) !== "ai")
    : accounts;
  const sourceAccount = workbuddyAccounts.find((account) => account.id === sourceAccountId) ?? null;
  // 单选/旧流程沿用「第一个勾选目标」作为预览与插件接口的入参；多选时它只是展示用途。
  const targetAccountId = targetAccountIds[0] ?? "";
  const targetAccount = workbuddyAccounts.find((account) => account.id === targetAccountId) ?? null;
  const kind = linkedSessionCopyKind(client);
  /** 只有 WorkBuddy 的 `copySessionsCross` 走前端多目标循环；插件 / IDE 接口仍是单目标。 */
  const multiTargetCapable = kind === "workbuddy";
  /** 多选目标时迁移禁用：迁移会把会话从来源移除，多目标语义不成立。 */
  const migrateLockedReason = migrateDisabledReason(targetAccountIds.length);
  // 目标候选：排除来源账号；WorkBuddy 排除国际版账号；CodeBuddy IDE 下再按当前档位收窄
  // （跨档登记会建到另一个档位的组里，用户在刚刷新的列表里将看不到这个组）。其余客户端
  // 不按档位过滤。WorkBuddy 的过滤在 linkedSessionTargetOptions 内统一处理。
  const targetOptions = linkedSessionTargetOptions(workbuddyAccounts, {
    client,
    sourceAccountId,
    variantScope,
  });
  /** 目标账号区的说明：没有可用目标账号时必须给原因（选择器此时是禁用的）。 */
  const targetHint = linkedSessionTargetHint({
    client,
    sourceAccountId,
    targetCount: targetOptions.length,
    variantScope,
    hasWorkbuddyAiAccount,
  });
  /** 宿主名（成功提示 / 重开失败提示里要指名是哪个客户端）。 */
  const editorLabel = linkedSessionEditorLabel(client);
  /** 弹窗文案用：来源账号的客户端称呼。 */
  const clientAccountLabel = linkedSessionAccountLabel(client);
  /** 本次复制请求要带上的档位：只有 CodeBuddy IDE 需要，其余客户端不传（后端会拒绝多余档位）。 */
  const copyVariantScope = linkedSessionScopesTargets(client) ? variantScope : undefined;
  /** 步骤一是否在账号网格：还没选来源，或点了「更换账号」回看。 */
  const showSourceGrid = pickingSource || !sourceAccountId;
  /** 会话语义上的候选（搜索后）：批量勾选与「无匹配」判断都用它。 */
  const visibleSessions = useMemo(() => filterSessionsByQuery(sessions, sessionQuery), [sessions, sessionQuery]);
  /** 目标语义上的候选（搜索后）：批量勾选的作用域就是它。 */
  const visibleTargets = filterAccountsByQuery(targetOptions, targetQuery);
  /** 来源 / 目标显示名（第三步摘要与回执列表用；不存在的账号退回 id）。 */
  const targetNames = targetAccountIds.map((id) => {
    const account = workbuddyAccounts.find((item) => item.id === id);
    return account ? displayName(account) : id;
  });
  /** 页脚摘要用的目标称呼：多选时是「N 个目标账号」，单选时是账号名。 */
  const targetLabel =
    multiTargetCapable && targetAccountIds.length > 1
      ? `${targetAccountIds.length} 个目标账号`
      : targetAccount ? displayName(targetAccount) : "";

  async function loadSessions(account: AccountMeta) {
    const seq = sessionsSeq.current;
    const token = seq.start();
    setSessionsLoading(true);
    setSessionsError("");
    try {
      const result = await api.listAccountSessions(account.id, client);
      if (!seq.isCurrent(token)) return;
      // 插件会话没有工作目录概念（只有 workspaceHash）：补空 cwd，交给会话树平铺展示。
      setSessions(result.sessions.map((session) => ({ ...session, cwd: session.cwd ?? "" })));
      setDataRoot(result.dataRoot);
    } catch (error) {
      if (!seq.isCurrent(token)) return;
      setSessions([]);
      setSessionsError(api.asError(error));
    } finally {
      if (seq.isCurrent(token)) setSessionsLoading(false);
    }
  }
  // 换来源账号：作废在途请求，勾选 / 展开 / 目标账号全部重来，源会话按新账号重新加载。
  function changeSource(id: string) {
    sessionsSeq.current.invalidate();
    previewSeq.current.invalidate();
    setSourceAccountId(id);
    setTargetAccountIds([]);
    setTargetResults([]);
    setSessions([]);
    setSessionsError("");
    setSelected(new Set());
    setExpanded(new Set());
    // 换来源账号 = 换一批会话：预览判定与迁移勾选全部作废（旧 id 在新来源里没有意义）。
    setCopyPreview(null);
    setPreviewLoading(false);
    setMigrateIds(new Set());
    // 搜索词只对上一批候选有意义：换一批就清掉，避免新列表被旧关键词筛空。
    setSessionQuery("");
    setTargetQuery("");
    setSessionsLoading(false);
    const account = workbuddyAccounts.find((item) => item.id === id);
    if (account) void loadSessions(account);
  }
  /**
   * 步骤一选中来源账号。
   *
   * 选回**同一个**账号 = 用户只是回看会话树，已有勾选 / 目标全部保留（「返回保留有效选择」）；
   * 换账号 = 旧选择在新来源里没有意义，走 {@link changeSource} 整批作废。
   */
  function chooseSource(accountId: string) {
    if (busy) return;
    setPickingSource(false);
    if (!sourcePickResetsSelection(sourceAccountId, accountId)) return;
    changeSource(accountId);
  }
  // 预填消费：账号库与读取函数每次渲染都会变，用 ref 取最新值——把它们放进依赖会让
  // 「复制后刷新账号库」把用户已经改过的来源 / 目标覆盖回去。依赖只留 `prefill`
  // （它变成非空 = 有一次新的预填请求）。
  const accountsRef = useRef(workbuddyAccounts);
  accountsRef.current = workbuddyAccounts;
  const loadSessionsRef = useRef(loadSessions);
  loadSessionsRef.current = loadSessions;
  useEffect(() => {
    if (!prefill) return;
    // 与手动打开同一套复位：作废在途请求、清空勾选，再按预填项落座。
    sessionsSeq.current.invalidate();
    copySeq.current.invalidate();
    previewSeq.current.invalidate();
    setSessionsLoading(false);
    setPreviewLoading(false);
    setBusy(false);
    setSessions([]);
    setSessionsError("");
    setSelected(new Set());
    setExpanded(new Set());
    setCopyMemory(false);
    setCopyPreview(null);
    setMigrateIds(new Set());
    setTargetResults([]);
    // 预填已经选好来源，直接进「勾会话」这一步（不落在账号网格上）。
    setStep(0);
    setPickingSource(false);
    setSessionQuery("");
    setTargetQuery("");
    setSourceAccountId(prefill.sourceAccountId);
    setTargetAccountIds(prefill.targetAccountId ? [prefill.targetAccountId] : []);
    setOpen(true);
    const account = accountsRef.current.find((item) => item.id === prefill.sourceAccountId);
    if (account) void loadSessionsRef.current(account);
  }, [prefill]);
  // 切步 / 切换「选来源 · 勾会话」子视图后，中间滚动区回到顶部；头部底部固定、整窗定高，
  // 所以前后切换不会出现整窗跳动。
  useEffect(() => {
    if (!open) return;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [open, step, pickingSource]);
  // 搜索命中后把分组默认展开：会话树默认折叠，不展开的话命中项全藏在组里，看起来像搜不到。
  // 只在真的新增了键时才写 state（否则每次渲染都换 Set 会造成无意义的更新）。
  useEffect(() => {
    if (sessionQuery.trim() === "" || visibleSessions.length === 0) return;
    const keys = treeGroupKeys(visibleSessions);
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const key of keys) next.add(key);
      return next.size === prev.size ? prev : next;
    });
  }, [sessionQuery, visibleSessions]);
  function blockDismissWhileBusy(event: { preventDefault: () => void }) {
    // 遮罩写明执行中不可关闭；只藏关闭按钮挡不住 Esc 和点遮罩。
    if (busy) event.preventDefault();
  }
  /** 关闭弹窗并消费预填：预填只对「这一次」打开有效，下次手动打开回到干净状态。 */
  function closeAndConsume() {
    sessionsSeq.current.invalidate();
    setSessionsLoading(false);
    setOpen(false);
    onPrefillConsumed?.();
  }
  function openChange(next: boolean) {
    if (!next) {
      if (busy) return;
      // 关闭时作废在途的会话读取、预览与复制回写：晚到结果不得写回下一次打开。
      copySeq.current.invalidate();
      previewSeq.current.invalidate();
      closeAndConsume();
      return;
    }
    // 重新打开回到干净状态：来源 / 目标 / 勾选都重选，不复用上一次的会话列表。
    sessionsSeq.current.invalidate();
    copySeq.current.invalidate();
    previewSeq.current.invalidate();
    setSessionsLoading(false);
    setPreviewLoading(false);
    setBusy(false);
    setSourceAccountId("");
    setTargetAccountIds([]);
    setTargetResults([]);
    setSessions([]);
    setSessionsError("");
    setSelected(new Set());
    setExpanded(new Set());
    // 换来源账号 = 换一份工作记忆：勾选状态回到默认（不勾），避免误带上一份记忆。
    setCopyMemory(false);
    setCopyPreview(null);
    setMigrateIds(new Set());
    setStep(0);
    setPickingSource(true);
    setSessionQuery("");
    setTargetQuery("");
    setOpen(true);
  }
  /** 切到指定步骤：清掉入口搜索词（换一步就是换一批候选）。滚动区归零由上面的 effect 负责。 */
  function goToStep(next: LinkedWizardStep) {
    if (next === step) return;
    setSessionQuery("");
    setTargetQuery("");
    setStep(next);
  }
  /** 当前步骤能否前进：步骤一是「有来源且勾了会话」，步骤二是「至少一个目标」。 */
  const canAdvance = step === 0
    ? Boolean(sourceAccount) && selected.size > 0
    : targetAccountIds.length > 0;
  /** 提交条件（既有口径，一字未改）：来源 / 目标 / 会话齐备，且目标不同源。 */
  const canSubmit = Boolean(sourceAccount) && targetAccountIds.length > 0 && sourceAccount?.id !== targetAccountId && selected.size > 0;
  function stepForward() {
    const next = resolveWizardNavigation({ step, action: "next", busy, canAdvance });
    if (next === null) return;
    goToStep(next);
  }
  function stepBack() {
    const next = resolveWizardNavigation({ step, action: "back", busy, canAdvance });
    if (next === null) return;
    goToStep(next);
  }
  function toggleSession(id: string) {
    // 执行期间锁定已勾选会话：中途变更会让各目标复制到的内容不一致。
    if (busy) return;
    setSelected((prev) => toggleSessionSelection(prev, id));
  }
  function toggleMigrate(id: string) {
    if (busy || migrateLockedReason) return;
    setMigrateIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleTargetSelection(accountId: string) {
    if (busy) return;
    setTargetAccountIds((prev) =>
      multiTargetCapable ? toggleTarget(prev, accountId) : [accountId],
    );
  }
  /** 会话批量勾选：只作用于当前筛选结果（作用域外的勾选原样保留）。 */
  function batchSessions(action: SessionBatchAction) {
    if (busy) return;
    setSelected((prev) => applyBatchSelection(visibleSessions.map((session) => session.id), prev, action));
  }
  /** 目标批量勾选：同样只作用于当前筛选结果（「全选 / 反选 / 清空」的作用范围在栏上写明）。 */
  function batchTargets(action: TargetBatchAction) {
    if (busy) return;
    setTargetAccountIds((prev) => applyTargetBatch(visibleTargets, prev, action));
  }
  /**
   * 拉一次复制预览（只读）。
   *
   * 只对 WorkBuddy 生效：插件侧走 `copyLinkedSessions`，既没有"复用还是新增"的判定，
   * 也没有迁移能力。勾选集合、来源或目标任一变化都重算：依赖里放的是**目标列表本身**
   * （不是只放首个目标），所以增删目标也会重新校验；开新请求时先把旧判定作废并标成
   * 「核验中」，晚到的旧响应由 `previewSeq` 拦掉，绝不覆盖新结果。
   */
  useEffect(() => {
    const seq = previewSeq.current;
    const token = seq.start();
    const firstTargetId = targetAccountIds[0] ?? "";
    if (!open || client !== "workbuddy" || !sourceAccountId || !firstTargetId || selected.size === 0) {
      setCopyPreview(null);
      setPreviewLoading(false);
      setMigrateIds((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    setCopyPreview(null);
    setPreviewLoading(true);
    void api
      .previewSessionCopy(firstTargetId, [...selected], sourceAccountId)
      .then((preview) => {
        if (!seq.isCurrent(token)) return;
        setCopyPreview(preview);
        setPreviewLoading(false);
        const allowed = migratableIds(preview.items);
        setMigrateIds((prev) => pruneMigrateIds(prev, allowed));
      })
      .catch(() => {
        if (!seq.isCurrent(token)) return;
        // 预览失败不阻断复制：只是不展示判定与迁移入口（执行时后端仍逐条校验）。
        setCopyPreview(null);
        setPreviewLoading(false);
        setMigrateIds((prev) => (prev.size === 0 ? prev : new Set()));
      });
  }, [open, client, sourceAccountId, targetAccountIds, selected]);
  // 多选目标时迁移在语义上不成立：已有迁移勾选全部作废，避免被带进下一轮请求。
  useEffect(() => {
    if (targetAccountIds.length <= 1) return;
    setMigrateIds((prev) => (prev.size === 0 ? prev : new Set()));
  }, [targetAccountIds]);
  function toggleGroup(ids: string[]) {
    if (busy) return;
    setSelected((prev) => toggleGroupSelection(prev, ids));
  }
  function toggleExpanded(key: string) {
    setExpanded((prev) => toggleSetKey(prev, key));
  }
  /** 预检：按客户端各自的判定决定是否要「关闭并重开」宿主（失败按不需要处理，后端仍有实时判定兜底）。 */
  async function pluginNeedsRestart(): Promise<boolean> {
    try {
      if (client === "jetbrains") {
        return (await api.jetbrainsRestartPrecheck([targetAccountId])).required === true;
      }
      return (await api.vscodeRestartPrecheck([targetAccountId])).required === true;
    } catch {
      return false;
    }
  }
  async function copyAndLink() {
    if (!sourceAccount || targetAccountIds.length === 0 || sourceAccount.id === targetAccountId || selected.size === 0 || busy) return;
    if (kind === "workbuddy") {
      await copyAndLinkWorkbuddy();
      return;
    }
    if (kind === "codebuddyIde") {
      // IDE 不参与「关闭并重开」：运行中时后端直接拒绝并给原因，前端不加确认框。
      await copyAndLinkEditor(false);
      return;
    }
    // 插件侧运行中的写入会被宿主覆盖：先走页面统一的确认框授权「关闭并重开」。
    if (linkedSessionNeedsRestartPrecheck(client) && (await pluginNeedsRestart())) {
      requestRestartConfirm("关闭并复制", () => copyAndLinkEditor(true));
      return;
    }
    await copyAndLinkEditor(false);
  }
  /**
   * 编辑器 / IDE 侧的「复制 + 建立关联」（`copyLinkedSessions`）。
   *
   * `restart` 只有插件侧会传 true（已获用户授权）；CodeBuddy IDE 忽略该参数。
   */
  async function copyAndLinkEditor(restart: boolean) {
    if (!sourceAccount || !targetAccountId || sourceAccount.id === targetAccountId || selected.size === 0 || busy) return;
    const seq = copySeq.current;
    const copyToken = seq.start();
    setBusy(true);
    try {
      const report = await api.copyLinkedSessions({
        client,
        variantScope: copyVariantScope,
        sourceAccountId: sourceAccount.id,
        targetAccountId,
        sessionIds: [...selected],
        restart,
      });
      const targetName = targetAccount ? displayName(targetAccount) : "目标账号";
      const status = String(report.status);
      const skipped = Array.isArray(report.skipped) ? report.skipped : [];
      const copiedCount = (report.report as { copied?: unknown[] } | undefined)?.copied?.length ?? 0;
      if (status === "linked") {
        toast.success(`已复制 ${copiedCount} 个会话到「${targetName}」并建立关联`, report.restartedEditor ? { description: `已重新打开 ${editorLabel}` } : undefined);
      } else if (status === "copiedUnlinked") {
        // 只复制成功、关联没建成：必须说清「要手动处理」，否则用户会以为同步已经生效。
        toast.warning("会话已复制，但没有建立关联", { description: JSON.stringify(report.linkErrors ?? []) });
      } else {
        const failure = linkedSessionCopyFailureToast(typeof report.error === "string" ? report.error : "");
        toast.error(failure.title, failure.description ? { description: failure.description } : undefined);
      }
      if (skipped.length > 0) toast.info(`有 ${skipped.length} 个会话因内容缺失被跳过`, { description: skipped.map((item) => item.error).join("；") });
      if (report.editorError) toast.warning(`${editorLabel} 未能自动重新打开`, { description: report.editorError });
      // 关窗换代后，结果已经提示过；不要把新打开的弹窗关掉，也不要清掉新一次执行的 busy。
      if (!seq.isCurrent(copyToken)) {
        if (status === "linked") onDone();
        return;
      }
      if (status === "linked") {
        closeAndConsume();
        onDone();
      }
    } catch (error) {
      // 换代后也要报失败：请求已经发出，静默会让用户以为没执行。
      // 异常路径优先用结构化提示：带上宿主下发的「下一步」与错误码（ISS-05）。
      notifyFailure("复制并关联失败", error);
    } finally {
      if (seq.isCurrent(copyToken)) setBusy(false);
    }
  }
  async function copyAndLinkWorkbuddy(ignoreAux = false, dropDamagedLines = false) {
    await runWorkbuddyTargets(targetAccountIds, { ignoreAux, dropDamagedLines });
  }

  /**
   * 按所选目标顺序逐目标调用 `copySessionsCross`（ISS-08，前端循环，零契约改动）。
   *
   * 每个目标独立回执：成功 / 跳过 / 失败分开记；某个目标抛错或整次失败都不阻断其余目标。
   * 坏行确认、账本忽略兜底、失败项单独重试都通过 `[targetId]` 闭包回到本函数，只重试
   * 那一个目标。
   */
  async function runWorkbuddyTargets(
    targetIds: string[],
    opts: { ignoreAux?: boolean; dropDamagedLines?: boolean; confirmLarge?: boolean },
  ) {
    if (!sourceAccount || targetIds.length === 0 || selected.size === 0 || busy) return;
    const seq = copySeq.current;
    const copyToken = seq.start();
    setBusy(true);
    setAuxBlocked(null);
    // 从既有回执继续：失败项单独重试时，其余目标的报告保留不动。
    let results = targetResults;
    let blockedByConfirm = false;
    let blockedByAux = false;

    for (const targetId of targetIds) {
      if (!seq.isCurrent(copyToken)) return;
      const targetAccount = workbuddyAccounts.find((item) => item.id === targetId) ?? null;
      const targetName = targetAccount ? displayName(targetAccount) : "目标账号";
      try {
        const report = await api.copySessionsCross(
          sourceAccount.id,
          targetId,
          [...selected],
          opts.ignoreAux,
          copyMemory,
          opts.dropDamagedLines,
          [...migrateIds],
          opts.confirmLarge,
        );
        // 大文件预检待确认项：拦下并备好「带 confirm=true 重试」的闭包，等用户在确认框决定。
        const largeItems = needsConfirmOf(report);
        if (largeItems.length > 0) {
          blockedByConfirm = true;
          setLargeConfirm({
            items: largeItems,
            retry: () => void runWorkbuddyTargets([targetId], { ...opts, confirmLarge: true }),
          });
          continue;
        }
        const outcome = classifyWorkbuddyReport(report);
        const { copied, alreadyLinked, migrated, recovered, errors } = outcome;

        // 拦路的坏行：只有本次**没有**带跳过开关时才问一次。带过开关还失败说明问题不在
        // 这一行（例如跳过之后记录数仍对不上），继续问只会变成死循环。
        const dropHit = shouldAskToDrop(errors.map((item) => item.error), opts.dropDamagedLines ?? false);
        if (dropHit) {
          blockedByConfirm = true;
          setDropConfirm({
            hint: dropHit,
            retry: () =>
              void runWorkbuddyTargets([targetId], { ignoreAux: opts.ignoreAux, dropDamagedLines: true }),
          });
        }
        // 同一份报告可能同时含已复制、已迁移、已存在与失败项：各分支各自提示，互不隐藏。
        if (copied > 0) toast.success(`已复制 ${copied} 个会话到「${targetName}」并建立关联`);
        if (migrated > 0) {
          toast.success(`已迁移 ${migrated} 个会话到「${targetName}」`, {
            description: "迁移后原账号不再显示这些会话（内容是同一份，没有复制出第二份）。",
          });
        }
        if (alreadyLinked > 0) toast.info(`「${targetName}」已存在 ${alreadyLinked} 个会话的副本，未重复复制`);
        if (errors.length > 0 && !dropHit) {
          const allFailed = copied === 0 && alreadyLinked === 0 && migrated === 0;
          toast.error(allFailed ? "复制失败" : "部分会话复制失败", {
            description: errors
              .map((item) => `${sessions.find((session) => session.id === item.id)?.title || item.id}：${item.error}`)
              .join("；"),
          });
        }
        // 有损跳过的记账：复制成功也要说清「已跳过第 N 行（M 字节）」，否则等于把损失藏起来。
        const skippedLines = skippedLineNotes(report);
        if (skippedLines.length > 0) {
          toast.warning("已跳过无法解析的行", { description: skippedLines.join("；") });
        }
        // 恢复重放补完的会话不会出现在 copied 里：不说明的话用户会以为「仍然复制」没生效。
        if (recovered > 0) toast.success(`已补完 ${recovered} 个会话的复制`);
        if (opts.ignoreAux && copied + recovered > 0) {
          toast.info("本次复制未带用量与中断记录", { description: SESSION_USAGE_ATTRIBUTION_TOAST });
        }
        // 账本写入失败是唯一带「显式忽略」出口的失败：不在报告层吞掉，摆在弹窗里让用户选。
        if (report.canIgnoreAux) {
          blockedByAux = true;
          setAuxBlocked({ count: report.auxFailed?.length ?? errors.length, retryTargetId: targetId });
        }
        if (report.needsRecovery) toast.error("会话操作待恢复", { description: "已保留恢复所需材料。" });
        // 工作记忆是增强数据：只在勾选时才出现在报告里，失败也只提示，不影响复制结果。
        if (report.memory) {
          if (report.memory.skippedReason) {
            toast.warning("工作记忆没有同步", { description: report.memory.skippedReason });
          } else if (report.memory.appendedLines > 0) {
            toast.info(`已向「${targetName}」追加 ${report.memory.appendedLines} 行工作记忆`);
          }
        }
        if (copied === 0 && alreadyLinked === 0 && migrated === 0 && recovered === 0 && errors.length === 0 && !report.needsRecovery) {
          toast.error("复制并关联失败", report.error ? { description: report.error } : undefined);
        }
        results = mergeTargetResults(results, [{ targetAccountId: targetId, ...outcome }]);
      } catch (error) {
        const message = api.asError(error);
        const hint = shouldAskToDrop([message], opts.dropDamagedLines ?? false);
        if (hint) {
          blockedByConfirm = true;
          setDropConfirm({
            hint,
            retry: () =>
              void runWorkbuddyTargets([targetId], { ignoreAux: opts.ignoreAux, dropDamagedLines: true }),
          });
        } else {
          // 换代后也要报失败：请求已经发出，静默会让用户以为没执行。
          notifyFailure(`复制到「${targetName}」失败`, error);
        }
        results = mergeTargetResults(results, [failedTargetResult(targetId, message)]);
      }
      if (seq.isCurrent(copyToken)) setTargetResults(results);
    }

    if (!seq.isCurrent(copyToken)) return;
    setBusy(false);
    const anyFailed = results.some((result) => result.status === "failed");
    // 有待确认的「跳过坏行」或账本忽略兜底时先不关：确认框 / 兜底面板要压在同一个上下文上。
    if (!anyFailed && !blockedByConfirm && !blockedByAux) {
      closeAndConsume();
      onDone();
    }
  }

  /** 单独重试某个失败目标（其余目标的回执保留不动）。 */
  function retryTarget(targetId: string) {
    void runWorkbuddyTargets([targetId], {});
  }
  // 勾了迁移就是**破坏性语义**（源账号不再显示），摘要与主按钮都改称「迁移」——
  // 否则勾选框的唯一可见差异就是陷阱（文案见 ./add-linked-copy-labels）。
  const migrateCount = migrateIds.size;
  const migrateHint = linkedCopyMigrateHint(migrateCount);
  /** 页脚主按钮：前两步是向导动作，第三步就是提交（文案随迁移条数改词）。 */
  const primaryLabel = busy
    ? "处理中…"
    : step === 0
      ? "下一步"
      : step === 1
        ? "预览关联"
        : linkedCopyPrimaryLabel(migrateCount);
  const primaryDisabled = busy || (step === LINKED_WIZARD_LAST_STEP ? !canSubmit : !canAdvance);
  const primaryButton = (
    <Button
      variant={step === LINKED_WIZARD_LAST_STEP && migrateCount > 0 ? "destructive" : "default"}
      disabled={primaryDisabled}
      onClick={() => {
        if (step === LINKED_WIZARD_LAST_STEP) void copyAndLink();
        else stepForward();
      }}
    >
      {busy ? <Loader2 className="animate-spin" /> : step === LINKED_WIZARD_LAST_STEP ? <Link2 /> : <ChevronRight />}
      {primaryLabel}
    </Button>
  );
  /** 页脚摘要第一行（未选来源时先提示动作，其余时候是勾选数）。 */
  const footerTitle = step === 0 && !sourceAccountId ? "先选择来源账号" : `已选 ${selected.size} 个会话`;
  /** 页脚摘要第二行（随步骤变化；第三步是提交动作与去向）。 */
  const footerSub = step === 0
    ? sourceAccountId
      ? selected.size > 0
        ? "下一步选择目标账号"
        : "从会话树里勾选要复制的会话"
      : "先选一个来源账号"
    : step === 1
      ? targetAccountIds.length === 0
        ? "再选择目标账号"
        : `共 ${targetAccountIds.length} 个目标账号`
      : linkedCopySubmitSummary(targetLabel, migrateCount);
  const sessionBatchDisabled = busy || sessionsLoading || visibleSessions.length === 0;
  const targetBatchDisabled = busy || visibleTargets.length === 0;
  const toolbar = step === 0 ? (
    showSourceGrid ? (
      <div className="space-y-1">
        <p className="text-sm font-medium">选择来源账号</p>
        <p className="text-xs text-muted-foreground">选择后即可勾选要复制的会话；这里只列出 {clientAccountLabel}。</p>
        {hasWorkbuddyAiAccount && (
          <p className="text-xs text-muted-foreground">WorkBuddy 国际版暂不支持会话复制，国际版账号不会出现在候选中。</p>
        )}
      </div>
    ) : (
      <div className="space-y-2">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <p className="min-w-0 truncate text-sm font-medium">
            来源账号：{sourceAccount ? displayName(sourceAccount) : ""}
          </p>
          <button
            type="button"
            className="shrink-0 cursor-pointer text-xs text-primary hover:underline disabled:cursor-default disabled:opacity-50"
            disabled={busy}
            onClick={() => setPickingSource(true)}
          >
            更换账号
          </button>
        </div>
        <LinkedWizardSearch
          value={sessionQuery}
          onChange={setSessionQuery}
          placeholder="搜索会话名称"
          label="搜索会话"
          disabled={busy}
        />
        <LinkedWizardBatchBar
          countText={sessionQuery.trim() ? `匹配 ${visibleSessions.length} 个会话` : `共 ${sessions.length} 个会话`}
          selectedText={`已选 ${selected.size} 个会话`}
          scopeNote={sessionQuery.trim() ? "批量操作只作用于当前筛选结果" : null}
          actions={[
            {
              key: "all",
              label: sessionQuery.trim() ? "全选匹配项" : "全选",
              disabled: sessionBatchDisabled,
              onClick: () => batchSessions("all"),
            },
            { key: "invert", label: "反选", disabled: sessionBatchDisabled, onClick: () => batchSessions("invert") },
            { key: "clear", label: "清空", disabled: sessionBatchDisabled, onClick: () => batchSessions("clear") },
          ]}
        />
      </div>
    )
  ) : step === 1 ? (
    <div className="space-y-2">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <p className="shrink-0 text-sm font-medium">选择目标账号</p>
        <p className="min-w-0 truncate text-xs text-muted-foreground">
          从「{sourceAccount ? displayName(sourceAccount) : ""}」复制 {selected.size} 个会话
        </p>
      </div>
      <LinkedWizardSearch
        value={targetQuery}
        onChange={setTargetQuery}
        placeholder="搜索账号"
        label="搜索账号"
        disabled={busy}
      />
      <LinkedWizardBatchBar
        countText={targetQuery.trim() ? `匹配 ${visibleTargets.length} 个账号` : `共 ${targetOptions.length} 个账号`}
        selectedText={`已选 ${targetAccountIds.length} 个目标账号`}
        scopeNote={targetQuery.trim() && multiTargetCapable ? "批量操作只作用于当前筛选结果" : null}
        actions={multiTargetCapable
          ? [
              { key: "all", label: targetQuery.trim() ? "全选匹配项" : "全选", disabled: targetBatchDisabled, onClick: () => batchTargets("all") },
              { key: "invert", label: "反选", disabled: targetBatchDisabled, onClick: () => batchTargets("invert") },
              { key: "clear", label: "清空", disabled: targetBatchDisabled, onClick: () => batchTargets("clear") },
            ]
          : []}
      />
    </div>
  ) : undefined;
  return <>
    <Dialog open={open} onOpenChange={openChange}>
    <span className="inline-flex">
      <DialogTrigger asChild>
        <Button size="sm" className="shrink-0 bg-brand text-brand-foreground hover:bg-brand/90" disabled={disabled} title="新增关联会话"><Link2 />新增关联会话</Button>
      </DialogTrigger>
    </span>
    <DialogContent
      showCloseButton={!busy}
      onEscapeKeyDown={blockDismissWhileBusy}
      onPointerDownOutside={blockDismissWhileBusy}
      onInteractOutside={blockDismissWhileBusy}
      className="flex h-[min(49rem,90dvh)] w-full min-w-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[680px]"
    >
      {busy && <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 rounded-[12px] bg-background/85 backdrop-blur-sm">
        <Loader2 className="size-8 animate-spin text-primary" />
        <p className="text-sm font-medium">{linkedCopyBusyLabel(migrateCount)}</p>
        <p className="max-w-xs text-center text-xs text-muted-foreground">{selected.size} 个会话 → {targetLabel || "目标账号"}</p>
        <p className="max-w-xs text-center text-xs text-muted-foreground">正在处理中，请勿关闭窗口</p>
      </div>}
      <LinkedWizardLayout
        scrollRef={scrollRef}
        header={
          <DialogHeader className="gap-1.5">
            <DialogTitle>新增关联会话</DialogTitle>
            <DialogDescription className="text-xs sm:text-sm">选择一个来源账号的会话，复制到目标账号并建立关联。{client === "codebuddyIde" ? "复制前请先完全退出 CodeBuddy IDE。" : ""}</DialogDescription>
            <LinkedWizardSteps
              step={step}
              disabled={busy}
              onSelect={(target) => {
                // 头部只能回看走过的步骤；往前仍必须走主按钮（那一步有前置校验）。
                if (busy || target >= step) return;
                goToStep(target);
              }}
            />
          </DialogHeader>
        }
        toolbar={toolbar}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1 basis-full space-y-0.5 sm:basis-auto" aria-live="polite">
              <div className="text-sm font-medium">{footerTitle}</div>
              <div className="text-xs break-words text-muted-foreground">
                {footerSub}{migrateHint && <span className="text-warning"> · {migrateHint}</span>}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {step === 0 ? (
                <Button variant="outline" onClick={() => openChange(false)} disabled={busy}>取消</Button>
              ) : (
                <Button variant="outline" onClick={stepBack} disabled={busy}>上一步</Button>
              )}
              {step === LINKED_WIZARD_LAST_STEP ? <DemoAction>{primaryButton}</DemoAction> : primaryButton}
            </div>
          </div>
        }
      >
        {/* 步骤一：直接列出来源账号；选好后换成「搜索 + 批量 + 会话树」。未选来源时不渲染空树。 */}
        {step === 0 && (showSourceGrid ? (
          workbuddyAccounts.length === 0 ? (
            <p className={`flex items-center justify-center px-3 text-center text-sm text-muted-foreground ${LINKED_TREE_MIN_H}`}>账号库里还没有 {clientAccountLabel}。</p>
          ) : (
            <LinkedAccountGrid
              accounts={workbuddyAccounts}
              selectedIds={sourceAccountId ? [sourceAccountId] : []}
              mode="source"
              disabled={busy}
              onPick={chooseSource}
            />
          )
        ) : sessionsLoading ? (
          <div className={`flex items-center justify-center gap-2 text-sm text-muted-foreground ${LINKED_TREE_MIN_H}`}><Loader2 className="animate-spin" />正在读取会话…</div>
        ) : sessionsError ? (
          <div role="alert" className={`flex flex-col items-center justify-center gap-2 px-3 text-center ${LINKED_TREE_MIN_H}`}>
            <p className="text-sm text-danger">{sessionsError}</p>
            <Button variant="outline" size="sm" onClick={() => { if (sourceAccount) void loadSessions(sourceAccount); }}>重试</Button>
          </div>
        ) : sessions.length === 0 ? (
          <p className={`flex items-center justify-center px-3 text-center text-sm text-muted-foreground ${LINKED_TREE_MIN_H}`}>{linkedSessionEmptySessionsHint({ client, dataRoot })}</p>
        ) : visibleSessions.length === 0 ? (
          <p className={`flex items-center justify-center px-3 text-center text-sm text-muted-foreground ${LINKED_TREE_MIN_H}`}>没有匹配的会话：换个关键词，或清空搜索再选。</p>
        ) : (
          <SessionTreeList
            sessions={visibleSessions}
            selected={selected}
            expanded={expanded}
            onToggleSession={toggleSession}
            onToggleGroup={toggleGroup}
            onToggleExpanded={toggleExpanded}
            scrollable={false}
          />
        ))}
        {/* 步骤二：双列账号网格（窄屏单列）；来源账号已在候选中被排除。 */}
        {step === 1 && (targetOptions.length === 0 ? (
          <p className={`flex items-center justify-center px-3 text-center text-sm text-muted-foreground ${LINKED_TREE_MIN_H}`}>{targetHint}</p>
        ) : visibleTargets.length === 0 ? (
          <p className={`flex items-center justify-center px-3 text-center text-sm text-muted-foreground ${LINKED_TREE_MIN_H}`}>没有匹配的账号：换个关键词，或清空搜索再选。</p>
        ) : (
          <div className="space-y-2">
            <LinkedAccountGrid
              accounts={visibleTargets}
              selectedIds={targetAccountIds}
              mode="target"
              disabled={busy}
              onPick={toggleTargetSelection}
            />
            {!multiTargetCapable && (
              <p className="text-xs text-muted-foreground">该客户端每次只能复制到一个目标账号。</p>
            )}
          </div>
        ))}
        {/* 步骤三：真实来源 / 目标 / 数量 + 预览 + 迁移 + 附加内容；回执与兜底压在下方。 */}
        {step === 2 && (
          <div className="space-y-3">
            <LinkedReviewStep
              sourceName={sourceAccount ? displayName(sourceAccount) : ""}
              targetNames={targetNames}
              sessionCount={selected.size}
              preview={copyPreview}
              previewLoading={previewLoading}
              previewAvailable={client === "workbuddy"}
              migrateIds={migrateIds}
              migrateLockedReason={migrateLockedReason}
              onToggleMigrate={toggleMigrate}
              disabled={busy}
              copyMemory={copyMemory}
              onCopyMemoryChange={(on) => { if (!busy) setCopyMemory(on); }}
              memoryDisabled={busy || client !== "workbuddy" || !sourceAccountId || targetAccountIds.length === 0}
            />
            {auxBlocked && (
              <LinkedAuxBlocked
                count={auxBlocked.count}
                busy={busy}
                onIgnore={() =>
                  void runWorkbuddyTargets(auxBlocked.retryTargetId ? [auxBlocked.retryTargetId] : targetAccountIds, {
                    ignoreAux: true,
                  })
                }
              />
            )}
            <LinkedTargetResults
              results={targetResults}
              targetNameOf={(id) => {
                const account = workbuddyAccounts.find((item) => item.id === id);
                return account ? displayName(account) : id;
              }}
              sessionTitleOf={(id) => sessions.find((session) => session.id === id)?.title || id}
              busy={busy}
              onRetry={retryTarget}
            />
          </div>
        )}
      </LinkedWizardLayout>
    </DialogContent>
    </Dialog>
    {/* 「跳过坏行」的二次确认：默认焦点在「取消」上，Esc / 点遮罩 / 关窗都等于取消，
        取消只清状态、不发任何请求（`retry` 闭包直接丢弃）。 */}
    <SkipDamagedLineDialog
      hint={dropConfirm?.hint ?? null}
      busy={busy}
      onCancel={() => setDropConfirm(null)}
      onConfirm={() => {
        const pending = dropConfirm;
        setDropConfirm(null);
        pending?.retry();
      }}
    />
    <LargeSessionConfirmDialog
      items={largeConfirm?.items ?? null}
      busy={busy}
      onCancel={() => setLargeConfirm(null)}
      onConfirm={() => {
        const pending = largeConfirm;
        setLargeConfirm(null);
        pending?.retry();
      }}
    />
  </>;
}
