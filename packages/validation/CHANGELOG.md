# Changelog

## 0.1.1

- restricted-dependency gains `packages` (packages and built-ins, matched by segments); resource-ownership matches subpaths and fs/node:fs and allows `owners: []` with `unowned`; unsupported patterns are refused and unmatched targets reported instead of passing silently.

## 0.1.0

- First release: language-independent repository hygiene and architecture policy engines with optional TypeScript and Rust analyzers, a normalized dependency graph and incomplete-never-passes coverage.
