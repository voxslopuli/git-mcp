import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describe, expect, it, vi } from 'vitest';
import { TrustRequiredError, type TrustGate } from '../../trust/gate.js';
import { registerTrustTools } from '../trust.tools.js';

interface ToolResult {
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

function setup() {
  const callbacks = new Map<string, (...args: unknown[]) => unknown>();
  const server = {
    registerTool: vi.fn((name: string, _config: unknown, callback: (...args: unknown[]) => unknown) => {
      callbacks.set(name, callback);
    }),
  } as unknown as McpServer;
  const gate = {
    list: vi.fn().mockReturnValue(['/trusted']),
    request: vi.fn().mockResolvedValue(undefined),
    revoke: vi.fn(),
  } as unknown as TrustGate;
  registerTrustTools(server, gate);
  return { callbacks, gate };
}

async function call(
  callbacks: Map<string, (...args: unknown[]) => unknown>,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  return (await callbacks.get('git_trust')!(args, {})) as ToolResult;
}

describe('git_trust', () => {
  it('lists trusted paths', async () => {
    const { callbacks } = setup();
    const result = await call(callbacks, { action: 'list' });
    expect(result.structuredContent).toEqual({ trustedPaths: ['/trusted'] });
  });

  it('requests approval for a repository', async () => {
    const { callbacks, gate } = setup();
    const result = await call(callbacks, { action: 'request', repo_path: '/repo' });
    expect(gate.request).toHaveBeenCalledWith('/repo');
    expect(result.structuredContent).toEqual({ trusted: true });
  });

  it('revokes a grant', async () => {
    const { callbacks, gate } = setup();
    const result = await call(callbacks, { action: 'revoke', repo_path: '/repo' });
    expect(gate.revoke).toHaveBeenCalledWith('/repo');
    expect(result.structuredContent).toEqual({ revoked: true });
  });

  it('returns a trust error when approval is denied', async () => {
    const { callbacks, gate } = setup();
    vi.mocked(gate.request).mockRejectedValue(new TrustRequiredError('/repo'));
    const result = await call(callbacks, { action: 'request', repo_path: '/repo' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent?.error).toMatchObject({ code: 'TRUST_REQUIRED' });
  });
});
