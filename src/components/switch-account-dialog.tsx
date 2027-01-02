import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, Loader2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TabsContent, TabsTrigger } from "@/components/ui/tabs";
import {
  countLinkGroups,
  isDirectlySyncable,
  shouldPromptUnsynced,
  type SessionLinksMeta,
} from "@/components/session-link-shared";
import { SessionSyncSection } from "@/components/session-sync-section";
import { SwitchSyncSummary } from "@/components/switch-sync-summary";
import { SwitchUnsyncedGuard } from "@/components/switch-unsynced-guard";
import { CopyTab } from "@/components/switch-account-dialog/copy-tab";
import { SwitchAccountFooter } from "@/components/switch-account-dialog/dialog-footer";
import {
  SWITCH_DIALOG_CONTENT_CLASS,
  SWITCH_DIALOG_PANEL_CLASS,
  SwitchDialogFrame,
  type SwitchDialogTab,
} from "@/components/switch-account-dialog/dialog-frame";
import { switchFooterSummary } from "@/components/switch-account-dialog/footer-summary";
import { LargeSessionConfirmDialog } from "@/components/switch-account-dialog/large-session-confirm-dialog";
import { needsConfirmOf } from "@/components/switch-account-dialog/large-session-confirm";
import { useLargeSessionConfirm } from "@/components/switch-account-dialog/use-large-session-confirm";
import { SwitchAccountPermissionAlert } from "@/components/switch-account-dialog/permission-alert";
import { notifySwitchResult } from "@/components/switch-account-dialog/result-notice";
import { SwitchProjectTab } from "@/components/switch-account-dialog/project-tab";
import { useSwitchProject, type SwitchProjectPlan } from "@/components/switch-account-dialog/project-selection";
import { TAB_TRIGGER_CLASS, tabCount } from "@/components/switch-account-tabs";
import * as api from "@/lib/api";
import { displayName } from "@/lib/account-display";
import { toggleGroupSelection, toggleSessionSelection, toggleSetKey } from "@/lib/session-selection";
import { isDefaultArchiveSyncEnabled } from "@/lib/sync-prefs";
import { useAuthPermissionGuard } from "@/hooks/use-auth-permission-guard";
import { useSwitchAccountProgress } from "@/hooks/use-switch-account-progress";
import { accountVariant, variantAppName } from "@/lib/variant";
import { useAccountsStore } from "@/stores/accounts";
import type {
  AccountMeta,
  AutomationTasksSummary,
  Session,
  SessionLinkPreviewGroup,
  SessionSyncSelection,
} from "@/lib/types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 目标账号 */
  account: AccountMeta | null;
  /** 切换完成后刷新列表 */
  onDone?: () => void;
}

