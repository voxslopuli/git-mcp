import { describe, expect, it, vi } from 'vitest';
import { requestApproval, type ApprovalServer } from '../approval.js';
import { browserApproval } from '../browser.js';

vi.mock('../browser.js', () => ({
  browserApproval: vi.fn().mockResolvedValue('denied'),
}));

const formCapabilities = { elicitation: { form: {} } };

function fakeServer(capabilities: unknown, result: unknown): ApprovalServer {
  return {
    getClientCapabilities: vi.fn().mockReturnValue(capabilities),
    elicitInput: vi.fn().mockResolvedValue(result),
  } as unknown as ApprovalServer;
}

describe('requestApproval', () => {
  it('accepts session approval', async () => {
    const server = fakeServer(formCapabilities, {
      action: 'accept',
      content: { approve: true, scope: 'session' },
    });

    await expect(requestApproval('/repo', server)).resolves.toBe('session');
    expect(server.elicitInput).toHaveBeenCalledOnce();
  });

  it('accepts persistent approval', async () => {
    const server = fakeServer(formCapabilities, {
      action: 'accept',
      content: { approve: true, scope: 'always' },
    });

    await expect(requestApproval('/repo', server)).resolves.toBe('always');
  });

  it('denies decline without using fallback', async () => {
    const server = fakeServer(formCapabilities, { action: 'decline' });
    const fallback = vi.fn();

    await expect(requestApproval('/repo', server, { fallback })).resolves.toBe('denied');
    expect(fallback).not.toHaveBeenCalled();
  });

  it('uses fallback when form capability is missing', async () => {
    const server = fakeServer({}, { action: 'accept' });
    const fallback = vi.fn().mockResolvedValue('denied');

    await expect(requestApproval('/repo', server, { fallback })).resolves.toBe('denied');
    expect(fallback).toHaveBeenCalledWith('/repo');
    expect(server.elicitInput).not.toHaveBeenCalled();
  });

  it('uses fallback when elicitation fails', async () => {
    const server = fakeServer(formCapabilities, undefined);
    vi.mocked(server.elicitInput).mockRejectedValue(new Error('unsupported'));
    const fallback = vi.fn().mockResolvedValue('session');

    await expect(requestApproval('/repo', server, { fallback })).resolves.toBe('session');
    expect(fallback).toHaveBeenCalledWith('/repo');
  });

  it('uses browser fallback by default when form capability is missing', async () => {
    const server = fakeServer({}, { action: 'accept' });

    await expect(requestApproval('/repo', server)).resolves.toBe('denied');
    expect(browserApproval).toHaveBeenCalledWith('/repo');
  });
});
