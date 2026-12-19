// ============================================================================
// Configurable GitHub Organization Scoping
// ============================================================================
// Allows self-hosted Pulldash instances (via PULLDASH_ORGS) to restrict
// PR search queries, repo search, and displayed PRs to specific GitHub orgs.

/**
 * Parse a comma/whitespace-separated list of org names into deduplicated,
 * trimmed org slugs (preserving original casing, deduplicating case-insensitively).
 */
export function parseAllowedOrgs(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of raw.split(/[,\s]+/)) {
    const cleaned = part.trim().replace(/^@/, "");
    if (!cleaned) continue;
    // Basic GitHub org/owner slug characters only
    if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/.test(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }

  return result;
}

/**
 * Returns true if `ownerOrFullName` (either "owner" or "owner/repo") belongs
 * to `allowedOrgs` (or when `allowedOrgs` is empty, meaning unscoped).
 */
export function isRepoInAllowedOrgs(
  ownerOrFullName: string,
  allowedOrgs: string[]
): boolean {
  if (allowedOrgs.length === 0) return true;
  const owner = ownerOrFullName.split("/")[0]?.trim().toLowerCase();
  if (!owner) return false;
  return allowedOrgs.some((org) => org.toLowerCase() === owner);
}

/**
 * Return GitHub Search `org:<slug>` qualifiers for the configured orgs.
 */
export function buildOrgQualifiers(allowedOrgs: string[]): string[] {
  return allowedOrgs.map((org) => `org:${org}`);
}

/**
 * Build a GitHub repository search query scoped to `allowedOrgs` when set.
 */
export function buildScopedRepoSearchQuery(
  rawInput: string,
  allowedOrgs: string[]
): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return "";

  const slashMatch = trimmed.match(/^([^/\s]+)\/([^/\s]+)$/);
  if (allowedOrgs.length === 0) {
    if (slashMatch) {
      const [, org, name] = slashMatch;
      return `org:${org} ${name}`;
    }
    return trimmed;
  }

  // When org-scoped, strip any non-allowed owner prefix or honor an allowed one
  if (slashMatch) {
    const [, org, name] = slashMatch;
    if (isRepoInAllowedOrgs(org, allowedOrgs)) {
      return `org:${org} ${name}`;
    }
    return `${buildOrgQualifiers(allowedOrgs).join(" ")} ${name}`;
  }

  return `${buildOrgQualifiers(allowedOrgs).join(" ")} ${trimmed}`;
}

export interface ScopedRepoFilter {
  name: string;
  mode:
    | "review-requested"
    | "reviewed"
    | "authored"
    | "authored-by"
    | "involves"
    | "all";
  authoredBy?: string;
  enabled?: boolean;
}

export interface ScopedFilterConfig {
  repos: ScopedRepoFilter[];
  state: "open" | "closed" | "all";
}

export const ALL_REPOS_KEY = "__all_repos__";

function getModeFilter(
  mode: ScopedRepoFilter["mode"],
  authoredBy?: string
): string {
  switch (mode) {
    case "review-requested":
      return "review-requested:@me";
    case "reviewed":
      return "reviewed-by:@me";
    case "authored":
      return "author:@me";
    case "authored-by":
      return authoredBy ? `author:${authoredBy}` : "";
    case "involves":
      return "involves:@me";
    default:
      return "";
  }
}

/**
 * Build GitHub Search queries from filter config, applying `allowedOrgs`
 * scoping when configured. When org-scoped, "All Repos" also supports `all`
 * mode (every PR in the scoped org(s)).
 */
export function buildScopedSearchQueries(
  config: ScopedFilterConfig,
  allowedOrgs: string[] = []
): string[] {
  const enabledRepos = config.repos.filter((r) => r.enabled !== false);
  if (enabledRepos.length === 0) return [];

  const stateFilter =
    config.state === "open"
      ? "is:open"
      : config.state === "closed"
        ? "is:closed"
        : "";

  const orgQualifiers = buildOrgQualifiers(allowedOrgs);
  const queries: string[] = [];

  const allReposFilters = enabledRepos.filter((r) => r.name === ALL_REPOS_KEY);
  const specificRepos = enabledRepos.filter(
    (r) => r.name !== ALL_REPOS_KEY && isRepoInAllowedOrgs(r.name, allowedOrgs)
  );

  for (const filter of allReposFilters) {
    // Skip unscoped "all" mode across all of GitHub; allow it when org-scoped
    if (filter.mode === "all" && orgQualifiers.length === 0) continue;
    if (filter.mode === "authored-by" && !filter.authoredBy) continue;

    const parts = ["is:pr", "archived:false"];
    if (stateFilter) parts.push(stateFilter);
    parts.push(...orgQualifiers);
    const modeFilter = getModeFilter(filter.mode, filter.authoredBy);
    if (modeFilter) parts.push(modeFilter);
    queries.push(parts.join(" "));
  }

  if (specificRepos.length > 0) {
    const byModeKey = new Map<
      string,
      { mode: ScopedRepoFilter["mode"]; authoredBy?: string; repos: string[] }
    >();
    for (const repo of specificRepos) {
      const key =
        repo.mode === "authored-by"
          ? `${repo.mode}:${repo.authoredBy || ""}`
          : repo.mode;
      const existing = byModeKey.get(key);
      if (existing) {
        existing.repos.push(repo.name);
      } else {
        byModeKey.set(key, {
          mode: repo.mode,
          authoredBy: repo.authoredBy,
          repos: [repo.name],
        });
      }
    }

    for (const [, { mode, authoredBy, repos }] of byModeKey) {
      if (mode === "authored-by" && !authoredBy) continue;

      const parts = ["is:pr", "archived:false"];
      if (stateFilter) parts.push(stateFilter);
      parts.push(...repos.map((r) => `repo:${r}`));
      const modeFilter = getModeFilter(mode, authoredBy);
      if (modeFilter) parts.push(modeFilter);
      queries.push(parts.join(" "));
    }
  }

  return queries;
}
