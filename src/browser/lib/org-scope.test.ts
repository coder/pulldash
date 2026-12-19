import { test, expect } from "bun:test";
import {
  ALL_REPOS_KEY,
  buildScopedRepoSearchQuery,
  buildScopedSearchQueries,
  isRepoInAllowedOrgs,
  parseAllowedOrgs,
} from "./org-scope";

test("parseAllowedOrgs trims, deduplicates, and ignores invalid entries", () => {
  expect(parseAllowedOrgs(undefined)).toEqual([]);
  expect(parseAllowedOrgs("")).toEqual([]);
  expect(parseAllowedOrgs("  acme, @ACME, beta-org , bad/org ")).toEqual([
    "acme",
    "beta-org",
  ]);
});

test("isRepoInAllowedOrgs matches owner case-insensitively and allows all when unscoped", () => {
  expect(isRepoInAllowedOrgs("anyone/repo", [])).toBe(true);
  expect(isRepoInAllowedOrgs("acme/app", ["acme"])).toBe(true);
  expect(isRepoInAllowedOrgs("ACME/app", ["acme"])).toBe(true);
  expect(isRepoInAllowedOrgs("other/app", ["acme"])).toBe(false);
});

test("buildScopedSearchQueries injects org qualifiers and enables all mode when scoped", () => {
  expect(
    buildScopedSearchQueries(
      {
        state: "open",
        repos: [{ name: ALL_REPOS_KEY, mode: "review-requested" }],
      },
      ["acme"]
    )
  ).toEqual(["is:pr archived:false is:open org:acme review-requested:@me"]);

  // Unscoped "all" mode is skipped
  expect(
    buildScopedSearchQueries(
      {
        state: "open",
        repos: [{ name: ALL_REPOS_KEY, mode: "all" }],
      },
      []
    )
  ).toEqual([]);

  // Org-scoped "all" mode is allowed
  expect(
    buildScopedSearchQueries(
      {
        state: "open",
        repos: [{ name: ALL_REPOS_KEY, mode: "all" }],
      },
      ["acme", "beta"]
    )
  ).toEqual(["is:pr archived:false is:open org:acme org:beta"]);
});

test("buildScopedSearchQueries filters out specific repos outside allowedOrgs", () => {
  expect(
    buildScopedSearchQueries(
      {
        state: "open",
        repos: [
          { name: "acme/web", mode: "all" },
          { name: "other/legacy", mode: "all" },
        ],
      },
      ["acme"]
    )
  ).toEqual(["is:pr archived:false is:open repo:acme/web"]);
});

test("buildScopedRepoSearchQuery scopes repo search to allowed orgs", () => {
  expect(buildScopedRepoSearchQuery("pulldash", [])).toBe("pulldash");
  expect(buildScopedRepoSearchQuery("acme/pulldash", [])).toBe(
    "org:acme pulldash"
  );
  expect(buildScopedRepoSearchQuery("pulldash", ["acme"])).toBe(
    "org:acme pulldash"
  );
  expect(buildScopedRepoSearchQuery("other/pulldash", ["acme"])).toBe(
    "org:acme pulldash"
  );
  expect(buildScopedRepoSearchQuery("beta/pulldash", ["acme", "beta"])).toBe(
    "org:beta pulldash"
  );
});
