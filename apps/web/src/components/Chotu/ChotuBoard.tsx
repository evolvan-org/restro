'use client';

import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { cn } from 'cn';
import { GripVertical, Pin, X } from 'lucide-react';
import { type ReactElement, useMemo, useState } from 'react';

import { CardStack } from './cards/ResultCard';
import styles from './chotu.module.css';
import { useChotu } from './ChotuProvider';
import { downloadCards } from './csv';
import { type ChotuMessage, messageCards, questionBefore } from './messages';

type Item = { messageId: string; pinned: boolean; question: string; message: ChotuMessage };

function BoardItem({ item }: { item: Item }): ReactElement {
  const { board, setBoard, highlight, highlightMessage, landingId } = useChotu();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.messageId,
  });
  const togglePin = (): void =>
    setBoard(board.map((b) => (b.messageId === item.messageId ? { ...b, pinned: !b.pinned } : b)));
  const remove = (): void => setBoard(board.filter((b) => b.messageId !== item.messageId));
  return (
    <article
      ref={setNodeRef}
      id={`chotu-card-${item.messageId}`}
      aria-label={`Card from: ${item.question}`}
      onClick={() => highlightMessage(item.messageId, 'chat')}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        styles.boardCard,
        // As wide as its content needs (not the whole row), never narrower than 340px.
        'w-fit min-w-[min(340px,100%)] max-w-full',
        highlight?.messageId === item.messageId && highlight.target === 'board' && styles.hl,
        landingId === item.messageId && styles.land,
        isDragging && styles.dragging,
      )}
    >
      <div className="flex items-center gap-1.5 px-0.5 pb-2">
        <button
          type="button"
          aria-label="Drag to rearrange"
          className="grid size-8 flex-none cursor-grab place-items-center rounded-[7px] text-[#6B5D52] max-lg:size-11"
          onClick={(event) => event.stopPropagation()}
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-3.5" aria-hidden />
        </button>
        <span className="min-w-0 flex-1 truncate text-xs text-[#6B5D52]">
          From: <b className="font-semibold text-[#1C1410]">{item.question}</b>
        </span>
        <button
          type="button"
          aria-label={item.pinned ? 'Unpin card' : 'Pin card'}
          aria-pressed={item.pinned}
          onClick={(event) => {
            event.stopPropagation();
            togglePin();
          }}
          className={cn(
            'grid size-8 place-items-center rounded-[7px] border border-[rgba(28,20,16,.12)]',
            item.pinned ? 'bg-[#FFF4E0]' : 'bg-white',
          )}
        >
          <Pin
            className="size-3.5 text-[#B45309]"
            fill={item.pinned ? '#F59E0B' : 'none'}
            aria-hidden
          />
        </button>
        <button
          type="button"
          aria-label="Remove from canvas"
          onClick={(event) => {
            event.stopPropagation();
            remove();
          }}
          className="grid size-8 place-items-center rounded-[7px] border border-[rgba(28,20,16,.12)] bg-white text-[#1C1410]"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
      <CardStack cards={messageCards(item.message)} />
    </article>
  );
}

/** The canvas: one card group per answer, pinned first, drag to reorder; saved per thread. */
export default function ChotuBoard(): ReactElement {
  const { board, setBoard, chat } = useChotu();
  const [notice, setNotice] = useState('');
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const items = useMemo(() => {
    const byId = new Map(chat.messages.map((m, i) => [m.id, { message: m, index: i }]));
    const all = board.flatMap((b): Item[] => {
      const found = byId.get(b.messageId);
      if (!found || !messageCards(found.message).length) return [];
      return [
        { ...b, message: found.message, question: questionBefore(chat.messages, found.index) },
      ];
    });
    return [...all.filter((i) => i.pinned), ...all.filter((i) => !i.pinned)];
  }, [board, chat.messages]);

  const pinned = items.filter((i) => i.pinned).length;

  const onDragEnd = ({ active, over }: DragEndEvent): void => {
    if (!over || active.id === over.id) return;
    const ids = items.map((i) => i.messageId);
    const moved = arrayMove(items, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    setBoard(moved.map(({ messageId, pinned: p }) => ({ messageId, pinned: p })));
  };

  const flash = (text: string): void => {
    setNotice(text);
    window.setTimeout(() => setNotice(''), 2600);
  };

  const downloadAll = (): void => {
    const cards = items.flatMap((i) => messageCards(i.message));
    if (!cards.length) return flash('Canvas is empty');
    const today = new Date().toLocaleDateString('en-CA');
    downloadCards(cards, today);
    flash(`Saved chotu-canvas-${today}.csv`);
  };

  return (
    <div
      aria-label="Chotu canvas"
      className={cn(styles.dotgrid, 'flex min-h-0 min-w-0 flex-1 flex-col')}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[rgba(28,20,16,.08)] bg-[rgba(255,251,245,.9)] px-5 py-3.5">
        <div>
          <h2 className="m-0 font-[Georgia,serif] text-xl">Canvas</h2>
          <div className="text-xs text-[#6B5D52]">
            {items.length} {items.length === 1 ? 'card' : 'cards'}
            {pinned ? ` · ${pinned} pinned` : ''} · drag to rearrange
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {notice && (
            <span role="status" className="text-xs text-[#6B5D52]">
              {notice}
            </span>
          )}
          <button
            type="button"
            onClick={() => setBoard(board.filter((b) => b.pinned))}
            className="h-9 rounded-[7px] border border-[rgba(28,20,16,.16)] bg-white px-3 text-[13px] font-medium text-[#1C1410]"
          >
            Clear unpinned
          </button>
          <button
            type="button"
            onClick={downloadAll}
            className="h-9 rounded-[7px] bg-[#B45309] px-3.5 text-[13px] font-semibold text-[#FFFBF5] hover:bg-[#92400E]"
          >
            Download all as CSV
          </button>
        </div>
      </div>
      <div className="relative min-h-0 flex-1 overflow-y-auto px-5 pt-5 pb-[72px]">
        {items.length === 0 ? (
          <div className="grid min-h-[360px] place-items-center text-center">
            <div className="max-w-[320px] rounded-2xl border-2 border-dashed border-[rgba(28,20,16,.16)] bg-white/60 p-6">
              <div className="font-[Georgia,serif] text-lg">Nothing on the canvas yet</div>
              <p className="mt-1.5 mb-0 text-[13px] text-[#6B5D52]">
                Answers land here as cards. Drag to rearrange, pin the ones to keep, collapse back
                to the floating cloud any time.
              </p>
            </div>
          </div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={items.map((i) => i.messageId)} strategy={rectSortingStrategy}>
              <div className="flex flex-wrap items-start gap-5">
                {items.map((item) => (
                  <BoardItem key={item.messageId} item={item} />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </div>
    </div>
  );
}
