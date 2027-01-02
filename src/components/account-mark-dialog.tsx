import { useEffect, useMemo, useState } from "react";
import { Loader2, Tag, Trash2 } from "lucide-react";
import { toast } from "sonner";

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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import * as api from "@/lib/api";
import { cn } from "@/lib/utils";
import type {
  AccountMark,
  AccountMarkColor,
  AccountMeta,
  CreditExpiry,
  RateLimitEntry,
} from "@/lib/types";

import { earliestRemainingExpiry, soonestRateLimitResetAt } from "@/pages/accounts/ordering";

import {
  DEFAULT_DURATION,
  DEFAULT_MARK_COLOR,
  DURATION_OPTIONS,
  MARK_TEXT_MAX_LENGTH,
  MINUTE,
  fromDateTimeLocalValue,
  markDialogSeed,
  resolveExpiry,
  toDateTimeLocalValue,
  type DurationKey,
  type MarkDialogMode,
} from "./account-mark-dialog-state";
import {
  formatCreditExpiry,
  formatMarkClock,
  formatRateLimitClock,
  isMarkExpired,
} from "./account-card/formatters";

/** 常用标记：点击只填入文本，**不改时长**（用户可能只是换个说法）。 */
const QUICK_TEXTS = ["即将限额", "积分将过期", "暂不使用", "待确认"] as const;

/** 5 个语义色圆点（与后端 `MARK_COLORS` 一一对应）。 */
const COLOR_OPTIONS: ReadonlyArray<{ value: AccountMarkColor; label: string; dotClass: string }> = [
  { value: "warning", label: "警示", dotClass: "bg-warning" },
  { value: "danger", label: "紧急", dotClass: "bg-danger" },
  { value: "info", label: "提示", dotClass: "bg-primary" },
  { value: "success", label: "正常", dotClass: "bg-success" },
  { value: "neutral", label: "中性", dotClass: "bg-secondary-foreground" },
];

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 目标账号；为空时不渲染内容（关闭动画期间沿用快照）。 */
  account: AccountMeta | null;
  /** 该账号的积分到期信息（智能提示用，与账号页同一份数据）。 */
  credit?: CreditExpiry;
  /** 该账号当前受限的模型（智能提示用）。 */
  rateLimits?: RateLimitEntry[];
  /** 保存 / 移除成功后回调。 */
  onSaved?: (account: AccountMeta) => void;
}

/**
 * 账号标记对话框（R5-04）：自定义文本 + 语义色 + 到期时间，支持手动解除。
 *
 * 标记只写本机账号库（`accounts.json` 的 `mark` 字段），不同步官方；到期后卡片上的图标
 * 自动隐藏，**底层记录仍然保留**（不删记录、不建历史库）。再次打开本弹窗时：
 * - 记录仍在有效期内 → 「编辑标记」，回显原内容；
 * - 记录已过期（或本来就没有）→ **空白新增态**「添加标记」，不预填旧文字 / 颜色 / 时长，
 *   保存即覆盖那条过期记录（`update_account_display_in` 允许过期记录被新值覆盖）。
 *
 * 「编辑 / 新增」在打开那一刻定下来就冻结（`mode`）：弹窗开着时标记跨过到期时刻，
 * 用户手里的草稿、标题与「移除标记」按钮都不变，绝不把正在编辑的内容清掉。
 *
 * 智能提示复用账号页排序的取值函数（`soonestRateLimitResetAt` / `earliestRemainingExpiry`），
 * 不在这里另写一份「最早恢复 / 最早到期」的逻辑。
 */
