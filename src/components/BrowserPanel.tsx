import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  ExternalLink,
  Search,
  Loader2,
  Globe,
  Bookmark,
} from 'lucide-react';
import { ModelId, ProviderId, SearchSource } from '../types';

interface BrowserPanelProps {
  provider: ProviderId;
  model: ModelId;
}

const QUICK_SITES = [
  { label: 'TikTok', url: 'https://www.tiktok.com/' },
  { label: 'Instagram', url: 'https://www.instagram.com/' },
  { label: 'YouTube', url: 'https://www.youtube.com/' },
  { label: 'X', url: 'https://x.com/' },
  { label: 'Reddit', url: 'https://www.reddit.com/' },
  { label: 'WhatsApp', url: 'https://web.whatsapp.com/' },
  { label: 'Twitch', url: 'https://www.twitch.tv/' },
  { label: 'Google', url: 'https://www.google.com/' },
];

const BOOKMARKS = [
  { label: 'Godot Docs', url: 'https://docs.godotengine.org/en/stable/' },
  { label: 'Rust Book', url: 'https://doc.rust-lang.org/book/' },
  { label: 'C++ Reference', url: 'https://en.cppreference.com/w/' },
  { label: 'GitHub', url: 'https://github.com/' },
  { label: 'itch.io', url: 'https://itch.io/' },
  { label: 'Unreal Docs', url: 'https://dev.epicgames.com/documentation/en-us/unreal-engine/' },
];

