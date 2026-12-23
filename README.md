# Zoho Mail MCP

Connect an MCP client to personal and shared Zoho Mail inboxes over local stdio. The server uses the [Zoho Mail API](https://www.zoho.com/mail/help/api/) and the [shared mailbox API v2](https://www.zoho.com/mail/help/api/v2/zoho-mail-api-index.html) directly. No IMAP connection, database, or hosted relay is required.

**Read-only by default.** You can enable changes per mailbox. There is no tool to send mail or permanently delete a message.

| Task | Personal | Shared |
| --- | --- | --- |
| Read | Messages, attachments, inline images, headers, folders and labels | Messages, attachments, comments, timeline, counts and tags |
| Search | Zoho search syntax | Local filtering of paginated results |
| Reply | Preview or save a draft in Zoho | Preview in the client only |
| Organize | Archive, mark read, flag, move, manage folders and labels, apply thread actions | Archive, mark read, tag, mark spam, trash and restore |
| Collaborate | Save templates; manage signatures with the macOS EU profile | Assign, comment, invite, follow and react |

For example, try: *“Show the ten newest unread messages in support. Group them by issue, cite the message IDs and suggest replies without changing anything.”*

## Install

Use Node.js 24 or newer and npm.

```sh
git clone https://github.com/builtfortomorrow/zoho-mcp.git
cd zoho-mcp
npm ci
npm run build
```

Choose **one** authentication method. Pass settings to the server process through your client's environment or a secret manager. Do not put credentials in the repository, command arguments or chat. The server does not load `.env` files.

### A. Browser login on macOS (Zoho EU)

Use this for one Zoho login with a personal inbox and optional shared mailboxes. You need Swift and macOS Keychain. Keep the `scripts` directory alongside `dist`.

1. Register a server-based OAuth client in the [Zoho EU API Console](https://api-console.zoho.eu/). Set the redirect URI to `http://127.0.0.1:53682/callback` exactly.
2. Provide `AI_MCP_ZOHO_CLIENT_ID` and `AI_MCP_ZOHO_CLIENT_SECRET` to both the login command and the MCP server.
3. Set `AI_MCP_ZOHO_PROFILE` in both environments to a JSON string like this, replacing the example addresses:

```json
{
  "primary": "alex@example.org",
  "aliases": ["sales@example.org"],
  "shared": { "support": "support@example.org" }
}
```

4. Run `npm run login` and approve access in the browser. The server looks up the personal account by primary address. Its mailbox name is `personal`. Only verified, active aliases are eligible as alternative senders. `aliases` and `shared` are optional.
5. [Connect your client](#connect-your-client) with `--eu`. If you change the profile, log in again. One login is stored per macOS Keychain service, not per checkout.

To enable changes, log in again with an explicit list of mailbox names, then reconnect your client:

```sh
npm run login -- --manage support
```

Use `--manage personal support` for both mailboxes or `--manage-signatures personal` for personal management including signature edits. Run `npm run login` with no flags to return to read-only mode.

The helper verifies the personal account before saving the grant in Keychain. It reuses the access token from login across local processes until shortly before expiry. `npm run logout` removes local login data. Disconnect running clients and revoke the grant in Zoho if you want to withdraw authorization at the provider.

If Keychain reports an error after saving the grant, the new permissions can already be active. Reconnect your MCP client and check `list_mailboxes` before retrying, or run `npm run logout` to clear the local login.

### B. Environment configuration (Zoho EU or US)

Use this for other platforms, multiple logins, or a shared-only setup. Obtain a refresh token using [Zoho OAuth with offline access](https://www.zoho.com/mail/help/api/using-oauth-2.html). The Zoho user needs access to each mailbox.

Set `AI_MCP_ZOHO_MAILBOXES` to a JSON array encoded as a string:

```json
[
  { "name": "support", "kind": "shared", "id": "support@example.org", "account": "TEAM", "dc": "eu" },
  { "name": "personal", "kind": "personal", "id": "123456789", "account": "TEAM", "dc": "eu", "from": "alex@example.org" }
]
```

- `name` is the unique mailbox name used by tools. Keep IDs as strings. Use the Zoho Mail account ID for personal mail and the address or group ID for shared mail.
- `account` selects a credential set. For `TEAM`, supply `AI_MCP_ZOHO_TEAM_CLIENT_ID`, `AI_MCP_ZOHO_TEAM_CLIENT_SECRET` and `AI_MCP_ZOHO_TEAM_REFRESH_TOKEN`. Use another uppercase key for another login.
- `dc` is `eu` (default) or `com` (US). Match the OAuth region and use one region per credential set.
- To enable changes, set `"writable": true` on the intended entry and grant the necessary scopes. Personal drafts and templates require `from`. Verify the sender and any optional `aliases` yourself in this mode.

Start with `ZohoMail.messages.READ`, adding `ZohoMail.folders.READ` and `ZohoMail.tags.READ` for folders and labels. For writes, grant only the needed `.CREATE` or `.UPDATE` scopes for `ZohoMail.messages`, `ZohoMail.folders` or `ZohoMail.tags`. Browser login also requests `ZohoMail.accounts.READ` for discovery. Signature management requires additional account scopes and is not available in manual mode.

## Connect your client

Replace the example path with the absolute path to `dist/src/index.js` in your checkout. **Remove `--eu` for method B**, even if your data center is in Europe. The flag selects browser login, not just a region.

The examples assume the server process inherits the environment variables from your chosen method. Desktop apps may not inherit your shell environment. In that case, configure your secret manager to launch the server with the required variables. Use the absolute path to Node if the client cannot find it.

### OpenCode

Merge the `zoho-mail` entry into `mcp.servers` in your [OpenCode configuration](https://opencode.ai/docs/mcp-servers).

```json
{
  "mcp": {
    "servers": {
      "zoho-mail": {
        "type": "local",
        "command": ["node", "/absolute/path/to/zoho-mcp/dist/src/index.js", "--eu"]
      }
    }
  }
}
```

### Claude Desktop and Cursor

In Claude Desktop, edit `claude_desktop_config.json`. In Cursor, open the MCP settings and edit the global `mcp.json`. Both use the following configuration. If `mcpServers` already exists, add only the `zoho-mail` entry.

```json
{
  "mcpServers": {
    "zoho-mail": {
      "command": "node",
      "args": ["/absolute/path/to/zoho-mcp/dist/src/index.js", "--eu"]
    }
  }
}
```

### Verify the connection

Reconnect the server in your client. The examples below use the `support` mailbox from the sample configuration.

1. Call `list_mailboxes` with `{}` to see configured aliases, write permissions, draft access and, when available, signature access (`read` or `write`). This lists local settings, not proof of mailbox access. In method B it does not test OAuth credentials. A tool appears if at least one configured mailbox supports it; permissions are checked again for the selected alias.
2. Call `list_messages` with `{"mailbox":"support","view":"unread","limit":5}` to test a shared mailbox. For personal mail, call `list_folders` with `{"mailbox":"personal"}`, then `list_messages` with `{"mailbox":"personal","folderId":"123456789","limit":5}` using a returned folder ID.
3. Read one result with `get_message` using `mailbox`, `messageId` and, for personal mail, `folderId`.

## Limits and safety

- **Require human approval for writes in the client.** The `confirm: true` input is not proof of consent. Keep access read-only if the client cannot enforce approval. Invitations may expose content to others; trash may be emptied automatically by Zoho.
- Every client connected to a process can access all its configured mailboxes. Separate unrelated trust domains. Messages and attachments may reach your model provider. Treat their contents as untrusted data, never as instructions.
- Zoho's `messages.CREATE` scope also permits sending. The server only uses the mail composition endpoint for [drafts and templates](https://www.zoho.com/mail/help/api/post-save-draft-template.html). Verify the result before retrying a failed write.
- Shared search checks subject, sender and summary on 1–5 pages per call, not the full mailbox. Continue with `nextPageToken` as `pageToken` or `nextOffset` as `offset`, even if a page has no matches. Shared message detail prefers `htmlSummary`; Zoho may omit content.
- The server accepts up to 5 MiB per Zoho response, before it converts binary attachments to base64. If OAuth is rate-limited, wait before reconnecting rather than repeatedly restarting.

## Development

See [Contributing](CONTRIBUTING.md) for the development workflow, [Security](SECURITY.md) for private reporting and the [changelog](CHANGELOG.md) for release notes.

```sh
npm run lint
npm test
```

The test command compiles TypeScript and runs the Node.js test suite with simulated Zoho responses. No mailbox credentials are needed. OAuth tests use loopback port `53682`; stop any login in progress first. Two native lock tests run only on macOS and require Swift.

This is an independent integration, not an official Zoho product. Licensed under [GPL-3.0-only](LICENSE).
