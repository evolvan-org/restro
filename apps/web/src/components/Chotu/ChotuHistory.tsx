'use client';

import type { ReactElement } from 'react';

import { useAssistantThreads } from '@/services/api/requests/assistant';

import { useChotu } from './ChotuProvider';

function relativeDate(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const days = Math.floor(
    (new Date(today.toDateString()).getTime() - new Date(date.toDateString()).getTime()) /
      86_400_000,
  );
  const time = date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/** "Past chats": the user's own threads, newest first. */
export default function ChotuHistory({ onDone }: { onDone: () => void }): ReactElement {
  const { newChat, openThread } = useChotu();
  const threads = useAssistantThreads(true);
  return (
    <div className="py-3">
      <div className="flex items-center justify-between">
        <h2 className="m-0 text-sm font-semibold">Past chats</h2>
        <button
          type="button"
          onClick={() => {
            newChat();
            onDone();
          }}
          className="h-8 rounded-[7px] bg-[#B45309] px-3 text-[13px] font-semibold text-[#FFFBF5] hover:bg-[#92400E] max-lg:h-11"
        >
          New chat
        </button>
      </div>
      <div className="mt-2.5 flex flex-col gap-1">
        {threads.isPending && <p className="text-[13px] text-[#6B5D52]">Loading…</p>}
        {threads.isError && (
          <p className="text-[13px] text-[#6B5D52]">Couldn’t load past chats. Try again later.</p>
        )}
        {threads.data?.length === 0 && (
          <p className="text-[13px] text-[#6B5D52]">No past chats yet.</p>
        )}
        {threads.data?.map((thread) => (
          <button
            key={thread.id}
            type="button"
            onClick={() => {
              openThread(thread.id);
              onDone();
            }}
            className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-[rgba(28,20,16,.11)] bg-white px-3 py-2.5 text-left text-[13px] text-[#1C1410] hover:border-[#F59E0B]"
          >
            <span className="min-w-0 truncate font-semibold">{thread.title}</span>
            <span className="whitespace-nowrap text-[#6B5D52]">
              {relativeDate(thread.lastMessageAt)}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
