import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { CardDisplayTab, savedCompletionDigits } from "@/components/account-info/card-display-tab";
import { DetailsTab } from "@/components/account-info/details-tab";
import { OverviewTab } from "@/components/account-info/overview-tab";
import {
  accountHealthSummary,
  renewalRiskNotes,
  renewalStatusRows,
} from "@/components/account-info/renewal-status";
import { checkinStateText } from "@/components/account-info/sections";
import { formatAmount } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import * as api from "@/lib/api";
import type { LocalPhonePatch } from "@/lib/api/local-phone";
import { accountIdentity, maskPhoneValue } from "@/lib/account-display";
import { avatarTone } from "@/lib/avatar-tone";
import { useLocalPhoneProfile } from "@/lib/local-phone";
import { saveLocalPhoneProfile } from "@/lib/local-phone";
import { cn } from "@/lib/utils";
import { accountVariant, variantLabel } from "@/lib/variant";
import type {
  AccountMeta,
  CheckinConfig,
  CreditExpiry,
  DisplayField,
  TravelStatus,
} from "@/lib/types";

type TabKey = "overview" | "card" | "details";
const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "overview", label: "账号概览" },
  { key: "card", label: "卡片显示" },
  { key: "details", label: "详细信息" },
];

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 目标账号；为空时不渲染内容。 */
  account: AccountMeta | null;
  /** 保存成功后回调（携带更新后的账号元数据）。 */
  onSaved?: (account: AccountMeta) => void;
  /**
   * 后台保活配置（Q10）：`keepalive_days` 是续期状态三行的唯一阈值来源，
   * 与卡片徽标（Q9）共用同一份设置，不在这里另造判据。未加载时按出厂默认 7 天。
   */
  keepaliveConfig?: CheckinConfig | null;
  /** 该账号的积分快照（Q18）：与卡片同一份 store 数据。 */
  credit?: CreditExpiry;
  creditLoading?: boolean;
  creditUpdatedAt?: number;
  /** 今日签到状态（Q18）：与卡片 `checkinMap` 同源；`undefined` = 查询中/该档位不支持。 */
  todayCheckedIn?: boolean;
  /** 今日旅行状态（Q18）：与卡片同源；`undefined` = 未查询或旅行未启用。 */
  travelStatus?: TravelStatus;
  /**
   * 快捷动作（Q18）：三个 handler 全部来自账号页控制器，弹窗只做入口转发。
   * 结果提示、失败分类、`kept_plaintext`「无需手动刷新」分支都由账号页负责。
   */
  onRefreshToken?: (account: AccountMeta) => Promise<void> | void;
  onRefreshCredits?: (account: AccountMeta) => Promise<void> | void;
  onRelogin?: (account: AccountMeta) => void;
}

/**
 * 账号信息弹框（007 三标签页 + 005 手机号可见性）：
 * - 账号概览：异常健康 → 积分/积分包 → 快捷动作 → 续期状态三行（说明按需展开）→ 最近使用；
 * - 卡片显示：备注（24 字）、账号名/手机号、手机号本机补全与卡片完整显示、实时预览；
 * - 详细信息：企业名、UID、内部 ID、创建时间（可复制）。
 * 头部身份区、标签栏与底部取消/保存固定，中间单一滚动区；后台刷新不清草稿，换账号重置。
 */
