/**
 * 本机手机号补全/展示偏好的前端缓存（桌面专属）。
 *
 * 数据只来自桌面宿主 Tauri command（`get_local_phone_profiles` /
 * `update_local_phone_profile`）；WebUI 与演示模式下 [`refreshLocalPhoneProfiles`] 直接回落为空表，
 * 卡片与弹窗因此保留脱敏，不把远程浏览器当成本机。
 */
import { useEffect, useRef, useSyncExternalStore } from "react";

import * as api from "@/lib/api";
import type { LocalPhonePatch, LocalPhoneProfile } from "@/lib/api/local-phone";

type Snapshot = Record<string, LocalPhoneProfile>;

const EMPTY: Snapshot = {};
let snapshot: Snapshot = EMPTY;
const listeners = new Set<() => void>();
let loadPromise: Promise<void> | null = null;
let loaded = false;

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): Snapshot {
  return snapshot;
}

/** 重新读取本机号码视图；并发调用合并为一次请求，WebUI/演示直接落到空表。 */
export async function refreshLocalPhoneProfiles(): Promise<void> {
  if (!api.isLocalPhoneAvailable()) {
    loaded = true;
    if (snapshot !== EMPTY) {
      snapshot = EMPTY;
      emit();
    }
    return;
  }
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      snapshot = await api.getLocalPhoneProfiles();
    } finally {
      loaded = true;
      loadPromise = null;
      emit();
    }
  })();
  return loadPromise;
}

/** 保存某账号的本机号码偏好并把最新视图写回缓存。 */
export async function saveLocalPhoneProfile(
  accountId: string,
  patch: LocalPhonePatch,
): Promise<LocalPhoneProfile> {
  const profile = await api.updateLocalPhoneProfile(accountId, patch);
  snapshot = { ...snapshot, [accountId]: profile };
  emit();
  return profile;
}

/** 订阅单个账号的本机号码视图；首次使用或遇到缓存里还没有的账号（新增/导入/重登换 id）时重读全量表。 */
export function useLocalPhoneProfile(accountId: string | undefined): LocalPhoneProfile | undefined {
  const profiles = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const requestedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!loaded) {
      requestedFor.current = accountId ?? null;
      void refreshLocalPhoneProfiles();
      return;
    }
    // 已知账号直接命中缓存；缓存里没有的账号（新导入/重登换 id）只触发一次重读，避免无效循环。
    if (accountId && !(accountId in profiles) && requestedFor.current !== accountId) {
      requestedFor.current = accountId;
      void refreshLocalPhoneProfiles();
    }
  }, [accountId, profiles]);
  return accountId ? profiles[accountId] : undefined;
}

/** 测试/切换账号后重置缓存（不导出到 UI 使用）。 */
export function resetLocalPhoneStoreForTests(): void {
  snapshot = EMPTY;
  loaded = false;
  loadPromise = null;
  listeners.clear();
}
