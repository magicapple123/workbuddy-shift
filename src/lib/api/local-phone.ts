import { call, isDemoMode, isDesktop } from "./core";

/**
 * 本机手机号补全视图（桌面专属）。
 *
 * `fullPhone` 只在桌面宿主的 Tauri command 响应里出现；WebUI（远程浏览器）没有这两个命令的
 * HTTP 路由，调用方通过 [`isLocalPhoneAvailable`] 守卫，拿不到时一律保留脱敏。
 */
export interface LocalPhoneProfile {
  accountId: string;
  /** 默认展示的遮盖号码（官方遮盖串，或由完整官方号码遮盖而来）；无号码为 null。 */
  maskedPhone: string | null;
  /** 可用的完整号码（官方完整号优先，其次有效的手动补全）；不可用为 null。 */
  fullPhone: string | null;
  /** 官方号码是否为可补全的「3+4+4 遮盖」国内手机号。 */
  canComplete: boolean;
  /** 是否已存在有效的手动补全。 */
  hasCompletion: boolean;
  /** 用户是否已明确允许在账号卡片显示完整手机号（且当前确有完整号码）。 */
  showFullOnCard: boolean;
}

export interface LocalPhonePatch {
  /** 4 位数字；`""` 或 `null` 清除补全。 */
  digits?: string | null;
  showFullOnCard?: boolean;
}

/** 本机补全只在真实桌面宿主可用：演示模式与 WebUI 一律不可用（保留脱敏）。 */
export function isLocalPhoneAvailable(): boolean {
  return !isDemoMode() && isDesktop();
}

/** 读取全部账号的本机号码视图；WebUI / 演示 / 旧宿主降级为空表（不抛错）。 */
export async function getLocalPhoneProfiles(): Promise<Record<string, LocalPhoneProfile>> {
  if (!isLocalPhoneAvailable()) return {};
  try {
    const res = await call<{ profiles?: Record<string, LocalPhoneProfile> }>("get_local_phone_profiles");
    return res?.profiles ?? {};
  } catch {
    return {};
  }
}

/** 保存某账号的本机号码偏好（仅桌面）。错误文案由后端给出（不含号码数字）。 */
export async function updateLocalPhoneProfile(
  accountId: string,
  patch: LocalPhonePatch,
): Promise<LocalPhoneProfile> {
  if (!isLocalPhoneAvailable()) {
    throw new Error("本机号码补全仅在桌面版本机可用，当前保持脱敏显示");
  }
  const res = await call<{ ok: boolean; profile: LocalPhoneProfile }>("update_local_phone_profile", {
    accountId,
    patch,
  });
  return res.profile;
}
