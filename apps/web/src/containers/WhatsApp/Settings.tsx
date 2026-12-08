'use client';

import type { WhatsAppSettings as WaSettings } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  Loader2,
  MessageCircle,
  RefreshCw,
  Smartphone,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  useConnectWhatsApp,
  useDisconnectWhatsApp,
  useResubmitTemplate,
  useSendTestWhatsApp,
  useUpdateWhatsAppSettings,
  useWhatsAppSettings,
} from '@/services/api/requests/whatsapp';

import SetupFlow from './SetupFlow';

// ---------------------------------------------------------------------------
// Switch
// ---------------------------------------------------------------------------
function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}): ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="relative h-[26px] w-11 shrink-0 rounded-full transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
      style={{ background: checked ? 'var(--primary)' : 'var(--border)' }}
    >
      <span
        className="absolute top-[3px] size-5 rounded-full transition-all"
        style={{
          left: checked ? 21 : 3,
          background: checked ? 'var(--primary-foreground)' : '#fff',
        }}
      />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Quality badge
// ---------------------------------------------------------------------------
function QualityBadge({ quality }: { quality: 'GREEN' | 'YELLOW' | 'RED' }): ReactElement {
  const map = {
    GREEN: { label: 'Green', variant: 'active' as const },
    YELLOW: { label: 'Yellow', variant: 'inactive' as const },
    RED: { label: 'Red', variant: 'destructive' as const },
  };
  const { label, variant } = map[quality];
  return <Badge variant={variant}>{label}</Badge>;
}

// ---------------------------------------------------------------------------
// Template status badge
// ---------------------------------------------------------------------------
function TemplateBadge({
  status,
}: {
  status: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
}): ReactElement {
  const map = {
    NONE: { label: 'Not submitted', variant: 'outline' as const },
    PENDING: { label: 'Pending', variant: 'inactive' as const },
    APPROVED: { label: 'Approved', variant: 'active' as const },
    REJECTED: { label: 'Rejected', variant: 'destructive' as const },
  };
  const { label, variant } = map[status];
  return <Badge variant={variant}>{label}</Badge>;
}

