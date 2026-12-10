'use client';

import { type ComponentType, Fragment } from 'react';

import ChangeTableModal from '@/components/Modals/ChangeTableModal';
import DiningSectionActionModal from '@/components/Modals/DiningSectionActionModal';
import MenuCategoryStatusModal from '@/components/Modals/MenuCategoryStatusModal';
import MenuItemStatusModal from '@/components/Modals/MenuItemStatusModal';
import ReservationCancelModal from '@/components/Modals/ReservationCancelModal';
import ReservationNoShowModal from '@/components/Modals/ReservationNoShowModal';
import SampleModal from '@/components/Modals/SampleModal';
import StaffEmailActionModal from '@/components/Modals/StaffEmailActionModal';
import StaffStatusModal from '@/components/Modals/StaffStatusModal';
import TableActiveModal from '@/components/Modals/TableActiveModal';
import TableStatusActionModal from '@/components/Modals/TableStatusActionModal';
import { useModalPayload, useModalType } from '@/store/hooks/modal';
import { ModalType } from '@/store/types/modal';

/**
 * Maps each `ModalType` to the component that renders it. Add an entry here
 * when you add a modal — the container looks it up by the type in Redux and
 * renders it with the payload from `showModal(type, payload)`. Each modal is
 * self-contained: it renders its own `<Dialog>` and animates itself via the
 * Headless UI `transition` prop.
 */
const MODALS: Partial<Record<ModalType, ComponentType<any>>> = {
  [ModalType.None]: Fragment,
  [ModalType.Sample]: SampleModal,
  [ModalType.StaffStatus]: StaffStatusModal,
  [ModalType.StaffEmailAction]: StaffEmailActionModal,
  [ModalType.DiningSectionAction]: DiningSectionActionModal,
  [ModalType.TableStatusAction]: TableStatusActionModal,
  [ModalType.TableActive]: TableActiveModal,
  [ModalType.MenuCategoryStatus]: MenuCategoryStatusModal,
  [ModalType.MenuItemStatus]: MenuItemStatusModal,
  [ModalType.ReservationCancel]: ReservationCancelModal,
  [ModalType.ChangeTable]: ChangeTableModal,
  [ModalType.ReservationNoShow]: ReservationNoShowModal,
};

/** Single mount point for every modal, driven by the `modal` slice. */
export default function ModalDialog() {
  const modalType = useModalType();
  const modalPayload = useModalPayload();

  const CurrentModal = MODALS[modalType];
  if (!CurrentModal || CurrentModal === Fragment) return null;

  return <CurrentModal {...modalPayload} />;
}
