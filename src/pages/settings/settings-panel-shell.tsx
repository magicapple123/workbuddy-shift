/**
 * 设置面板的外壳：**标题（可折叠 + 摘要）＋ 卡片内容**。
 *
 * 页面上的每个设置块都是这个外壳：` SettingsGroup`（各卡片自己包的那层）与页面直接渲染的
 * 「通用」两块都走它，标题层级、折叠行为与锚点因此只有一份实现。
 *
 * 三件约束：
 * 1. `<h2 id={id}>` 是深链与 `aria-labelledby` 的落点，**必须留在标题上**；可折叠时标题里
 *    放一个原生 `<button aria-expanded aria-controls>`——不要用 `div + onClick`（键盘可达性）；
 * 2. 折叠只把内容容器 `hidden`（**不卸载**）：切类、搜索、折叠都不能丢草稿，也不能因为
 *    重挂载再读一次配置 / 再写一次盘；
 * 3. 是否可折叠、摘要是什么，来自 `settings-panels.ts` 的静态表（按面板 id 查），
 *    不在 JSX 里写死文案——同一份文案同时被搜索与测试读到。
 */

import { createContext, useContext, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

import { panelSummaryOf, panelToneOf } from "./settings-panels";

/** 折叠状态的唯一来源：页面持有 `openIds`，外壳只读与转发。 */
export interface SettingsPanelsControl {
  isOpen: (panelId: string) => boolean;
  toggle: (panelId: string) => void;
}

export const SettingsPanelsContext = createContext<SettingsPanelsControl | null>(null);

/** 取面板折叠控制；不在设置页里渲染时返回 `null`（此时一律展开，不渲染折叠按钮）。 */
export function useSettingsPanels(): SettingsPanelsControl | null {
  return useContext(SettingsPanelsContext);
}

export interface SettingsPanelShellProps {
  /** 面板锚点 id（同时是 `<h2 id>` 与深链落点）。 */
  id: string;
  title: string;
  children: ReactNode;
}

export function SettingsPanelShell({ id, title, children }: SettingsPanelShellProps) {
  const control = useSettingsPanels();
  const summary = panelSummaryOf(id);
  const open = summary === undefined || control === null ? true : control.isOpen(id);
  const toggle = summary === undefined || control === null ? null : () => control.toggle(id);
  const tone = panelToneOf(id);
  const contentId = `${id}-content`;

  return (
    <section className="min-w-0 space-y-2.5" aria-labelledby={id}>
      <div className="px-1">
        {/*
          `scroll-mt-24`：这一行就是深链与面板跳转的落点。滚动到「贴顶」会被 sticky 的
          顶栏（标题 + 搜索 + 分类标签）盖住标题，留出顶栏高度的余量。
        */}
        <h2
          id={id}
          className={cn(
            "scroll-mt-24 text-[13px] font-medium leading-5",
            tone === "danger" && "text-destructive",
          )}
        >
          {toggle !== null ? (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={contentId}
              onClick={toggle}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md text-left outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <span className="min-w-0 shrink-0">{title}</span>
              <span className="ml-auto min-w-0 truncate text-xs font-normal leading-4 text-muted-foreground">
                {summary ?? ""}
              </span>
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
                  open && "rotate-180",
                )}
              />
            </button>
          ) : (
            title
          )}
        </h2>
      </div>
      <div id={contentId} hidden={!open}>
        <Card className="min-w-0 gap-0 overflow-hidden rounded-xl py-0 shadow-none">{children}</Card>
      </div>
    </section>
  );
}
