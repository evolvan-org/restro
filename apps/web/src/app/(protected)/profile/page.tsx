import { redirect } from 'next/navigation';

export default function LegacyProfilePage(): never {
  redirect('/restaurant/settings/profile');
}
