import { type OnboardingDetailsDraft, restaurantAddressSchema } from '@rms/api-contract';
import { formatIndianAddress, INDIAN_STATES } from '@rms/shared';
import type { ReactElement } from 'react';

const SAMPLE_ITEMS = [
  { label: '1 × Paneer tikka', amount: 320 },
  { label: '2 × Butter naan', amount: 120 },
  { label: '1 × Dal makhani', amount: 200 },
];
const SUBTOTAL = SAMPLE_ITEMS.reduce((sum, item) => sum + item.amount, 0);

/** The torn bottom edge of the paper: points every 5%, alternating between edge and notch. */
const TORN_EDGE = `polygon(0 0, 100% 0, ${Array.from({ length: 21 }, (_, index) => {
  const x = `${100 - index * 5}%`;
  return index % 2 ? `${x} 100%` : `${x} calc(100% - 8px)`;
}).join(', ')})`;

/** The printed line once the address is complete; until then, whatever is filled in. */
function previewAddress(details: OnboardingDetailsDraft): string {
  const address = restaurantAddressSchema.safeParse({
    line1: details.addressLine1,
    line2: details.addressLine2,
    stateCode: details.stateCode,
    district: details.district,
    pincode: details.pincode,
  });
  if (address.success) return formatIndianAddress(address.data);
  return [
    details.addressLine1,
    details.addressLine2,
    details.district,
    INDIAN_STATES[details.stateCode]?.name ?? '',
    details.pincode,
  ]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(', ');
}

/** A sample bill with the restaurant's own header, updated as the owner types. */
export default function BillPreview({
  details,
}: {
  details: OnboardingDetailsDraft;
}): ReactElement {
  const address = previewAddress(details);
  const rate = details.gstRegistered ? details.defaultGstRate : 0;
  const halfTax = (SUBTOTAL * rate) / 200;

  return (
    <aside aria-label="Bill preview" className="lg:sticky lg:top-6">
      <p className="mb-2.5 text-sm font-semibold">Your bill will look like this</p>
      {/* Paper stays white in dark mode, like the printed bill. */}
      <div className="drop-shadow-md">
        <div
          className="bg-white px-5 pt-6 pb-9 text-sm text-stone-900"
          style={{ clipPath: TORN_EDGE }}
        >
          <div className="text-center wrap-anywhere">
            <p className="text-[17px] font-bold">{details.name.trim() || 'Restaurant name'}</p>
            <p className={address ? undefined : 'text-stone-500'}>{address || 'Your address'}</p>
            {details.gstRegistered && (
              <p className={details.gstNumber ? undefined : 'text-stone-500'}>
                {details.gstNumber ? `GSTIN: ${details.gstNumber}` : 'GSTIN'}
              </p>
            )}
          </div>
          <dl className="mt-4 grid gap-1 border-t border-dashed border-stone-300 pt-3.5 text-[13px] tabular-nums">
            {SAMPLE_ITEMS.map((item) => (
              <Line key={item.label} label={item.label} amount={item.amount.toFixed(2)} />
            ))}
            {rate > 0 && (
              <>
                <Line label={`CGST ${rate / 2}%`} amount={halfTax.toFixed(2)} />
                <Line label={`SGST ${rate / 2}%`} amount={halfTax.toFixed(2)} />
              </>
            )}
            <div className="mt-1 border-t border-dashed border-stone-300 pt-1.5 font-bold">
              <Line label="Total" amount={`₹${(SUBTOTAL + 2 * halfTax).toFixed(2)}`} />
            </div>
          </dl>
        </div>
      </div>
    </aside>
  );
}

function Line({ label, amount }: { label: string; amount: string }): ReactElement {
  return (
    <div className="flex justify-between gap-3">
      <dt>{label}</dt>
      <dd>{amount}</dd>
    </div>
  );
}
