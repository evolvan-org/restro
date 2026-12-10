'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type CreateTableRequest,
  createTableRequestSchema,
  getTableStatusTransition,
  type RestaurantTable,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { isAxiosError } from 'axios';
import { type ReactElement, useState } from 'react';
import { type Resolver, useForm } from 'react-hook-form';

import TableStatusDialog, { type StatusChange } from '@/components/TableStatusDialog';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import usePermissions from '@/hooks/auth/usePermissions';
import useTableStatusTransition from '@/hooks/useTableStatusTransition';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  getTable,
  useCaptainOptions,
  useCreateTable,
  useTableOptions,
  useUpdateTable,
} from '@/services/api/requests/tables';
import { useHideSidePane } from '@/store/hooks/sidepane';

export type TableFormSidePaneProps = {
  table?: RestaurantTable;
  onCancel?: () => void;
};

const FORM_ID = 'table-form';

export default function TableFormSidePane({
  table: initialTable,
  onCancel,
}: TableFormSidePaneProps): ReactElement {
  const [table, setTable] = useState(initialTable);
  const [statusChange, setStatusChange] = useState<StatusChange | null>(null);
  const isEdit = table !== undefined;
  const options = useTableOptions(true);
  const { mutateAsync: createTable, isPending: isCreating } = useCreateTable();
  const { mutateAsync: updateTable, isPending: isUpdating } = useUpdateTable();
  const statusTransition = useTableStatusTransition();
  const { can } = usePermissions();
  const canChangeStatus = can(Permission.TABLE_UPDATE_STATUS) && table?.canUpdateStatus;
  const canConfigure = can(Permission.RESTAURANT_WRITE);
  const isStatusOnly = isEdit && !canConfigure;
  // Captains are saved through the table update call, which needs restaurant:write.
  const canAssignCaptain = canConfigure && can(Permission.TABLE_ASSIGN_CAPTAIN);
  const captains = useCaptainOptions(canAssignCaptain);
  const hideSidePane = useHideSidePane();

  const form = useForm<CreateTableRequest>({
    // Validate the full form; submit configuration and status using their separate contracts.
    resolver: zodResolver(createTableRequestSchema) as Resolver<CreateTableRequest>,
    defaultValues: {
      tableNumber: table?.tableNumber ?? '',
      capacity: table?.capacity ?? 2,
      sectionId: table?.section.id ?? '',
      currentStatusId: table?.currentStatus.id ?? '',
      captainUserId: table?.captainUserId ?? null,
    },
  });
  const { errors, isDirty } = form.formState;
  const onSubmit = form.handleSubmit(async (values) => {
    let detailsSaved = false;
    try {
      if (table) {
        const { currentStatusId, captainUserId, ...details } = values;
        const captainChanged = canAssignCaptain && (captainUserId ?? null) !== table.captainUserId;
        const statusChanged = currentStatusId !== table.currentStatus.id;
        const target = options.data?.statuses.find((status) => status.id === currentStatusId);
        if (statusChanged && (!canChangeStatus || !target)) {
          form.setError('currentStatusId', { message: 'Select an active status.' });
          return;
        }
        if (statusChanged && target && !can(Permission.RESERVATION_WRITE)) {
          const transition = getTableStatusTransition(table.currentStatus.code, target.code);
          if (transition === 'RESERVATION' || transition === 'WALK_IN') {
            form.setError('currentStatusId', { message: 'Guest intake permission is required.' });
            return;
          }
        }
        const configurationChanged =
          details.tableNumber !== table.tableNumber ||
          details.capacity !== table.capacity ||
          details.sectionId !== table.section.id ||
          captainChanged;
        let currentTable = table;
        if (canConfigure && configurationChanged) {
          const updated = await updateTable({
            id: table.id,
            input: captainChanged ? { ...details, captainUserId: captainUserId ?? null } : details,
          });
          currentTable = updated;
          setTable(updated);
          detailsSaved = true;
        }
        if (statusChanged && target && target.id !== currentTable.currentStatus.id) {
          const transition = getTableStatusTransition(currentTable.currentStatus.code, target.code);
          await statusTransition.request(
            currentTable,
            {
              fromName: currentTable.currentStatus.name,
              toName: target.name,
              toCode: target.code,
            },
            setStatusChange,
          );
          if (transition !== 'DIRECT') return;
        }
      } else if (canConfigure) {
        await createTable({
          ...values,
          captainUserId: canAssignCaptain ? (values.captainUserId ?? null) : undefined,
        });
      }
      hideSidePane();
    } catch (error) {
      if (table && isAxiosError(error) && [403, 404, 409].includes(error.response?.status ?? 0)) {
        const [refreshed] = await Promise.allSettled([getTable(table.id), options.refetch()]);
        if (refreshed.status === 'fulfilled') {
          setTable(refreshed.value);
          form.setValue('currentStatusId', refreshed.value.currentStatus.id);
        }
      }
      const message = getApiErrorMessage(error, 'Unable to save the table.');
      form.setError('root', {
        message: detailsSaved
          ? `Table details saved, but the status change failed. ${message}`
          : message,
      });
    }
  });

  const isSaving =
    form.formState.isSubmitting ||
    isCreating ||
    isUpdating ||
    statusTransition.isPending ||
    Boolean(statusChange);
  const sections = options.data?.sections ?? [];
  const statuses = options.data?.statuses ?? [];
  const displayedSections = table
    ? [table.section, ...sections.filter((section) => section.id !== table.section.id)]
    : sections;
  const captainOptions = [
    { value: '', label: 'Unassigned' },
    ...(table?.captain && !captains.data?.some((captain) => captain.id === table.captain?.id)
      ? [{ value: table.captain.id, label: table.captain.name }]
      : []),
    ...(captains.data ?? []).map((captain) => ({ value: captain.id, label: captain.name })),
  ];
  const displayedStatuses = table
    ? [
        statuses.find((status) => status.id === table.currentStatus.id) ?? table.currentStatus,
        ...statuses.filter((status) => status.id !== table.currentStatus.id),
      ]
    : statuses;

  return (
    <>
      <SheetHeader>
        <SheetTitle>
          {isStatusOnly ? 'Change table status' : isEdit ? 'Edit table' : 'Add table'}
        </SheetTitle>
        <SheetDescription>
          {isStatusOnly
            ? 'Choose an active status for this table.'
            : isEdit
              ? 'Update the table setup.'
              : 'Create a table for this restaurant floor.'}
        </SheetDescription>
      </SheetHeader>

      <form id={FORM_ID} onSubmit={onSubmit} noValidate className="flex-1 overflow-y-auto px-4">
        <FieldGroup>
          <Field data-invalid={Boolean(errors.tableNumber)}>
            <FieldLabel htmlFor="table-number">Table number</FieldLabel>
            <Input
              id="table-number"
              readOnly={!canConfigure}
              autoComplete="off"
              aria-invalid={Boolean(errors.tableNumber)}
              {...form.register('tableNumber')}
            />
            <FieldDescription>Must be unique in your restaurant.</FieldDescription>
            <FieldError>{errors.tableNumber?.message}</FieldError>
          </Field>

          <Field data-invalid={Boolean(errors.capacity)}>
            <FieldLabel
              htmlFor="table-capacity"
              help={{
                topic: 'Capacity',
                text: 'The number of guests the table is configured to seat.',
              }}
            >
              Capacity
            </FieldLabel>
            <Input
              id="table-capacity"
              readOnly={!canConfigure}
              type="number"
              min={1}
              max={100}
              step={1}
              aria-invalid={Boolean(errors.capacity)}
              {...form.register('capacity', { valueAsNumber: true })}
            />
            <FieldError>{errors.capacity?.message}</FieldError>
          </Field>

          <Field data-invalid={Boolean(errors.sectionId)}>
            <FieldLabel htmlFor="table-section">Dining Section</FieldLabel>
            <NativeSelect
              id="table-section"
              className="w-full"
              disabled={options.isPending || !canConfigure}
              aria-invalid={Boolean(errors.sectionId)}
              {...form.register('sectionId')}
            >
              <NativeSelectOption value="" disabled>
                {options.isPending ? 'Loading sections...' : 'Select Dining Section'}
              </NativeSelectOption>
              {displayedSections.map((section) => (
                <NativeSelectOption key={section.id} value={section.id}>
                  {section.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldError>{errors.sectionId?.message}</FieldError>
          </Field>

          <Field data-invalid={Boolean(errors.currentStatusId)}>
            <FieldLabel
              htmlFor="table-status"
              help={{
                topic: 'Table status',
                text: 'Sets the state displayed for this table on the floor board.',
              }}
            >
              Status
            </FieldLabel>
            <NativeSelect
              id="table-status"
              className="w-full"
              disabled={options.isPending || (isEdit && !canChangeStatus)}
              aria-invalid={Boolean(errors.currentStatusId)}
              {...form.register('currentStatusId')}
            >
              <NativeSelectOption value="" disabled={isEdit}>
                {options.isPending ? 'Loading statuses...' : 'Use default status'}
              </NativeSelectOption>
              {displayedStatuses.map((status) => (
                <NativeSelectOption key={status.id} value={status.id}>
                  {status.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {isEdit && canChangeStatus && (
              <FieldDescription>
                Choose any active default or custom status for your restaurant.
              </FieldDescription>
            )}
            <FieldError>{errors.currentStatusId?.message}</FieldError>
          </Field>

          {canAssignCaptain && (
            <Field data-invalid={Boolean(errors.captainUserId)}>
              <FieldLabel htmlFor="table-captain">Captain</FieldLabel>
              {captains.isPending ? (
                <p className="text-sm text-muted-foreground">Loading captains...</p>
              ) : (
                <SearchableSelect
                  id="table-captain"
                  value={form.watch('captainUserId') ?? ''}
                  options={captainOptions}
                  placeholder="Unassigned"
                  aria-label="Captain"
                  aria-invalid={Boolean(errors.captainUserId)}
                  disabled={captains.isError}
                  onChange={(next) =>
                    form.setValue('captainUserId', next || null, { shouldDirty: true })
                  }
                />
              )}
              <FieldDescription>
                Optional. Only active captains of this restaurant can be selected.
              </FieldDescription>
              {captains.isError && (
                <p role="alert" className="text-sm text-destructive">
                  Unable to load captains.
                </p>
              )}
              <FieldError>{errors.captainUserId?.message}</FieldError>
            </Field>
          )}

          {errors.root && (
            <p role="alert" className="text-sm text-destructive">
              {errors.root.message}
            </p>
          )}

          {options.isError && (
            <p role="alert" className="rounded-md border px-3 py-2 text-sm text-destructive">
              {getApiErrorMessage(options.error, 'Unable to load table options.')}
            </p>
          )}
        </FieldGroup>
      </form>

      {table && statusChange && (
        <TableStatusDialog
          table={table}
          change={statusChange}
          onClose={() => setStatusChange(null)}
          onSuccess={hideSidePane}
        />
      )}
      <SheetFooter>
        <Button
          type="submit"
          form={FORM_ID}
          disabled={isSaving || options.isError || (isEdit && !isDirty)}
        >
          {isSaving ? 'Saving...' : isEdit ? 'Save changes' : 'Create table'}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </SheetFooter>
    </>
  );
}
