import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setupTrust } from '../setup.js';

const roots: string[] = [];

function fixture(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'git-mcp-setup-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function fakeServer() {
  const registerTool = vi.fn();
  const registerResource = vi.fn();
  const approval = { getClientCapabilities: vi.fn(), elicitInput: vi.fn() };
  const server = { registerTool, registerResource, server: approval } as unknown as McpServer;
  return { server, registerTool, registerResource };
}

describe('setupTrust', () => {
  it('does not register anything when disabled', () => {
    const { server, registerTool, registerResource } = fakeServer();
    setupTrust(server, { enabled: false });
    expect(registerTool).not.toHaveBeenCalled();
    expect(registerResource).not.toHaveBeenCalled();
  });

  it('installs the gate and registers git_trust when enabled', () => {
    const root = fixture();
    const { server, registerTool } = fakeServer();
    setupTrust(server, { enabled: true, trustedPaths: [root], storePath: path.join(root, 'trust.json') });
    expect(registerTool).toHaveBeenCalledOnce();
    expect(registerTool.mock.calls[0][0]).toBe('git_trust');
  });
});
