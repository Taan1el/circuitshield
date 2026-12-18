import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CircuitManager } from '../components/CircuitManager.js';
import { IncidentLab } from '../components/IncidentLab.js';
import { WorkspaceBar } from '../components/WorkspaceBar.js';
import {
  chooseWorkspaceMode,
  dismissNotice,
  initializeWorkspace,
  removeWorkspace,
  replaceWorkspaceData,
  resetSampleTuning,
  upsertCircuit,
  workspaceState,
} from '../local/circuitWorkspace.js';
import { defaultTuning, newCircuitConfig, type CircuitSpec } from '../local/workspaceFile.js';
import { axe } from './axe.js';

const circuit = (id: string, name: string): CircuitSpec => ({ id, name, serviceTarget: `${id}-api`, config: newCircuitConfig() });
const one = circuit('one', 'One');
const two = circuit('two', 'Two');
const three = circuit('three', 'Three');

const persist = vi.fn(async () => true);

beforeEach(async () => {
  Object.defineProperty(navigator, 'storage', { value: { persist, persisted: async () => false }, configurable: true });
  await initializeWorkspace();
  await removeWorkspace();
  await chooseWorkspaceMode('sample');
  resetSampleTuning();
  dismissNotice();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Renders the manager the way the console does: from the saved workspace, so a removal updates the list. */
function ManagerFromWorkspace() {
  const circuits = workspaceState().data?.circuits ?? [];
  return <CircuitManager circuits={circuits} />;
}

describe('where focus goes after a removal', () => {
  it('moves to the next circuit, then to the previous one, then to the heading when none are left', async () => {
    const user = userEvent.setup();
    await replaceWorkspaceData({ circuits: [one, two, three], tuning: defaultTuning() });
    const { rerender } = render(<ManagerFromWorkspace />);
    const removeCircuit = async (name: string) => {
      await user.click(screen.getByRole('button', { name: `Remove ${name}` }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove circuit' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      rerender(<ManagerFromWorkspace />);
    };

    await removeCircuit('One');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove Two' })).toHaveFocus());
    await removeCircuit('Three');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove Two' })).toHaveFocus());
    await removeCircuit('Two');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Your circuits' })).toHaveFocus());
    expect(document.body).not.toHaveFocus();
  });

  it('returns focus to the Remove button when the dialog is cancelled', async () => {
    const user = userEvent.setup();
    await replaceWorkspaceData({ circuits: [one], tuning: defaultTuning() });
    render(<ManagerFromWorkspace />);
    await user.click(screen.getByRole('button', { name: 'Remove One' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Remove One' })).toHaveFocus();
  });

  it('moves to the data source control after the workspace is cleared', async () => {
    const user = userEvent.setup();
    await upsertCircuit(one);
    render(<WorkspaceBar />);
    await waitFor(() => expect(workspaceState().ready).toBe(true));
    await user.click(screen.getByRole('button', { name: 'Clear workspace' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clear workspace' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(screen.getByLabelText('Data source')).toHaveFocus());
  });

  it('moves to the compare button after set B is removed', async () => {
    const user = userEvent.setup();
    render(<IncidentLab persisted={false} />);
    await screen.findByRole('heading', { name: 'Result for Current' });
    await user.click(screen.getByRole('button', { name: 'Compare with another set' }));
    await user.click(await screen.findByRole('button', { name: 'Remove set B' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Compare with another set' })).toHaveFocus());
  });
});

describe('the add circuit form', () => {
  it('shows an error summary that takes focus and links to the field, and keeps what was typed', async () => {
    const user = userEvent.setup();
    render(<CircuitManager circuits={[]} />);
    await user.click(screen.getByRole('button', { name: 'Add circuit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a circuit' });
    await user.clear(within(dialog).getByLabelText('Service it protects'));
    await user.type(within(dialog).getByLabelText('Service it protects'), 'billing-grpc');
    await user.click(within(dialog).getByRole('button', { name: 'Add circuit' }));

    const summary = await within(dialog).findByRole('alert');
    expect(summary).toHaveFocus();
    expect(within(summary).getByRole('heading', { name: 'There is a problem' })).toBeInTheDocument();
    const link = within(summary).getByRole('link', { name: 'Enter a name for the circuit, for example Checkout API.' });
    // Same words beside the field, and the field is marked invalid.
    const field = within(dialog).getByLabelText('Name');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription('Enter a name for the circuit, for example Checkout API.');
    expect(within(dialog).getByLabelText('Service it protects')).toHaveValue('billing-grpc');

    await user.click(link);
    expect(field).toHaveFocus();
    expect(await axe(dialog)).toHaveNoViolations();

    // The summary goes away once the name is fixed.
    await user.type(field, 'Billing');
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('puts a failed save in the same summary and keeps the entered values', async () => {
    const user = userEvent.setup();
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); });
    render(<CircuitManager circuits={[]} />);
    await user.click(screen.getByRole('button', { name: 'Add circuit' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Name'), 'Billing API');
    await user.click(within(dialog).getByRole('button', { name: 'Add circuit' }));
    const summary = await within(dialog).findByRole('alert');
    await waitFor(() => expect(summary).toHaveFocus());
    expect(summary).toHaveTextContent('There is a problem');
    expect(summary).toHaveTextContent(/Export a backup/);
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Billing API');
    expect(workspaceState().data).toBeNull();
  });
});

describe('workspace status', () => {
  it('says plainly whether the browser agreed to keep the workspace', async () => {
    await upsertCircuit(one);
    await chooseWorkspaceMode('workspace');
    render(<WorkspaceBar />);
    expect(await screen.findByText('This browser has agreed to keep your workspace when it runs low on space.')).toBeInTheDocument();
  });
});
