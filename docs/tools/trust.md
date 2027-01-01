---
title: Repository Trust
---

`git_trust` inspects, requests, and revokes repository trust. It is registered only when trust enforcement is enabled with `--require-trust` or `GIT_REQUIRE_TRUST=true`.

With `--require-trust`, the user must grant access to the repository path. Otherwise, Git tools and resources refuse access with `TRUST_REQUIRED`. This is useful for sandboxed environments where you want to contain the blast radius of Git even more.

## Tool

### `git_trust`

| Parameter  | Type                                                   | Description                                                                 |
| ---------- | ------------------------------------------------------ | --------------------------------------------------------------------------- |
| `action`   | `"status" \| "list" \| "request" \| "revoke"`         | Trust operation. Defaults to `"status"`.                                    |
| `repo_path` | `string`                                              | Absolute path to the repository. Falls back to `GIT_REPO_PATH` or `--repo-path` when omitted. |
| `response_format` | `"markdown" \| "json"`                              | Output format. Defaults to `"markdown"`.                                     |

Use `response_format` to select human-readable `"markdown"` (default) or machine-friendly `"json"` output.

## Actions

### `status` (default)

Returns the current trust status and trusted repository paths.

### `list`

Lists trusted repository paths.

### `request`

Requests approval for `repo_path`. MCP elicitation can grant access for this session or always; the browser fallback grants access for this session only. Approval applies to the repository and its descendants.

### `revoke`

Revokes the session or persistent approval for `repo_path`. Configured trusted paths stay trusted. When another grant still covers the path, the response reports `stillTrusted: true` and `revoked: false`.

```text
git_trust  action=status
git_trust  action=list  response_format=json
git_trust  action=request  repo_path=/path/to/repo
git_trust  action=revoke  repo_path=/path/to/repo
```

**Example — list trusted repositories:**

```json
{ "tool": "git_trust", "params": { "action": "list" } }
```

**Sample response (JSON):**

```json
{
  "trustedPaths": [
    "/home/user/myproject"
  ]
}
```

**Example — request access to a repository:**

```json
{
  "tool": "git_trust",
  "params": {
    "action": "request",
    "repo_path": "/home/user/myproject"
  }
}
```

**Sample response (JSON):**

```json
{
  "trusted": true
}
```

MCP elicitation can offer session or persistent approval; the browser fallback offers session-only approval.

## Configuration

| Variable            | Default | Description                                                                 |
| ------------------- | ------- | --------------------------------------------------------------------------- |
| `GIT_REQUIRE_TRUST` | `false` | Set to `true`, or start the server with `--require-trust`, to enable trust enforcement and register `git_trust`. |
| `GIT_TRUSTED_PATHS` | —       | Pre-trusted repository paths, separated by the platform path delimiter.      |
| `GIT_TRUST_STORE`   | —       | Overrides the location of the persistent trust store.                        |

## Approval

There are two approval channels:

- MCP elicitation asks the user through the MCP client when the client supports it.
- A loopback browser page asks for approval when elicitation is unavailable.

`git_trust action=request` explicitly starts this approval flow for a repository. Git tools and resources also request approval when they access an untrusted repository path.

This server-side approval is useful in sandboxed terminals: the MCP server can enforce a repository boundary even when the agent has different filesystem, network, or process visibility.

Disabling `git_trust` does not force browser approval or disable trust enforcement. Denied, cancelled, or timed-out approvals fail closed.
