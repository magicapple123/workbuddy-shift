import type { KeyboardEvent } from "react";

import { cn } from "@/lib/utils";

import { nextTabIndex } from "./settings-keys";
import type { SettingsCategoryView } from "./settings-panels";
import type { SettingsGroupId } from "./sections";

/** 标签与它控制的分类面板的 DOM id（页面渲染的分类面板用同一个前缀）。 */
export function settingsTabId(id: SettingsGroupId): string {
  return `settings-tab-${id}`;
}

export function settingsCategoryPanelId(id: SettingsGroupId): string {
  return `settings-category-${id}`;
}

interface Props {
  /** 当前环境下有内容的分类（空分类不显示标签：环境过滤后「通用」在网页版可能整类为空）。 */
  categories: readonly SettingsCategoryView[];
  /** 当前分类；搜索时传 `null`（标签仍在，但不高亮任何一项）。 */
  activeId: SettingsGroupId | null;
  onSelect: (id: SettingsGroupId) => void;
}

/**
 * 五分类标签栏（`role="tablist"`）。
 *
 * 三件约束：
 * 1. **窄屏也不丢分类**：容器横向可滚（`overflow-x-auto`）＋标签 `shrink-0`，
 *    640px 以下不会把某个分类挤没（原型里标签在窄屏换行，这里换成横向滚动，
 *    行为等价且不占两行高度）；
 * 2. **原生 button + WAI-ARIA tablist**：←/→/Home/End 循环换标签，`aria-controls`
 *    指向对应面板，`tabIndex` 只让当前项进 Tab 顺序（`0`），避免键盘要按五次；
 * 3. **标签永远可点**：搜索时点标签 = 清空搜索 + 切到该类（回调里做），
 *    不会因为「正在搜索」而出现点不动的死标签。
 */
export function SettingsCategoryTabs({ categories, activeId, onSelect }: Props) {
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = nextTabIndex(index, categories.length, event.key);
    if (next === null) return;
    event.preventDefault();
    const target = categories[next];
    onSelect(target.category.id);
    // 焦点跟随选中项（roving tabindex），否则键盘用户按完方向键焦点还在旧标签上。
    document.getElementById(settingsTabId(target.category.id))?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label="设置分类"
      className="-mb-px flex min-w-0 gap-1 overflow-x-auto overflow-y-hidden"
    >
      {categories.map((entry, index) => {
        const id = entry.category.id;
        const selected = id === activeId;
        // 搜索时没有选中项：只让第一项进 Tab 顺序，标签栏仍然可键盘到达。
        const tabStop = activeId === null ? index === 0 : selected;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            id={settingsTabId(id)}
            aria-selected={selected}
            aria-controls={settingsCategoryPanelId(id)}
            tabIndex={tabStop ? 0 : -1}
            onClick={() => onSelect(id)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              "shrink-0 cursor-pointer whitespace-nowrap border-b-2 px-3 py-2.5 text-[15px] leading-5 outline-none transition-colors",
              "focus-visible:ring-2 focus-visible:ring-ring/50",
              selected
                ? "border-primary font-semibold text-primary"
                : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
            )}
          >
            {entry.category.title}
          </button>
        );
      })}
    </div>
  );
}
