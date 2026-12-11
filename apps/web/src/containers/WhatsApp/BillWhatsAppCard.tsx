'use client';

import type { WhatsAppMessage } from '@rms/api-contract';
import {
  CheckCheck,
  Circle,
  Clock,
  MessageCircle,
  RefreshCw,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import type { ReactElement } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useWhatsAppMessages } from '@/services/api/requests/whatsapp';

function StatusIcon({ status }: { status: WhatsAppMessage['status'] }): ReactElement {
  switch (status) {
    case 'QUEUED':
      return <Clock className="size-3.5 text-muted-foreground" />;
    case 'SENT':
      return <Circle className="size-3.5 text-blue-500" />;
    case 'DELIVERED':
      return <CheckCheck className="size-3.5 text-blue-500" />;
    case 'READ':
      return <CheckCheck className="size-3.5 text-green-500" />;
    case 'FAILED':
      return <X className="size-3.5 text-destructive" />;
    case 'NOT_SENT':
      return <WifiOff className="size-3.5 text-muted-foreground" />;
  }
}

function statusLabel(status: WhatsAppMessage['status']): string {
  switch (status) {
    case 'QUEUED':
      return 'Queued';
    case 'SENT':
      return 'Sent';
    case 'DELIVERED':
      return 'Delivered';
    case 'READ':
      return 'Read';
    case 'FAILED':
      return 'Failed';
    case 'NOT_SENT':
      return 'Not sent';
  }
}

function statusVariant(
  status: WhatsAppMessage['status'],
): 'outline' | 'active' | 'inactive' | 'destructive' {
  switch (status) {
    case 'QUEUED':
      return 'outline';
    case 'SENT':
      return 'inactive';
    case 'DELIVERED':
      return 'inactive';
    case 'READ':
      return 'active';
    case 'FAILED':
      return 'destructive';
    case 'NOT_SENT':
      return 'outline';
  }
}

function senderLabel(sender: WhatsAppMessage['sender']): string {
  return sender === 'OWN' ? 'Restaurant' : 'Restro';
}

function MessageRow({ msg }: { msg: WhatsAppMessage }): ReactElement {
  const time = msg.sentAt
    ? new Date(msg.sentAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <div className="flex items-start gap-3 py-2">
      <div className="size-7 rounded-full bg-muted flex items-center justify-center shrink-0 mt-0.5">
        <Smartphone className="size-3.5 text-muted-foreground" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium">{msg.toPhone}</span>
          <span className="text-xs text-muted-foreground">via {senderLabel(msg.sender)}</span>
          {time && <span className="text-xs text-muted-foreground">{time}</span>}
        </div>
        {msg.status !== 'NOT_SENT' && (
          <p className="text-xs text-muted-foreground mt-0.5">
            {msg.templateName === 'restro_bill_receipt'
              ? 'Receipt with PDF'
              : 'Text receipt (the PDF template isn’t approved yet)'}
          </p>
        )}
        {msg.senderReason && (
          <p className="text-xs text-muted-foreground mt-0.5">{msg.senderReason}</p>
        )}
        {msg.status === 'FAILED' && msg.failReason && (
          <p className="text-xs text-destructive mt-0.5">{msg.failReason}</p>
        )}
        {msg.status === 'NOT_SENT' && (
          <p className="text-xs text-muted-foreground mt-0.5">
            Skipped at payment (&ldquo;Don&apos;t send&rdquo;).
          </p>
        )}
      </div>
      <Badge variant={statusVariant(msg.status)} className="shrink-0">
        <StatusIcon status={msg.status} />
        {statusLabel(msg.status)}
      </Badge>
    </div>
  );
}

export default function BillWhatsAppCard({ billId }: { billId: string }): ReactElement | null {
  const messages = useWhatsAppMessages(billId, true);

  if (messages.isPending) return null;
  if (messages.isError) return null;
  if (!messages.data || messages.data.length === 0) return null;

  const hasLive = messages.data.some((m) => !['READ', 'FAILED', 'NOT_SENT'].includes(m.status));

  return (
    <div className="rounded-lg border bg-card p-4 space-y-1">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <MessageCircle className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium">WhatsApp receipts</span>
        </div>
        {hasLive && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void messages.refetch()}
            className="h-6 px-2"
            aria-label="Refresh"
          >
            <RefreshCw className="size-3" />
          </Button>
        )}
      </div>
      <div className="divide-y">
        {messages.data.map((msg) => (
          <MessageRow key={msg.id} msg={msg} />
        ))}
      </div>
    </div>
  );
}
