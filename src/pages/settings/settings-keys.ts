/**
 * 设置页的键盘口径（纯函数，便于在 node 环境单测）。
 *
 * 交互按已确认原型：
 * - `Ctrl+K` / `⌘K`：聚焦搜索框并全选（不论焦点在哪都抢过来）；
 * - `Esc`：搜索框有内容时清空（没有内容时不动，交给上层弹层处理）；
 * - `Enter`：焦点在搜索框且**有命中**时，打开第一条结果；
 * - 分类标签（`role="tablist"`）支持 ←/→/Home/End 换标签。
 *
 * 这里只做「按什么键该做什么」的判定，DOM 动作留给页面组件——把判定抽出来是因为
 * 本仓库的 `src/` 测试跑在 node 环境、没有 DOM 事件可派发，判定必须能被直接断言。
 */

export type SearchKeyAction = "focus" | "clear" | "submit" | "none";

export interface SearchKeyInput {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  /** 搜索框里是否有待清空的内容。 */
  hasQuery: boolean;
  /** 焦点是否就在搜索框里（`Enter` 只在框内生效，避免抢其它按钮的回车）。 */
  inSearchInput: boolean;
  /** 当前是否有命中项可打开。 */
  hasHits: boolean;
}

/** 一次按键在设置页上的语义。 */
export function resolveSearchKey(input: SearchKeyInput): SearchKeyAction {
  const key = input.key;
  if ((input.ctrlKey || input.metaKey) && !input.altKey && key.toLowerCase() === "k") {
    return "focus";
  }
  if (key === "Escape") return input.hasQuery ? "clear" : "none";
  if (key === "Enter") return input.inSearchInput && input.hasQuery && input.hasHits ? "submit" : "none";
  return "none";
}

/**
 * 标签栏的方向键：返回下一个要选中的标签下标；不认识的键返回 `null`（不拦截）。
 *
 * 首尾循环（在最后一个标签按 → 回到第一个），与 WAI-ARIA tablist 的推荐一致。
 */
export function nextTabIndex(current: number, total: number, key: string): number | null {
  if (total <= 0) return null;
  switch (key) {
    case "ArrowRight":
      return (current + 1) % total;
    case "ArrowLeft":
      return (current - 1 + total) % total;
    case "Home":
      return 0;
    case "End":
      return total - 1;
    default:
      return null;
  }
}
