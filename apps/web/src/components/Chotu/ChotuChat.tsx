'use client';

import { ASSISTANT_MAX_QUESTION_CHARS } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import { ArrowUp, Check, Maximize2, Pin } from 'lucide-react';
import { type KeyboardEvent, type ReactElement, useEffect, useLayoutEffect, useRef } from 'react';

import usePermissions from '@/hooks/auth/usePermissions';

import { CardStack } from './cards/ResultCard';
import styles from './chotu.module.css';
import ChotuHistory from './ChotuHistory';
import { useChotu } from './ChotuProvider';
import {
  type ChotuMessage,
  hasContent,
  messageCards,
  messageSteps,
  messageText,
  type Step,
  toolOutputs,
  unansweredQuestions,
} from './messages';

const EXAMPLES: { question: string; permission: Permission }[] = [
  {
    question: 'Which reservations were created on 25th December?',
    permission: Permission.RESERVATION_READ,
  },
  {
    question: 'Which table contributed the most revenue this month?',
    permission: Permission.REPORT_READ,
  },
  { question: 'Which dishes are highly re-ordered?', permission: Permission.REPORT_READ },
  { question: 'How much did we waste this week?', permission: Permission.WASTE_READ },
  { question: 'Which dish was voided most last month?', permission: Permission.LOSS_READ },
];

function Steps({ steps }: { steps: Step[] }): ReactElement | null {
  if (!steps.length) return null;
  return (
    <div aria-label="What Chotu is doing" className="mb-2.5 flex flex-wrap gap-1.5">
      {steps.map((step) => (
        <span
          key={step.key}
          className={cn(
            styles.step,
            'inline-flex h-[26px] items-center gap-1.5 rounded-full border bg-white px-2.5 text-xs',
            step.state === 'active'
              ? 'border-[#F59E0B] bg-[#FFF7E8] text-[#1C1410]'
              : 'border-[rgba(28,20,16,.11)] text-[#1C1410]',
          )}
        >
          {step.state === 'done' ? (
            <Check className="size-3 text-[#1A5E37]" strokeWidth={3} aria-label="done" />
          ) : (
            <span className={styles.dot} aria-hidden />
          )}
          {step.label}
        </span>
      ))}
    </div>
  );
}

function EmptyState({ onAsk }: { onAsk: (q: string) => void }): ReactElement {
  const { can } = usePermissions();
  const chips = EXAMPLES.filter((example) => can(example.permission));
  return (
    <div className="px-1 pt-6 pb-2">
      <div
        lang="hi"
        className="font-['Noto_Sans_Devanagari',sans-serif] text-[13px] font-semibold text-[#B45309]"
      >
        नमस्ते
      </div>
      <h2 className="mt-1 mb-1.5 font-[Georgia,serif] text-[22px] leading-[1.3] font-bold">
        Namaste! What do you want to know about today?
      </h2>
      <p className="m-0 text-[13px] text-[#6B5D52]">
        Ask about bookings, sales, dishes or stock. I read your Restro data and answer in seconds.
      </p>
      <div className="mt-4 flex flex-col items-start gap-2">
        {chips.map((chip) => (
          <button
            key={chip.question}
            type="button"
            onClick={() => onAsk(chip.question)}
            className={cn(
              styles.chip,
              'min-h-11 rounded-full border border-[rgba(28,20,16,.14)] bg-white px-3.5 py-2 text-left text-[13px] text-[#1C1410] lg:min-h-0',
            )}
          >
            {chip.question}
          </button>
        ))}
      </div>
    </div>
  );
}

function AssistantMessage({
  message,
  streaming,
  followUp,
}: {
  message: ChotuMessage;
  streaming: boolean;
  followUp: string | null;
}): ReactElement {
  const { mode, isDesktop, setMode, board, highlightMessage, send } = useChotu();
  const text = messageText(message);
  const cards = streaming ? [] : messageCards(message);
  const onBoard = board.some((item) => item.messageId === message.id);
  return (
    <>
      <Steps steps={messageSteps(message, streaming)} />
      {(text || streaming) && (
        <p className="m-0 text-sm leading-[1.6] whitespace-pre-wrap">
          {text}
          {streaming && <span className={styles.caret} aria-hidden />}
        </p>
      )}
      {cards.length > 0 && mode === 'float' && (
        <div className="mt-3">
          <CardStack cards={cards} />
          {isDesktop && (
            <button
              type="button"
              onClick={() => setMode('canvas', message.id)}
              className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-[7px] px-2.5 text-[13px] font-semibold text-[#B45309] hover:underline"
            >
              <Maximize2 className="size-3.5" aria-hidden />
              Open on canvas
            </button>
          )}
        </div>
      )}
      {cards.length > 0 && mode === 'canvas' && onBoard && (
        <button
          type="button"
          onClick={() => highlightMessage(message.id, 'board')}
          className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[rgba(28,20,16,.14)] bg-white px-3 text-xs font-semibold text-[#1C1410]"
        >
          <Pin className="size-3.5 text-[#B45309]" aria-hidden />
          On the canvas · show me
        </button>
      )}
      {followUp && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => send(followUp)}
            className={cn(
              styles.chip,
              'min-h-11 rounded-full border border-[rgba(28,20,16,.14)] bg-white px-3.5 py-2 text-left text-[13px] text-[#1C1410] lg:min-h-0',
            )}
          >
            {followUp}
          </button>
        </div>
      )}
    </>
  );
}

