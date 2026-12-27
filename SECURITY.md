# Security Policy

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it privately through [GitHub security advisories](https://github.com/devfresher/express-file-wizardry/security/advisories/new), or by email to `fresher.dev01@gmail.com`. Include the version, the storage type and the smallest request that shows the problem.

## Supported versions

| Version | Security fixes |
|---|---|
| 3.x | Yes |
| 2.x | Until six months after 3.0.0 is released |
| Older | No |

Please check that the problem still exists in the latest release before reporting it.

## What this package does not do

It does not authenticate users, rate-limit requests or scan files for malware. Your application needs to handle those. The [security guide](docs/security.md) explains how.