export function BrowserPanel({ provider, model }: BrowserPanelProps) {
  const [address, setAddress] = useState('');
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [mode, setMode] = useState<'ai' | 'frame'>('ai');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState('');
  const [sources, setSources] = useState<SearchSource[]>([]);
  const [activeTarget, setActiveTarget] = useState('');

  const navigate = async (rawTarget?: string, pushHistory = true) => {
    const clean = (rawTarget ?? address).trim();
    if (!clean) return;
    setAddress(clean);
    setActiveTarget(clean);
    setError('');
    setLoading(true);

    if (pushHistory) {
      const next = [...history.slice(0, histIdx + 1), clean];
      setHistory(next);
      setHistIdx(next.length - 1);
    }

    try {
      const res = await fetch('/api/agent/browse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: clean, question: question.trim(), lang: 'en', provider, model }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Browse failed');
      setSummary(data.summary || '');
      setSources(Array.isArray(data.sources) ? data.sources : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load page');
    } finally {
      setLoading(false);
    }
  };

  const goBack = () => {
    if (histIdx <= 0) return;
    const idx = histIdx - 1;
    setHistIdx(idx);
    navigate(history[idx], false);
  };

  const goForward = () => {
    if (histIdx >= history.length - 1) return;
    const idx = histIdx + 1;
    setHistIdx(idx);
    navigate(history[idx], false);
  };

  const isUrl = /^https?:\/\//i.test(activeTarget);

  return (
    <div className="flex flex-col h-full min-h-0 bg-neutral-50 dark:bg-neutral-950">
      <div className="border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 px-4 py-3 space-y-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={goBack}
            disabled={histIdx <= 0}
            className="h-9 w-9 shrink-0 rounded-lg border border-neutral-200 dark:border-neutral-800 flex items-center justify-center disabled:opacity-35 hover:bg-neutral-100 dark:hover:bg-neutral-900"
            aria-label="Back"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={goForward}
            disabled={histIdx >= history.length - 1}
            className="h-9 w-9 shrink-0 rounded-lg border border-neutral-200 dark:border-neutral-800 flex items-center justify-center disabled:opacity-35 hover:bg-neutral-100 dark:hover:bg-neutral-900"
            aria-label="Forward"
          >
            <ArrowRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => activeTarget && navigate(activeTarget, false)}
            disabled={!activeTarget || loading}
            className="h-9 w-9 shrink-0 rounded-lg border border-neutral-200 dark:border-neutral-800 flex items-center justify-center disabled:opacity-35 hover:bg-neutral-100 dark:hover:bg-neutral-900"
            aria-label="Reload"
          >
            <RotateCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              navigate();
            }}
            className="flex-1 flex items-center gap-2 min-w-0"
          >
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute top-1/2 -translate-y-1/2 left-3 h-3.5 w-3.5 text-neutral-400" />
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Enter https:// URL or search the web..."
                className="w-full h-9 pl-9 pr-3 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900 dark:focus:ring-white"
              />
            </div>
            <button
              type="submit"
              disabled={loading || !address.trim()}
              className="h-9 px-4 rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-xs font-medium hover:opacity-90 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              Go
            </button>
          </form>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
          <Bookmark className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
          {[...QUICK_SITES, ...BOOKMARKS].map((bm) => (
            <button
              key={bm.url}
              type="button"
              onClick={() => navigate(bm.url)}
              className="px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 whitespace-nowrap shrink-0"
            >
              {bm.label}
            </button>
          ))}
        </div>
      </div>

      {activeTarget && (
        <div className="px-4 py-2 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-900">
            <button
              type="button"
              onClick={() => setMode('ai')}
              className={`px-3 py-1 rounded-md text-xs font-medium ${
                mode === 'ai'
                  ? 'bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white shadow-sm'
                  : 'text-neutral-500'
              }`}
            >
              AI Reader
            </button>
            {isUrl && (
              <button
                type="button"
                onClick={() => setMode('frame')}
                className={`px-3 py-1 rounded-md text-xs font-medium ${
                  mode === 'frame'
                    ? 'bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white shadow-sm'
                    : 'text-neutral-500'
                }`}
              >
                Live Frame
              </button>
            )}
          </div>
          {isUrl && (
            <a
              href={activeTarget}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white underline underline-offset-4"
            >
              <ExternalLink className="h-3 w-3" />
              Open externally
            </a>
          )}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
        {!activeTarget ? (
          <div className="mx-auto max-w-3xl py-8 sm:py-12 text-center space-y-6">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-neutral-900 text-white dark:bg-white dark:text-neutral-900">
              <Globe className="h-5 w-5" />
            </div>
            <div className="space-y-2">
              <h1 className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">
                OpenAgent Built-In Browser
              </h1>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed max-w-xl mx-auto">
                Search the live web, inspect any URL with AI Reader, or open TikTok, Instagram, YouTube, and any site directly.
              </p>
            </div>
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Optional focus question for the AI reader..."
              className="w-full max-w-md h-10 px-4 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-sm focus:outline-none"
            />
            <div className="pt-2 space-y-2 text-left">
              <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400 px-1">
                Quick Open Social & Web
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {QUICK_SITES.map((site) => (
                  <div
                    key={site.url}
                    className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-3 flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => navigate(site.url)}
                      className="text-xs font-medium text-neutral-900 dark:text-neutral-100 hover:underline text-left truncate"
                    >
                      {site.label}
                    </button>
                    <a
                      href={site.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-white"
                      title={`Open ${site.label}`}
                      aria-label={`Open ${site.label}`}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : mode === 'frame' && isUrl ? (
          <div className="h-full min-h-[420px] flex flex-col gap-2">
            <div className="text-xs text-neutral-500 dark:text-neutral-400">
              Note: Some sites block iframe embedding for security. Use AI Reader or Open externally if a site refuses to render.
            </div>
            <iframe
              title="OpenAgent Browser Frame"
              src={activeTarget}
              sandbox="allow-scripts allow-same-origin allow-forms"
              className="flex-1 w-full rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white"
            />
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-4">
            {loading ? (
              <div className="flex items-center gap-2 text-sm text-neutral-500 py-8 justify-center">
                <Loader2 className="h-4 w-4 animate-spin" />
                Reading and analyzing page...
              </div>
            ) : error ? (
              <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-neutral-950 p-4 text-sm text-red-700 dark:text-red-400">
                {error}
              </div>
            ) : (
              <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 sm:p-6 space-y-4">
                <div className="text-xs font-mono text-neutral-500 break-all">{activeTarget}</div>
                <div className="text-sm leading-relaxed whitespace-pre-wrap text-neutral-800 dark:text-neutral-200">
                  {summary}
                </div>
                {sources.length > 0 && (
                  <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5">
                    <div className="text-xs font-medium text-neutral-500">Sources</div>
                    {sources.slice(0, 8).map((s, i) => (
                      <a
                        key={i}
                        href={s.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1.5 text-xs text-neutral-700 dark:text-neutral-300 underline underline-offset-4 hover:text-neutral-950 dark:hover:text-white truncate"
                      >
                        <ExternalLink className="h-3 w-3 shrink-0" />
                        <span className="truncate">{s.title || s.url}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
