// @vitest-environment node
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newCircuitConfig } from '../local/workspaceFile.js';

beforeEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
});

const circuit = (id: string) => ({ id, name: id, serviceTarget: `${id}-api`, config: newCircuitConfig() });
const quota = () => new DOMException('The quota has been exceeded.', 'QuotaExceededError');

describe('storage write failures', () => {
  it('explains a full quota and any other failed write, and says to export a backup and free space', async () => {
    const { writeFailure, StorageWriteError } = await import('../local/workspace.js');
    const full = writeFailure(quota());
    expect(full).toBeInstanceOf(StorageWriteError);
    expect(full.message).toMatch(/no space left/);
    expect(full.message).toMatch(/Export a backup/);
    expect(full.message).toMatch(/free some space/);
    expect(full.message).toMatch(/What you see here is unchanged/);

    const other = writeFailure(new Error('disk on fire'));
    expect(other.message).toMatch(/could not save this change/);
    expect(other.message).toMatch(/Export a backup/);
    expect(other.message).not.toMatch(/disk on fire/);
    expect(writeFailure(full)).toBe(full);
  });

  it('turns a quota error while saving the mode into that message', async () => {
    const storage = await import('../local/workspace.js');
    await storage.loadMode();
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw quota(); });
    await expect(storage.saveMode('workspace')).rejects.toThrow(/no space left to save your workspace/);
    vi.restoreAllMocks();
    expect(await storage.loadMode()).toBe('sample');
  });

  it('keeps the saved workspace and the screen state when a save fails, then saves once space is back', async () => {
    const store = await import('../local/circuitWorkspace.js');
    await store.initializeWorkspace();
    await store.upsertCircuit(circuit('checkout'));
    const before = store.workspaceState();

    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw quota(); });
    await expect(store.upsertCircuit(circuit('search'))).rejects.toThrow(/Export a backup/);
    expect(store.workspaceState().data).toBe(before.data);
    expect(store.workspaceState().data?.circuits.map((entry) => entry.id)).toEqual(['checkout']);

    vi.restoreAllMocks();
    await store.upsertCircuit(circuit('search'));
    expect(store.workspaceState().data?.circuits.map((entry) => entry.id)).toEqual(['checkout', 'search']);
    const storage = await import('../local/workspace.js');
    const saved = await storage.loadWorkspace<{ data: { circuits: Array<{ id: string }> } }>();
    expect(saved?.data.data.circuits.map((entry) => entry.id)).toEqual(['checkout', 'search']);
  });
});

describe('asking the browser to keep the data', () => {
  function stubStorage(persist: () => Promise<boolean>, persisted: () => Promise<boolean> = async () => false) {
    const manager = { persist: vi.fn(persist), persisted: vi.fn(persisted) };
    vi.stubGlobal('navigator', { storage: manager });
    return manager;
  }

  it('asks once after the first successful save and records a yes', async () => {
    const manager = stubStorage(async () => true);
    const store = await import('../local/circuitWorkspace.js');
    await store.initializeWorkspace();
    expect(store.workspaceState().persistence).toBe('unknown');
    expect(manager.persist).not.toHaveBeenCalled();
    await store.upsertCircuit(circuit('checkout'));
    await vi.waitFor(() => expect(store.workspaceState().persistence).toBe('granted'));
    await store.upsertCircuit(circuit('search'));
    expect(manager.persist).toHaveBeenCalledTimes(1);
  });

  it('records a no, and does not ask when a save fails', async () => {
    const manager = stubStorage(async () => false);
    const store = await import('../local/circuitWorkspace.js');
    await store.initializeWorkspace();
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw quota(); });
    await expect(store.upsertCircuit(circuit('checkout'))).rejects.toThrow();
    vi.restoreAllMocks();
    expect(manager.persist).not.toHaveBeenCalled();
    await store.upsertCircuit(circuit('checkout'));
    await vi.waitFor(() => expect(store.workspaceState().persistence).toBe('denied'));
  });

  it('does not ask again when the data is already protected, and copes with browsers that cannot be asked', async () => {
    const storage = await import('../local/workspace.js');
    const manager = stubStorage(async () => true, async () => true);
    expect(await storage.requestPersistence()).toBe('granted');
    expect(manager.persist).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', {});
    expect(await storage.requestPersistence()).toBe('unsupported');
    vi.stubGlobal('navigator', { storage: { persist: async () => { throw new Error('blocked'); } } });
    expect(await storage.requestPersistence()).toBe('unsupported');
  });
});
