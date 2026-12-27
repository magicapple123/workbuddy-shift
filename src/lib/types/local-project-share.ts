/** Opt-in reconciliation between saved international WorkBuddy accounts. */
export interface LocalProjectShareAccount {
  uid: string;
  accountName: string;
}

export interface LocalProjectShareCandidate {
  name: string;
  root: string;
  accounts: LocalProjectShareAccount[];
}

export interface LocalProjectShareStatus {
  supported: boolean;
  enabled: boolean;
  projects: string[];
  lastResult?: LocalProjectShareResult | null;
}

export interface LocalProjectShareResult {
  enabled?: boolean;
  copied?: number;
  synced?: number;
  conflicts?: number;
  warnings?: string[];
  error?: string;
  startedAt?: number;
  finishedAt?: number | null;
}
