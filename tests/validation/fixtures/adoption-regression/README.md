# Adoption regression fixture

A sanitized, minimal consumer reproducing three policy failures a real adoption of
`@comforge/validation` 0.5.0 met (issue #122): a required analyzer that was
not configured passed; `os.StartProcess` and `net.DialTimeout` could not be told apart from
`os.Stdin` and `net.ParseIP`; and a Rust `std::net` path written without `use` was invisible. No
consumer code or data: only the policy shapes. `check.mjs` runs both policies through the SDK;
`tests/validation/consumerInstall.test.ts` runs it against the packed tarball under Node and Bun,
and `tests/validation/adoptionRegression.test.ts` runs the CLI.
