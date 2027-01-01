import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

interface JsonRpcMessage {
  jsonrpc: '2.0';
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

interface ToolResult {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content?: Array<{ type: string; text: string }>;
}

const newline = String.fromCharCode(10);
const children: ChildProcess[] = [];
const roots: string[] = [];

afterEach(() => {
  for (const child of children.splice(0)) {
    child.kill('SIGTERM');
  }
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

class TestClient {
  private buffer = '';
  private nextId = 1;
  private readonly waiters = new Map<
    number | string,
    {
      resolve: (value: JsonRpcMessage) => void;
      reject: (reason: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
  readonly elicitationRequests: JsonRpcMessage[] = [];

  constructor(
    private readonly child: ChildProcess,
    private readonly decision: 'accept' | 'decline',
  ) {
    this.child.stdout?.on('data', (chunk: Buffer) => {
      this.onData(chunk);
    });
  }

  request(method: string, params: Record<string, unknown>): Promise<JsonRpcMessage> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(id);
        reject(new Error('Timed out waiting for ' + method));
      }, 15000);
      this.waiters.set(id, { resolve, reject, timer });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string): void {
    this.write({ jsonrpc: '2.0', method });
  }

  private write(message: JsonRpcMessage): void {
    if (!this.child.stdin) {
      throw new Error('Server stdin is unavailable');
    }
    this.child.stdin.write(JSON.stringify(message) + newline);
  }

  private onData(chunk: Buffer): void {
    this.buffer += chunk.toString();
    const lines = this.buffer.split(newline);
    this.buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) {
        continue;
      }
      let message: JsonRpcMessage;
      try {
        message = JSON.parse(line) as JsonRpcMessage;
      } catch {
        continue;
      }
      if (message.method === 'elicitation/create') {
        if (message.id === undefined) {
          continue;
        }
        this.elicitationRequests.push(message);
        const result =
          this.decision === 'accept'
            ? { action: 'accept', content: { approve: true, scope: 'session' } }
            : { action: 'decline' };
        this.write({ jsonrpc: '2.0', id: message.id, result });
        continue;
      }
      if (message.id === undefined || message.method) {
        continue;
      }
      const waiter = this.waiters.get(message.id);
      if (waiter) {
        clearTimeout(waiter.timer);
        this.waiters.delete(message.id);
        waiter.resolve(message);
      }
    }
  }
}

async function startServer(decision: 'accept' | 'decline'): Promise<TestClient> {
  const root = mkdtempSync(path.join(tmpdir(), 'git-mcp-trust-e2e-'));
  roots.push(root);
  const child = spawn('node', ['--import', 'tsx/esm', 'src/index.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      GIT_REQUIRE_TRUST: 'true',
      GIT_TRUSTED_PATHS: '',
      GIT_TRUST_STORE: path.join(root, 'trusted.json'),
    },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  children.push(child);
  const client = new TestClient(child, decision);
  const initialized = await client.request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: { elicitation: { form: {} } },
    clientInfo: { name: 'trust-e2e-client', version: '0.0.0' },
  });
  if (initialized.error) {
    throw new Error('initialize failed: ' + initialized.error.message);
  }
  client.notify('notifications/initialized');
  return client;
}

async function callTool(client: TestClient, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const response = await client.request('tools/call', { name, arguments: args });
  if (response.error) {
    throw new Error('Tool call failed: ' + response.error.message);
  }
  return response.result as ToolResult;
}

describe('MCP repository trust E2E', () => {
  it('approves once and reuses session trust', async () => {
    const client = await startServer('accept');
    const list = await client.request('tools/list', {});
    const tools = list.result as { tools: Array<{ name: string }> };
    expect(tools.tools.map(tool => tool.name)).toContain('git_trust');

    const args = { repo_path: process.cwd(), action: 'status', response_format: 'json' };
    const first = await callTool(client, 'git_status', args);
    expect(client.elicitationRequests).toHaveLength(1);
    expect(first.isError).not.toBe(true);
    expect(first.content?.[0]?.text).toBeTruthy();

    const second = await callTool(client, 'git_status', args);
    expect(client.elicitationRequests).toHaveLength(1);
    expect(second.isError).not.toBe(true);

    const trust = await callTool(client, 'git_trust', { action: 'list' });
    expect(trust.structuredContent?.trustedPaths).toContain(realpathSync(process.cwd()));

    const trustJson = await callTool(client, 'git_trust', { action: 'list', response_format: 'json' });
    expect(JSON.parse(trustJson.content?.[0]?.text ?? '{}')).toEqual({ trustedPaths: [realpathSync(process.cwd())] });

    const trustMarkdown = await callTool(client, 'git_trust', { action: 'list', response_format: 'markdown' });
    expect(trustMarkdown.content?.[0]?.text).toContain('Trusted repositories:');
  });

  it('fails closed when approval is declined', async () => {
    const client = await startServer('decline');
    const args = { repo_path: process.cwd(), action: 'status', response_format: 'json' };

    const first = await callTool(client, 'git_status', args);
    expect(first).toMatchObject({ isError: true, structuredContent: { error: { code: 'TRUST_REQUIRED' } } });

    const second = await callTool(client, 'git_status', args);
    expect(client.elicitationRequests).toHaveLength(1);
    expect(second).toMatchObject({ isError: true, structuredContent: { error: { code: 'TRUST_REQUIRED' } } });
  });
});
