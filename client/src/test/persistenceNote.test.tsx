import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { WorkspaceBar } from '../components/WorkspaceBar.js';
import { chooseWorkspaceMode, upsertCircuit } from '../local/circuitWorkspace.js';
import { newCircuitConfig } from '../local/workspaceFile.js';

afterEach(cleanup);

describe('workspace status when the browser declines to keep the data', () => {
  it('says the workspace may be removed and points to an export', async () => {
    const persist = vi.fn(async () => false);
    Object.defineProperty(navigator, 'storage', { value: { persist, persisted: async () => false }, configurable: true });
    await upsertCircuit({ id: 'one', name: 'One', serviceTarget: 'one-api', config: newCircuitConfig() });
    await chooseWorkspaceMode('workspace');
    render(<WorkspaceBar />);
    expect(await screen.findByText('This browser may remove your workspace when it runs low on space. Export a backup to keep a copy.')).toBeInTheDocument();
    expect(persist).toHaveBeenCalledTimes(1);
  });
});
