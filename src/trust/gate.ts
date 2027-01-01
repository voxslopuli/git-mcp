import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { REQUIRE_TRUST, resolveRepoPath } from '../config.js';
import type { ToolErrorResult } from '../utils/error-response.js';
import { requestApproval, type ApprovalServer } from './approval.js';
import type { TrustRegistry } from './registry.js';

export class TrustRequiredError extends Error {
  readonly code = 'TRUST_REQUIRED';

  constructor(readonly repoPath: string) {
    super('Trust required for repository: ' + repoPath);
    this.name = 'TrustRequiredError';
  }
}

export interface ResourceErrorResult {
  contents: Array<{ uri: string; mimeType: string; text: string }>;
}

function canonical(repoPath: string): string {
  return realpathSync(path.resolve(repoPath));
}

function repoPathFrom(value: unknown, decode = false): string | undefined {
  if (typeof value !== 'object' || value === null || !('repo_path' in value)) {
    return undefined;
  }
  const repoPath = (value as { repo_path?: unknown }).repo_path;
  if (typeof repoPath !== 'string') {
    return undefined;
  }
  if (!decode) {
    return repoPath;
  }
  try {
    return decodeURIComponent(repoPath);
  } catch {
    return undefined;
  }
}

export function trustRequiredResult(error: TrustRequiredError): ToolErrorResult {
  return {
    content: [{ type: 'text', text: 'Error (security_error): ' + error.message }],
    isError: true,
    structuredContent: {
      success: false,
      error: {
        message: error.message,
        kind: 'security_error',
        severity: 'critical',
        category: 'security',
        code: 'TRUST_REQUIRED',
      },
    },
  };
}

function trustRequiredResourceResult(uri: URL, error: TrustRequiredError): ResourceErrorResult {
  return {
    contents: [
      {
        uri: uri.toString(),
        mimeType: 'application/json',
        text: JSON.stringify({ error: error.message, kind: 'security_error', code: 'TRUST_REQUIRED' }, null, 2),
      },
    ],
  };
}

export class TrustGate {
  private readonly pending = new Map<string, Promise<void>>();
  private readonly denied = new Set<string>();

  constructor(
    private readonly registry: TrustRegistry,
    private readonly server: ApprovalServer,
    private readonly enabled: boolean = REQUIRE_TRUST,
  ) {}

  async authorize(repoPath: string | undefined): Promise<void> {
    if (!this.enabled) {
      return;
    }
    let candidate: string;
    try {
      candidate = resolveRepoPath(repoPath);
    } catch {
      return;
    }
    if (!existsSync(candidate)) {
      return;
    }
    let canonicalPath: string;
    try {
      if (this.registry.isTrusted(candidate)) {
        return;
      }
      canonicalPath = canonical(candidate);
    } catch {
      throw new TrustRequiredError(candidate);
    }
    if (this.denied.has(canonicalPath)) {
      throw new TrustRequiredError(canonicalPath);
    }
    let pending = this.pending.get(canonicalPath);
    if (!pending) {
      pending = requestApproval(canonicalPath, this.server)
        .then(decision => {
          if (decision === 'denied') {
            this.denied.add(canonicalPath);
            throw new TrustRequiredError(canonicalPath);
          }
          this.registry.trust(canonicalPath, decision);
        })
        .finally(() => {
          this.pending.delete(canonicalPath);
        });
      this.pending.set(canonicalPath, pending);
    }
    return pending;
  }

  async request(repoPath: string): Promise<void> {
    const canonicalPath = canonical(repoPath);
    this.denied.delete(canonicalPath);
    return this.authorize(canonicalPath);
  }

  list(): string[] {
    return this.registry.list();
  }

  revoke(repoPath: string): void {
    const canonicalPath = canonical(repoPath);
    this.registry.revoke(canonicalPath);
    this.denied.delete(canonicalPath);
  }

  wrapTool<Args, Extra, Result>(
    name: string,
    handler: (args: Args, extra: Extra) => Result | Promise<Result>,
  ): (args: Args, extra: Extra) => Promise<Result | ToolErrorResult> {
    return async (args, extra) => {
      if (!this.enabled || ['git_ping', 'git_docs', 'git_but_check', 'git_trust'].includes(name)) {
        return handler(args, extra);
      }
      try {
        await this.authorize(repoPathFrom(args));
      } catch (error) {
        if (error instanceof TrustRequiredError) {
          return trustRequiredResult(error);
        }
        throw error;
      }
      return handler(args, extra);
    };
  }

  wrapResource<Variables, Extra, Result>(
    handler: (uri: URL, variables: Variables, extra: Extra) => Result | Promise<Result>,
  ): (uri: URL, variables: Variables, extra: Extra) => Promise<Result | ResourceErrorResult> {
    return async (uri, variables, extra) => {
      if (!this.enabled) {
        return handler(uri, variables, extra);
      }
      try {
        await this.authorize(repoPathFrom(variables, true));
      } catch (error) {
        if (error instanceof TrustRequiredError) {
          return trustRequiredResourceResult(uri, error);
        }
        throw error;
      }
      return handler(uri, variables, extra);
    };
  }
}

export function installTrustGate(server: McpServer, gate: TrustGate): void {
  const originalRegisterTool = server.registerTool.bind(server) as unknown as (
    name: string,
    config: unknown,
    callback: unknown,
  ) => unknown;
  server.registerTool = ((name: string, config: unknown, callback: unknown) => {
    if (typeof callback !== 'function') {
      return originalRegisterTool(name, config, callback);
    }
    return originalRegisterTool(
      name,
      config,
      gate.wrapTool(name, callback as (args: unknown, extra: unknown) => unknown),
    );
  }) as unknown as McpServer['registerTool'];

  const originalRegisterResource = server.registerResource.bind(server) as unknown as (
    name: string,
    uriOrTemplate: unknown,
    config: unknown,
    callback: unknown,
  ) => unknown;
  server.registerResource = ((name: string, uriOrTemplate: unknown, config: unknown, callback: unknown) => {
    if (typeof callback !== 'function') {
      return originalRegisterResource(name, uriOrTemplate, config, callback);
    }
    return originalRegisterResource(
      name,
      uriOrTemplate,
      config,
      gate.wrapResource(callback as (uri: URL, variables: unknown, extra: unknown) => unknown),
    );
  }) as unknown as McpServer['registerResource'];
}
