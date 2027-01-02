/**
 * 账号页的「续期所有权」控制器：快照加载、轮询、手动刷新与安全交接。
 *
 * 只读 + 低频（页面可见时每 60 秒重读一次，恢复可见时立即重读）：账号所有权由后台刷新 &
 * 官方客户端行为共同推进，账号页需要跟上，但不订阅任何写事件。
 *
 * 读取调度的三条硬规则在 `../renewal-reader.ts`（纯逻辑、有单测）：请求序号说话、
 * 手动刷新不被轮询挡住、**只有手动刷新才产生提示**。本 hook 只负责把它们接到 React 状态：
 * - `manualRefreshing` / `manualFeedback` / `lastCheckedAt` 三个新字段服务于顶部的紧凑状态入口；
 * - `refresh()` 仍是**静默**的程序化重读（交接 / 登录后调用），不会弹出「已刷新」；
 * - 演示模式不发任何请求，也不假装刷新成功。
 *
 * 安全交接失败时把后端的中文恢复步骤**原样**展示（交给 toast description），前端不加工、
 * 不根据 owner 猜 OAuth 步骤。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { useVisibleInterval } from "@/hooks/use-visible-interval";
import * as api from "@/lib/api";
import { asError } from "@/lib/api/core";
import { claimRenewalHandoff, getRenewalOwnership } from "@/lib/api/renewal";
import type {
  RenewalOwnershipMap,
  RenewalOwnershipSnapshot,
  RenewalRole,
} from "@/lib/types";

import {
  RENEWAL_REFRESH_FEEDBACK_MS,
  type RenewalRefreshFeedback,
} from "../renewal-cluster";
import { handoffOutcome, ownershipMap } from "../renewal-ownership";
import { createRenewalReader } from "../renewal-reader";

export interface RenewalOwnershipController {
  snapshot: RenewalOwnershipSnapshot | null;
  map: RenewalOwnershipMap;
  role: RenewalRole | null;
  /** 首次加载中（已有快照后的轮询不置 true，避免状态条闪烁）。 */
  loading: boolean;
  /** 读取失败原因；失败时 `snapshot` 可能仍是上一份成功快照。 */
  error: string | null;
  /** 正在执行安全交接的账号 id。 */
  claimingId: string | null;
  /** 最近一次安全交接失败的原因（后端中文恢复步骤）；成功或重新发起时清空。 */
  claimError: string | null;
  /** 程序化重读快照（交接 / 登录后）：**静默**，不置「刷新中」也不产生提示。 */
  refresh: () => void;
  /** 发起安全交接（点击即调用；内部防重入）。 */
  claim: (accountId: string) => void;
  /** 手动刷新（状态入口的刷新 / 重试按钮）：置「刷新中…」、给真实反馈、防重复。 */
  manualRefresh: () => void;
  /** 手动刷新进行中（按钮旋转 + 禁用）。 */
  manualRefreshing: boolean;
  /** 最近一次**成功**读到快照的本地时刻；从未成功读过为 `null`（不编造）。 */
  lastCheckedAt: number | null;
  /** 手动刷新的结果提示（约 3.5 秒后消退）；后台轮询永远不会产生它。 */
  manualFeedback: RenewalRefreshFeedback | null;
}