export function AccountInfoDialog({
  open,
  onOpenChange,
  account,
  onSaved,
  keepaliveConfig,
  credit,
  creditLoading,
  creditUpdatedAt,
  todayCheckedIn,
  travelStatus,
  onRefreshToken,
  onRefreshCredits,
  onRelogin,
}: Props) {
  const [tab, setTab] = useState<TabKey>("overview");
  const [note, setNote] = useState("");
  const [field, setField] = useState<DisplayField>("nickname");
  const [busy, setBusy] = useState(false);
  /** 正在进行的快捷动作（Q18）：同一时刻只允许一个，避免同一账号并发刷新。 */
  const [busyAction, setBusyAction] = useState<"token" | "credits" | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // 关闭时父组件会清空 account：保留最后一次的账号继续渲染，让退出动画播完再卸载。
  const [snapshot, setSnapshot] = useState<AccountMeta | null>(null);
  // 005 本机手机号：默认遮盖，眼睛只临时查看；关闭/换账号恢复遮盖。
  const [revealed, setRevealed] = useState(false);
  const [digitsDraft, setDigitsDraft] = useState("");
  const [showFullDraft, setShowFullDraft] = useState(false);
  const [phoneEditorOpen, setPhoneEditorOpen] = useState(false);
  const [digitsError, setDigitsError] = useState<string | null>(null);
  const digitsInputRef = useRef<HTMLInputElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  /**
   * 草稿复位用的「已同步账号」标记：`account` 对象身份会随后台刷新变化，只在「打开」或
   * 「换了账号」时复位，同一账号的数据刷新不动草稿（Q18 风险项）。
   */
  const syncedAccountId = useRef<string | null>(null);
  const phoneDraftKey = useRef<string | null>(null);

  const current = account ?? snapshot;
  const accountId = current?.id ?? null;
  const profile = useLocalPhoneProfile(open ? (accountId ?? undefined) : undefined);
  const localAvailable = api.isLocalPhoneAvailable();

  useEffect(() => {
    if (account) setSnapshot(account);
  }, [account]);

  // 每次打开或换账号：重置草稿、页签、折叠与临时查看态。
  useEffect(() => {
    if (!open) {
      syncedAccountId.current = null;
      phoneDraftKey.current = null;
      setRevealed(false);
      return;
    }
    if (!account) return;
    if (syncedAccountId.current === account.id) return;
    syncedAccountId.current = account.id;
    phoneDraftKey.current = null;
    setNote(account.note ?? "");
    setField(account.displayField ?? "nickname");
    setTab("overview");
    setBusy(false);
    setBusyAction(null);
    setRevealed(false);
    setPhoneEditorOpen(false);
    setDigitsDraft("");
    setShowFullDraft(false);
    setDigitsError(null);
  }, [open, account]);

  // 本机号码视图异步到达时，只为当前打开会话初始化一次草稿（之后的后台刷新不覆盖输入）。
  useEffect(() => {
    if (!open || !profile || !accountId) return;
    if (phoneDraftKey.current === accountId) return;
    phoneDraftKey.current = accountId;
    setDigitsDraft(savedCompletionDigits(profile));
    setShowFullDraft(profile.showFullOnCard);
    setDigitsError(null);
  }, [open, profile, accountId]);

  // 相对时长按分钟推进：弹窗可能开着很久。
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [open]);

  const initialDigits = useMemo(() => savedCompletionDigits(profile ?? null), [profile]);

  if (!current) return null;

  // 闭包内收窄：函数声明会被提升，先取非空常量。
  const activeAccount: AccountMeta = current;
  const maskedPhone = profile?.maskedPhone ?? maskPhoneValue(current.phoneNumber);
  const hasPhone = Boolean(maskedPhone);
  const fullPhone = profile?.fullPhone ?? null;
  const canComplete = Boolean(profile?.canComplete) && /^1\d{2}\*{4}\d{4}$/.test(maskedPhone ?? "");
  const finalField: "nickname" | "phone" =
    field === "phone" && hasPhone ? "phone" : "nickname";
  const name = current.nickname ?? current.uid ?? current.id ?? "未命名账号";
  const subtitle = accountIdentity(current);

  const health = accountHealthSummary(current, now, keepaliveConfig?.keepalive_days);
  const renewalRows = renewalStatusRows(current, now, keepaliveConfig?.keepalive_days);
  const riskNotes = renewalRiskNotes(keepaliveConfig?.keepalive_days);

  const namePreview =
    note.trim() || current.nickname || current.email || current.uid || current.id || "—";
  const draftFull =
    canComplete && /^[0-9]{4}$/.test(digitsDraft) && maskedPhone
      ? `${maskedPhone.slice(0, 3)}${digitsDraft}${maskedPhone.slice(7)}`
      : null;
  const phonePreview = showFullDraft
    ? (draftFull ?? (canComplete ? null : fullPhone)) ?? maskedPhone ?? "无手机号"
    : maskedPhone ?? "无手机号";

  const initialShowFull = profile?.showFullOnCard ?? false;
  const localDirty =
    localAvailable &&
    Boolean(profile) &&
    (digitsDraft !== initialDigits || showFullDraft !== initialShowFull);
  const dirty =
    note.trim() !== (current.note ?? "") ||
    finalField !== ((current.displayField === "phone" && hasPhone) ? "phone" : "nickname") ||
    localDirty;

  function changeField(value: "nickname" | "phone") {
    setField(value);
    if (value !== "phone") setPhoneEditorOpen(false);
  }

  function handleDigitsChange(value: string) {
    setDigitsDraft(value);
    setDigitsError(null);
    if (value.length !== 4 && showFullDraft) setShowFullDraft(false);
  }

  function openPhoneCompletion() {
    setTab("card");
    setField("phone");
    setPhoneEditorOpen(true);
    setDigitsError(null);
    window.setTimeout(() => digitsInputRef.current?.focus(), 0);
  }

  function onTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = (index + (event.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length;
    setTab(TABS[next].key);
    tabRefs.current[next]?.focus();
  }

  function previewValue(value: "nickname" | "phone"): string {
    return value === "phone" ? phonePreview : namePreview;
  }

  async function runAction(
    key: Exclude<"token" | "credits", null>,
    action?: (a: AccountMeta) => Promise<void> | void,
  ) {
    if (!action || busyAction !== null) return;
    setBusyAction(key);
    try {
      await action(activeAccount);
    } catch (e) {
      toast.error("操作失败", { description: api.asError(e) });
    } finally {
      setBusyAction(null);
    }
  }

  async function save() {
    if (digitsDraft !== "" && !/^[0-9]{4}$/.test(digitsDraft)) {
      setTab("card");
      setField("phone");
      setPhoneEditorOpen(true);
      setDigitsError("请补齐四位或清除补全");
      window.setTimeout(() => digitsInputRef.current?.focus(), 0);
      toast.error("请补齐四位或清除补全");
      return;
    }
    setBusy(true);
    try {
      const res = await api.updateAccountDisplay(activeAccount.id, {
        note: note.trim() || null,
        displayField: finalField,
      });
      const digitsChanged = localAvailable && Boolean(profile) && digitsDraft !== initialDigits;
      const showChanged = localAvailable && Boolean(profile) && showFullDraft !== initialShowFull;
      let localError: unknown = null;
      if (digitsChanged || showChanged) {
        const patch: LocalPhonePatch = {};
        if (digitsChanged) patch.digits = digitsDraft || "";
        if (showChanged) patch.showFullOnCard = showFullDraft;
        try {
          await saveLocalPhoneProfile(activeAccount.id, patch);
        } catch (e) {
          localError = e;
        }
      }
      onSaved?.(res.account);
      if (localError !== null) {
        toast.error("本机号码偏好保存失败", { description: api.asError(localError) });
        return;
      }
      toast.success("账号信息已保存");
      onOpenChange(false);
    } catch (e) {
      toast.error("保存失败", { description: api.asError(e) });
    } finally {
      setBusy(false);
    }
  }

  const phoneShown = revealed && fullPhone ? fullPhone : maskedPhone;
  const creditLabel = credit
    ? credit.ok === false
      ? "积分查询失败"
      : credit.unlimited
        ? "企业配额 · 不限量"
        : `${formatAmount(credit.totalRemaining ?? 0)} 积分`
    : creditLoading
      ? "积分查询中…"
      : "积分未加载";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[88vh] w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-[640px]"
        showCloseButton
      >
        {/* 固定头部：标题、身份区、三标签栏 */}
        <DialogHeader className="shrink-0 space-y-0 border-b border-border/70 px-5 pb-0 pt-4 text-left">
          <DialogTitle className="text-base font-semibold leading-6">账号信息</DialogTitle>
          <DialogDescription className="sr-only">
            备注、显示偏好与详细信息仅保存在本机。
          </DialogDescription>
          <div className="mt-3 flex items-center gap-3 pr-6">
            <div
              className={cn(
                "flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
                avatarTone(name),
              )}
              aria-hidden="true"
            >
              {name.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-sm font-semibold" title={name}>
                  {name}
                </span>
                <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-[10px] font-medium">
                  {variantLabel(accountVariant(current))}
                </Badge>
              </div>
              <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                <span className="min-w-0 truncate" data-testid="identity-phone">
                  {phoneShown ?? subtitle}
                </span>
                {maskedPhone && localAvailable && fullPhone && (
                  <button
                    type="button"
                    className="inline-flex shrink-0 cursor-pointer items-center rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={revealed ? "隐藏手机号" : "查看手机号"}
                    title={revealed ? "隐藏手机号" : "查看手机号"}
                    onClick={() => setRevealed((value) => !value)}
                  >
                    {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </button>
                )}
                {maskedPhone && localAvailable && !fullPhone && canComplete && (
                  <button
                    type="button"
                    className="shrink-0 cursor-pointer rounded px-1 text-[11px] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={openPhoneCompletion}
                  >
                    补全号码
                  </button>
                )}
              </div>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="账号信息"
            className="mt-3 flex items-center gap-1 border-b border-transparent"
          >
            {TABS.map((item, index) => {
              const selected = tab === item.key;
              return (
                <button
                  key={item.key}
                  ref={(node) => {
                    tabRefs.current[index] = node;
                  }}
                  type="button"
                  role="tab"
                  id={`account-info-tab-${item.key}`}
                  aria-selected={selected}
                  aria-controls={`account-info-panel-${item.key}`}
                  tabIndex={selected ? 0 : -1}
                  className={cn(
                    "-mb-px cursor-pointer border-b-2 px-3 py-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected
                      ? "border-primary font-semibold text-primary"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => setTab(item.key)}
                  onKeyDown={(event) => onTabKeyDown(event, index)}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </DialogHeader>

        {/* 中间单一滚动区 */}
        <div
          role="tabpanel"
          id={`account-info-panel-${tab}`}
          aria-labelledby={`account-info-tab-${tab}`}
          className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
        >
          {tab === "overview" && (
            <OverviewTab
              account={current}
              now={now}
              credit={credit}
              creditLoading={creditLoading}
              creditUpdatedAt={creditUpdatedAt}
              todayCheckedIn={todayCheckedIn}
              travelStatus={travelStatus}
              health={health}
              renewalRows={renewalRows}
              renewalBlocked={Boolean(health?.overridesRenewalTone)}
              riskNotes={riskNotes}
              busyAction={busyAction}
              onRefreshToken={onRefreshToken ? () => void runAction("token", onRefreshToken) : undefined}
              onRefreshCredits={
                onRefreshCredits ? () => void runAction("credits", onRefreshCredits) : undefined
              }
              onRelogin={() => onRelogin?.(activeAccount)}
            />
          )}
          {tab === "card" && (
            <CardDisplayTab
              idPrefix="account-info"
              note={note}
              onNoteChange={setNote}
              field={finalField}
              onFieldChange={changeField}
              hasPhone={hasPhone}
              maskedPhone={maskedPhone}
              phonePreview={phonePreview}
              namePreview={previewValue("nickname")}
              localAvailable={localAvailable}
              profile={profile ?? null}
              digitsDraft={digitsDraft}
              onDigitsDraftChange={handleDigitsChange}
              showFullDraft={showFullDraft}
              onShowFullDraftChange={setShowFullDraft}
              phoneEditorOpen={phoneEditorOpen}
              onTogglePhoneEditor={() => setPhoneEditorOpen((openEditor) => !openEditor)}
              digitsInputRef={digitsInputRef}
              digitsError={digitsError}
              checkinLabel={checkinStateText(todayCheckedIn)}
              creditLabel={creditLabel}
            />
          )}
          {tab === "details" && <DetailsTab account={current} />}
        </div>

        {/* 固定底部 */}
        <DialogFooter className="shrink-0 flex-row items-center justify-between gap-2 border-t border-border/70 bg-background px-5 py-3 sm:justify-between">
          <span className="min-w-0 truncate text-[11px] text-muted-foreground">
            {dirty ? "有未保存的更改" : "备注与显示偏好仅保存在本机"}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button size="sm" disabled={busy} onClick={() => void save()}>
              {busy && <Loader2 className="animate-spin" />}
              保存
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