/** Shown while an answer is late: "taking longer" after 5 s, "trying a backup" after a switch. */
function Waiting({ fallback, onStop }: { fallback: boolean; onStop: () => void }): ReactElement {
  return (
    <div
      role="status"
      className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-[rgba(28,20,16,.11)] bg-[#FFF7E8] px-3.5 py-2.5"
    >
      <div className="min-w-0">
        <div className="text-[13px] font-semibold text-[#1C1410]">
          {fallback ? 'Trying a faster backup…' : 'Taking longer than usual…'}
        </div>
        <div className="text-xs text-[#6B5D52]">
          {fallback
            ? 'My usual brain is busy, so a quicker one is on it.'
            : 'Still working on it. You can stop and ask again.'}
        </div>
      </div>
      <button
        type="button"
        onClick={onStop}
        className="h-8 flex-none rounded-[7px] border border-[rgba(28,20,16,.16)] bg-white px-3 text-xs font-semibold text-[#1C1410] hover:bg-[#F4F0EC] max-lg:h-11"
      >
        Stop
      </button>
    </div>
  );
}

export default function ChotuChat({
  input,
  setInput,
  showHistory,
  setShowHistory,
}: {
  input: string;
  setInput: (value: string) => void;
  showHistory: boolean;
  setShowHistory: (value: boolean) => void;
}): ReactElement {
  const {
    chat,
    failure,
    limited,
    send,
    retry,
    askAgain,
    stopAnswer,
    slow,
    fallback,
    highlight,
    loadingThread,
    open,
    usage,
  } = useChotu();
  const { messages, status } = chat;
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const busy = status === 'submitted' || status === 'streaming';

  useEffect(() => {
    if (open) window.setTimeout(() => inputRef.current?.focus(), 380);
  }, [open]);

  // Keep the newest content in view while it streams.
  const last = messages[messages.length - 1];
  const signature = `${messages.length}:${last?.parts.length ?? 0}:${last ? messageText(last).length : 0}:${failure}`;
  useEffect(() => {
    const el = scrollRef.current;
    if (el && !showHistory) el.scrollTop = el.scrollHeight;
  }, [signature, showHistory]);

  // Auto-grow the composer.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [input]);

  const submit = (question: string): void => {
    if (!question.trim() || busy || limited) return;
    send(question);
    setInput('');
  };

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit(input);
    }
  };

  // The follow-up chip belongs to the latest completed answer only.
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
  const followUp =
    lastAssistant && !busy
      ? ([...toolOutputs(lastAssistant)].reverse().find((o) => o.followUps.length)?.followUps[0] ??
        null)
      : null;
  const pending = status === 'submitted' && last?.role === 'user';
  // Late answers: nothing written yet after 5 s, or moved to the backup model.
  const waitingForText = busy && !(last?.role === 'assistant' && messageText(last).length > 0);
  const showWaiting = waitingForText && (slow || fallback);
  const unanswered = unansweredQuestions(messages, busy);
  const lastUserId = [...messages].reverse().find((m) => m.role === 'user')?.id;

  return (
    <>
      <div
        ref={scrollRef}
        className="relative min-h-0 flex-1 overflow-y-auto border-t border-[rgba(28,20,16,.08)] px-4 pt-1 pb-4"
      >
        {showHistory ? (
          <ChotuHistory onDone={() => setShowHistory(false)} />
        ) : (
          <>
            {loadingThread && <p className="pt-6 text-[13px] text-[#6B5D52]">Opening chat…</p>}
            {!loadingThread && !messages.length && <EmptyState onAsk={submit} />}
            {messages.map((message, i) =>
              message.role === 'assistant' &&
              !hasContent(message) &&
              !(busy && i === messages.length - 1) ? null : (
                <div
                  key={message.id}
                  id={`chotu-msg-${message.id}`}
                  className={cn(
                    styles.msg,
                    'mt-3 p-1',
                    highlight?.messageId === message.id && highlight.target === 'chat' && styles.hl,
                  )}
                >
                  {message.role === 'user' ? (
                    <div className="flex flex-col items-end">
                      <div className="max-w-[85%] rounded-[14px_14px_4px_14px] bg-[#1C1410] px-3.5 py-2.5 text-sm whitespace-pre-wrap text-[#FFFBF5]">
                        {messageText(message)}
                      </div>
                      {/* The error bubble below covers the latest question after a failure. */}
                      {unanswered.has(message.id) &&
                        !(failure === 'error' && message.id === lastUserId) && (
                          <div className="mt-1 flex items-center gap-1.5 text-xs text-[#6B5D52]">
                            No answer ·
                            <button
                              type="button"
                              onClick={() => askAgain(message.id)}
                              disabled={busy || limited}
                              className="font-semibold text-[#B45309] hover:underline disabled:opacity-40 max-lg:min-h-11"
                            >
                              Ask again
                            </button>
                          </div>
                        )}
                    </div>
                  ) : (
                    <AssistantMessage
                      message={message}
                      streaming={busy && i === messages.length - 1}
                      followUp={message === lastAssistant ? followUp : null}
                    />
                  )}
                </div>
              ),
            )}
            {pending && (
              <div className="mt-3 p-1">
                <Steps
                  steps={[{ key: 'question', label: 'Reading your question', state: 'active' }]}
                />
              </div>
            )}
            {showWaiting && <Waiting fallback={fallback} onStop={stopAnswer} />}
            {failure === 'error' && (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-[rgba(28,20,16,.11)] bg-[#F4F0EC] px-4 py-3.5"
              >
                <div className="text-sm font-semibold">I couldn’t reach my brain, try again.</div>
                <div className="mt-0.5 text-[13px] text-[#6B5D52]">
                  Looks like a little rain on the line. Nothing was lost.
                </div>
                <button
                  type="button"
                  onClick={retry}
                  className="mt-2.5 h-9 rounded-[7px] bg-[#B45309] px-3.5 text-[13px] font-semibold text-[#FFFBF5] hover:bg-[#92400E] max-lg:h-11"
                >
                  Try again
                </button>
              </div>
            )}
            {limited && (messages.length > 0 || failure === 'limit') && (
              <div
                role="status"
                className="mt-3 rounded-xl bg-[#1C1410] px-4 py-3.5 text-[#FFFBF5]"
              >
                <div className="text-sm font-semibold">
                  Daily limit reached ({usage?.limit}/{usage?.limit} questions)
                </div>
                <div className="mt-0.5 text-[13px] text-[#E6D9CC]">
                  Chotu is napping. Your questions reset at midnight.
                </div>
              </div>
            )}
          </>
        )}
      </div>
      <div className="border-t border-[rgba(28,20,16,.08)] px-4 pt-3 pb-3.5">
        <div
          className={cn(
            styles.composer,
            'flex items-end gap-2 rounded-xl border border-[rgba(28,20,16,.16)] bg-white py-1.5 pr-1.5 pl-3',
          )}
        >
          <label htmlFor="chotu-input" className="sr-only">
            Ask Chotu
          </label>
          <textarea
            id="chotu-input"
            ref={inputRef}
            rows={1}
            value={input}
            maxLength={ASSISTANT_MAX_QUESTION_CHARS}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={onKey}
            disabled={limited}
            placeholder={limited ? 'Back at midnight' : 'Ask about bookings, sales, dishes…'}
            className="max-h-[120px] flex-1 resize-none border-0 bg-transparent py-2 text-sm text-[#1C1410] outline-none disabled:cursor-not-allowed"
          />
          <button
            type="button"
            aria-label="Send"
            onClick={() => submit(input)}
            disabled={limited || busy || !input.trim()}
            className="grid size-10 flex-none place-items-center rounded-[9px] bg-[#B45309] text-[#FFFBF5] hover:bg-[#92400E] disabled:cursor-default disabled:opacity-40 max-lg:size-11"
          >
            <ArrowUp className="size-[18px]" strokeWidth={2.2} aria-hidden />
          </button>
        </div>
        <div className="mt-1.5 text-[11px] text-[#6B5D52] max-lg:hidden">
          Enter to send · Shift+Enter for a new line · ⌘K / Ctrl+K to open or close
        </div>
      </div>
    </>
  );
}
