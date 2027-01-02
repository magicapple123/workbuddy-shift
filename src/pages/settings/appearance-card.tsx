import { useState } from "react";
import { CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  creditBarTones,
  useCreditBarPaletteState,
} from "@/lib/credit-bar-palette";
import { setSessionsNavEnabled, useSessionsNavEnabled } from "@/lib/nav-prefs";
import { getThemePreference, setThemePreference, type ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { SettingsFieldRow } from "./rows";

/** 主题三项（顺序即展示顺序：跟随系统 → 浅色 → 深色）。 */
const THEME_OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: "system", label: "跟随系统" },
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
];

/**
 * 主题缩略图：三张小卡示意「浅色 / 深色 / 跟随系统」长什么样。
 *
 * 这里刻意用固定色阶（而不是主题 token）：缩略图**画的是另一个主题的观感**，
 * 若跟着当前主题走，深色模式下的「浅色」缩略图会变成深色，选项就失去意义了。
 * 只作示意，`aria-hidden`：可访问名称来自按钮文字与 `aria-pressed`。
 */
function ThemeThumb({ theme }: { theme: ThemePreference }) {
  if (theme === "light") {
    return (
      <span aria-hidden="true" className="flex h-9 w-16 overflow-hidden rounded-md border border-border/70 bg-white">
        <span className="h-full w-1/4 bg-slate-200" />
        <span className="flex flex-1 flex-col justify-center gap-1 px-1.5">
          <span className="h-1 w-full rounded-full bg-slate-300" />
          <span className="h-1 w-2/3 rounded-full bg-blue-500" />
        </span>
      </span>
    );
  }
  if (theme === "dark") {
    return (
      <span aria-hidden="true" className="flex h-9 w-16 overflow-hidden rounded-md border border-border/70 bg-slate-900">
        <span className="h-full w-1/4 bg-slate-800" />
        <span className="flex flex-1 flex-col justify-center gap-1 px-1.5">
          <span className="h-1 w-full rounded-full bg-slate-700" />
          <span className="h-1 w-2/3 rounded-full bg-sky-400" />
        </span>
      </span>
    );
  }
  // 跟随系统：左右各半，示意「由系统外观决定」。
  return (
    <span aria-hidden="true" className="flex h-9 w-16 overflow-hidden rounded-md border border-border/70">
      <span className="flex h-full w-1/2 flex-col justify-center gap-1 bg-white px-1">
        <span className="h-1 w-full rounded-full bg-slate-300" />
      </span>
      <span className="flex h-full w-1/2 flex-col justify-center gap-1 bg-slate-900 px-1">
        <span className="h-1 w-2/3 rounded-full bg-sky-400" />
      </span>
    </span>
  );
}

/**
 * 外观：主题 / 积分条配色 / 关联会话菜单入口。
 *
 * R14 T24（2026-12-06）：五项「请求节奏」偏好已迁到独立节 `settings-request-rhythm`。
 * 它们讲的是「请求发多快、多久发一次、一页看多少」，与主题 / 配色这类「长什么样」
 * 不是一回事；同一设置只保留一个入口，本卡不再渲染它们（也不留重复的深链锚点）。
 *
 * 三行都只写 localStorage（主题走 `lib/theme`，其余走 `persisted-preference`），
 * 因此改完即时生效、没有「保存失败」这条路径。
 *
 * 003 重排：主题从下拉框换成三张缩略图卡片（`aria-pressed`，选即生效），积分配色
 * 旁边加一条三态预览（类名取自 `creditBarTones`，与真实积分条同一份配色表）。
 */
export function AppearanceContent() {
  const [theme, setTheme] = useState<ThemePreference>(getThemePreference);
  const sessionsNavEnabled = useSessionsNavEnabled();
  const [creditPalette, setCreditPalette] = useCreditBarPaletteState();
  const tones = creditBarTones(creditPalette);

  function onThemeChange(value: ThemePreference) {
    setThemePreference(value);
    setTheme(value);
  }

  function onCreditPaletteChange(value: string) {
    // 收窄成字面量联合会话，TS 直接认成 CreditBarPalette，不需要 `as` 断言。
    if (value === "theme" || value === "traffic") setCreditPalette(value);
  }

  return (
    <CardContent className="space-y-0 p-0">
        <SettingsFieldRow
          label="主题"
          description="选择浅色、深色，或跟随系统外观自动切换"
        >
          <div role="group" aria-label="主题" className="flex gap-2">
            {THEME_OPTIONS.map((option) => {
              const selected = theme === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onThemeChange(option.value)}
                  className={cn(
                    "flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 px-1.5 pb-1 pt-1.5 outline-none transition-colors",
                    "focus-visible:ring-2 focus-visible:ring-ring/50",
                    selected
                      ? "border-primary bg-primary-soft text-primary"
                      : "border-transparent text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
                  )}
                >
                  <ThemeThumb theme={option.value} />
                  <span className="text-[11px] leading-4">{option.label}</span>
                </button>
              );
            })}
          </div>
        </SettingsFieldRow>
        <SettingsFieldRow
          label="积分条状态色"
          description="「正常可用」的进度条配色（含还没用过的包）；紧急窗口内到期固定红色、7 天内到期固定橙色，两套配色都相同。"
          htmlFor="appearance-credit-palette"
        >
          <div className="flex items-center gap-2.5">
            {/* 三态预览：类名来自 `creditBarTones`，与积分卡里的真实进度条同一份配色表。 */}
            <span
              aria-hidden="true"
              title="状态色预览：正常可用 / 即将过期 / 已过期"
              className="flex h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-muted"
            >
              <span className={cn("h-full flex-1", tones.normal)} />
              <span className={cn("h-full w-3", tones.expiringSoon)} />
              <span className={cn("h-full w-3", tones.expired)} />
            </span>
            <Select value={creditPalette} onValueChange={onCreditPaletteChange}>
              <SelectTrigger id="appearance-credit-palette" size="sm" className="w-full sm:w-40" aria-label="积分条状态色">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="theme">主题蓝（默认）</SelectItem>
                <SelectItem value="traffic">绿 / 橙 / 红</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </SettingsFieldRow>
        <SettingsFieldRow
          className="border-b-0"
          label="显示关联会话菜单"
          description="关闭后左侧导航不再显示「关联会话」入口，会话数据与关联关系不受影响"
          htmlFor="appearance-sessions-nav"
        >
          <Switch
            id="appearance-sessions-nav"
            checked={sessionsNavEnabled}
            onCheckedChange={(on) => setSessionsNavEnabled(on)}
            aria-label="显示关联会话菜单"
          />
        </SettingsFieldRow>
    </CardContent>
  );
}
