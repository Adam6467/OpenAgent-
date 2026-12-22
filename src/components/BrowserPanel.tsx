import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Home,
  Plus,
  X,
  Search,
  Loader2,
  Globe,
  Bookmark,
  ExternalLink,
  Sparkles,
} from 'lucide-react';
import { ModelId, ProviderId, SearchSource } from '../types';

interface BrowserPanelProps {
  provider: ProviderId;
  model: ModelId;
}

interface BrowserTab {
  id: string;
  title: string;
  url: string;
  inputUrl: string;
  history: string[];
  histIdx: number;
}

interface WebviewElement extends HTMLElement {
  src: string;
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  getURL: () => string;
  getTitle: () => string;
}

const QUICK_SITES = [
  { label: 'Google', url: 'https://www.google.com/' },
  { label: 'YouTube', url: 'https://www.youtube.com/' },
  { label: 'TikTok', url: 'https://www.tiktok.com/' },
  { label: 'Instagram', url: 'https://www.instagram.com/' },
  { label: 'GitHub', url: 'https://github.com/' },
  { label: 'Reddit', url: 'https://www.reddit.com/' },
  { label: 'X', url: 'https://x.com/' },
  { label: 'WhatsApp', url: 'https://web.whatsapp.com/' },
];

const BOOKMARKS = [
  { label: 'Wikipedia', url: 'https://en.wikipedia.org/' },
  { label: 'Godot Docs', url: 'https://docs.godotengine.org/en/stable/' },
  { label: 'Rust Book', url: 'https://doc.rust-lang.org/book/' },
  { label: 'C++ Ref', url: 'https://en.cppreference.com/w/' },
  { label: 'itch.io', url: 'https://itch.io/' },
];

function isDesktopElectron(): boolean {
  const win = window as unknown as { openAgentDesktop?: { isElectron?: boolean } };
  return Boolean(win.openAgentDesktop?.isElectron);
}

function normalizeAddress(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed) && !trimmed.includes(' ')) {
    return `https://${trimmed}`;
  }
  return `https://duckduckgo.com/?q=${encodeURIComponent(trimmed)}`;
}

function createTab(url = ''): BrowserTab {
  return {
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: url ? (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'New Tab'; } })() : 'New Tab',
    url,
    inputUrl: url,
    history: url ? [url] : [],
    histIdx: url ? 0 : -1,
  };
}

