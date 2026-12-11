<!--
Thanks for contributing! Please read CONTRIBUTING.md first.
Keep PRs focused. Do not include secrets, license keys, or customer data.
-->

## Summary

<!-- What does this PR do and why? -->

## Related issues

<!-- e.g. Closes #123 -->

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Documentation
- [ ] Refactor / chore

## Checklist

- [ ] I read [CONTRIBUTING.md](../CONTRIBUTING.md)
- [ ] Database access goes through repository modules (no raw SQL in pages)
- [ ] Local/self-managed features stay unrestricted; any hosted-service call requires explicit configuration and authentication (no tier gates or license checks)
- [ ] I added/updated tests for business logic where applicable
- [ ] `pnpm test` passes
- [ ] `pnpm exec tsc --noEmit` passes
- [ ] Rust changes: `cargo fmt --check`, `cargo clippy -- -D warnings`, and `cargo test` pass in `src-tauri/`
- [ ] Dependency changes: `pnpm audit --audit-level high` and `pnpm notices:check` pass (run `pnpm notices:generate` if needed)
- [ ] No secrets, credentials, or personal/customer data are included

## Screenshots / notes

<!-- Optional: UI screenshots, migration notes, follow-ups -->
