# Contributing

Contributions are welcome. Open an issue to discuss substantial changes before implementation, especially transport changes and security-sensitive behavior.

1. Use Node.js 22 or later.
2. Run `npm run check` and `npm test` from the project root.
3. Add a regression test for bug fixes and behavior changes. Tests must work without third-party credentials or Internet access.
4. Preserve the single-operator threat model and explicitly document any changes to credential handling, writes, caching or retries.
5. Avoid adding dependencies unless the benefit is substantial. Keep examples free of secrets, personal URLs and provider-specific bypass behavior.
6. Keep commits focused; update the README and changelog when public behavior changes.

By contributing, you agree to license your contribution under the MIT license used by the project.
