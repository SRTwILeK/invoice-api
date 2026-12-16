# Security policy

## Reporting a vulnerability

Please **do not** open a public issue for a security problem: in the developer tools here, in the published
documentation or specification, or in the EasyInvoice API itself.

The intended channel is GitHub private vulnerability reporting (**Security → Report a vulnerability** on this
repository). **It is not switched on yet.** Until the button appears on the repository's Security tab, open a public
issue titled "Security contact request" that contains **no details** of the problem; a maintainer will reply with a
private way to send the report. Include in the report what you found, how to reproduce it, and what an attacker
could achieve.
Never include real API keys, customer data or invoices in a report; use the DEMO environment and synthetic data.

We acknowledge reports and keep you informed until the problem is resolved. Please give us reasonable time to
fix a problem before you disclose it.

## Supported versions

Until the first public release (v0.1.0), only the `main` branch is supported.

## This repository is public

Everything committed here is public, permanently: removing a file later does not remove it from the Git history
or from copies other people already made. **Nothing may be committed that is not safe for public disclosure.**

Never commit:

- API keys, DEMO or PROD credentials, usernames, passwords, session tokens
- certificates, private keys, keystores
- customer details, real invoices, real company data
- response dumps from a production server, or any real server response that has not been reduced to synthetic data
- internal server configuration, host names of non-public systems, infrastructure details
- private backend source code, internal security audits, private architecture documents

Example data is **synthetic** (invented companies, people, amounts and identifiers) or an obvious placeholder such
as `inv_demo_<company>.<secret>` or `app.example.invalid`. The full publication rules and the contract export
process are in [docs/publication.md](docs/publication.md).

If a secret is committed by mistake: **revoke or rotate it first** (in EasyInvoice Settings), then remove it from
the repository and report it to the maintainers. Deleting the commit is never enough on its own.

## Security properties of the tools

The API Explorer and the Test Runner are designed to:

- keep API keys in memory by default; the API Explorer saves a key only when you choose "Remember API key on this
  device", and then only in your operating system's credential store (macOS Keychain, Windows Credential Manager,
  Linux Secret Service), never in a plaintext file
- never write API keys to logs, history, reports, diagnostics or generated code
- send requests directly from your machine to the EasyInvoice server you configure: no central proxy, no telemetry, no third parties
- verify TLS certificates by default
- never follow a redirect automatically, so credentials are never sent to another host
- listen on the loopback interface only, and refuse requests from other web pages
- default to the DEMO environment, refuse automated writes to PROD, and require explicit confirmation for manual PROD writes

These rules are enforced by the shared API Core, not only by the user interface. Details:
[docs/architecture.md](docs/architecture.md#security-model).
