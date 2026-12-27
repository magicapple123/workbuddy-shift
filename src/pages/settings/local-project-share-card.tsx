import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import * as api from "@/lib/api";
import type { LocalProjectShareCandidate, LocalProjectShareStatus } from "@/lib/types";

import { SettingsFieldRow, SettingsGroup } from "./rows";

/**
 * Explicit opt-in for local projects, separate from cloud "项目同步". The
 * server validates the selection again and derives the owners, not the frontend.
 * Settings only; a switch is what triggers copying and reconciliation.
 */
export function LocalProjectShareCard() {
  const [status, setStatus] = useState<LocalProjectShareStatus | null>(null);
  const [candidates, setCandidates] = useState<LocalProjectShareCandidate[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [initial, found] = await Promise.all([
          api.getLocalProjectShare(),
          api.listLocalProjectShareCandidates(),
        ]);
        if (!active) return;
        setStatus(initial);
        setSelected(new Set(initial.projects));
        setCandidates(found.projects);
      } catch (e) {
        if (active) setError(api.asError(e));
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function save(enabled: boolean, projects: string[]) {
    setBusy(true);
    setError("");
    try {
      const saved = await api.saveLocalProjectShare(enabled, projects);
      setStatus(saved);
      setSelected(new Set(saved.projects));
      toast.success(saved.enabled ? "已启用切号时本地项目自动共享" : "已关闭本地项目自动共享");
    } catch (e) {
      const message = api.asError(e);
      setError(message);
      toast.error("保存本地项目共享设置失败", { description: message });
    } finally {
      setBusy(false);
    }
  }

  function toggle(path: string) {
    const next = new Set(selected);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setSelected(next);
  }

  const supported = status?.supported === true;
  const editable = supported && status !== null;
  const changed =
    status !== null &&
    (status.enabled !== selected.size > 0 ||
      selected.size !== status.projects.length ||
      [...selected].some((path) => !status.projects.includes(path)));
  const report = status?.lastResult;
  return (
    <SettingsGroup id="settings-local-project-share" title="本地项目自动共享">
      <SettingsFieldRow
        label="切号时自动共享本地项目"
        description={
          <span className="space-y-1">
            <span className="block">
              仅适用于 WorkBuddy 国际版。先选本地项目并保存；之后每次切号，会在关闭 WorkBuddy 后把它按账号复制成各自的项目和会话副本，新内容只向落后的副本追平。
            </span>
            <span className="block">
              不是实时同步，也不是云端原生项目、项目指令、在线计划表或网盘资产迁移。多个账号各自修改同一会话时保留双方版本，请在「关联会话」手动处理。关闭开关或删除 Shift 都不会删除已在 WorkBuddy 中的项目和副本。
            </span>
            {error ? <span role="alert" className="block text-danger">{error}</span> : null}
          </span>
        }
      >
        <Button
          variant="outline"
          disabled={!editable || busy || (status?.enabled === true && selected.size === 0)}
          onClick={() => void save(!(status?.enabled === true), [...selected])}
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
          {status?.enabled ? "关闭自动共享" : "启用自动共享"}
        </Button>
      </SettingsFieldRow>
      <SettingsFieldRow
        label="要共享的本地项目"
        description={
          !editable ? (
            status ? <span>当前没有可配置的项目共享设置。</span> : <span>正在读取本地项目…</span>
          ) : candidates.length === 0 ? (
            <span>没有找到已保存国际版账号的本地项目。请先在 WorkBuddy 中创建本地项目并保存账号到这里。</span>
          ) : (
            <span className="space-y-1.5">
              <span className="block">只读列出本机已有项目，勾选不会立即写入 WorkBuddy。启用或修改选择后，在下次切号时生效。</span>
              {candidates.map((candidate) => (
                <label key={candidate.root} className="flex cursor-pointer items-start gap-2 text-foreground">
                  <Checkbox
                    aria-label={`选择本地项目 ${candidate.name}`}
                    checked={selected.has(candidate.root)}
                    disabled={busy}
                    onCheckedChange={() => {
                      // Each candidate identifies a concrete card scanned from the store.
                      // Canonical roots in status must match Rust's normalized identity.
                      toggle(candidate.root);
                    }}
                  />
                  <span>
                    <span className="font-medium">{candidate.name}</span>
                    <span className="block break-all">{candidate.root}</span>
                    <span className="block">
                      已保存账号：{candidate.accounts.map((account) => account.accountName).join("、")}
                    </span>
                  </span>
                </label>
              ))}
            </span>
          )
        }
      >
        <Button
          variant="outline"
          disabled={!editable || busy || !changed || selected.size === 0}
          onClick={() => void save(true, [...selected])}
        >
          保存所选项目
        </Button>
      </SettingsFieldRow>
      {status?.enabled && report ? (
        <SettingsFieldRow label="最近一次切号共享结果">
          <span className="text-right text-xs">
            {report.error
              ? `未切换账号：${report.error}`
              : `新增副本 ${report.copied ?? 0} · 追加同步 ${report.synced ?? 0} · 保留冲突 ${report.conflicts ?? 0}`}
          </span>
        </SettingsFieldRow>
      ) : null}
    </SettingsGroup>
  );
}
