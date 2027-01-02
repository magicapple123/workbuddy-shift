/**
 * 「账号信息」弹窗 · 卡片显示页签（005 + 007）。
 *
 * 备注（24 字）、账号名/手机号显示选择、实时预览；手机号展示附带本机补全（仅桌面）：
 * - 默认遮盖，完整手机号只在本机预览/授权卡片显示；
 * - 只有官方遮盖形态 `130****0000` 才允许手动补全 4 位，其他格式不猜测；
 * - 本机偏好不可用（WebUI / 演示）时保留脱敏并说明边界。
 */
import type { RefObject } from "react";
import { Eye, EyeOff, PencilLine } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { LocalPhoneProfile } from "@/lib/api/local-phone";
import { cn } from "@/lib/utils";

export const NOTE_MAX_LENGTH = 24;

export interface CardDisplayTabProps {
  idPrefix: string;
  note: string;
  onNoteChange: (value: string) => void;
  /** 当前生效的显示字段（`note` 存量等价 `nickname`）。 */
  field: "nickname" | "phone";
  onFieldChange: (value: "nickname" | "phone") => void;
  hasPhone: boolean;
  /** 默认展示的遮盖号码（无号码为 null）。 */
  maskedPhone: string | null;
  /** 卡片上按手机号显示时的实际预览文案。 */
  phonePreview: string;
  /** 按账号名显示时的预览文案（备注优先）。 */
  namePreview: string;
  localAvailable: boolean;
  profile: LocalPhoneProfile | null;
  digitsDraft: string;
  onDigitsDraftChange: (value: string) => void;
  showFullDraft: boolean;
  onShowFullDraftChange: (value: boolean) => void;
  phoneEditorOpen: boolean;
  onTogglePhoneEditor: () => void;
  digitsInputRef: RefObject<HTMLInputElement | null>;
  digitsError: string | null;
  checkinLabel: string;
  creditLabel: string;
}

/** 从本机号码视图里取出已保存的中间四位（仅当存在有效手动补全时）。 */
export function savedCompletionDigits(profile: LocalPhoneProfile | null): string {
  if (!profile?.hasCompletion) return "";
  const masked = profile.maskedPhone ?? "";
  const full = profile.fullPhone ?? "";
  if (!/^1\d{2}\*{4}\d{4}$/.test(masked) || full.length !== 11) return "";
  if (full.slice(0, 3) !== masked.slice(0, 3) || full.slice(7) !== masked.slice(7)) return "";
  return full.slice(3, 7);
}

