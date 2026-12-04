# Changelog

## 0.2.0

- Publication comments link every stored file by name (attachment URL, issue artifact page, release asset browser URL) and preview raster release-asset images inline; providers gain an optional link(); names are escaped in link text.

## 0.1.0

- First release: bidirectional file exchange on GitHub issues, pull requests and comments with verified manifests; native GitHub storage first (CLI attachments, issue artifacts), draft-release assets and a local store as fallbacks; idempotent publication, byte-exact retrieval, revocation.
- Artifact exchange: deletion guarantees by routing (expiry or deletable never use native attachments), release-asset audience (writers or readers) recorded per manifest, attachment reads for installation tokens, and metadata-only archive reports.
- Artifact exchange hardening after an adversarial review: stricter trust (whole unedited publications), publisher-only revocation of provably own storage, read-side name checks, signature-checked media types and fail-closed listings.
