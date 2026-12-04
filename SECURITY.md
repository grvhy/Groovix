# Security

- **Never commit `.env`.** It holds the bot token. `.gitignore` already blocks it.
- If a token ever leaks, reset it straight away: Discord Developer Portal > your application > Bot > Reset Token.
- The `storage/` folder holds your server's saved data (counts, tickets, incidents). It is ignored by git on purpose.
- Every ID in this repository is a placeholder. No real server, channel, role or user ID is published here.

Found a security problem in Groovix? Please open a private security advisory on this repository
(Security > Advisories > Report a vulnerability) instead of a public issue.
