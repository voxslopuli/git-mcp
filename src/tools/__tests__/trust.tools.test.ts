import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describe, expect, it, vi } from 'vitest';
import { TrustRequiredError, type TrustGate } from '../../trust/gate.js';
import { registerTrustTools } from '../trust.tools.js';

interface ToolResult {
  content?: Array<{ type: string; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

function setup() {
  const callbacks = new Map<string, (...args: unknown[]) => unknown>();
  const configs = new Map<string, { inputSchema?: Record<string, unknown> }>();
  const server = {
    registerTool: vi.fn(
      (name: string, config: { inputSchema?: Record<string, unknown> }, callback: (...args: unknown[]) => unknown) => {
        callbacks.set(name, callback);
        configs.set(name, config);
      },
    ),
  } as unknown as McpServer;
  const gate = {
    list: vi.fn().mockReturnValue(['/trusted']),
    request: vi.fn().mockResolvedValue(undefined),
    revoke: vi.fn().mockReturnValue({ repoPath: '/repo', stillTrusted: false }),
  } as unknown as TrustGate;
  registerTrustTools(server, gate);
  return { callbacks, configs, gate };
}

async function call(
  callbacks: Map<string, (...args: unknown[]) => unknown>,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  return (await callbacks.get('git_trust')!(args, {})) as ToolResult;
}

describe('git_trust', () => {
  it('exposes response_format in the tool schema', () => {
    const { configs } = setup();
    expect(configs.get('git_trust')?.inputSchema?.response_format).toBeDefined();
  });

  it('defaults response_format to markdown and accepts json', () => {
    const { configs } = setup();
    const schema = configs.get('git_trust')?.inputSchema?.response_format as { parse(value: unknown): unknown };
    expect(schema.parse(undefined)).toBe('markdown');
    expect(schema.parse('markdown')).toBe('markdown');
    expect(schema.parse('json')).toBe('json');
  });

  it('renders list results as Markdown by default', async () => {
    const { callbacks } = setup();
    const result = await call(callbacks, { action: 'list' });
    expect(result.content?.[0]?.text).toBe('Trusted repositories:\n- /trusted\n');
    expect(result.structuredContent).toEqual({ trustedPaths: ['/trusted'] });
  });

  it('renders list results as JSON when requested', async () => {
    const { callbacks } = setup();
    const result = await call(callbacks, { action: 'list', response_format: 'json' });
    expect(result.content?.[0]?.text).toBe(JSON.stringify({ trustedPaths: ['/trusted'] }, null, 2));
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
    expect(result.structuredContent).toEqual({ revoked: true, repoPath: '/repo', stillTrusted: false });
  });

  it('reports when a revocation leaves the repository trusted', async () => {
    const { callbacks, gate } = setup();
    vi.mocked(gate.revoke).mockReturnValue({ repoPath: '/repo', stillTrusted: true });
    const result = await call(callbacks, { action: 'revoke', repo_path: '/repo' });
    expect(result.structuredContent).toEqual({ revoked: false, repoPath: '/repo', stillTrusted: true });
    expect(result.content?.[0]?.text).toContain('still trusted');
  });

  it('returns a structured error for unexpected failures', async () => {
    const { callbacks, gate } = setup();
    vi.mocked(gate.request).mockRejectedValue(new Error('boom'));
    const result = await call(callbacks, { action: 'request', repo_path: '/repo' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent?.error).toMatchObject({
      message: 'boom',
      kind: 'unknown',
      category: 'git_error',
    });
  });

  it('returns a trust error when approval is denied', async () => {
    const { callbacks, gate } = setup();
    vi.mocked(gate.request).mockRejectedValue(new TrustRequiredError('/repo'));
    const result = await call(callbacks, { action: 'request', repo_path: '/repo' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent?.error).toMatchObject({ code: 'TRUST_REQUIRED' });
  });
});
