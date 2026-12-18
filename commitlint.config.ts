import type { UserConfig } from "@commitlint/types";
import { PACKAGE_IDS } from "./tooling/release/packages.ts";

/**
 * The commit-msg hook's policy (.husky/commit-msg). Conventional Commits, with the scopes this
 * repository uses: a package id, or one of the repository areas below. Several scopes are
 * comma-separated (`feat(core,cli): …`).
 *
 * Commit types never decide a version: release intents do (release-intents/README.md).
 * Footer lines may run to 200 characters: the release tooling writes trailers such as
 * `Comforge-Release: <tag>@<40-hex commit>` and `Release-Plan: sha256:<digest>` that do not wrap.
 */
const AREAS = [
  "architecture",
  "benchmarks",
  "brand",
  "ci",
  "config",
  "deps",
  "desktop",
  "docs",
  "examples",
  "harness",
  "knowledge-host",
  "packages",
  "recipes",
  "reference",
  "release",
  "reports",
  "repository",
  "security",
  "skills",
  "tooling",
  "website",
] as const;

const config: UserConfig = {
  extends: ["@commitlint/config-conventional"],
  rules: {
    "scope-enum": [2, "always", [...PACKAGE_IDS, ...AREAS]],
    "subject-case": [0],
    "header-max-length": [2, "always", 140],
    "body-max-line-length": [0],
    "footer-max-line-length": [2, "always", 200],
  },
};

export default config;