export function AccountMarkDialog({ open, onOpenChange, account, credit, rateLimits, onSaved }: Props) {
  const [text, setText] = useState("");
  const [color, setColor] = useState<AccountMarkColor>(DEFAULT_MARK_COLOR);
  const [duration, setDuration] = useState<DurationKey>(DEFAULT_DURATION);
  const [customValue, setCustomValue] = useState("");
  const [busy, setBusy] = useState(false);
  /** 打开那一刻定下来的形态（`create` = 空白新增，含覆盖过期记录）；打开期间不变。 */
  const [mode, setMode] = useState<MarkDialogMode>("create");
  // 关闭时父组件会清空 account：保留最后一次的账号继续渲染，让退出动画播完再卸载。
  const [snapshot, setSnapshot] = useState<AccountMeta | null>(null);

  /** 每秒走一次的时钟：让「剩 32 分钟」自己变，不必手动重开弹窗。 */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [open]);

  // 每次打开按目标账号的现有标记重置草稿（初值与形态由纯函数 `markDialogSeed` 决定）。
  useEffect(() => {
    if (!open || !account) {
      // 关掉就清回空白新增态：下一次打开的第一帧绝不会闪出上一个账号的草稿。
      if (!open) {
        setMode("create");
        setText("");
        setColor(DEFAULT_MARK_COLOR);
        setDuration(DEFAULT_DURATION);
        setCustomValue("");
      }
      return;
    }
    const openedAt = Date.now();
    setNow(openedAt);
    const seed = markDialogSeed(account.mark ?? null, openedAt);
    setMode(seed.mode);
    setText(seed.text);
    setColor(seed.color);
    setDuration(seed.duration);
    setCustomValue(seed.customValue);
    setBusy(false);
  }, [open, account]);

  useEffect(() => {
    if (account) setSnapshot(account);
  }, [account]);

  const current = account ?? snapshot;

  /** 智能提示：限额恢复优先，其次积分到期（同一时间只显示一条）。 */
  const hint = useMemo(() => {
    const limitResetAt = soonestRateLimitResetAt(rateLimits, now);
    if (limitResetAt !== null) {
      return {
        kind: "rateLimit" as const,
        resetAt: limitResetAt,
        label: `该账号 ${formatRateLimitClock(limitResetAt, now)} 解除限额`,
        fillText: "即将限额",
      };
    }
    const creditExpiry = earliestRemainingExpiry(credit);
    if (creditExpiry !== null && creditExpiry > now) {
      return {
        kind: "credit" as const,
        resetAt: creditExpiry,
        label: `最近一笔积分将于 ${formatCreditExpiry(creditExpiry)} 到期`,
        fillText: "积分将过期",
      };
    }
    return null;
  }, [credit, now, rateLimits]);

  if (!current) return null;

  const accountId = current.id;
  const existing: AccountMark | null = current.mark ?? null;
  /**
   * 编辑态才认那条旧记录；**新增态一律不把旧字段当编辑值**（否则「打开看到旧内容 → 顺手保存」
   * 会把卡片上已经消失的过期标记复活）。`mode` 在打开时冻结，所以弹窗开着时跨过到期
   * 也不会改变正在编辑的草稿。
   */
  const editing = mode === "edit" && existing !== null;
  /** 打开时覆盖的是一条已过期记录：只用来提示「保存会覆盖它」，不预填任何旧值。 */
  const overwritesExpired = mode === "create" && existing !== null && isMarkExpired(existing, now);
  const trimmedText = text.replace(/[\r\n]/g, "").trim();
  const charCount = [...text.replace(/[\r\n]/g, "")].length;
  const customMs = fromDateTimeLocalValue(customValue);
  const expiry = resolveExpiry(duration, now, customMs);
  const customInvalid = duration === "custom" && (customMs === null || customMs <= now);
  const canSave = trimmedText.length > 0 && !customInvalid && !busy;

  /** 「用作到期时间」：把提示的时刻填进自定义时间，并按需补文本 / 颜色。 */
  function applyHintAsExpiry(resetAt: number, fillText: string) {
    setDuration("custom");
    setCustomValue(toDateTimeLocalValue(resetAt));
    if (!trimmedText) {
      setText(fillText);
      setColor(DEFAULT_MARK_COLOR);
    }
  }

  async function save() {
    if (!canSave) return;
    setBusy(true);
    try {
      const res = await api.updateAccountDisplay(accountId, {
        mark: { text: trimmedText, color, expiresAt: expiry },
      });
      onSaved?.(res.account);
      // 文案跟着**打开时冻结的形态**走，不看此刻记录是否还有效。
      toast.success(editing ? "标记已更新" : "标记已添加", {
        description: expiry === null ? `${trimmedText}（手动解除）` : `${trimmedText}（至 ${formatMarkClock(expiry)}）`,
      });
      onOpenChange(false);
    } catch (e) {
      toast.error("保存标记失败", { description: api.asError(e) });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      const res = await api.updateAccountDisplay(accountId, { mark: null });
      onSaved?.(res.account);
      toast.success("已移除标记");
      onOpenChange(false);
    } catch (e) {
      toast.error("移除标记失败", { description: api.asError(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Tag className="size-4" aria-hidden="true" />
            {editing ? "编辑标记" : "添加标记"}
          </DialogTitle>
          <DialogDescription>
            只保存在本机账号库，不同步到官方；到期后自动从卡片隐藏。
          </DialogDescription>
        </DialogHeader>

        {overwritesExpired && existing && (
          <p className="rounded-lg border border-warning-border bg-warning-soft px-3 py-2 text-[11px] leading-4 text-warning">
            此前的标记已于 {formatMarkClock(existing.expiresAt ?? now)} 过期并从卡片隐藏。
            下面是一张新标记；保存后会<strong>覆盖</strong>那条过期记录，不保存则原样保留。
          </p>
        )}

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <Label htmlFor="account-mark-text" className="text-xs font-medium text-muted-foreground">
              标记内容
            </Label>
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {charCount}/{MARK_TEXT_MAX_LENGTH}
            </span>
          </div>
          <Input
            id="account-mark-text"
            value={text}
            maxLength={MARK_TEXT_MAX_LENGTH}
            placeholder="例如：即将限额"
            onChange={(e) => setText(e.target.value.replace(/[\r\n]/g, ""))}
          />
          <div className="flex flex-wrap gap-1.5">
            {QUICK_TEXTS.map((quick) => (
              <button
                key={quick}
                type="button"
                // 只填文本，不改时长（用户可能只是想换个说法）。
                onClick={() => setText(quick)}
                className="rounded-md border border-border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {quick}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs font-medium text-muted-foreground">颜色</Label>
          <div className="flex items-center gap-2" role="radiogroup" aria-label="标记颜色">
            {COLOR_OPTIONS.map((option) => {
              const selected = color === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={option.label}
                  title={option.label}
                  onClick={() => setColor(option.value)}
                  className={cn(
                    "flex size-6 items-center justify-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected ? "border-foreground/40 bg-muted" : "border-transparent hover:bg-muted/60",
                  )}
                >
                  <span className={cn("size-3.5 rounded-full", option.dotClass)} aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs font-medium text-muted-foreground">持续时间</Label>
          <div className="grid grid-cols-3 gap-1.5">
            {DURATION_OPTIONS.map((option) => {
              const selected = duration === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setDuration(option.value)}
                  className={cn(
                    "rounded-lg border px-2 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected
                      ? "border-primary/60 bg-primary/5 font-medium text-foreground"
                      : "border-border text-muted-foreground hover:bg-muted/40",
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          {duration === "custom" && (
            <div className="space-y-1">
              <Input
                type="datetime-local"
                aria-label="自定义到期时间"
                value={customValue}
                min={toDateTimeLocalValue(now + MINUTE)}
                onChange={(e) => setCustomValue(e.target.value)}
              />
              {customInvalid && (
                <p className="text-[11px] text-danger">到期时间必须晚于当前时间</p>
              )}
            </div>
          )}
          <p className="text-[11px] leading-4 text-muted-foreground">
            {expiry === null
              ? "不自动过期：标记一直保留，直到手动解除。"
              : `到期时间：${formatMarkClock(expiry)}`}
          </p>
        </div>

        {hint && (
          <div className="flex items-start justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2">
            <span className="min-w-0 text-[11px] leading-4 text-muted-foreground">{hint.label}</span>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 shrink-0 px-1.5 text-[11px]"
              onClick={() => applyHintAsExpiry(hint.resetAt, hint.fillText)}
            >
              用作到期时间
            </Button>
          </div>
        )}

        <DialogFooter className="sm:justify-between">
          {/* 新增态不给「移除标记」：空白表单底下放一个「移除」既无对象也易误点；
              过期记录仍在库里，保存新标记即覆盖它（提示写在表单顶部）。 */}
          {editing ? (
            <Button variant="ghost" className="text-danger hover:bg-danger-soft hover:text-danger" disabled={busy} onClick={() => void remove()}>
              <Trash2 />
              移除标记
            </Button>
          ) : (
            <Badge variant="secondary" className="self-center text-[11px] font-normal text-muted-foreground">
              仅本机可见
            </Badge>
          )}
          <div className="flex items-center gap-2">
            <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button disabled={!canSave} onClick={() => void save()}>
              {busy && <Loader2 className="animate-spin" />}
              保存标记
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
