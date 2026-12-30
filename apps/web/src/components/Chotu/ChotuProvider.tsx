'use client';

import { useChat, type UseChatHelpers } from '@ai-sdk/react';
import {
  type AssistantBoard,
  assistantMessageMetadataSchema,
  assistantStatusDataSchema,
  type AssistantUsage,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { useQueryClient } from '@tanstack/react-query';
import { DefaultChatTransport } from 'ai';
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import usePermissions from '@/hooks/auth/usePermissions';
import usePersistedState from '@/hooks/usePersistedState';
import { emitPaywall } from '@/lib/paywall-events';
import {
  ASSISTANT_THREADS_KEY,
  ASSISTANT_USAGE_KEY,
  useAssistantThread,
  useAssistantUsage,
  useSaveAssistantBoard,
} from '@/services/api/requests/assistant';
import store from '@/store';
import { useLogout } from '@/store/hooks/auth';

import ChotuLauncher from './ChotuLauncher';
import ChotuPanel from './ChotuPanel';
import { type ChotuMessage, messageCards, messageText } from './messages';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';
const THREAD_KEY = 'chotu-thread';
/** After this long without an answer the chat says it's taking longer than usual. */
const SLOW_MS = 5000;
const MODES = ['float', 'canvas'] as const;
export type ChotuMode = (typeof MODES)[number];

export type ChotuSession = {
  open: boolean;
  mode: ChotuMode;
  /** Canvas mode only exists at ≥ 1024px; below that the panel is a full-screen sheet. */
  isDesktop: boolean;
  threadId: string | null;
  setThreadId: (id: string | null) => void;
  toggle: () => void;
  close: () => void;
  setMode: (mode: ChotuMode, focusMessageId?: string) => void;
  chat: UseChatHelpers<ChotuMessage>;
  usage: AssistantUsage | undefined;
  /** 'limit' after a 429 (or when today's questions are used up); 'error' after any other failure. */
  failure: 'limit' | 'error' | null;
  limited: boolean;
  /** Set for a few seconds after an answer completes (Chotu's happy mood). */
  justFinished: boolean;
  loadingThread: boolean;
  send: (text: string) => void;
  retry: () => void;
  /** Re-asks a question that got no answer: the latest one in place, an older one as a new question. */
  askAgain: (messageId: string) => void;
  /** Stops the answer in progress (the question stays, marked unanswered). */
  stopAnswer: () => void;
  /** No answer after 5 s: the chat says it's taking longer than usual. */
  slow: boolean;
  /** The API moved this question to the faster backup model. */
  fallback: boolean;
  newChat: () => void;
  openThread: (id: string) => void;
  board: AssistantBoard;
  setBoard: (board: AssistantBoard) => void;
  landingId: string | null;
  highlight: { messageId: string; target: 'chat' | 'board' } | null;
  highlightMessage: (messageId: string, target: 'chat' | 'board') => void;
};

const ChotuContext = createContext<ChotuSession | null>(null);

export function useChotu(): ChotuSession {
  const session = useContext(ChotuContext);
  if (!session) throw new Error('useChotu must be used inside ChotuProvider');
  return session;
}

function useIsDesktop(): boolean {
  const [desktop, setDesktop] = useState(true);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)');
    const update = (): void => setDesktop(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return desktop;
}

function readStoredThread(): string | null {
  try {
    return window.localStorage.getItem(THREAD_KEY);
  } catch {
    return null;
  }
}

function storeThread(id: string | null): void {
  try {
    if (id) window.localStorage.setItem(THREAD_KEY, id);
    else window.localStorage.removeItem(THREAD_KEY);
  } catch {
    // Storage unavailable: the thread just won't reopen after a reload.
  }
}

/** The chat session; only mounted for users who may use Chotu while it is available. */
function ChotuSessionProvider({ usage }: { usage: AssistantUsage }): ReactElement {
  const queryClient = useQueryClient();
  const logout = useLogout();
  const isDesktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  const [storedMode, setStoredMode] = usePersistedState<ChotuMode>('chotu-mode', 'float', MODES);
  const mode: ChotuMode = isDesktop ? storedMode : 'float';
  const [threadId, setThreadIdState] = useState<string | null>(null);
  const [threadToLoad, setThreadToLoad] = useState<string | null>(null);
  const [failure, setFailure] = useState<'limit' | 'error' | null>(null);
  const [justFinished, setJustFinished] = useState(false);
  const [board, setBoardState] = useState<AssistantBoard>([]);
  const [boardDirty, setBoardDirty] = useState(false);
  const [landingId, setLandingId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<ChotuSession['highlight']>(null);
  const [slow, setSlow] = useState(false);
  const [fallback, setFallback] = useState(false);

  const threadRef = useRef<string | null>(null);
  const modeRef = useRef<ChotuMode>(mode);
  modeRef.current = mode;
  const lastStatus = useRef<number | null>(null);
  /** Set while Chotu itself stops a stream (new chat / past chat), so that abort isn't an error. */
  const stopping = useRef(false);
  const timers = useRef<number[]>([]);
  const saveBoard = useSaveAssistantBoard();

  const setThreadId = useCallback((id: string | null) => {
    threadRef.current = id;
    setThreadIdState(id);
    storeThread(id);
  }, []);

  // Reopen the last chat after a reload (loaded when the panel first opens).
  useEffect(() => {
    const stored = readStoredThread();
    if (stored) {
      threadRef.current = stored;
      setThreadIdState(stored);
    }
  }, []);

  const later = (fn: () => void, ms: number): void => {
    timers.current.push(window.setTimeout(fn, ms));
  };
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const transport = useMemo(
    () =>
      new DefaultChatTransport<ChotuMessage>({
        api: `${API_URL}/assistant/chat`,
        headers: () => ({ Authorization: `Bearer ${store.getState().auth.accessToken ?? ''}` }),
        prepareSendMessagesRequest: ({ messages }) => {
          const last = messages[messages.length - 1];
          const text =
            last?.parts.map((part) => (part.type === 'text' ? part.text : '')).join('') ?? '';
          return {
            body: {
              threadId: threadRef.current,
              message: { id: last?.id, role: 'user', parts: [{ type: 'text', text }] },
            },
          };
        },
        fetch: async (input, init) => {
          lastStatus.current = null;
          const response = await fetch(input, init);
          lastStatus.current = response.status;
          return response;
        },
      }),
    [],
  );

  const appendToBoard = useCallback((messageId: string) => {
    setBoardState((current) =>
      current.some((item) => item.messageId === messageId)
        ? current
        : [...current, { messageId, pinned: false }],
    );
    setBoardDirty(true);
  }, []);

  const chat = useChat<ChotuMessage>({
    transport,
    generateId: () => crypto.randomUUID(),
    messageMetadataSchema: assistantMessageMetadataSchema,
    onData: (part) => {
      if (part.type !== 'data-status') return;
      const parsed = assistantStatusDataSchema.safeParse(part.data);
      if (parsed.success && parsed.data.fallback) setFallback(true);
    },
    onError: () => {
      if (lastStatus.current === 401) {
        logout();
        return;
      }
      // This request skips the axios interceptor that opens the paywall for a lapsed plan.
      if (lastStatus.current === 402) emitPaywall();
      setFailure(lastStatus.current === 429 ? 'limit' : 'error');
      void queryClient.invalidateQueries({ queryKey: ASSISTANT_USAGE_KEY });
    },
    onFinish: ({ message, isError, isAbort }) => {
      void queryClient.invalidateQueries({ queryKey: ASSISTANT_THREADS_KEY });
      // The API's 60 s timeout ends the stream with an abort part; only our own stop is silent.
      if (isAbort && !stopping.current) setFailure('error');
      stopping.current = false;
      if (isError || isAbort || message.role !== 'assistant') return;
      setJustFinished(true);
      later(() => setJustFinished(false), 4000);
      if (modeRef.current === 'canvas' && messageCards(message).length) {
        appendToBoard(message.id);
        setLandingId(message.id);
        later(() => setLandingId(null), 900);
      }
    },
  });
  const { messages, setMessages, sendMessage, regenerate, stop, status, clearError } = chat;

  // The stream's first part carries the thread id and today's usage.
  const latestMeta = messages[messages.length - 1]?.metadata;
  useEffect(() => {
    if (!latestMeta) return;
    if (latestMeta.threadId !== threadRef.current) setThreadId(latestMeta.threadId);
    queryClient.setQueryData<AssistantUsage>(ASSISTANT_USAGE_KEY, (old) =>
      old ? { ...old, used: latestMeta.usage.used, limit: latestMeta.usage.limit } : old,
    );
  }, [latestMeta, queryClient, setThreadId]);

  // Opening a past chat (or the stored one) loads its messages and board snapshot.
  const loaded = useAssistantThread(threadToLoad);
  useEffect(() => {
    if (!threadToLoad) return;
    if (loaded.data && loaded.data.id === threadToLoad) {
      setMessages(loaded.data.messages as ChotuMessage[]);
      setBoardState(loaded.data.board);
      setBoardDirty(false);
      setThreadToLoad(null);
    } else if (loaded.isError) {
      setThreadId(null);
      setThreadToLoad(null);
    }
  }, [loaded.data, loaded.isError, threadToLoad, setMessages, setThreadId]);

  useEffect(() => {
    if (open && threadId && !messages.length && status === 'ready') setThreadToLoad(threadId);
    // Only when the panel opens; later thread changes come from the stream.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Debounced board save.
  useEffect(() => {
    if (!boardDirty || !threadId) return;
    const timer = window.setTimeout(() => {
      saveBoard.mutate({ threadId, board });
      setBoardDirty(false);
    }, 500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, boardDirty, threadId]);

  const setBoard = useCallback((next: AssistantBoard) => {
    setBoardState(next);
    setBoardDirty(true);
  }, []);

  const highlightMessage = useCallback((messageId: string, target: 'chat' | 'board') => {
    setHighlight({ messageId, target });
    const id = target === 'board' ? `chotu-card-${messageId}` : `chotu-msg-${messageId}`;
    window.requestAnimationFrame(() =>
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }),
    );
    later(() => setHighlight((h) => (h?.messageId === messageId ? null : h)), 2400);
  }, []);

  const setMode = useCallback(
    (next: ChotuMode, focusMessageId?: string) => {
      if (next === 'canvas') {
        // First switch to canvas: every answered message not yet on the board lands on it.
        setBoardState((current) => {
          if (current.length) return current;
          const answered = messages
            .filter((m) => m.role === 'assistant' && messageCards(m).length)
            .map((m) => ({ messageId: m.id, pinned: false }));
          if (answered.length) setBoardDirty(true);
          return answered;
        });
        if (focusMessageId) appendToBoard(focusMessageId);
      }
      setStoredMode(next);
      setOpen(true);
      if (focusMessageId) later(() => highlightMessage(focusMessageId, 'board'), 450);
    },
    [appendToBoard, highlightMessage, messages, setStoredMode],
  );

  const limited = failure === 'limit' || usage.used >= usage.limit;

  // "Taking longer than usual" after SLOW_MS without the answer finishing.
  const busy = status === 'submitted' || status === 'streaming';
  useEffect(() => {
    if (!busy) {
      setSlow(false);
      setFallback(false);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), SLOW_MS);
    return () => window.clearTimeout(timer);
  }, [busy]);

  const send = useCallback(
    (text: string) => {
      const question = text.trim();
      if (!question || limited || status !== 'ready') return;
      setFailure(null);
      clearError();
      void sendMessage({ text: question });
    },
    [clearError, limited, sendMessage, status],
  );

  const retry = useCallback(() => {
    setFailure(null);
    clearError();
    void regenerate();
  }, [clearError, regenerate]);

  const askAgain = useCallback(
    (messageId: string) => {
      if (limited || status !== 'ready') return;
      const index = messages.findIndex((m) => m.id === messageId);
      const question = messages[index];
      if (!question) return;
      setFailure(null);
      clearError();
      const later = messages.slice(index + 1);
      if (later.every((m) => m.role !== 'user')) {
        // The latest question: drop its empty answer and send the same message again.
        void regenerate({ messageId });
      } else {
        void sendMessage({ text: messageText(question) });
      }
    },
    [clearError, limited, messages, regenerate, sendMessage, status],
  );

  const stopAnswer = useCallback(() => {
    stopping.current = true;
    void stop();
  }, [stop]);

  const newChat = useCallback(() => {
    if (status !== 'ready' && status !== 'error') stopping.current = true;
    void stop();
    setMessages([]);
    setThreadId(null);
    setBoardState([]);
    setBoardDirty(false);
    setFailure(null);
    clearError();
  }, [clearError, setMessages, setThreadId, status, stop]);

  const openThread = useCallback(
    (id: string) => {
      if (status !== 'ready' && status !== 'error') stopping.current = true;
      void stop();
      setFailure(null);
      clearError();
      setMessages([]);
      setThreadId(id);
      setThreadToLoad(id);
    },
    [clearError, setMessages, setThreadId, status, stop],
  );

  const toggle = useCallback(() => setOpen((v) => !v), []);
  const close = useCallback(() => setOpen(false), []);

  // Cmd/Ctrl+K toggles; Esc collapses canvas → float → closed. Ignored while a dialog is open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (document.querySelector('[role=dialog][data-open]')) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((v) => !v);
        return;
      }
      if (event.key === 'Escape' && open) {
        if (mode === 'canvas') setStoredMode('float');
        else setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, open, setStoredMode]);

  const session: ChotuSession = {
    open,
    mode,
    isDesktop,
    threadId,
    setThreadId,
    toggle,
    close,
    setMode,
    chat,
    usage,
    failure,
    limited,
    justFinished,
    loadingThread: threadToLoad !== null,
    send,
    retry,
    askAgain,
    stopAnswer,
    slow,
    fallback,
    newChat,
    openThread,
    board,
    setBoard,
    landingId,
    highlight,
    highlightMessage,
  };

  return (
    <ChotuContext.Provider value={session}>
      <ChotuLauncher />
      {open && <ChotuPanel />}
    </ChotuContext.Provider>
  );
}

/**
 * Chotu, the read-only data assistant (REST-156). Wraps the regular app shell; renders nothing
 * extra unless the user holds `assistant:use` and the API has an AI provider.
 */
export default function ChotuProvider({ children }: { children: ReactNode }): ReactElement {
  const { can } = usePermissions();
  const allowed = can(Permission.ASSISTANT_USE);
  const usage = useAssistantUsage(allowed);
  // Rendered beside the shell (not around it) so the app never remounts when usage loads.
  return (
    <>
      {children}
      {allowed && usage.data?.enabled && <ChotuSessionProvider usage={usage.data} />}
    </>
  );
}
