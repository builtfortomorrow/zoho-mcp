# Changelog

## Unreleased

Initial release candidate for `0.1.0`.

### Added

- Local stdio MCP server for personal and shared Zoho Mail mailboxes, read-only by default.
- Message search, attachment downloads, reply previews and mailbox organization. Personal mailboxes can save drafts and templates. Shared mailboxes support assignment, comments and tags.
- Optional write access per mailbox. There is no tool to send mail or permanently delete a message.
- Browser login with macOS Keychain for Zoho EU, plus environment-based credentials for Zoho EU and US. Access tokens refresh automatically.

### Known limits

- Shared reply previews are not saved as drafts in Zoho.
- Shared search filters a limited number of pages per call. Zoho may return incomplete message content.
