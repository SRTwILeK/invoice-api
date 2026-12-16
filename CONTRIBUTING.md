# Contributing

Thank you for your interest in the EasyInvoice Developer Tools.

The project is in its initialization phase (see [docs/roadmap.md](docs/roadmap.md)). Issues with questions,
documentation corrections and bug reports are welcome. Larger code contributions are best discussed in an issue
first, because the architecture is still being built milestone by milestone.

## Ground rules

1. **Public repository.** Read [SECURITY.md](SECURITY.md) before your first commit. Never commit credentials,
   customer data, real invoices or real server responses. Examples use synthetic data only.
2. **Use DEMO.** Develop and test against the DEMO environment (`/api/v1/demo/`). Never run automated tests that
   write to PROD; the tools refuse it, so do not work around that.
3. **The contract is not defined here.** The OpenAPI files in `openapi/` are generated from the authoritative
   EasyInvoice API contract and must not be edited by hand. To report a contract problem, open an issue.
4. **English** for code, comments, commit messages and documentation.
5. **Keep it simple.** Few dependencies, no frameworks without a demonstrated need, established standards and
   libraries (OpenAPI, JSON Schema, Ajv) instead of re-implementations.
6. **Cross-platform.** Everything must work on macOS, Windows and Linux. Use `node:path`, avoid shell-specific
   scripts, and don't assume a case-sensitive file system.

## Development

Prerequisites (from milestone API-DEV-M02 on): Node.js LTS and npm. Build, test and run commands are added to
this file when the packages exist.

## Pull requests

- One topic per pull request, with a short description of what changed and why.
- Tests for new behaviour in the Core and the Test Runner (Node.js built-in test runner).
- Update the documentation and [CHANGELOG.md](CHANGELOG.md) when behaviour visible to users changes.
- CI must pass.

## Licensing of contributions

By contributing you agree that your contribution is licensed under the licence of the part of the repository you
change: [MIT](LICENSE) for code and examples, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) for
documentation.
