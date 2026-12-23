# Contributing

Use Node.js 24 or newer and npm. Start from `main` in your fork and create a branch for one change.

```sh
npm ci --ignore-scripts
npm run lint
npm test
```

`npm test` builds the TypeScript sources and runs the tests with simulated Zoho responses. No login or mailbox credentials are required. Leave loopback port `53682` free for OAuth tests.

CI runs on Ubuntu for pull requests and pushes to `main`. Before submitting changes to Keychain storage or locking, run `npm test` locally on macOS with Swift installed. The two native lock tests are skipped on other platforms.

## Making a change

- Keep tool schemas and registration in `src/tools/`, mailbox permissions in `src/mailbox/` and Zoho request mapping separate from the MCP handlers.
- Add focused tests for behavior and failure cases. For writes, verify that a read-only mailbox or missing confirmation prevents a Mail request. Do not retry writes automatically.
- Use synthetic fixtures with `example.org` addresses. Never commit credentials, local configuration, mailbox exports or real messages.
- Update the README when setup, permissions or tool behavior changes.

Open a pull request against `main` with the problem, the change and the checks you ran. Mention any platform-specific checks you could not run. Report vulnerabilities [privately](SECURITY.md), not in a pull request.