export function useRenewalOwnership(intervalMs = 60_000): RenewalOwnershipController {
  const [snapshot, setSnapshot] = useState<RenewalOwnershipSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [manualFeedback, setManualFeedback] = useState<RenewalRefreshFeedback | null>(null);

  // 交接的防重入必须用 ref：`claimingId` 是异步状态，同一 tick 的两次点击都会读到 null。
  const claimingRef = useRef(false);
  // 读取调度器要在「应用新快照之前」拿到上一次成功的快照与当时的错误态，所以各存一份 ref。
  const snapshotRef = useRef<RenewalOwnershipSnapshot | null>(null);
  const errorRef = useRef<string | null>(null);
  /** 手动刷新提示的自动消退定时器。 */
  const feedbackTimer = useRef<number | undefined>(undefined);

  const clearFeedbackTimer = useCallback(() => {
    if (feedbackTimer.current === undefined) return;
    window.clearTimeout(feedbackTimer.current);
    feedbackTimer.current = undefined;
  }, []);

  const reader = useMemo(
    () =>
      createRenewalReader({
        read: getRenewalOwnership,
        apply: (next, at) => {
          snapshotRef.current = next;
          errorRef.current = null;
          setSnapshot(next);
          setError(null);
          setLastCheckedAt(at);
        },
        fail: (message) => {
          errorRef.current = message;
          setError(message);
        },
        notify: (feedback) => {
          setManualFeedback(feedback);
          clearFeedbackTimer();
          feedbackTimer.current = window.setTimeout(() => {
            feedbackTimer.current = undefined;
            setManualFeedback(null);
          }, RENEWAL_REFRESH_FEEDBACK_MS);
        },
        describeError: asError,
        baseline: () => ({ snapshot: snapshotRef.current, hadError: errorRef.current !== null }),
        onManualChange: setManualRefreshing,
      }),
    [clearFeedbackTimer],
  );

  /** 程序化重读（交接 / 登录后）：静默，不含任何「已刷新」提示。 */
  const refresh = useCallback(() => {
    if (api.isDemoMode()) return;
    void reader.reload();
  }, [reader]);

  /** 后台轮询：静默；演示模式不请求（但结束首次加载态）。 */
  const poll = useCallback(() => {
    if (api.isDemoMode()) {
      setLoading(false);
      return;
    }
    void reader.background().finally(() => setLoading(false));
  }, [reader]);

  // 页面可见时按 60 秒重读；挂载 / 恢复可见会立即执行一次（useVisibleInterval 的语义）。
  useVisibleInterval(poll, intervalMs);

  const manualRefresh = useCallback(() => {
    // 演示模式没有后端：不发请求，也不假装「已刷新」。
    if (api.isDemoMode()) return;
    // 新一轮刷新先清掉上一条提示，别让上一次的「已刷新」贴在正在旋转的按钮旁边。
    clearFeedbackTimer();
    setManualFeedback(null);
    void reader.manual();
  }, [clearFeedbackTimer, reader]);

  // 卸载时清掉提示定时器（否则会去 setState 一个已经卸载的组件）。
  useEffect(() => clearFeedbackTimer, [clearFeedbackTimer]);

  const claim = useCallback(
    (accountId: string): void => {
      if (claimingRef.current) return;
      claimingRef.current = true;
      setClaimingId(accountId);
      setClaimError(null);
      void (async () => {
        let failure: string | null = null;
        try {
          await claimRenewalHandoff(accountId);
        } catch (caught) {
          failure = asError(caught);
        }
        // 以后端状态为准：RPC 抛错也可能已经写入了所有权（写盘成功后返回途中失败），
        // 只有「读回来的状态仍是官方客户端持有」才算没交接成功。这样不会再出现
        // 「卡片已经变成本机负责续期、右下角却弹安全交接未完成」（实机 2026-12-10）。
        // 这里的重读是**静默**的：交接有自己的 toast，不该混进「已刷新」提示。
        const read = await reader.reload();
        if (read.error !== null && failure === null) failure = read.error;
        const entry = read.snapshot?.accounts.find((item) => item.accountId === accountId);
        const outcome = handoffOutcome(entry, failure);
        if (outcome.kind === "success") {
          setClaimError(null);
          toast.success("已完成安全交接", {
            description:
              "该账号的凭据所有权已交给本机（只 adopt 新一代凭据，不发网络请求）；卡片状态已刷新。",
          });
        } else if (outcome.kind === "failure") {
          setClaimError(outcome.message);
          toast.error("安全交接未完成", { description: outcome.message });
        } else {
          setClaimError("安全交接已提交，但状态尚未更新；请稍后刷新账号页。");
          toast.message("安全交接已提交", {
            description: "所有权状态尚未更新，请稍后刷新账号页。",
          });
        }
        setClaimingId(null);
        claimingRef.current = false;
      })();
    },
    [reader],
  );

  const map = useMemo(() => ownershipMap(snapshot) as RenewalOwnershipMap, [snapshot]);

  return {
    snapshot,
    map,
    role: snapshot?.role ?? null,
    loading,
    error,
    claimingId,
    claimError,
    refresh,
    claim,
    manualRefresh,
    manualRefreshing,
    lastCheckedAt,
    manualFeedback,
  };
}
