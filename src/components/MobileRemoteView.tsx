import { useEffect, useRef, useState } from 'react';
import {
  Send,
  MousePointerClick,
  ArrowUp,
  ArrowDown,
  Smartphone,
  Terminal,
  Globe,
  Code2,
  FolderOpen,
  Check,
  Wifi,
  WifiOff,
  X,
  Mic,
  MicOff,
  Keyboard,
} from 'lucide-react';

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface MobileRemoteViewProps {
  pairCode: string;
  onExit: () => void;
}

export function MobileRemoteView({ pairCode, onExit }: MobileRemoteViewProps) {
  const [connected, setConnected] = useState(false);
  const [desktopOnline, setDesktopOnline] = useState(false);
  const [bridgeConnected, setBridgeConnected] = useState(false);
  const [command, setCommand] = useState('');
  const [typeText, setTypeText] = useState('');
  const [lastReply, setLastReply] = useState('');
  const [statusText, setStatusText] = useState('');
  const [sentFlash, setSentFlash] = useState(false);
  const [typedFlash, setTypedFlash] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState('');
  const [cursor, setCursor] = useState({ x: 50, y: 50 });

  const padRef = useRef<HTMLDivElement | null>(null);
  const cursorRef = useRef({ x: 50, y: 50 });
  const lastTouchRef = useRef<{ x: number; y: number; startedAt: number; moved: boolean } | null>(null);
  const lastMoveSent = useRef(0);
  const recRef = useRef<SpeechRecognitionLike | null>(null);

  const vibrate = (ms = 10) => {
    try {
      navigator.vibrate?.(ms);
    } catch {
      // ignore unsupported devices
    }
  };

  useEffect(() => {
    let active = true;
    const url = `/api/pair/${encodeURIComponent(pairCode)}/stream?role=mobile`;
    const es = new EventSource(url);

    es.onopen = () => {
      if (active) setConnected(true);
    };
    es.onerror = () => {
      if (active) setConnected(false);
    };

    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'status') {
          if (typeof msg.payload?.desktopCount === 'number') {
            setDesktopOnline(msg.payload.desktopCount > 0);
          }
          if (typeof msg.payload?.bridgeConnected === 'boolean') {
            setBridgeConnected(msg.payload.bridgeConnected);
          }
          if (msg.payload?.state) {
            if (typeof msg.payload.state.lastReply === 'string') setLastReply(msg.payload.state.lastReply);
            if (typeof msg.payload.state.status === 'string') setStatusText(msg.payload.state.status);
            if (typeof msg.payload.state.bridgeConnected === 'boolean') {
              setBridgeConnected(msg.payload.state.bridgeConnected);
            }
          }
          if (typeof msg.payload?.status === 'string') setStatusText(msg.payload.status);
        } else if (msg.type === 'reply' && typeof msg.payload?.text === 'string') {
          setLastReply(msg.payload.text);
        }
      } catch {
        // ignore malformed event
      }
    };

    const pollState = () => {
      fetch(`/api/pair/${encodeURIComponent(pairCode)}/state`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!active || !data) return;
          setConnected(true);
          setDesktopOnline(data.desktopCount > 0);
          setBridgeConnected(Boolean(data.state?.bridgeConnected));
          if (data.state?.lastReply) setLastReply(data.state.lastReply);
          if (data.state?.status) setStatusText(data.state.status);
        })
        .catch(() => undefined);
    };

    pollState();
    const timer = window.setInterval(pollState, 3000);

    return () => {
      active = false;
      window.clearInterval(timer);
      es.close();
    };
  }, [pairCode]);

  const send = async (
    type: 'cursor' | 'click' | 'scroll' | 'prompt' | 'action' | 'nav',
    payload: Record<string, unknown>
  ) => {
    try {
      await fetch(`/api/pair/${encodeURIComponent(pairCode)}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sender: 'mobile', type, payload }),
      });
    } catch {
      // ignore network error
    }
  };

  // Relative laptop-style touchpad math
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    lastTouchRef.current = {
      x: e.clientX,
      y: e.clientY,
      startedAt: Date.now(),
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const prev = lastTouchRef.current;
    if (!prev) return;
    const rect = padRef.current?.getBoundingClientRect();
    if (!rect) return;

    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) prev.moved = true;

    prev.x = e.clientX;
    prev.y = e.clientY;

    const speed = 1.45;
    const nx = Math.max(2, Math.min(98, cursorRef.current.x + (dx / rect.width) * 100 * speed));
    const ny = Math.max(2, Math.min(98, cursorRef.current.y + (dy / rect.height) * 100 * speed));
    cursorRef.current = { x: nx, y: ny };
    setCursor({ x: nx, y: ny });

    const now = Date.now();
    if (now - lastMoveSent.current > 40) {
      lastMoveSent.current = now;
      send('cursor', { x: Number(nx.toFixed(1)), y: Number(ny.toFixed(1)) });
    }
  };

  const handlePointerUp = () => {
    const prev = lastTouchRef.current;
    lastTouchRef.current = null;
    if (!prev) return;
    if (!prev.moved && Date.now() - prev.startedAt < 260) {
      vibrate(12);
      send('click', { button: 'left' });
    }
  };

  const submitCommand = (overrideText?: string) => {
    const text = (overrideText ?? command).trim();
    if (!text) return;
    vibrate(12);
    setCommand('');
    send('prompt', { text });
    setSentFlash(true);
    setTimeout(() => setSentFlash(false), 1200);
  };

  const submitTypeText = () => {
    const text = typeText;
    if (!text.trim()) return;
    vibrate(10);
    setTypeText('');
    send('action', { type: 'type_text', value: text, label: 'Type text' });
    setTypedFlash(true);
    setTimeout(() => setTypedFlash(false), 1200);
  };

  const toggleVoice = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      setVoiceNote('Direct voice recognition unavailable — use your phone keyboard mic.');
      return;
    }
    setVoiceNote('');
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }
    const rec = new Rec();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript;
      if (transcript) {
        submitCommand(transcript);
        setVoiceNote(`Sent: "${transcript}"`);
      }
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => {
      setListening(false);
      setVoiceNote('Could not capture audio — check mic permission.');
    };
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const quickApps = [
    { app: 'code', label: 'VS Code', icon: Code2 },
    { app: 'chrome', label: 'Chrome', icon: Globe },
    { app: 'terminal', label: 'Terminal', icon: Terminal },
    { app: 'explorer', label: 'Files', icon: FolderOpen },
  ];

  return (
    <div className="min-h-dvh flex flex-col bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100">
      <header className="h-14 shrink-0 px-4 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Smartphone className="h-4 w-4 shrink-0" />
          <span className="font-semibold text-sm truncate">OpenAgent Remote</span>
          <span className="text-xs font-mono text-neutral-500">· {pairCode}</span>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <span className="inline-flex items-center gap-1 text-xs text-neutral-600 dark:text-neutral-400">
            {connected && desktopOnline ? (
              <>
                <Wifi className="h-3.5 w-3.5" />
                Linked
              </>
            ) : (
              <>
                <WifiOff className="h-3.5 w-3.5" />
                Waiting
              </>
            )}
          </span>
          <button
            type="button"
            onClick={onExit}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300"
            aria-label="Exit remote mode"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      <main className="flex-1 flex flex-col gap-3 p-3.5 max-w-lg w-full mx-auto">
        <div className="flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400 px-1">
          <span>
            {bridgeConnected
              ? 'PC connected — mouse, typing & apps active'
              : desktopOnline
                ? 'Desktop linked — trackpad & AI ready'
                : 'Waiting for desktop window...'}
          </span>
          {statusText && <span className="font-mono">{statusText}</span>}
        </div>

        {/* Laptop-style Relative Trackpad */}
        <div
          ref={padRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="relative flex-1 min-h-[220px] rounded-2xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 touch-none select-none flex items-center justify-center text-center p-4"
        >
          <span className="text-xs text-neutral-400 pointer-events-none">
            Slide like a laptop trackpad · Tap to click
          </span>
          <span
            className="pointer-events-none absolute h-3.5 w-3.5 rounded-full bg-neutral-900 dark:bg-white shadow"
            style={{ left: `${cursor.x}%`, top: `${cursor.y}%`, transform: 'translate(-50%, -50%)' }}
          />
        </div>

        {/* Precision Click & Scroll Buttons */}
        <div className="grid grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => {
              vibrate(12);
              send('click', { button: 'left' });
            }}
            className="h-11 rounded-xl bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-xs font-medium inline-flex items-center justify-center gap-1"
          >
            <MousePointerClick className="h-3.5 w-3.5" />
            Left
          </button>
          <button
            type="button"
            onClick={() => {
              vibrate(12);
              send('action', { type: 'click', value: 'right', label: 'Right click' });
            }}
            className="h-11 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-medium"
          >
            Right
          </button>
          <button
            type="button"
            onClick={() => {
              vibrate(8);
              send('scroll', { dir: 'up' });
            }}
            className="h-11 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-medium inline-flex items-center justify-center gap-1"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            Up
          </button>
          <button
            type="button"
            onClick={() => {
              vibrate(8);
              send('scroll', { dir: 'down' });
            }}
            className="h-11 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-medium inline-flex items-center justify-center gap-1"
          >
            <ArrowDown className="h-3.5 w-3.5" />
            Down
          </button>
        </div>

        {/* Live PC Keyboard Text Sender */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitTypeText();
          }}
          className="flex items-center gap-2"
        >
          <div className="relative flex-1">
            <Keyboard className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400 pointer-events-none" />
            <input
              type="text"
              dir="auto"
              value={typeText}
              onChange={(e) => setTypeText(e.target.value)}
              placeholder="Type text on PC (Arabic / English)..."
              className="w-full h-11 pl-9 pr-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 text-sm focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={!typeText.trim()}
            className="h-11 px-4 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
          >
            {typedFlash ? <Check className="h-4 w-4" /> : 'Type'}
          </button>
        </form>

        {/* Quick Apps */}
        <div className="grid grid-cols-4 gap-2">
          {quickApps.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.app}
                type="button"
                onClick={() => {
                  vibrate(10);
                  send('action', { type: 'open_app', value: item.app, label: `Open ${item.label}` });
                }}
                className="h-13 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 flex flex-col items-center justify-center gap-1 text-[11px] font-medium"
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </div>

        {lastReply && (
          <div dir="auto" className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed max-h-28 overflow-y-auto">
            {lastReply}
          </div>
        )}

        {voiceNote && (
          <div className="text-xs text-neutral-600 dark:text-neutral-400 px-1">{voiceNote}</div>
        )}

        {/* AI Command Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitCommand();
          }}
          className="flex items-center gap-2 pt-0.5"
        >
          <button
            type="button"
            onClick={toggleVoice}
            className={`h-12 w-12 shrink-0 rounded-xl border flex items-center justify-center transition-colors ${
              listening
                ? 'bg-neutral-900 border-neutral-900 text-white dark:bg-white dark:border-white dark:text-neutral-900'
                : 'border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200'
            }`}
            aria-label="Voice command"
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
          <input
            type="text"
            dir="auto"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder="Send prompt to OpenAgent..."
            className="flex-1 h-12 px-4 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900 dark:focus:ring-white"
          />
          <button
            type="submit"
            disabled={!command.trim()}
            className="h-12 w-12 shrink-0 rounded-xl bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 flex items-center justify-center disabled:opacity-40"
            aria-label="Send"
          >
            {sentFlash ? <Check className="h-4 w-4" /> : <Send className="h-4 w-4" />}
          </button>
        </form>
      </main>
    </div>
  );
}
