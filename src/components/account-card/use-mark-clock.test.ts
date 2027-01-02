import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { watchMarkExpiry } from "./use-mark-clock";

/**
 * 008｜标记到期定时器。
 *
 * 卡片与菜单要在**到期那一刻**换文案（不是等用户刷新），但后台标签页里的定时器会被
 * 浏览器推迟，所以除了定时器还有 `visibilitychange` / `focus` 两条重算路径。本仓库的
 * 测试环境是 node（无 DOM），因此这里钉住的是定时器侧的三件事：
 * 1. 永久标记（`expiresAt === null`）不建任何定时器；
 * 2. 定时器精确排到到期时刻、只醒一次；
 * 3. 清理后不留定时器（卸载 / 标记被移除时不能漏一个对已卸载组件的回调）。
 */
describe("008 标记到期时钟", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 20, 22, 50, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("永久标记（expiresAt = null）与缺失值不建任何定时器", () => {
    const onExpire = vi.fn();
    const disposeNull = watchMarkExpiry(null, onExpire);
    const disposeUndefined = watchMarkExpiry(undefined, onExpire);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(24 * 3_600_000);
    expect(onExpire).not.toHaveBeenCalled();
    disposeNull();
    disposeUndefined();
  });

  it("定时器排到到期那一刻，只醒一次", () => {
    const onExpire = vi.fn();
    const expiresAt = Date.now() + 5_000;
    const dispose = watchMarkExpiry(expiresAt, onExpire);
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(4_999);
    expect(onExpire).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onExpire).toHaveBeenCalledTimes(1);
    // 到期后不再续排（标记过期后不会自己变回有效）。
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(60_000);
    expect(onExpire).toHaveBeenCalledTimes(1);
    dispose();
  });

  it("清理后不留定时器，且清理可以重复调用", () => {
    const onExpire = vi.fn();
    const dispose = watchMarkExpiry(Date.now() + 10_000, onExpire);
    expect(vi.getTimerCount()).toBe(1);

    dispose();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(onExpire).not.toHaveBeenCalled();

    // StrictMode 与「标记被移除」都会重复清理：第二次不能抛错。
    expect(() => dispose()).not.toThrow();
  });

  it("记录打开时就已经过期：立刻安排一次重算（不排负延时），不会永远不触发", () => {
    const onExpire = vi.fn();
    const dispose = watchMarkExpiry(Date.now() - 30_000, onExpire);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(0);
    expect(onExpire).toHaveBeenCalledTimes(1);
    dispose();
  });
});
