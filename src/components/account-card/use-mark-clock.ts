/**
 * 标记到期时钟：把「重新判断有效期」排到**标记到期的那一刻**，并在窗口恢复可见 /
 * 重新获得焦点时立刻重算一次。
 *
 * 为什么不用每秒轮询：到期是一个明确的时刻（`expiresAt`），只需要在那一点上醒一次；
 * 但后台标签页的定时器会被浏览器推迟（Chrome 的后台定时器最长可被挂起一分钟以上，
 * 最小化 / 切换标签回来时「已经过期的标记还挂在卡上」就是这么来的），所以另外订阅
 * `visibilitychange` 与 `focus`：回到前台立刻重算，不等下一个定时器。
 *
 * 生命周期：一个标记一个定时器 + 两个监听，标记被移除 / 到期 / 组件卸载时全部清理
 * （`watchMarkExpiry` 返回清理函数，`useMarkClock` 把它交给 `useEffect`）。
 * 没有到期时间（`expiresAt === null`，手动解除的永久标记）时不建任何定时器与监听。
 */

import { useEffect, useState } from "react";

/** 手动解除的永久标记 / 没有标记：不需要任何到期判断。 */
function isTimed(expiresAt: number | null | undefined): expiresAt is number {
  return typeof expiresAt === "number" && Number.isFinite(expiresAt);
}

/**
 * 注册「到期 / 恢复可见」时的重算回调，返回清理函数。
 *
 * 清理函数是幂等的：重复调用不会抛错，也不会漏掉监听（StrictMode 的挂载 → 卸载 →
 * 再挂载会连续调用两次清理）。
 *
 * @param expiresAt 标记到期时刻（毫秒）；`null` = 永久标记，不注册任何东西。
 * @param onExpire 到点 / 恢复可见 / 重新获得焦点时调用（调用方负责重算）。
 */
export function watchMarkExpiry(
  expiresAt: number | null | undefined,
  onExpire: () => void,
): () => void {
  if (!isTimed(expiresAt)) return () => {};
  const deadline = expiresAt;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** 到点重算：定时器只醒一次，之后不再续排（标记过期后不会再变回有效）。 */
  timer = setTimeout(() => {
    timer = undefined;
    onExpire();
  }, Math.max(0, deadline - Date.now()));

  // 后台标签页的定时器可能被推迟：恢复可见 / 重新获得焦点时立刻重算一次。
  const onForeground = (): void => onExpire();
  const hasDocument = typeof document !== "undefined";
  const hasWindow = typeof window !== "undefined";
  if (hasDocument) document.addEventListener("visibilitychange", onForeground);
  if (hasWindow) window.addEventListener("focus", onForeground);

  return () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (hasDocument) document.removeEventListener("visibilitychange", onForeground);
    if (hasWindow) window.removeEventListener("focus", onForeground);
  };
}

/**
 * 订阅某个标记的到期时刻，返回「此刻」的时间戳（毫秒）。
 *
 * 只在 `expiresAt` 变化时重排定时器：标记被改成新的时长 → 旧定时器清掉、按新时刻重排；
 * 标记被移除（`expiresAt` 变 null）→ 定时器与监听一起清掉。
 */
export function useMarkClock(expiresAt: number | null | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => watchMarkExpiry(expiresAt, () => setNow(Date.now())), [expiresAt]);
  return now;
}
