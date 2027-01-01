import { chmodSync, mkdtempSync, mkdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TrustRegistry } from '../registry.js';

const roots: string[] = [];
const symlinkType = process.platform === 'win32' ? 'junction' : 'dir';

function fixture(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'git-mcp-trust-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('TrustRegistry', () => {
  it('trusts a configured folder and its descendants', () => {
    const root = fixture();
    const nested = path.join(root, 'repo', 'nested');
    mkdirSync(nested, { recursive: true });
    const registry = new TrustRegistry([root]);

    expect(registry.isTrusted(root)).toBe(true);
    expect(registry.isTrusted(nested)).toBe(true);
  });

  it('rejects paths outside trusted folders and outside-pointing symlinks', () => {
    const root = fixture();
    const outside = fixture();
    const escape = path.join(root, 'escape');
    symlinkSync(outside, escape, symlinkType);
    const registry = new TrustRegistry([root]);

    expect(registry.isTrusted(outside)).toBe(false);
    expect(registry.isTrusted(escape)).toBe(false);
  });

  it('canonicalizes symlink aliases within a trusted folder', () => {
    const root = fixture();
    const repo = path.join(root, 'repo');
    mkdirSync(repo);
    const alias = path.join(root, 'alias');
    symlinkSync(repo, alias, symlinkType);
    const registry = new TrustRegistry([root]);

    expect(registry.isTrusted(alias)).toBe(true);
  });

  it('trusts a path for the session and revokes the grant', () => {
    const root = fixture();
    const registry = new TrustRegistry();

    expect(registry.isTrusted(root)).toBe(false);
    registry.trust(root, 'session');
    expect(registry.isTrusted(root)).toBe(true);
    registry.revoke(root);
    expect(registry.isTrusted(root)).toBe(false);
  });

  it('keeps configured trust when a session grant is revoked', () => {
    const root = fixture();
    const registry = new TrustRegistry([root]);

    registry.trust(root, 'session');
    registry.revoke(root);
    expect(registry.isTrusted(root)).toBe(true);
  });

  it('persists always trust across registry instances', () => {
    const root = fixture();
    const store = path.join(root, 'trust.json');
    const first = new TrustRegistry([], store);
    first.trust(root, 'always');
    const second = new TrustRegistry([], store);
    expect(second.isTrusted(root)).toBe(true);
    expect(statSync(store).mode & 0o777).toBe(0o600);
  });

  it('revokes persistent trust', () => {
    const root = fixture();
    const store = path.join(root, 'trust.json');
    const registry = new TrustRegistry([], store);
    registry.trust(root, 'always');
    registry.revoke(root);
    expect(registry.isTrusted(root)).toBe(false);
    expect(new TrustRegistry([], store).isTrusted(root)).toBe(false);
  });

  it('does not trust a path when the persistent store cannot be written', () => {
    const root = fixture();
    const blocker = path.join(root, 'blocker');
    writeFileSync(blocker, 'not a directory');
    const store = path.join(blocker, 'trust.json');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const registry = new TrustRegistry([], store);
      expect(() => registry.trust(root, 'always')).toThrow(/EEXIST|not a directory|ENOTDIR/);
      expect(registry.isTrusted(root)).toBe(false);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'keeps a persistent grant when the revocation write fails',
    () => {
      const root = fixture();
      const storeDir = path.join(root, 'store');
      mkdirSync(storeDir);
      const store = path.join(storeDir, 'trust.json');
      const registry = new TrustRegistry([], store);
      registry.trust(root, 'always');

      chmodSync(storeDir, 0o500);
      try {
        expect(() => registry.revoke(root)).toThrow(/permission denied|EACCES/);
        expect(registry.isTrusted(root)).toBe(true);
      } finally {
        chmodSync(storeDir, 0o700);
      }
    },
  );

  it('treats a corrupt trust store as empty', () => {
    const root = fixture();
    const store = path.join(root, 'trust.json');
    writeFileSync(store, 'not json');
    const registry = new TrustRegistry([], store);
    expect(registry.isTrusted(root)).toBe(false);
  });

  it('treats a trust store with non-string entries as empty', () => {
    const root = fixture();
    const store = path.join(root, 'trust.json');
    writeFileSync(store, JSON.stringify([root, 42]));
    const registry = new TrustRegistry([], store);
    expect(registry.isTrusted(root)).toBe(false);
  });
});
