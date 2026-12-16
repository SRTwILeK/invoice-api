# Contributing

Thank you for your interest in the EasyInvoice Developer Tools.

The project is in early development (see [docs/roadmap.md](docs/roadmap.md)). Issues with questions,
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

Prerequisites: Node.js 22.18 or newer (it runs the TypeScript scripts directly) and npm.

```sh
npm ci                      # install the pinned development dependencies
npm run check               # everything CI runs:
npm run typecheck           #   TypeScript type check (no build output)
npm test                    #   tests (node:test), including the examples and the Core against local mock servers
npm run verify:contract     #   the committed openapi/ files are valid and consistent with their manifest
npm run check:content       #   no credentials, absolute paths or internal references in public files
npm run check:links         #   relative Markdown links and anchors resolve
npm run docs:reference -- --check   # docs/reference.md matches openapi/
npm run test:core           # only the API Core's tests (part of npm test)
```

Run `npm run check:content` before every commit.

### Updating the OpenAPI files (maintainers)

The files in `openapi/` are generated from the authoritative API contract, which lives in a private repository.
Only maintainers with read access to it can run the export:

```sh
npm run export:contract     # reads ../invoice/docs/api/openapi.yaml (read-only), writes openapi/
npm run docs:reference      # regenerate docs/reference.md
```

The export refuses uncommitted contract files, removes internal content, and stops on anything it cannot classify.
Rules and settings: [docs/publication.md](docs/publication.md#the-contract-export). Review the diff of `openapi/`
like any other change.

The tests use only the synthetic fixture contract in `tests/fixtures/contract/`; they never need the private
repository and never send requests to a real server.

## Pull requests

- One topic per pull request, with a short description of what changed and why.
- Tests for new behaviour in the Core and the Test Runner (Node.js built-in test runner).
- Update the documentation and [CHANGELOG.md](CHANGELOG.md) when behaviour visible to users changes.
- CI must pass.

## Licensing of contributions

By contributing you agree that your contribution is licensed under the licence of the part of the repository you
change: [MIT](LICENSE) for code and examples, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) for
documentation.
