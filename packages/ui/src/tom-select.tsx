'use client';

import 'tom-select/dist/css/tom-select.default.css';

import { cn } from 'cn';
import { type ComponentProps, type ReactElement, useLayoutEffect, useRef } from 'react';
import TomSelectInstance from 'tom-select';

type TomSelectProps = Omit<ComponentProps<'select'>, 'size'> & {
  size?: 'sm' | 'default';
  placeholder?: string;
  autoOpen?: boolean;
  onClose?: () => void;
};

export function TomSelect({
  className,
  size = 'default',
  placeholder,
  autoOpen,
  onClose,
  ref,
  ...props
}: TomSelectProps): ReactElement {
  const fieldRef = useRef<HTMLSelectElement>(null);
  const hostRef = useRef<HTMLSelectElement>(null);
  const syncRef = useRef<(() => void) | null>(null);
  const pendingValue = useRef<string | undefined>(undefined);
  const settings = useRef({ placeholder, onClose, autoOpen });

  useLayoutEffect(() => {
    settings.current = { placeholder, onClose, autoOpen };
    syncRef.current?.();
  });

  useLayoutEffect(() => {
    const field = fieldRef.current!;
    const host = hostRef.current!;
    const instance = new TomSelectInstance(host, {
      maxItems: field.multiple ? null : 1,
      plugins: field.multiple ? ['remove_button'] : [],
      allowEmptyOption: true,
      create: false,
      sortField: [{ field: '$order' }],
      placeholder: settings.current.placeholder ?? 'Select…',
      onChange: () => {
        if (field.multiple) {
          const selected = new Set(instance.items);
          for (const option of field.options) option.selected = selected.has(option.value);
        } else {
          field.value = instance.items[0] ?? '';
        }
        field.dispatchEvent(new Event('change', { bubbles: true }));
        queueMicrotask(() => syncRef.current?.());
      },
      onBlur: () => field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })),
      onDropdownClose: () => settings.current.onClose?.(),
    });

    const { control_input: input, dropdown, dropdown_content: list } = instance;
    let optionSnapshot = '';
    const valueProperty = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!;
    const sync = (): void => {
      const groups = Array.from(field.querySelectorAll('optgroup'));
      const options = Array.from(field.options)
        .filter((option) => !option.hidden)
        .map((option) => ({
          value: option.value,
          text: option.label,
          disabled: option.disabled || option.parentElement?.matches('optgroup:disabled'),
          optgroup: groups.includes(option.parentElement as HTMLOptGroupElement)
            ? String(groups.indexOf(option.parentElement as HTMLOptGroupElement))
            : undefined,
        }));
      const groupData = groups.map((group, index) => ({
        value: String(index),
        label: group.label,
        disabled: group.disabled,
      }));
      const snapshot = JSON.stringify([options, groupData]);
      const optionsChanged = snapshot !== optionSnapshot;
      if (optionsChanged) {
        optionSnapshot = snapshot;
        instance.clear(true);
        instance.clearOptions();
        instance.clearOptionGroups();
        groupData.forEach((group) => instance.addOptionGroup(group.value, group));
        instance.addOptions(options);
      }
      if (
        pendingValue.current !== undefined &&
        options.some((option) => option.value === pendingValue.current)
      ) {
        valueProperty.set!.call(field, pendingValue.current);
        pendingValue.current = undefined;
      }
      const values = Array.from(field.selectedOptions)
        .filter((option) => !option.hidden)
        .map((option) => option.value);
      if (
        values.length !== instance.items.length ||
        values.some((value, index) => value !== instance.items[index])
      ) {
        instance.setValue(values, true);
      }
      if (optionsChanged && instance.isOpen) instance.refreshOptions(false);
      instance.settings.placeholder = settings.current.placeholder ?? 'Select…';
      instance.inputState();
      if (field.matches(':disabled')) instance.disable();
      else instance.enable();
      input.tabIndex = instance.isDisabled ? -1 : Number(field.dataset.tabIndex ?? 0);
      const label =
        field.getAttribute('aria-label') ??
        Array.from(field.labels ?? [], (element) => {
          const copy = element.cloneNode(true) as HTMLLabelElement;
          copy.querySelectorAll('[data-slot="select"]').forEach((control) => control.remove());
          return copy.textContent?.trim();
        })
          .filter(Boolean)
          .join(' ');
      const description = field.getAttribute('aria-describedby');
      const labelledBy = field.getAttribute('aria-labelledby');
      const invalid = field.getAttribute('aria-invalid');
      for (const [name, value] of Object.entries({
        'aria-label': label,
        'aria-labelledby': labelledBy,
        'aria-describedby': description,
        'aria-invalid': invalid,
        'aria-required': field.required ? 'true' : null,
        'aria-disabled': instance.isDisabled ? 'true' : null,
      })) {
        if (value) input.setAttribute(name, value);
        else input.removeAttribute(name);
      }
    };

    const form = field.form;
    const reset = (): void => {
      pendingValue.current = undefined;
      queueMicrotask(() => syncRef.current?.());
    };
    form?.addEventListener('reset', reset);
    const forwardFocus = (): void => instance.focus();
    field.addEventListener('focus', forwardFocus);

    // A top-layer dropdown stays within the dialog's DOM for focus and pointer handling,
    // while escaping transformed and scrolling ancestors.
    const usePopover = typeof dropdown.showPopover === 'function';
    if (usePopover) dropdown.setAttribute('popover', 'manual');
    const position = (): void => {
      const rect = instance.control.getBoundingClientRect();
      const viewport = window.visualViewport;
      const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
      const above = rect.top - (viewport?.offsetTop ?? 0);
      const below = bottom - rect.bottom;
      const openAbove = below < Math.min(list.scrollHeight, 200) && above > below;
      list.style.maxHeight = `${Math.max(0, Math.min(200, (openAbove ? above : below) - 8))}px`;
      if (usePopover) {
        const width = Math.min(Math.max(rect.width, 140), window.innerWidth - 16);
        Object.assign(dropdown.style, {
          position: 'fixed',
          margin: '0',
          inset: 'auto',
          width: `${width}px`,
          left: `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`,
          top: `${openAbove ? Math.max(0, rect.top - dropdown.offsetHeight) : rect.bottom}px`,
        });
      } else {
        dropdown.style.top = openAbove ? 'auto' : '100%';
        dropdown.style.bottom = openAbove ? '100%' : 'auto';
      }
    };
    const stopPositioning = (): void => {
      if (usePopover && dropdown.matches(':popover-open')) dropdown.hidePopover();
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('resize', position);
    };
    instance.on('dropdown_open', () => {
      if (usePopover) dropdown.showPopover();
      position();
      window.addEventListener('scroll', position, true);
      window.addEventListener('resize', position);
      window.visualViewport?.addEventListener('resize', position);
    });
    instance.on('dropdown_close', stopPositioning);
    instance.on('type', position);

    syncRef.current = sync;
    sync();
    if (settings.current.autoOpen) instance.focus();

    return () => {
      syncRef.current = null;
      stopPositioning();
      field.removeEventListener('focus', forwardFocus);
      form?.removeEventListener('reset', reset);
      instance.destroy();
    };
  }, [props.multiple]);

  return (
    <div
      data-slot="select"
      data-size={size}
      className={cn(
        'relative w-fit min-w-0 [&_.ts-wrapper]:w-full',
        '[&_.ts-control]:min-h-9 [&_.ts-control]:rounded-md [&_.ts-control]:border-input [&_.ts-control]:bg-background [&_.ts-control]:text-sm [&_.ts-control]:text-foreground',
        '[&_.ts-dropdown]:z-50 [&_.ts-dropdown]:border-input [&_.ts-dropdown]:bg-popover [&_.ts-dropdown]:text-popover-foreground [&_.ts-dropdown_.active]:bg-accent [&_.ts-dropdown_.active]:text-accent-foreground',
        '[&_.ts-control_input]:text-inherit [&_.ts-wrapper.focus_.ts-control]:ring-2 [&_.ts-wrapper.focus_.ts-control]:ring-ring/50',
        size === 'sm' && '[&_.ts-control]:min-h-8',
        props['aria-invalid'] && '[&_.ts-control]:border-destructive',
        className,
      )}
    >
      <select
        {...props}
        ref={(field) => {
          fieldRef.current = field;
          if (field && !Object.prototype.hasOwnProperty.call(field, 'value')) {
            // Form registration can write the saved value before its options have loaded.
            const { get, set } = Object.getOwnPropertyDescriptor(
              HTMLSelectElement.prototype,
              'value',
            )!;
            Object.defineProperty(field, 'value', {
              configurable: true,
              get: () => get!.call(field),
              set: (value: string) => {
                set!.call(field, value);
                pendingValue.current = value && field.value !== value ? value : undefined;
                queueMicrotask(() => syncRef.current?.());
              },
            });
          }
          if (typeof ref === 'function') return ref(field);
          if (ref) ref.current = field;
        }}
        onBlur={(event) => {
          if (event.relatedTarget?.getAttribute('role') !== 'combobox') props.onBlur?.(event);
        }}
        aria-hidden="true"
        className="pointer-events-none absolute size-px opacity-0"
        data-tab-index={props.tabIndex}
        tabIndex={-1}
      />
      <select ref={hostRef} aria-hidden="true" multiple={props.multiple} hidden />
    </div>
  );
}

export const TomSelectOption = 'option';
export const TomSelectOptGroup = 'optgroup';
