'use client';

import { cn } from 'cn';
import { History, Maximize2, Minimize2, Plus, X } from 'lucide-react';
import { motion } from 'motion/react';
import { type ReactElement, useEffect, useState } from 'react';

import styles from './chotu.module.css';
import ChotuBoard from './ChotuBoard';
import ChotuCharacter, { type ChotuMood } from './ChotuCharacter';
import ChotuChat from './ChotuChat';
import { useChotu } from './ChotuProvider';
import { messageText } from './messages';

const STATUS: Record<ChotuMood, string> = {
  idle: 'Ji, ready when you are',
  typing: 'Listening…',
  thinking: 'Thinking…',
  happy: 'Here you go',
  error: 'Can’t connect right now',
  sleep: 'Napping till midnight',
};

/** Right edge of the app sidebar, so the canvas sits beside it (it can collapse). */
function useSidebarEdge(active: boolean): number {
  const [edge, setEdge] = useState(0);
  useEffect(() => {
    if (!active) return;
    const aside = document.querySelector('aside[data-collapsed]');
    if (!aside) return;
    const update = (): void => setEdge(aside.getBoundingClientRect().right);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(aside);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [active]);
  return edge;
}

const iconButton =
  'grid size-9 place-items-center rounded-[7px] border-0 bg-transparent text-[#1C1410] hover:bg-[#F3ECE3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] max-lg:size-11';

export default function ChotuPanel(): ReactElement {
  const { mode, isDesktop, setMode, close, newChat, chat, failure, limited, justFinished, usage } =
    useChotu();
  const [input, setInput] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const canvas = isDesktop && mode === 'canvas';
  const floating = isDesktop && mode === 'float';
  const sidebarEdge = useSidebarEdge(canvas);

  const last = chat.messages[chat.messages.length - 1];
  const busy = chat.status === 'submitted' || chat.status === 'streaming';
  const answering = busy && last?.role === 'assistant' && messageText(last).length > 0;
  const mood: ChotuMood = limited
    ? 'sleep'
    : failure === 'error'
      ? 'error'
      : busy && !answering
        ? 'thinking'
        : input.length
          ? 'typing'
          : justFinished
            ? 'happy'
            : 'idle';
  const eye = mood === 'typing' ? (Math.min(input.length, 40) / 40) * 2 - 1 : 0;
  const used = usage?.used ?? 0;
  const limit = usage?.limit ?? 0;

  return (
    <motion.section
      layout
      transition={{ type: 'spring', stiffness: 260, damping: 32 }}
      aria-label={canvas ? 'Chotu canvas' : 'Chotu assistant'}
      className={cn(
        styles.root,
        'fixed z-50 flex bg-[#FFFBF5] font-[Inter,system-ui,sans-serif] text-[#1C1410]',
        floating &&
          `${styles.panel} top-20 right-4 bottom-4 w-[420px] max-w-[calc(100%-32px)] flex-col rounded-b-[20px] border border-t-0 border-[rgba(28,20,16,.11)] shadow-[0_16px_40px_rgba(28,20,16,.18),0_0_1px_rgba(28,20,16,.3)]`,
        canvas && 'top-0 right-0 bottom-0 flex-row border-l border-[rgba(28,20,16,.11)]',
        !isDesktop && `${styles.sheet} inset-x-0 top-0 flex-col`,
      )}
      style={canvas ? { left: sidebarEdge } : undefined}
    >
      <div
        className={cn(
          'relative flex min-h-0 min-w-0 flex-col',
          canvas ? 'w-[420px] flex-none border-r border-[rgba(28,20,16,.11)]' : 'flex-1',
        )}
      >
        {floating && (
          <>
            <div className={styles.puff} aria-hidden />
            <div
              aria-hidden
              className="absolute -top-10 left-2.5 h-[70px] w-[120px] rounded-t-[60px] bg-[#FFFBF5] [filter:drop-shadow(0_-1px_0_rgba(28,20,16,.12))]"
            />
          </>
        )}
        <div className={cn('absolute z-[2]', floating ? '-top-16 left-[18px]' : 'top-2.5 left-4')}>
          <ChotuCharacter mood={mood} size={floating ? 104 : 84} eye={eye} />
        </div>
        <header
          className={cn(
            'relative flex items-center gap-1 pr-2.5',
            floating ? 'min-h-12 pt-1.5 pb-2 pl-[136px]' : 'min-h-[100px] pt-4 pb-2 pl-[112px]',
          )}
        >
          <div className="min-w-0 flex-1">
            <div className="font-[Georgia,serif] text-xl font-bold">Chotu</div>
            <div role="status" aria-live="polite" className="text-xs text-[#6B5D52]">
              {STATUS[mood]}
            </div>
          </div>
          <button
            type="button"
            className={iconButton}
            aria-label="Chat history"
            aria-pressed={showHistory}
            onClick={() => setShowHistory((v) => !v)}
          >
            <History className="size-[18px]" aria-hidden />
          </button>
          {isDesktop && (
            <button
              type="button"
              className={iconButton}
              aria-label={canvas ? 'Back to floating' : 'Expand to canvas'}
              title={canvas ? 'Back to floating' : 'Expand to canvas'}
              onClick={() => setMode(canvas ? 'float' : 'canvas')}
            >
              {canvas ? (
                <Minimize2 className="size-[18px]" aria-hidden />
              ) : (
                <Maximize2 className="size-[18px]" aria-hidden />
              )}
            </button>
          )}
          <button
            type="button"
            className={iconButton}
            aria-label="New chat"
            onClick={() => {
              newChat();
              setShowHistory(false);
            }}
          >
            <Plus className="size-[18px]" aria-hidden />
          </button>
          <button type="button" className={iconButton} aria-label="Close Chotu" onClick={close}>
            <X className="size-[18px]" aria-hidden />
          </button>
        </header>
        <div className="relative px-4 pt-1 pb-3">
          <div className="flex justify-between gap-2 text-xs text-[#6B5D52]">
            <span>
              {used} of {limit} questions today
            </span>
            <span>Read-only · never changes data</span>
          </div>
          <div
            role="progressbar"
            aria-label="Questions used today"
            aria-valuemin={0}
            aria-valuemax={limit}
            aria-valuenow={used}
            className="mt-1.5 h-1 overflow-hidden rounded-sm bg-[#F1E8DC]"
          >
            <div
              className="h-full rounded-sm transition-[width] duration-400"
              style={{
                width: `${limit ? Math.min(100, (used / limit) * 100) : 0}%`,
                background: used >= limit ? '#B45309' : '#F59E0B',
              }}
            />
          </div>
        </div>
        <ChotuChat
          input={input}
          setInput={setInput}
          showHistory={showHistory}
          setShowHistory={setShowHistory}
        />
      </div>
      {canvas && <ChotuBoard />}
    </motion.section>
  );
}
