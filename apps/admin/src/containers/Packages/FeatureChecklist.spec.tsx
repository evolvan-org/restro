import { Feature } from '@rms/entitlements';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { FeatureChecklist } from './FeatureChecklist';

// jsdom has no PointerEvent, which the checkbox uses to forward clicks.
beforeAll(() => {
  window.PointerEvent ??= MouseEvent as typeof PointerEvent;
});
afterEach(cleanup);

function isLocked(checkbox: HTMLElement): boolean {
  return checkbox.getAttribute('aria-disabled') === 'true' || checkbox.matches(':disabled');
}

function renderChecklist(props: Partial<Parameters<typeof FeatureChecklist>[0]> = {}): jest.Mock {
  const onChange = jest.fn();
  render(
    <FeatureChecklist
      value={[Feature.WASTE]}
      saved={[Feature.WASTE]}
      isAllAccess={false}
      onChange={onChange}
      {...props}
    />,
  );
  return onChange;
}

describe('FeatureChecklist', () => {
  it('groups the add-on modules by area', () => {
    renderChecklist();

    const stock = within(screen.getByRole('group', { name: 'Stock and costs' }));
    expect(stock.getAllByRole('checkbox')).toHaveLength(4);
    expect(stock.getByRole('checkbox', { name: 'Waste' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(stock.getByRole('checkbox', { name: 'Margins' }).getAttribute('aria-checked')).toBe(
      'false',
    );
  });

  it('keeps core modules checked and locked', () => {
    renderChecklist();

    const core = within(screen.getByRole('group', { name: 'Core operations' }));
    const boxes = core.getAllByRole('checkbox');
    expect(boxes).toHaveLength(7);
    expect(boxes.every((box) => box.getAttribute('aria-checked') === 'true' && isLocked(box))).toBe(
      true,
    );
  });

  it('adds and removes modules', async () => {
    const onChange = renderChecklist();
    const user = userEvent.setup();

    await user.click(screen.getByRole('checkbox', { name: 'Margins' }));
    expect(onChange).toHaveBeenLastCalledWith([Feature.WASTE, Feature.MARGINS]);
    await user.click(screen.getByRole('checkbox', { name: 'Waste' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('locks every module on for an all-access package', async () => {
    const onChange = renderChecklist({ isAllAccess: true, value: [], saved: [] });

    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(22);
    expect(boxes.every((box) => box.getAttribute('aria-checked') === 'true' && isLocked(box))).toBe(
      true,
    );
    await userEvent.setup().click(screen.getByRole('checkbox', { name: 'Waste' }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
