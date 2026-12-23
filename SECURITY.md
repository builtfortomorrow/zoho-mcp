# Security policy

## Report a vulnerability privately

Do not post vulnerabilities, exploit details or mailbox data in a public issue or pull request.

Use [GitHub private vulnerability reporting](https://github.com/builtfortomorrow/zoho-mcp/security/advisories/new) if available. Otherwise, use the contact details on the [Built for Tomorrow website](https://www.builtfortomorrow.nl/) to request a private reporting channel. Mention `zoho-mcp` but do not include sensitive details in that first message.

Once you have a private channel, include the affected version or commit, operating system, authentication method, expected behavior, observed impact and minimal steps using synthetic data. Never include credentials, OAuth codes, Keychain exports, real email content or unredacted logs.

If a credential has been exposed, revoke the affected grant in Zoho and rotate any exposed client secret. Disconnect running clients. Local logout alone does not revoke a Zoho grant.

## Trust boundaries

Run the server only with trusted clients. Each connected client can use the configured mailboxes. Keep writes disabled unless the client enforces user approval. Treat email, attachments and comments as untrusted input. See [Limits and safety](README.md#limits-and-safety).
