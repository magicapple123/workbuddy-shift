import { call } from "./core";
import type { LocalProjectShareCandidate, LocalProjectShareStatus } from "../types";

/** Local project sharing is only available with real saved accounts (not demo). */
export function getLocalProjectShare(): Promise<LocalProjectShareStatus> {
  return call("get_local_project_share");
}

export function listLocalProjectShareCandidates(): Promise<{ projects: LocalProjectShareCandidate[] }> {
  return call("list_local_project_share_candidates");
}

/** Save the explicit project selection. This does not switch accounts or copy immediately. */
export function saveLocalProjectShare(enabled: boolean, projects: string[]): Promise<LocalProjectShareStatus> {
  return call("save_local_project_share", { enabled, projects });
}
