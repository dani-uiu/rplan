# Security

Please report security problems privately through
[GitHub's private reporting](https://github.com/dani-uiu/rplan/security/advisories/new), not in a public issue.
You will get an answer within a week. The latest release is the one that gets fixes.

## What rplan protects

- **Desktop.** The interface is a page served by rplan itself on `127.0.0.1`. Requests need a secret that only
  that page knows, and the Host and Origin headers are checked, so other sites open in your browser can't
  read or change your plans.
- **Web.** Plans stay in your browser. There is no account and no server that receives them. A shared link
  carries the plan after the `#`, a part of the address that browsers don't send.
- **Files.** Imported files are treated as hostile: sizes are limited and nothing in them is run.