/** 切换账号弹窗：可勾选当前账号的会话复制到目标账号（路径 B）。 */
export function SwitchAccountDialog({ open, onOpenChange, account, onDone }: Props) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /** 展开的节点：任务 / 空间 / 文件夹。默认全部收起。 */
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [loginPreparing, setLoginPreparing] = useState(false);
  const [error, setError] = useState("");
  const [currentUid, setCurrentUid] = useState<string | null>(null);
  /**
   * 当前登录账号启用中的「自动化」定时任务数（切号后会停止执行，客户端界面不提示）。
   * 读不到（未安装 / 老版本 / 无任务）时为 `null`，此时不渲染提示块。
   */
  const [automationTasks, setAutomationTasks] = useState<AutomationTasksSummary | null>(null);
  /** 勾选要同步的定时任务（ISS-05）：启用任务默认勾选，已暂停默认不勾；空集合 = 本次不同步任何任务。 */
  const [automationSelected, setAutomationSelected] = useState<Set<string>>(new Set());
  /** #115：同时更新目标账号的同名启用任务（默认关闭、每次打开重置，不落盘）。 */
  const [automationOverwriteSameName, setAutomationOverwriteSameName] = useState(false);
  const [progress, setProgress] = useSwitchAccountProgress();
  /** 会话同步：勾选结果（默认值来自后端 defaultChecked）与预览组（结果反馈回显用）。 */
  const [syncSelections, setSyncSelections] = useState<SessionSyncSelection[]>([]);
  const [syncGroups, setSyncGroups] = useState<SessionLinkPreviewGroup[]>([]);
  /** 当前 tab：默认关联会话；不可用时回落到复制会话。 */
  const [tab, setTab] = useState<SwitchDialogTab>("links");
  /** 弹窗中间唯一的滚动容器（会话树 / 列表自身不再滚动）。 */
  const scrollRef = useRef<HTMLDivElement>(null);
  /** 每个页签各自的滚动位置（原型 `pos[]` 的做法）：切走前保存，切回时恢复。 */
  const scrollPosRef = useRef<Record<SwitchDialogTab, number>>({ links: 0, copy: 0, project: 0 });
  /** 关联会话区块上报的状态：tab 徽标与常驻提示用。 */
  const [linksMeta, setLinksMeta] = useState<SessionLinksMeta | null>(null);
  /** 防遗忘拦截：本次弹窗内是否已确认过「不同步也切换」；只拦一次（ISS-11-B）。 */
  const [guardDismissed, setGuardDismissed] = useState(false);
  const [guardOpen, setGuardOpen] = useState(false);
  /**
   * 结构化失败（**数据驱动接入**）：只有后端真的给出 `failureKind` 时才渲染动作行，
   * 没有就整块不出现（不留空 div / 空 gap）。切号是本地文件操作、不经过 `http_request`，
   * 这条路径今天不会产生四档，所以这里不硬造按钮、也不改 switch 的宿主契约。
   * 文案仍走既有 `asError()` 口径（`needsPermission` 依赖它包含「无权限」）。
   */
  const [failure, setFailure] = useState<api.ApiFailure | null>(null);
  /**
   * 本次是否补齐新认领会话的归档（issue #61 方案 2）。
   *
   * 语义是「**本次**生效」：初值只由既有偏好决定预勾选状态，用户取消就本次不执行；
   * 偏好本身不被这里写回（那是设置页「切号时同步归档」的职责）。
   * 后端只对「获授权 + 确为本次新认领」的会话对生效，原本已关联的组不受影响。
   */
  const [archiveClaimed, setArchiveClaimed] = useState(false);
  // 大文件预检确认（ISS-04）：回执有待确认项时拦下，确认后带 confirm=true 重试。
  const large = useLargeSessionConfirm();

  const variant = accountVariant(account);
  const accountId = account?.id;
  const accounts = useAccountsStore((store) => store.accounts);
  const [projectListVersion, setProjectListVersion] = useState(0);
  // 项目列表读「当前登录账号」；目标账号只用于预览/执行。两者不能混用。
  const sourceAccountId = useMemo(() => {
    if (!currentUid) return "";
    return accounts.find((item) => item.uid === currentUid && accountVariant(item) === variant)?.id ?? "";
  }, [accounts, currentUid, variant]);
  const switchProjects = useSwitchProject(sourceAccountId, open, projectListVersion);
  const [projectPlan, setProjectPlan] = useState<SwitchProjectPlan | null>(null);
  const [projectSelected, setProjectSelected] = useState(false);
  const [projectSelectionKey, setProjectSelectionKey] = useState(0);
  const ordinarySessions = useMemo(() => sessions.filter((session) => !session.projectId), [sessions]);
  const linksToSync = syncSelections.filter((selection) => !projectPlan?.syncGroupIds.has(selection.groupId));
  // 顶部摘要计数（ISS-11-A）：分档来自后端 verdict（由后端 versionStatus 判定得出），前端不另算状态。
  const linkCounts = countLinkGroups(syncGroups);
  const syncableCount = syncGroups.filter(isDirectlySyncable).length;
  const needsGuard = shouldPromptUnsynced(syncableCount, linksToSync.length);

  /** 确认入口：有可快进项却一项没勾时先拦一次；选择「仍然切换」后本次弹窗内不再打扰。 */
  function requestConfirm() {
    if (needsGuard && !guardDismissed) {
      setGuardOpen(true);
      return;
    }
    void doSwitch();
  }

  // 常驻错误提示里的权限引导：自检、跳系统设置与「无权限」自动轮询都在 hook 内。
  const { permCheck, setPermCheck, runPermissionCheck, openPermissionSettings } = useAuthPermissionGuard({
    open,
    error,
    variant,
    onError: setError,
  });

  // 立即打开弹框；首次绘制前重置旧内容，两个 tab 各自加载数据。
  useLayoutEffect(() => {
    if (!open || !accountId) return;
    let cancelled = false;
    setSelected(new Set());
    setExpanded(new Set());
    setPermCheck(null);
    setError("");
    setFailure(null);
    setSessions([]);
    setProjectPlan(null);
    setProjectSelected(false);
    setProjectSelectionKey((key) => key + 1);
    setProjectListVersion((version) => version + 1);
    setCurrentUid(null);
    setAutomationTasks(null);
    setAutomationSelected(new Set());
    setAutomationOverwriteSameName(false);
    setSyncSelections([]);
    setSyncGroups([]);
    setLinksMeta(null);
    setGuardDismissed(false);
    setGuardOpen(false);
    setTab("links");
    // 每次打开都把三个页签的滚动记忆清零，不把上一次弹窗的滚动位置带进来。
    scrollPosRef.current = { links: 0, copy: 0, project: 0 };
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    // 预勾选只看偏好；真正生效仍然取决于用户这一次有没有保留勾选。
    setArchiveClaimed(isDefaultArchiveSyncEnabled());
    setLoadingSessions(true);
    void api.listSessions(variant)
      .then((res) => {
        if (cancelled) return;
        setSessions(res.sessions);
        setCurrentUid(res.current);
      })
      .catch((e) => {
        if (!cancelled) setError(api.asError(e));
      })
      .finally(() => {
        if (!cancelled) setLoadingSessions(false);
      });
    // 关闭时只取消回写，保留内容到退出动画结束。
    return () => { cancelled = true; };
  }, [open, accountId, variant]);

  // 任务数只依赖「当前登录账号」：拿到 uid 后查一次，查不到就静默（不打扰切换）。
  useEffect(() => {
    if (!open || !currentUid) {
      setAutomationTasks(null);
      setAutomationSelected(new Set());
      setAutomationOverwriteSameName(false);
      return;
    }
    let cancelled = false;
    api
      .automationTasksSummary(currentUid)
      .then((summary) => {
        if (cancelled) return;
        // 只有暂停任务也要显示勾选列表（不能只看 count>0）。
        setAutomationTasks((summary.tasks?.length ?? 0) > 0 || summary.count > 0 ? summary : null);
        setAutomationSelected(
          new Set((summary.tasks ?? []).filter((task) => task.status === "ACTIVE").map((task) => task.id)),
        );
      })
      .catch(() => {
        if (!cancelled) {
          setAutomationTasks(null);
          setAutomationSelected(new Set());
        }
      });
    return () => { cancelled = true; };
  }, [open, currentUid]);

  function toggleSession(id: string) {
    setSelected((prev) => toggleSessionSelection(prev, id));
  }

  function toggleFolder(ids: string[]) {
    setSelected((prev) => toggleGroupSelection(prev, ids));
  }

  function toggleExpanded(key: string) {
    setExpanded((prev) => toggleSetKey(prev, key));
  }

  async function runSwitch(confirmLarge: boolean) {
    const requestedCopy = selected.size > 0;
    const requestedSync = linksToSync.length > 0;
    const requestedArchive = requestedCopy && archiveClaimed;
    const res = await api.switchAccount({
      accountId: account!.id,
      copySessionIds: requestedCopy ? [...selected] : undefined,
      // 勾选绑定预览凭据；执行前后端会重新校验，版本变化则跳过该项。
      syncSelections: requestedSync ? linksToSync : undefined,
      // 缺省不传 = 与改造前逐字等价（只认领、不归档）。
      archiveClaimed: requestedArchive ? true : undefined,
      // 大文件预检确认：确认框勾选后随重试请求传 true（ISS-04）。
      confirmLargeSessions: confirmLarge,
      // 勾选的定时任务（ISS-05）：开启同步且后端返回了任务清单时始终传（空数组也传）。
      automationTaskIds:
        automationTasks?.enabled && automationTasks.tasks ? [...automationSelected] : undefined,
      // 仅当用户勾选「同时更新同名启用任务」时传 true；未勾选不传，后端保持旧行为。
      automationOverwriteEnabled:
        automationTasks?.enabled && automationTasks.tasks && automationOverwriteSameName
          ? true
          : undefined,
    });
    const items = [...needsConfirmOf(res.sessionCopy), ...needsConfirmOf(res.sessionSync)];
    // 有待确认项：拦下并备好「带 confirm=true 重试」的闭包，等用户在确认框决定。
    if (large.inspect(items, () => void runSwitch(true))) return;
    // 结果提示按复制 / 同步 / 恢复 / 临时备份的顺序逐项提示（与原实现一致）。
    notifySwitchResult({ result: res, account: account!, sessions, syncGroups, requestedCopy, requestedSync });
    onOpenChange(false);
    onDone?.();
  }

  async function openWorkbuddyForLogin() {
    if (!account || busy || loginPreparing) return;
    if (
      !window.confirm(
        "将退出 WorkBuddy 当前登录并重新打开登录页（可安全快照时会先走既有登录态快照；不吊销服务端会话）。已登录的 CodeBuddy IDE 不受影响。继续？",
      )
    ) {
      return;
    }
    setLoginPreparing(true);
    setError("");
    try {
      const res = await api.prepareWorkbuddyLogin(account.id);
      toast.info(
        res.alreadyLoggedIn
          ? `WorkBuddy 已登录「${displayName(account)}」，已切换到前台。`
          : `已打开 WorkBuddy 登录页，请用「${displayName(account)}」扫码登录一次；${
              res.previousAccount
                ? res.previousSnapshotSaved
                  ? `原登录账号「${res.previousAccount}」的登录态快照已保存（切回校验通过时可恢复）。`
                  : `原登录账号「${res.previousAccount}」未保存登录态快照（明文令牌不落盘），需要时请重新登录。`
                : "不会影响 CodeBuddy IDE 的登录状态。"
            }`,
      );
      onOpenChange(false);
    } catch (caught) {
      setError(api.asError(caught));
    } finally {
      setLoginPreparing(false);
    }
  }

  async function doSwitch() {
    if (!account || (projectSelected && !projectPlan)) return;
    setBusy(true);
    setProgress("正在切换账号…");
    setError("");
    setFailure(null);
    /** 项目同步已成功时，后续切号失败要把「项目已落地」说清楚，避免用户以为整次操作都没生效。 */
    let projectApplied = false;
    try {
      if (projectPlan) {
        setProgress("正在同步项目…");
        const succeeded: string[] = [];
        const failed: { name: string; error: string }[] = [];
        for (const item of projectPlan.items) {
          try {
            const result = await api.applyWorkBuddyProject(item.request, account.id);
            succeeded.push(result.projectName || item.projectName);
          } catch (e) {
            failed.push({ name: item.projectName, error: api.asError(e) });
          }
        }
        if (failed.length > 0) {
          const okCount = succeeded.length;
          throw new Error(
            `项目批量同步未完成：${failed.map((f) => `${f.name}：${f.error}`).join("；")}${okCount ? `（已成功 ${okCount} 个）` : ""}；本次未切换账号。`,
          );
        }
        toast.success(`已批量同步 ${succeeded.length} 个项目`);
        projectApplied = true;
        setProjectSelected(false);
        setProjectPlan(null);
        setProjectSelectionKey((key) => key + 1);
      }
      await runSwitch(false);
    } catch (e) {
      setProjectPlan(null);
      // 文案口径逐字不变（`asError` 读 `message`），额外留一份结构给动作行。
      const message = api.asError(e);
      setError(projectApplied ? `项目已同步到目标账号，但切换失败：${message}` : message);
      setFailure(api.asFailure(e));
    } finally {
      setBusy(false);
      setProgress("");
    }
  }


  const copyCount = selected.size;
  const syncCount = linksToSync.length;
  /** 覆盖项数量：底部摘要据此提示风险。 */
  const overwriteCount = linksToSync.filter((item) => item.mode === "overwrite").length;
  const linksAvailable = linksMeta?.available ?? true;
  /** 页脚摘要（独占一行）：文案口径仍来自 switchAccountSummary，这里只决定哪句当主句。 */
  const footerSummary = switchFooterSummary({
    copyCount,
    syncCount,
    overwriteCount,
    planItems: projectPlan?.items ?? [],
    projectPending: projectSelected && !projectPlan,
  });
  const needsPermission = error.includes("无权限");
  const sessionsEmpty = !loadingSessions && ordinarySessions.length === 0;
  const copyHint = loadingSessions
    ? "正在加载会话…"
    : error && sessionsEmpty
      ? "无法加载会话列表，暂不能复制"
      : sessionsEmpty
        ? currentUid
          ? "当前账号暂无普通会话"
          : "未检测到当前登录账号，无法列出会话"
        : "把当前账号勾选的会话复制给目标账号（复制后归属目标账号）；已经复制过并建立关联的不会重复复制，也不会把后续新内容带过去——要同步后续新聊天请用「关联会话」里的同步";

  // 关联 tab 不可用（国际版能力判定不通过）时回落到复制会话，避免停在空 tab。
  useEffect(() => {
    if (!linksAvailable && tab === "links") setTab("copy");
  }, [linksAvailable, tab]);

  /**
   * 切页：先把当前页的滚动位置记下来，切过去后由下面的 layout effect 恢复。
   *
   * 必须在 `setTab` 之前读 `scrollTop`：提交之后滚动容器里的内容已经换成新页，
   * 再读到的就是新页（还没恢复过）的位置了。
   */
  function changeTab(next: SwitchDialogTab) {
    if (next === tab) return;
    const scroller = scrollRef.current;
    if (scroller) scrollPosRef.current[tab] = scroller.scrollTop;
    setTab(next);
  }

  // 切页后恢复该页各自的滚动位置（弹窗高度固定，位置只能靠记忆还原）。
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    scroller.scrollTop = scrollPosRef.current[tab];
  }, [tab]);

  // 「复制会话」tab 内容：勾选即意图，提交结果由底部摘要兜底确认。
  const copyTabContent = (
    <CopyTab
      loading={loadingSessions}
      sessions={ordinarySessions}
      empty={sessionsEmpty}
      hint={copyHint}
      currentUid={currentUid}
      selected={selected}
      expanded={expanded}
      busy={busy}
      archiveClaimed={archiveClaimed}
      onToggleSession={toggleSession}
      onToggleGroup={toggleFolder}
      onToggleExpanded={toggleExpanded}
      onArchiveChange={setArchiveClaimed}
    />
  );

  const projectTabContent = (
    <SwitchProjectTab
      targetAccountId={accountId ?? ""}
      sourceAccountId={sourceAccountId}
      currentUid={currentUid}
      busy={busy}
      loadingSessions={loadingSessions}
      loading={switchProjects.loading}
      error={switchProjects.error}
      data={switchProjects.data}
      selectionKey={projectSelectionKey}
      onRefresh={() => {
        setProjectPlan(null);
        setProjectSelected(false);
        setProjectSelectionKey((key) => key + 1);
        setProjectListVersion((version) => version + 1);
      }}
      onChange={(plan, selected) => {
        setProjectPlan(plan);
        setProjectSelected(selected);
      }}
    />
  );

  /** 固定头部：标题、副标题与短摘要提示（不随页签切换滚动）。 */
  const headerNode = (
    <>
      <DialogHeader className="gap-1 pr-8 text-left">
        <DialogTitle className="text-xl">切换到「{account ? displayName(account) : "该账号"}」</DialogTitle>
        <DialogDescription>切换时将重启 {variantAppName(accountVariant(account))}。</DialogDescription>
      </DialogHeader>
      {/* 顶部常驻摘要（ISS-11-A）：落后 / 分歧计数直接取预览结果，不新增接口。 */}
      {linksAvailable && linksMeta && !linksMeta.error && linksMeta.storeStatus !== "unavailable" && (
        <SwitchSyncSummary counts={linkCounts} droppedRemembered={linksMeta.droppedRemembered} />
      )}
    </>
  );

  /** 标签栏：三个页签；`role="tablist"` / `role="tab"` 与方向键切换由 Radix Tabs 提供。 */
  const tabListNode = (
    <>
      {linksAvailable && (
        <TabsTrigger value="links" className={TAB_TRIGGER_CLASS}>
          关联会话
          {tabCount(linksMeta?.groupCount ?? 0)}
        </TabsTrigger>
      )}
      <TabsTrigger value="copy" className={TAB_TRIGGER_CLASS}>
        复制会话
        {tabCount(copyCount)}
      </TabsTrigger>
      <TabsTrigger value="project" className={TAB_TRIGGER_CLASS}>
        项目复制/同步
        {tabCount(switchProjects.data?.projects.length ?? 0)}
      </TabsTrigger>
    </>
  );

  /** 固定页脚：摘要单独占一行，下方左侧登录入口、右侧取消与确认。 */
  const footerNode = (
    <SwitchAccountFooter
      summary={footerSummary}
      busy={busy}
      loginPreparing={loginPreparing}
      loginDisabled={busy || loginPreparing || !account}
      confirmDisabled={busy || (projectSelected && !projectPlan)}
      onLogin={() => void openWorkbuddyForLogin()}
      onCancel={() => onOpenChange(false)}
      onConfirm={requestConfirm}
    />
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* 固定宽高（约 640px 宽、最高 810px）：三个页签稳定同尺寸，切页不跳高。 */}
      <DialogContent showCloseButton={!busy} className={SWITCH_DIALOG_CONTENT_CLASS}>
        <SwitchDialogFrame
          tab={tab}
          onTabChange={changeTab}
          scrollRef={scrollRef}
          header={headerNode}
          tabList={tabListNode}
          footer={footerNode}
          overlay={
            busy ? (
              <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-background/85 backdrop-blur-sm">
                <Loader2 className="size-8 animate-spin text-primary" />
                <p className="text-sm font-medium">{progress || "正在切换账号…"}</p>
                <p className="max-w-xs text-center text-xs text-muted-foreground">
                  正在处理中，请勿关闭窗口
                </p>
              </div>
            ) : null
          }
        >
          {/* 以下全部落在中间唯一的滚动区里：长提示与长列表都滚到底可达，页脚始终可见。 */}
          {/* 自动化定时任务：切号后源账号的任务不再执行，必须先告诉用户（只读提示，不写库）。 */}
          {automationTasks && (
            <Alert variant="warning" className="min-w-0 shrink-0">
              <TriangleAlert />
              <AlertTitle>
                {automationTasks.enabled
                  ? `将复制 ${automationTasks.count} 个定时任务到目标账号`
                  : `当前账号有 ${automationTasks.count} 个启用的定时任务`}
              </AlertTitle>
              <AlertDescription className="min-w-0 break-all">
                {automationTasks.enabled
                  ? "原任务会改为暂停（不删除）；含技能 / 连接器 / 空间引用的任务只提示、不复制，且需要勾选重启。"
                  : "切号后这些任务会停止执行，客户端不会提示。可在「设置 → 切号时同步定时任务」开启自动搬运。"}
                <span className="mt-1 block text-xs text-muted-foreground">
                  {automationTasks.names.join("、")}
                  {automationTasks.count > automationTasks.names.length
                    ? ` 等 ${automationTasks.count} 个`
                    : ""}
                </span>
                {automationTasks.enabled && (automationTasks.tasks?.length ?? 0) > 0 && (
                  <div className="mt-2 space-y-1">
                    {/* 任务清单不再自己滚：跟着弹窗中间那条唯一的滚动条走，任务再多也能滚到底。 */}
                    <div className="space-y-1 rounded-md border border-border/60 p-2">
                      {automationTasks.tasks!.map((task) => (
                        <label key={task.id} className="flex cursor-pointer items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={automationSelected.has(task.id)}
                            disabled={busy}
                            onChange={() =>
                              setAutomationSelected((prev) => toggleSetKey(prev, task.id))
                            }
                          />
                          <span className="min-w-0 break-all">
                            {task.name}（{task.status === "ACTIVE" ? "启用" : "已暂停"}）
                          </span>
                        </label>
                      ))}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      取消勾选的任务本次不处理；暂停任务也可勾选
                    </div>
                    <label className="mt-2 flex cursor-pointer items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={automationOverwriteSameName}
                        disabled={busy}
                        onChange={(event) => setAutomationOverwriteSameName(event.target.checked)}
                      />
                      <span className="min-w-0 break-all">
                        同时更新目标账号的同名启用任务
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          默认不勾选：目标已有的同名启用任务会被跳过。勾选后用来源账号的配置覆盖目标里同名的启用任务（保留其任务 ID 与创建时间）；同步前会自动备份数据库。
                        </span>
                      </span>
                    </label>
                  </div>
                )}
              </AlertDescription>
            </Alert>
          )}
          {/* 常驻提示区：切换错误 / 权限 / 关联检查失败不随 tab 切换隐藏。 */}
          <SwitchAccountPermissionAlert
            error={error}
            needsPermission={needsPermission}
            permCheck={permCheck}
            failure={failure}
            onOpenPermissionSettings={openPermissionSettings}
            onRunPermissionCheck={runPermissionCheck}
          />
          {linksMeta?.error && (
            <Alert variant="destructive" className="min-w-0 shrink-0">
              <CircleAlert />
              <AlertTitle>无法检查会话</AlertTitle>
              <AlertDescription className="min-w-0 break-all">{linksMeta.error}</AlertDescription>
            </Alert>
          )}
          {linksMeta?.storeStatus === "unavailable" && (
            <Alert variant="warning" className="min-w-0 shrink-0">
              <CircleAlert />
              <AlertTitle>同步记录不可用</AlertTitle>
              <AlertDescription className="min-w-0 break-all">
                {`${linksMeta.storeError || "原因未知"}；本次不会同步任何会话，请处理后重试。`}
              </AlertDescription>
            </Alert>
          )}

          {/* forceMount：切换 tab 不得卸载其他内容，否则会重置关联、复制或项目预览选择。 */}
          {linksAvailable && (
            <TabsContent value="links" forceMount className={SWITCH_DIALOG_PANEL_CLASS}>
              <SessionSyncSection
                open={open}
                account={account}
                disabled={busy}
                // WorkBuddy 侧默认勾选叠加「自动同步归档」偏好（#165 方案 3）。
                autoArchiveDefault
                onChange={(state) => {
                  setSyncSelections(state.selections);
                  setSyncGroups(state.groups);
                }}
                onMetaChange={setLinksMeta}
              />
            </TabsContent>
          )}
          <TabsContent value="copy" forceMount className={`${SWITCH_DIALOG_PANEL_CLASS} space-y-2`}>
            {copyTabContent}
          </TabsContent>
          <TabsContent value="project" forceMount className={SWITCH_DIALOG_PANEL_CLASS}>
            {projectTabContent}
          </TabsContent>

          {/* 防遗忘拦截（ISS-11-B）：有可快进项却一项没勾时先确认一次；同一次弹窗内只拦一次。 */}
          <SwitchUnsyncedGuard
            open={guardOpen}
            count={syncableCount}
            onProceed={() => {
              setGuardDismissed(true);
              setGuardOpen(false);
              void doSwitch();
            }}
            onBack={() => setGuardOpen(false)}
          />
        </SwitchDialogFrame>
      </DialogContent>

      <LargeSessionConfirmDialog
        items={large.blocked?.items ?? null}
        busy={busy}
        onCancel={large.cancel}
        onConfirm={large.confirm}
      />
    </Dialog>
  );
}