export function CardDisplayTab({
  idPrefix,
  note,
  onNoteChange,
  field,
  onFieldChange,
  hasPhone,
  maskedPhone,
  phonePreview,
  namePreview,
  localAvailable,
  profile,
  digitsDraft,
  onDigitsDraftChange,
  showFullDraft,
  onShowFullDraftChange,
  phoneEditorOpen,
  onTogglePhoneEditor,
  digitsInputRef,
  digitsError,
  checkinLabel,
  creditLabel,
}: CardDisplayTabProps) {
  const masked = maskedPhone ?? "";
  const maskedMatch = /^(1\d{2})\*{4}(\d{4})$/.exec(masked);
  const canComplete = Boolean(maskedMatch) && Boolean(profile?.canComplete);
  const prefix = maskedMatch?.[1] ?? "";
  const suffix = maskedMatch?.[2] ?? "";
  const completionDraftFull =
    canComplete && /^[0-9]{4}$/.test(digitsDraft) ? `${prefix}${digitsDraft}${suffix}` : null;
  // 可补全账号：完整号取决于草稿是否补齐 4 位；官方已完整账号：直接取官方完整号。
  const fullAvailable = canComplete ? Boolean(completionDraftFull) : Boolean(profile?.fullPhone);
  const showFullChecked = showFullDraft && fullAvailable;
  const fullDisabled = !fullAvailable || !localAvailable;
  const fieldOptions: Array<{ value: "nickname" | "phone"; label: string; sub: string }> = [
    { value: "nickname", label: "账号名", sub: namePreview },
    { value: "phone", label: "手机号", sub: hasPhone ? phonePreview : "无手机号" },
  ];

  return (
    <div className="space-y-4">
      {/* 备注：最多 24 字。 */}
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between">
          <Label htmlFor={`${idPrefix}-note`} className="text-[11px] font-medium text-muted-foreground">
            备注
          </Label>
          <span className="text-[11px] tabular-nums text-muted-foreground">
            {note.length} / {NOTE_MAX_LENGTH}
          </span>
        </div>
        <Input
          id={`${idPrefix}-note`}
          value={note}
          maxLength={NOTE_MAX_LENGTH}
          placeholder="输入便于识别的名称"
          onChange={(e) => onNoteChange(e.target.value)}
        />
      </div>

      {/* 卡片显示内容 */}
      <div className="space-y-1.5">
        <p className="text-[11px] font-medium text-muted-foreground">账号卡片显示内容</p>
        <RadioGroup
          value={field}
          onValueChange={(value) => onFieldChange(value as "nickname" | "phone")}
          className="grid grid-cols-2 gap-2"
        >
          {fieldOptions.map((opt) => {
            const id = `${idPrefix}-display-${opt.value}`;
            const disabled = opt.value === "phone" && !hasPhone;
            const selected = field === opt.value;
            return (
              <Label
                key={opt.value}
                htmlFor={id}
                className={cn(
                  "flex cursor-pointer flex-col gap-1 rounded-lg border px-2.5 py-2 transition-colors",
                  selected ? "border-primary/60 bg-primary/5" : "border-border hover:bg-muted/40",
                  disabled && "cursor-not-allowed opacity-50 hover:bg-transparent",
                )}
              >
                <span className="flex items-center justify-between gap-1">
                  <span className="text-xs font-medium">{opt.label}</span>
                  <RadioGroupItem
                    value={opt.value}
                    id={id}
                    disabled={disabled}
                    className="size-3.5 shrink-0"
                  />
                </span>
                <span className="truncate text-[11px] text-muted-foreground">{opt.sub}</span>
              </Label>
            );
          })}
        </RadioGroup>
        <p className="text-[11px] leading-4 text-muted-foreground">
          选择账号名时优先显示备注，选择手机号时忽略备注。
        </p>
        {!hasPhone && (
          <p className="text-[11px] text-muted-foreground">该账号没有手机号，无法按手机号显示。</p>
        )}
      </div>

      {/* 手机号展示偏好（只在选择手机号时展开） */}
      {field === "phone" && hasPhone && (
        <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 px-3 py-2.5">
          <label
            className={cn(
              "flex cursor-pointer items-center gap-2 text-xs",
              fullDisabled && "cursor-not-allowed opacity-60",
            )}
          >
            <input
              type="checkbox"
              className="size-3.5 accent-primary"
              checked={showFullChecked}
              disabled={fullDisabled}
              onChange={(e) => onShowFullDraftChange(e.target.checked)}
            />
            <span>在账号卡片显示完整手机号</span>
          </label>
          {!localAvailable && (
            <p className="text-[11px] leading-4 text-muted-foreground">
              本机号码补全仅在桌面版本机可用；当前保留脱敏显示。
            </p>
          )}
          {localAvailable && !fullAvailable && (
            <p className="text-[11px] leading-4 text-muted-foreground">
              {canComplete
                ? "尚无完整手机号，补全中间四位后才能开启卡片完整显示。"
                : "当前号码格式不支持手动补全，将保留官方遮盖显示。"}
            </p>
          )}
          {localAvailable && !canComplete && fullAvailable && (
            <p className="text-[11px] leading-4 text-muted-foreground">
              官方号码已完整，无需补全；可选择是否在卡片显示完整手机号。
            </p>
          )}
          {localAvailable && canComplete && (
            <div className="space-y-2">
              <button
                type="button"
                className="inline-flex cursor-pointer items-center gap-1 rounded-md text-[11px] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-expanded={phoneEditorOpen}
                onClick={onTogglePhoneEditor}
              >
                <PencilLine className="size-3.5" aria-hidden="true" />
                {phoneEditorOpen ? "收起本机号码" : "管理本机号码"}
              </button>
              {phoneEditorOpen && (
                <div className="space-y-1.5 rounded-md border border-border/70 bg-background px-2.5 py-2">
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    仅保存在本机（不写入账号库、备份、导出、同步或诊断），用于补全官方遮盖的中间四位。
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs tabular-nums text-muted-foreground">{prefix}</span>
                    <Input
                      ref={digitsInputRef}
                      aria-label="中间四位"
                      inputMode="numeric"
                      autoComplete="off"
                      spellCheck={false}
                      className="h-8 w-[84px] px-2 text-center text-sm tabular-nums"
                      maxLength={4}
                      value={digitsDraft}
                      placeholder="****"
                      onChange={(e) =>
                        onDigitsDraftChange(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))
                      }
                    />
                    <span className="text-xs tabular-nums text-muted-foreground">{suffix}</span>
                    <button
                      type="button"
                      className="ml-1 cursor-pointer rounded-md px-1.5 py-1 text-[11px] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => onDigitsDraftChange("")}
                    >
                      清除补全
                    </button>
                  </div>
                  {digitsError && (
                    <p role="alert" className="text-[11px] leading-4 text-danger">
                      {digitsError}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 卡片预览：按当前草稿实时渲染，保存前即可确认效果。 */}
      <div className="space-y-1.5">
        <p className="text-[11px] font-medium text-muted-foreground">卡片预览</p>
        <div className="rounded-xl border border-border bg-background px-3.5 py-3 shadow-[var(--shadow-card)]">
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-sm font-semibold" data-testid="card-preview-name">
              {field === "phone" ? phonePreview : namePreview}
            </span>
            <Badge variant={checkinLabel.includes("已签到") ? "success" : "secondary"} className="h-5 shrink-0 px-1.5 text-[10px]">
              {checkinLabel}
            </Badge>
          </div>
          <div className="my-2.5 border-t border-border/70" />
          <div className="flex flex-wrap items-baseline gap-2 text-xs text-muted-foreground">
            <span className="text-sm font-semibold text-foreground">{creditLabel}</span>
          </div>
        </div>
      </div>

      {field === "phone" && localAvailable && (
        <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
          {showFullChecked ? (
            <Eye className="size-3.5" aria-hidden="true" />
          ) : (
            <EyeOff className="size-3.5" aria-hidden="true" />
          )}
          {showFullChecked
            ? "卡片将显示完整手机号（仅本机生效）。"
            : "卡片仅显示遮盖号码。"}
        </p>
      )}
    </div>
  );
}
