import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountMeta, Session, SwitchResult } from "@/lib/types";

import { notifySwitchResult } from "./result-notice";

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: toastMock }));

const account = { id: "acc-target", uid: "uid-target", nickname: "目标账号" } as AccountMeta;

function notify(targetSession?: SwitchResult["targetSession"]): void {
  const result: SwitchResult = {
    ok: true,
    account: "acc-target",
    backup: null,
    ...(targetSession === undefined ? {} : { targetSession }),
  };
  notifySwitchResult({
    result,
    account,
    sessions: [] as Session[],
    syncGroups: [],
    requestedCopy: false,
    requestedSync: false,
  });
}

describe("notifySwitchResult：切号前会话预检（warn 模式）", () => {
  beforeEach(() => {
    for (const fn of Object.values(toastMock)) fn.mockReset();
  });

  it("targetSession=revoked → 成功提示之外追加 warning，说明可能需要重新登录", () => {
    notify({ state: "revoked", reason: "session_revoked" });
    expect(toastMock.success).toHaveBeenCalledTimes(1);
    const warning = toastMock.warning.mock.calls.find(
      (call) => call[0] === "目标账号的登录会话已被服务端移除",
    );
    expect(warning).toBeTruthy();
    const description = (warning?.[1] as { description?: string } | undefined)?.description ?? "";
    expect(description).toContain("可能需要重新登录");
    expect(description).toContain("重新登录");
  });

  it("无 targetSession 字段（正常切号 / 旧后端）→ 不追加任何提示，成功文案不变", () => {
    notify(undefined);
    expect(toastMock.success).toHaveBeenCalledTimes(1);
    expect(toastMock.warning).not.toHaveBeenCalled();
    expect(toastMock.error).not.toHaveBeenCalled();
    expect(toastMock.info).not.toHaveBeenCalled();
    const description =
      (toastMock.success.mock.calls[0]?.[1] as { description?: string } | undefined)?.description ?? "";
    expect(description).not.toContain("会话");
  });
});
