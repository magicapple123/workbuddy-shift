import type { ReactNode, RefObject } from "react";

import { Tabs, TabsList } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

/** 三个页签的取值：顺序与原型（关联会话 / 复制会话 / 项目复制同步）一致。 */
export type SwitchDialogTab = "links" | "copy" | "project";

/**
 * 弹窗尺寸：固定宽度（约 640px）+ 固定高度，**切页不改变弹窗大小**。
 *
 * 为什么固定高度而不是跟着内容长：三个页签的内容量差得很远（空项目态只有两行、长会话树
 * 几百行），按内容撑开时每切一次页弹窗就跳一次高度；固定高度后页签内容只在自己的滚动区里
 * 变化。高度让出 1.5rem 给外边距，矮窗口下弹窗仍然完整可见。
 */
export const SWITCH_DIALOG_CONTENT_CLASS =
  "flex h-[min(810px,calc(100vh-1.5rem))] w-full max-w-[calc(100vw-1.5rem)] min-w-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[640px]";

/**
 * 唯一的纵向滚动区（整个弹窗里只有这一条滚动条）。
 *
 * `min-h-0 flex-1` 是矮窗口 / 权限告警很长 / 定时任务很多时的关键：被压缩的是它，不是页脚；
 * 内容再多也只是本区滚到底，页脚与标签栏始终可见。`space-y-3` 给「常驻提示 + 页签面板」
 * 之间留白（不用 flex，避免长提示与面板互相挤压高度）。
 */
export const SWITCH_DIALOG_SCROLL_CLASS =
  "min-h-0 min-w-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto overscroll-contain px-6 py-4";

/** 标签栏：下划线指示 + 固定高度，不随页签内容变化。 */
export const SWITCH_DIALOG_TABLIST_CLASS =
  "h-auto w-full shrink-0 justify-start gap-5 rounded-none border-b border-border bg-transparent p-0";

/** 页签面板的公共外观：非当前页不占位（`forceMount` 只保证不卸载状态）。 */
export const SWITCH_DIALOG_PANEL_CLASS =
  "min-h-0 outline-none data-[state=inactive]:hidden data-[state=active]:animate-in data-[state=active]:fade-in-0 data-[state=active]:duration-150";

interface SwitchDialogFrameProps {
  /** 当前页签（受控）。 */
  tab: SwitchDialogTab;
  /** 页签切换：调用方在此保存旧页的滚动位置再切页。 */
  onTabChange: (tab: SwitchDialogTab) => void;
  /** 固定头部：标题、副标题与短摘要提示（不参与滚动）。 */
  header: ReactNode;
  /** 页签触发器（`TabsTrigger`，语义由 Radix 提供：`role="tab"` / 方向键切换）。 */
  tabList: ReactNode;
  /** 滚到顶部的常驻内容 + 三个页签面板。 */
  children: ReactNode;
  /** 固定页脚：摘要 + 操作按钮。 */
  footer: ReactNode;
  /** 覆盖层（忙碌遮罩），渲染在最上层且不参与布局。 */
  overlay?: ReactNode;
  /** 滚动容器 ref：调用方用它记忆每个页签各自的滚动位置。 */
  scrollRef?: RefObject<HTMLDivElement | null>;
  className?: string;
}

/**
 * 切号弹窗的骨架：固定头部 → 标签栏 → 唯一滚动区 → 固定页脚。
 *
 * 布局只做展示与滚动分区，不持有任何业务状态：页签值、滚动位置与内容都由调用方给。
 * 单独成件是为了让「固定区 / 单一滚动区」这层结构可以在无 DOM 的测试里直接断言
 * （Radix `DialogContent` 走 Portal，`renderToStaticMarkup` 下渲染为空串）。
 */
export function SwitchDialogFrame({
  tab,
  onTabChange,
  header,
  tabList,
  children,
  footer,
  overlay,
  scrollRef,
  className,
}: SwitchDialogFrameProps) {
  return (
    <div
      data-slot="switch-dialog"
      className={cn("relative flex min-h-0 min-w-0 flex-1 flex-col", className)}
    >
      {overlay}
      <div data-slot="switch-dialog-header" className="shrink-0 space-y-3 px-6 pt-5">
        {header}
      </div>
      <Tabs
        value={tab}
        onValueChange={(value) => onTabChange(value as SwitchDialogTab)}
        className="flex min-h-0 min-w-0 flex-1 flex-col gap-0"
      >
        <div data-slot="switch-dialog-tabbar" className="shrink-0 px-6">
          <TabsList className={SWITCH_DIALOG_TABLIST_CLASS}>{tabList}</TabsList>
        </div>
        <div
          ref={scrollRef}
          data-slot="switch-dialog-scroll"
          tabIndex={0}
          className={SWITCH_DIALOG_SCROLL_CLASS}
        >
          {children}
        </div>
      </Tabs>
      {footer}
    </div>
  );
}