export function BrowserPanel({ provider, model }: BrowserPanelProps) {
  const electron = isDesktopElectron();
  const [tabs, setTabs] = useState<BrowserTab[]>(() => [createTab('')]);
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0]?.id || '');
  const [webViewMode, setWebViewMode] = useState<'page' | 'ai'>('page');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState('');
  const [sources, setSources] = useState<SearchSource[]>([]);
  const [proxyReloadKey, setProxyReloadKey] = useState(0);

  const webviewRef = useRef<WebviewElement | null>(null);
  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];

  useEffect(() => {
    if (!tabs.some((t) => t.id === activeTabId) && tabs[0]) {
      setActiveTabId(tabs[0].id);
    }
  }, [tabs, activeTabId]);

  const updateTab = (tabId: string, patch: Partial<BrowserTab>) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, ...patch } : t)));
  };

  // Attach real Electron <webview> navigation listeners
  useEffect(() => {
    if (!electron || !activeTab?.url) return;
    const el = webviewRef.current;
    if (!el) return;

    const onStart = () => setLoading(true);
    const onStop = () => {
      setLoading(false);
      try {
        const nextUrl = el.getURL?.();
        const nextTitle = el.getTitle?.();
        if (nextUrl) {
          updateTab(activeTab.id, {
            url: nextUrl,
            inputUrl: nextUrl,
            title: nextTitle || activeTab.title,
          });
        }
      } catch {
        // ignore webview query timing errors
      }
    };
    const onTitle = (ev: Event) => {
      const title = (ev as unknown as { title?: string }).title;
      if (title) updateTab(activeTab.id, { title: title.slice(0, 32) });
    };
    const onFail = (ev: Event) => {
      const errEv = ev as unknown as { errorDescription?: string; errorCode?: number };
      if (errEv.errorCode === -3) return; // aborted navigation
      setLoading(false);
      setError(errEv.errorDescription || 'Page failed to load.');
    };

    el.addEventListener('did-start-loading', onStart);
    el.addEventListener('did-stop-loading', onStop);
    el.addEventListener('page-title-updated', onTitle);
    el.addEventListener('did-fail-load', onFail);
    return () => {
      el.removeEventListener('did-start-loading', onStart);
      el.removeEventListener('did-stop-loading', onStop);
      el.removeEventListener('page-title-updated', onTitle);
      el.removeEventListener('did-fail-load', onFail);
    };
  }, [electron, activeTab?.id, activeTab?.url]);

  const fetchAiReader = async (target: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/agent/browse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, question: '', lang: 'en', provider, model }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Could not summarize page');
      setSummary(String(data.summary || ''));
      setSources(Array.isArray(data.sources) ? data.sources : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load page summary');
    } finally {
      setLoading(false);
    }
  };

  const navigate = (rawInput?: string, pushHistory = true) => {
    if (!activeTab) return;
    const raw = (rawInput ?? activeTab.inputUrl).trim();
    if (!raw) return;
    const resolved = normalizeAddress(raw);
    let hostTitle = resolved;
    try {
      hostTitle = new URL(resolved).hostname.replace(/^www\./, '');
    } catch {
      hostTitle = raw.slice(0, 20);
    }

    const nextHistory = pushHistory
      ? [...activeTab.history.slice(0, activeTab.histIdx + 1), resolved]
      : activeTab.history;
    const nextIdx = pushHistory ? nextHistory.length - 1 : activeTab.histIdx;

    setError('');
    updateTab(activeTab.id, {
      url: resolved,
      inputUrl: resolved,
      title: hostTitle,
      history: nextHistory,
      histIdx: nextIdx,
    });

    if (!electron && webViewMode === 'ai') {
      fetchAiReader(resolved);
    } else if (!electron) {
      setProxyReloadKey((k) => k + 1);
    }
  };

  const addNewTab = (url = '') => {
    const next = createTab(url);
    setTabs((prev) => [...prev, next]);
    setActiveTabId(next.id);
    setError('');
  };

  const closeTab = (tabId: string) => {
    if (tabs.length === 1) {
      const fresh = createTab('');
      setTabs([fresh]);
      setActiveTabId(fresh.id);
      return;
    }
    const next = tabs.filter((t) => t.id !== tabId);
    setTabs(next);
    if (activeTabId === tabId) {
      setActiveTabId(next[next.length - 1].id);
    }
  };

  const handleBack = () => {
    if (!activeTab) return;
    if (electron && webviewRef.current?.canGoBack?.()) {
      webviewRef.current.goBack();
      return;
    }
    if (activeTab.histIdx > 0) {
      const idx = activeTab.histIdx - 1;
      updateTab(activeTab.id, { histIdx: idx });
      navigate(activeTab.history[idx], false);
    }
  };

  const handleForward = () => {
    if (!activeTab) return;
    if (electron && webviewRef.current?.canGoForward?.()) {
      webviewRef.current.goForward();
      return;
    }
    if (activeTab.histIdx < activeTab.history.length - 1) {
      const idx = activeTab.histIdx + 1;
      updateTab(activeTab.id, { histIdx: idx });
      navigate(activeTab.history[idx], false);
    }
  };

  const handleReload = () => {
    if (!activeTab?.url) return;
    if (electron && webviewRef.current) {
      webviewRef.current.reload();
      return;
    }
    if (webViewMode === 'ai') fetchAiReader(activeTab.url);
    else setProxyReloadKey((k) => k + 1);
  };

  const handleHome = () => {
    if (!activeTab) return;
    setError('');
    updateTab(activeTab.id, { url: '', inputUrl: '', title: 'New Tab' });
  };

  const safeUrl = activeTab?.url && /^https?:\/\//i.test(activeTab.url) ? activeTab.url : '';

  return (
    <div className="flex flex-col h-full min-h-0 bg-neutral-50 dark:bg-neutral-950">
      {/* Independent Multi-Tab Bar */}
      <div className="shrink-0 h-10 bg-neutral-200/70 dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800 px-2 flex items-center gap-1 overflow-x-auto">
        {tabs.map((tab) => {
          const active = tab.id === activeTab?.id;
          return (
            <div
              key={tab.id}
              onClick={() => setActiveTabId(tab.id)}
              className={`group flex items-center gap-1.5 h-8 px-3 rounded-t-lg text-xs cursor-pointer max-w-[180px] shrink-0 transition-colors ${
                active
                  ? 'bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white font-medium border-x border-t border-neutral-200 dark:border-neutral-800'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-300/50 dark:hover:bg-neutral-800'
              }`}
            >
              <Globe className="h-3 w-3 shrink-0 opacity-70" />
              <span className="truncate">{tab.title || 'New Tab'}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.id);
                }}
                className="opacity-60 hover:opacity-100 shrink-0"
                aria-label="Close tab"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => addNewTab('')}
          className="h-7 w-7 shrink-0 rounded-md flex items-center justify-center text-neutral-600 dark:text-neutral-400 hover:bg-neutral-300/60 dark:hover:bg-neutral-800"
          aria-label="New tab"
          title="New tab"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Navigation + URL Bar */}
      <div className="shrink-0 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 px-3 py-2 space-y-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleBack}
            className="h-8 w-8 shrink-0 rounded-lg border border-neutral-200 dark:border-neutral-800 flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-neutral-900"
            aria-label="Back"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleForward}
            className="h-8 w-8 shrink-0 rounded-lg border border-neutral-200 dark:border-neutral-800 flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-neutral-900"
            aria-label="Forward"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleReload}
            className="h-8 w-8 shrink-0 rounded-lg border border-neutral-200 dark:border-neutral-800 flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-neutral-900"
            aria-label="Reload"
          >
            <RotateCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleHome}
            className="h-8 w-8 shrink-0 rounded-lg border border-neutral-200 dark:border-neutral-800 flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-neutral-900"
            aria-label="Home"
          >
            <Home className="h-3.5 w-3.5" />
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              navigate();
            }}
            className="flex-1 flex items-center gap-1.5 min-w-0"
          >
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute top-1/2 -translate-y-1/2 left-2.5 h-3.5 w-3.5 text-neutral-400" />
              <input
                type="text"
                dir="auto"
                value={activeTab?.inputUrl || ''}
                onChange={(e) => activeTab && updateTab(activeTab.id, { inputUrl: e.target.value })}
                placeholder="Type any website URL or search query..."
                className="w-full h-8 pl-8 pr-3 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs focus:outline-none focus:ring-2 focus:ring-neutral-900 dark:focus:ring-white"
              />
            </div>
            <button
              type="submit"
              className="h-8 px-3.5 rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-xs font-medium hover:opacity-90 whitespace-nowrap shrink-0"
            >
              Go
            </button>
          </form>

          {!electron && safeUrl && (
            <div className="hidden sm:flex items-center gap-0.5 p-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-900 shrink-0">
              <button
                type="button"
                onClick={() => setWebViewMode('page')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap ${
                  webViewMode === 'page'
                    ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-sm'
                    : 'text-neutral-500'
                }`}
              >
                In-App Page
              </button>
              <button
                type="button"
                onClick={() => {
                  setWebViewMode('ai');
                  fetchAiReader(safeUrl);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap ${
                  webViewMode === 'ai'
                    ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-sm'
                    : 'text-neutral-500'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                AI Reader
              </button>
            </div>
          )}

          {safeUrl && (
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="h-8 w-8 shrink-0 rounded-lg border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
              title="Open in system browser (optional)"
              aria-label="Open externally"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>

        {/* Bookmarks */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <Bookmark className="h-3 w-3 shrink-0 text-neutral-400" />
          {[...QUICK_SITES, ...BOOKMARKS].map((bm) => (
            <button
              key={bm.url}
              type="button"
              onClick={() => navigate(bm.url)}
              className="px-2 py-0.5 rounded-md border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 whitespace-nowrap shrink-0"
            >
              {bm.label}
            </button>
          ))}
        </div>
      </div>

      {/* Viewport */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {!safeUrl ? (
          <div className="flex-1 overflow-y-auto p-6">
            <div className="mx-auto max-w-3xl py-8 text-center space-y-6">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-neutral-900 text-white dark:bg-white dark:text-neutral-900">
                <Globe className="h-5 w-5" />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">
                  OpenAgent Independent Browser
                </h1>
                <p className="text-sm text-neutral-600 dark:text-neutral-400 max-w-lg mx-auto leading-relaxed">
                  {electron
                    ? 'Full built-in Chromium browser with its own cookies, tabs, and session — completely separate from Google Chrome.'
                    : 'Browse pages right inside OpenAgent using In-App Page view or AI Reader. In the Windows .exe, every site runs natively in an embedded Chromium webview.'}
                </p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-left">
                {QUICK_SITES.map((site) => (
                  <button
                    key={site.url}
                    type="button"
                    onClick={() => navigate(site.url)}
                    className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-3.5 text-left hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors space-y-1"
                  >
                    <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">{site.label}</div>
                    <div className="text-[11px] font-mono text-neutral-500 truncate">{site.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : electron ? (
          <div className="flex-1 min-h-0 flex flex-col">
            {error && (
              <div className="px-3 py-1.5 text-xs bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 border-b border-red-200 dark:border-red-900">
                {error}
              </div>
            )}
            {/* Real independent Chromium browser inside Electron (separate session & cookies) */}
            <webview
              ref={webviewRef as never}
              key={activeTab.id}
              src={safeUrl}
              partition="persist:openagent-browser"
              allowpopups={"true" as unknown as boolean}
              className="flex-1 w-full h-full bg-white"
            />
          </div>
        ) : webViewMode === 'page' ? (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="px-3 py-1.5 text-[11px] text-neutral-500 dark:text-neutral-400 bg-neutral-100/70 dark:bg-neutral-900/50 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
              <span className="truncate">
                In-App Reader Proxy (preview sandbox) — for full logins/videos (YouTube, TikTok, WhatsApp), open this tab in <strong>OpenAgent.exe</strong>.
              </span>
              <button
                type="button"
                onClick={() => {
                  setWebViewMode('ai');
                  fetchAiReader(safeUrl);
                }}
                className="underline underline-offset-2 whitespace-nowrap shrink-0 text-neutral-700 dark:text-neutral-200"
              >
                Use AI Reader
              </button>
            </div>
            <iframe
              key={`${activeTab.id}-${proxyReloadKey}`}
              title="OpenAgent In-App Browser"
              src={`/api/browser/proxy?url=${encodeURIComponent(safeUrl)}`}
              sandbox="allow-same-origin"
              className="flex-1 w-full bg-white"
            />
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-5">
            <div className="mx-auto max-w-3xl space-y-4">
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-12 text-sm text-neutral-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Reading page with AI...
                </div>
              ) : error ? (
                <div className="rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-neutral-950 p-4 text-sm text-red-700 dark:text-red-400">
                  {error}
                </div>
              ) : (
                <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-4">
                  <div className="text-xs font-mono text-neutral-500 break-all">{safeUrl}</div>
                  <div className="text-sm leading-relaxed whitespace-pre-wrap text-neutral-800 dark:text-neutral-200">
                    {summary}
                  </div>
                  {sources.length > 0 && (
                    <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-1">
                      <div className="text-xs font-medium text-neutral-500">Links &amp; Sources</div>
                      {sources.slice(0, 8).map((s, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => navigate(s.url)}
                          className="flex items-center gap-1.5 text-xs text-neutral-700 dark:text-neutral-300 underline underline-offset-4 hover:text-neutral-950 dark:hover:text-white truncate text-left"
                        >
                          <Globe className="h-3 w-3 shrink-0" />
                          <span className="truncate">{s.title || s.url}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
