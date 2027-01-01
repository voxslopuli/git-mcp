import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalServer } from '../approval.js';
import { installTrustGate, TrustGate } from '../gate.js';
import { TrustRegistry } from '../registry.js';

const roots: string[] = [];

function fixture(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'git-mcp-gate-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function approvalServer(result: unknown): ApprovalServer {
  return {
    getClientCapabilities: () => ({ elicitation: { form: {} } }),
    elicitInput: vi.fn().mockResolvedValue(result),
  } as unknown as ApprovalServer;
}

function makeGate(root: string, result: unknown, enabled = true) {
  const registry = new TrustRegistry([], path.join(root, 'trust.json'));
  const server = approvalServer(result);
  return { gate: new TrustGate(registry, server, enabled), server };
}

describe('TrustGate', () => {
  it('denies an untrusted tool before calling its handler', async () => {
    const root = fixture();
    const { gate } = makeGate(root, { action: 'decline' });
    const handler = vi.fn(async (_args: { repo_path?: string }, _extra: unknown) => ({ ok: true }));
    const wrapped = gate.wrapTool('git_status', handler);

    const result = await wrapped({ repo_path: root }, {});
    expect(result).toMatchObject({ isError: true, structuredContent: { error: { code: 'TRUST_REQUIRED' } } });
    expect(handler).not.toHaveBeenCalled();
  });

  it('allows a configured trusted descendant', async () => {
    const root = fixture();
    const nested = path.join(root, 'repo');
    mkdirSync(nested);
    const registry = new TrustRegistry([root], path.join(root, 'trust.json'));
    const gate = new TrustGate(registry, approvalServer({ action: 'decline' }), true);

    await expect(gate.authorize(nested)).resolves.toBeUndefined();
  });

  it('reuses a session approval', async () => {
    const root = fixture();
    const { gate, server } = makeGate(root, {
      action: 'accept',
      content: { approve: true, scope: 'session' },
    });

    await gate.authorize(root);
    await gate.authorize(root);
    expect(server.elicitInput).toHaveBeenCalledOnce();
  });

  it('caches denial', async () => {
    const root = fixture();
    const { gate, server } = makeGate(root, { action: 'decline' });

    await expect(gate.authorize(root)).rejects.toMatchObject({ code: 'TRUST_REQUIRED' });
    await expect(gate.authorize(root)).rejects.toMatchObject({ code: 'TRUST_REQUIRED' });
    expect(server.elicitInput).toHaveBeenCalledOnce();
  });

  it('deduplicates concurrent approval requests', async () => {
    const root = fixture();
    const { gate, server } = makeGate(root, {
      action: 'accept',
      content: { approve: true, scope: 'session' },
    });

    await Promise.all([gate.authorize(root), gate.authorize(root)]);
    expect(server.elicitInput).toHaveBeenCalledOnce();
  });

  it('denies a resource before reading it', async () => {
    const root = fixture();
    const { gate } = makeGate(root, { action: 'decline' });
    const handler = vi.fn(async (_uri: URL, _variables: { repo_path?: string }, _extra: unknown) => ({
      contents: [],
    }));
    const wrapped = gate.wrapResource(handler);

    const result = await wrapped(new URL('git+repo://status/repo'), { repo_path: root }, {});
    expect(result).toMatchObject({ contents: [{ mimeType: 'application/json' }] });
    expect(handler).not.toHaveBeenCalled();
  });

  it('passes through when disabled and for exempt tools', async () => {
    const root = fixture();
    const { gate, server } = makeGate(root, { action: 'decline' }, false);
    const handler = vi.fn(async (_args: { repo_path?: string }, _extra: unknown) => ({ ok: true }));

    await expect(gate.wrapTool('git_status', handler)({ repo_path: root }, {})).resolves.toEqual({ ok: true });
    expect(server.elicitInput).not.toHaveBeenCalled();
  });

  it('installs the gate at the registration boundary', async () => {
    const root = fixture();
    const { gate } = makeGate(root, { action: 'decline' });
    const callbacks = new Map<string, (...args: unknown[]) => unknown>();
    const resourceCallbacks = new Map<string, (...args: unknown[]) => unknown>();
    const server = {
      registerTool: vi.fn((name: string, _config: unknown, callback: (...args: unknown[]) => unknown) => {
        callbacks.set(name, callback);
      }),
      registerResource: vi.fn(
        (name: string, _uri: unknown, _config: unknown, callback: (...args: unknown[]) => unknown) => {
          resourceCallbacks.set(name, callback);
        },
      ),
    } as unknown as McpServer;
    const handler = vi.fn(async (_args: { repo_path?: string }, _extra: unknown) => ({ ok: true }));

    installTrustGate(server, gate);
    (server.registerTool as unknown as (name: string, config: unknown, callback: unknown) => unknown)(
      'git_status',
      {},
      handler,
    );
    const result = await callbacks.get('git_status')!({ repo_path: root }, {});

    expect(result).toMatchObject({ isError: true });
    expect(handler).not.toHaveBeenCalled();

    const resourceHandler = vi.fn(async () => ({ contents: [] }));
    (server.registerResource as unknown as (name: string, uri: unknown, config: unknown, callback: unknown) => unknown)(
      'git_repo_status',
      {},
      {},
      resourceHandler,
    );
    const resourceResult = await resourceCallbacks.get('git_repo_status')!(
      new URL('git+repo://status/repo'),
      { repo_path: root },
      {},
    );
    expect(resourceResult).toMatchObject({ contents: [{ mimeType: 'application/json' }] });
    expect(resourceHandler).not.toHaveBeenCalled();
  });

  it('denies git_flow before executing its handler', async () => {
    const root = fixture();
    const { gate } = makeGate(root, { action: 'decline' });
    const handler = vi.fn(async (_args: { repo_path?: string }, _extra: unknown) => ({ ok: true }));

    const result = await gate.wrapTool('git_flow', handler)({ repo_path: root }, {});
    expect(result).toMatchObject({ isError: true });
    expect(handler).not.toHaveBeenCalled();
  });
});