// ---------------------------------------------------------------------------
// Connected number card
// ---------------------------------------------------------------------------
function ConnectionCard({
  connection,
  canEdit,
  onDisconnect,
  onResubmit,
}: {
  connection: NonNullable<WaSettings['connection']>;
  canEdit: boolean;
  onDisconnect: () => void;
  onResubmit: () => void;
}): ReactElement {
  const [testPhone, setTestPhone] = useState('');
  const [showTest, setShowTest] = useState(false);
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);
  const sendTest = useSendTestWhatsApp();
  const resubmit = useResubmitTemplate();

  const handleTest = () => {
    if (!testPhone.match(/^\+91[6-9]\d{9}$/)) {
      toast.error('Enter a valid Indian mobile number (+91 followed by 10 digits)');
      return;
    }
    sendTest.mutate(
      { toPhone: testPhone },
      { onSuccess: () => toast.success('Test message sent') },
    );
  };

  const handleResubmit = () => {
    void resubmit
      .mutateAsync()
      .then(() => toast.success('Template resubmitted'))
      .catch((err: unknown) => toast.error(getApiErrorMessage(err, 'Failed to resubmit template')));
    onResubmit();
  };

  return (
    <div className="rounded-lg border bg-card p-6 space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-semibold text-sm">{connection.displayName}</span>
            <Badge variant="outline" className="text-xs">
              {connection.numberType === 'APP_COEXISTENCE'
                ? 'Shared with WhatsApp Business app'
                : 'API-only number'}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground mt-0.5">{connection.phoneNumber}</p>
          <p className="text-xs text-muted-foreground mt-1">
            Set up by {connection.connectedByName} on{' '}
            {new Date(connection.connectedAt).toLocaleDateString('en-IN', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            })}
          </p>
        </div>
        {connection.isHealthy ? (
          <Badge variant="active">
            <CheckCircle2 className="size-3" /> Active
          </Badge>
        ) : (
          <Badge variant="inactive">Pending</Badge>
        )}
      </div>

      {/* Health stats */}
      <div className="grid grid-cols-3 gap-4 text-sm">
        <div>
          <p className="text-xs text-muted-foreground mb-1">Display name</p>
          <Badge
            variant={
              connection.displayNameStatus === 'APPROVED'
                ? 'active'
                : connection.displayNameStatus === 'REJECTED'
                  ? 'destructive'
                  : 'inactive'
            }
          >
            {connection.displayNameStatus === 'APPROVED'
              ? 'Approved'
              : connection.displayNameStatus === 'REJECTED'
                ? 'Rejected'
                : 'Pending review'}
          </Badge>
          {connection.displayNameStatus === 'REJECTED' && connection.displayNameRejection && (
            <p className="text-xs text-destructive mt-1">{connection.displayNameRejection}</p>
          )}
        </div>
        <div>
          <p className="text-xs text-muted-foreground mb-1">Quality rating</p>
          <QualityBadge quality={connection.quality} />
        </div>
        <div>
          <p className="text-xs text-muted-foreground mb-1">Daily messaging limit</p>
          <span className="text-sm font-medium">{connection.dailyLimit} guests / 24h</span>
        </div>
      </div>

      {/* Template */}
      <div className="rounded-md border p-4 space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium">Bill paid template</p>
            <p className="text-xs text-muted-foreground">Sent after a cashier records a payment.</p>
          </div>
          <TemplateBadge status={connection.billTemplateStatus} />
        </div>
        {connection.billTemplateStatus === 'REJECTED' && (
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs text-destructive">
              {connection.billTemplateRejection ?? 'Template was rejected.'}
            </p>
            {canEdit && (
              <Button
                size="sm"
                variant="outline"
                onClick={handleResubmit}
                disabled={resubmit.isPending}
              >
                {resubmit.isPending && <Loader2 className="size-3 animate-spin" />}
                Resubmit
              </Button>
            )}
          </div>
        )}
        {connection.billTemplateStatus === 'PENDING' && (
          <p className="text-xs text-muted-foreground">
            Usually minutes, up to 24 hours. Until approved, guests get receipts from Restro.
          </p>
        )}
      </div>

      {/* Test message */}
      {canEdit && (
        <div>
          {showTest ? (
            <div className="flex gap-2 items-start">
              <div className="flex-1">
                <Input
                  placeholder="+91 98765 43210"
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  aria-label="Test phone number"
                />
              </div>
              <Button size="sm" onClick={handleTest} disabled={sendTest.isPending}>
                {sendTest.isPending && <Loader2 className="size-3 animate-spin" />}
                Send
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setShowTest(false)}>
                <X className="size-4" aria-label="Cancel" />
              </Button>
            </div>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setShowTest(true)}>
              <MessageCircle className="size-4" />
              Send test message
            </Button>
          )}
        </div>
      )}

      {/* Disconnect */}
      {canEdit && (
        <div className="border-t pt-4">
          {showDisconnectConfirm ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Guests will get receipts from Restro instead. Your WhatsApp number and app keep
                working.
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="destructive" onClick={onDisconnect}>
                  Disconnect
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setShowDisconnectConfirm(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive hover:text-destructive hover:bg-destructive/10"
              onClick={() => setShowDisconnectConfirm(true)}
            >
              Disconnect this number
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main settings component
// ---------------------------------------------------------------------------
export default function WhatsAppSettings(): ReactElement {
  const { can } = usePermissions();
  const canEdit = can(Permission.RESTAURANT_WRITE);
  const settings = useWhatsAppSettings(true);
  const updateSettings = useUpdateWhatsAppSettings();
  const disconnect = useDisconnectWhatsApp();
  const [showSetup, setShowSetup] = useState(false);

  const handleToggleReceipts = (enabled: boolean) => {
    updateSettings.mutate(
      { guestReceiptsEnabled: enabled },
      { onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to update settings')) },
    );
  };

  const handleSenderChange = (type: 'RESTRO' | 'OWN') => {
    if (type === 'OWN' && !settings.data?.connection) {
      setShowSetup(true);
      return;
    }
    updateSettings.mutate(
      { senderType: type },
      { onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to update settings')) },
    );
  };

  const handleDisconnect = () => {
    disconnect.mutate(undefined, {
      onSuccess: () => toast.success('WhatsApp disconnected'),
      onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to disconnect')),
    });
  };

  if (settings.isError) {
    return (
      <div className="space-y-6 max-w-2xl">
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-5 flex items-start gap-3">
          <AlertCircle className="size-5 text-destructive shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-sm">Couldn&apos;t load WhatsApp status</p>
            <p className="text-sm text-muted-foreground">
              Receipts are not affected. Guests still get messages from the last known sender.
            </p>
            <Button
              size="sm"
              variant="outline"
              className="mt-3"
              onClick={() => void settings.refetch()}
            >
              <RefreshCw className="size-3" /> Try again
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (settings.isPending || !settings.data) {
    return (
      <div className="flex items-center gap-2 text-muted-foreground py-8">
        <Loader2 className="size-4 animate-spin" />
        <span className="text-sm">Loading WhatsApp settings…</span>
      </div>
    );
  }

  const data = settings.data;

  return (
    <>
      <div className="space-y-6 max-w-2xl">
        {/* Readonly notice */}
        {!canEdit && (
          <div className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
            You can view WhatsApp status. Ask an owner or manager to change settings.
          </div>
        )}

        {/* Fallback warning */}
        {data.senderType === 'OWN' && data.connection && !data.connection.isHealthy && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-900/20 p-4 flex items-start gap-3">
            <AlertCircle className="size-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-medium text-sm text-amber-900 dark:text-amber-200">
                Messages are being sent from Restro until you reconnect
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">
                {data.connection.fallbackReason ?? 'The connection needs attention.'}
              </p>
            </div>
            {canEdit && (
              <Button size="sm" variant="outline" onClick={() => setShowSetup(true)}>
                Reconnect
              </Button>
            )}
          </div>
        )}

        {/* A: Master toggle */}
        <div className="rounded-lg border bg-card p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-sm">Guest receipts on WhatsApp</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Guests get their bill receipt after a payment is recorded. Turn off to stop all
                guest WhatsApp messages.
              </p>
            </div>
            <Switch
              checked={data.guestReceiptsEnabled}
              onChange={handleToggleReceipts}
              label="Guest receipts on WhatsApp"
              disabled={!canEdit || updateSettings.isPending}
            />
          </div>
        </div>

        {/* B: Sender choice */}
        {data.guestReceiptsEnabled && (
          <div className="rounded-lg border bg-card p-5 space-y-4">
            <div>
              <p className="font-medium text-sm">Sender</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Who guests will receive messages from.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Restro option */}
              <button
                type="button"
                onClick={() => canEdit && handleSenderChange('RESTRO')}
                disabled={!canEdit}
                className={`rounded-lg border p-4 text-left transition-colors ${
                  data.senderType === 'RESTRO'
                    ? 'border-primary bg-primary/5'
                    : 'hover:border-muted-foreground/40'
                } disabled:opacity-50`}
              >
                <div className="flex items-center gap-2 mb-1">
                  <div className="size-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                    <MessageCircle className="size-4 text-primary" />
                  </div>
                  <span className="font-medium text-sm">Restro (default)</span>
                </div>
                <p className="text-xs text-muted-foreground">No setup needed.</p>
                <p className="text-xs text-muted-foreground mt-1 font-medium">
                  &ldquo;{data.connection?.displayName ?? 'Your restaurant'} via Restro&rdquo;
                </p>
              </button>

              {/* Own number option */}
              <button
                type="button"
                onClick={() => canEdit && handleSenderChange('OWN')}
                disabled={!canEdit}
                className={`rounded-lg border p-4 text-left transition-colors ${
                  data.senderType === 'OWN'
                    ? 'border-primary bg-primary/5'
                    : 'hover:border-muted-foreground/40'
                } disabled:opacity-50`}
              >
                <div className="flex items-center gap-2 mb-1">
                  <div className="size-8 rounded-full bg-green-500/10 flex items-center justify-center shrink-0">
                    <Smartphone className="size-4 text-green-600" />
                  </div>
                  <span className="font-medium text-sm">Our restaurant&apos;s own WhatsApp</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Guests see your name, logo and number.
                </p>
                {!data.connection && (
                  <p className="text-xs text-primary mt-1 flex items-center gap-1">
                    Set up <ChevronRight className="size-3" />
                  </p>
                )}
              </button>
            </div>

            {/* Empty state: own chosen, nothing connected */}
            {data.senderType === 'OWN' && !data.connection && canEdit && (
              <div className="rounded-lg border border-dashed p-5 text-center space-y-3">
                <div className="size-10 rounded-full bg-green-500/10 flex items-center justify-center mx-auto">
                  <Smartphone className="size-5 text-green-600" />
                </div>
                <div>
                  <p className="font-medium text-sm">
                    Use your restaurant&apos;s own WhatsApp number
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Guests see your name, logo and number. Takes about 10 minutes. Until then,
                    receipts go out from Restro.
                  </p>
                </div>
                <Button size="sm" onClick={() => setShowSetup(true)}>
                  Set up WhatsApp number
                </Button>
              </div>
            )}
          </div>
        )}

        {/* C: Connected number card */}
        {data.connection && (
          <ConnectionCard
            connection={data.connection}
            canEdit={canEdit}
            onDisconnect={handleDisconnect}
            onResubmit={() => void 0}
          />
        )}
      </div>

      {/* Setup flow modal */}
      {showSetup && (
        <SetupFlow
          signup={data.signup}
          onClose={() => setShowSetup(false)}
          onConnected={() => {
            setShowSetup(false);
            toast.success('WhatsApp number connected');
          }}
        />
      )}
    </>
  );
}
