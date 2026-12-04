export type HistoryErrorCode =
  | "duplicate_version"
  | "missing_parent"
  | "cycle"
  | "unknown_version"
  | "unknown_entity"
  | "no_common_ancestor";

export type HistoryError = { readonly code: HistoryErrorCode; readonly message: string; readonly versionId?: string };
