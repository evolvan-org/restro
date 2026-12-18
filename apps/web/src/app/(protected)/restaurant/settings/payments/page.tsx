'use client';

import { ChevronRight } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import type { ReactElement } from 'react';

import { Button, buttonVariants } from '@/components/ui/button';

import { PAYMENT_PROVIDERS, type PaymentProvider, PAYMENTS_PATH } from './providers';

export default function PaymentsSettingsPage(): ReactElement {
  return (
    <section className="@container w-full max-w-[1120px] space-y-5 pb-6">
      <header className="space-y-2 border-b pb-5">
        <h1 className="text-3xl font-bold tracking-tight @xl:text-[36px]">Payments</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
          Connect a payment provider so guests can pay online. Payments taken at the counter don’t
          need any setup.
        </p>
      </header>

      <section aria-labelledby="payment-providers" className="space-y-2.5">
        <h2 id="payment-providers" className="text-sm font-semibold">
          Online payment providers
        </h2>
        <ul className="grid gap-3">
          {PAYMENT_PROVIDERS.map((provider) => (
            <ProviderCard key={provider.id} provider={provider} />
          ))}
        </ul>
      </section>
    </section>
  );
}

function ProviderCard({ provider }: { provider: PaymentProvider }): ReactElement {
  const { status, isPending, isError, refetch } = provider.useStatus();
  const href = `${PAYMENTS_PATH}/${provider.id}`;

  return (
    <li className="relative flex flex-col gap-4 rounded-xl border bg-card p-4 transition-colors focus-within:ring-2 focus-within:ring-ring hover:bg-muted/40 @xl:flex-row @xl:items-center @xl:p-5">
      <div
        className="grid h-11 w-[140px] shrink-0 place-items-center rounded-lg px-3"
        style={{ backgroundColor: provider.logoBackground }}
      >
        <Image
          src={provider.logo.src}
          alt=""
          width={provider.logo.width}
          height={provider.logo.height}
          unoptimized
        />
      </div>

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold">
            {/* The link covers the whole card; the button below is for show. */}
            <Link href={href} className="after:absolute after:inset-0 focus-visible:outline-none">
              {provider.name}
            </Link>
          </h3>
          {status && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                status.active ? 'bg-(--qs-rd-b) text-(--qs-rd-f)' : 'bg-accent text-primary'
              }`}
            >
              <span className="size-1.5 rounded-full bg-current" aria-hidden />
              {status.label}
            </span>
          )}
          {status?.details.map((detail) => (
            <span
              key={detail}
              className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground"
            >
              {detail}
            </span>
          ))}
          {isPending && (
            <span role="status" className="text-xs text-muted-foreground">
              Checking status…
            </span>
          )}
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground">{provider.description}</p>
        {isError && (
          <p role="alert" className="relative z-10 flex flex-wrap items-center gap-2 text-sm">
            Couldn’t load {provider.name} status.
            <Button size="sm" variant="outline" onClick={refetch}>
              Retry
            </Button>
          </p>
        )}
      </div>

      <span
        aria-hidden
        className={`${buttonVariants({
          variant: status?.configured ? 'outline' : 'default',
          size: 'sm',
        })} self-start @xl:self-center`}
      >
        {status?.configured ? 'Manage' : 'Set up'}
        <ChevronRight className="size-4" />
      </span>
    </li>
  );
}
