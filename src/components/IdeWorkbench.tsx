import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileCode2,
  FolderOpen,
  Plus,
  Trash2,
  Play,
  Eye,
  Code2,
  Save,
  Copy,
  Check,
  Download,
  Terminal as TerminalIcon,
  Send,
  Loader2,
  RefreshCw,
  Wrench,
  Film,
  Shield,
  Search,
  X,
  PanelRight,
  PanelBottom,
  RotateCcw,
} from 'lucide-react';
import { ModelId, ProviderId, ThinkingLevel, ViewId } from '../types';
import { downloadTextFile } from '../lib/bridgeScript';
import { ProviderLogo } from './ProviderLogo';

const IDE_STORAGE_KEY = 'openagent-ide-files-v1';

interface WorkspaceFile {
  path: string;
  content: string;
}

interface IdeLogEntry {
  id: string;
  cmd: string;
  output: string;
  ok: boolean;
  time: string;
}

interface AgentNote {
  id: string;
  role: 'user' | 'agent';
  text: string;
  filesUpdated?: string[];
  isError?: boolean;
}

interface IdeWorkbenchProps {
  provider: ProviderId;
  model: ModelId;
  thinkingLevel: ThinkingLevel;
  bridgeConnected: boolean;
  onExecuteBridgeAction: (type: string, value: string, content?: string) => Promise<{ ok: boolean; msg: string }>;
  onNavigate: (view: ViewId) => void;
}

const STARTER_FILES: WorkspaceFile[] = [
  {
    path: 'index.html',
    content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>OpenAgent Project</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="shell">
    <h1>Ready to build</h1>
    <p>Ask the agent on the right to create an app, game, dashboard, or tool. Changes appear here and run live in Preview.</p>
    <div class="row">
      <button id="counterBtn">Clicked 0 times</button>
      <button id="resetBtn" class="ghost">Reset</button>
    </div>
  </main>
  <script src="app.js"></script>
</body>
</html>`,
  },
  {
    path: 'styles.css',
    content: `* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  font-family: system-ui, -apple-system, sans-serif;
  background: #fafafa;
  color: #171717;
  padding: 24px;
}
.shell {
  max-width: 520px;
  width: 100%;
  background: #ffffff;
  border: 1px solid #e5e5e5;
  border-radius: 16px;
  padding: 28px;
}
h1 { margin: 0 0 8px; font-size: 24px; letter-spacing: -0.02em; }
p { margin: 0 0 20px; color: #525252; line-height: 1.5; font-size: 14px; }
.row { display: flex; gap: 10px; }
button {
  padding: 10px 16px;
  border-radius: 10px;
  border: 1px solid #171717;
  background: #171717;
  color: #ffffff;
  font-weight: 600;
  cursor: pointer;
  font-size: 13px;
}
button.ghost {
  background: transparent;
  color: #171717;
}
button:hover { opacity: 0.88; }`,
  },
  {
    path: 'app.js',
    content: `let count = 0;
const counterBtn = document.getElementById('counterBtn');
const resetBtn = document.getElementById('resetBtn');

function render() {
  counterBtn.textContent = \`Clicked \${count} time\${count === 1 ? '' : 's'}\`;
}

counterBtn?.addEventListener('click', () => {
  count += 1;
  render();
});

resetBtn?.addEventListener('click', () => {
  count = 0;
  render();
});`,
  },
];

function loadSavedIdeFiles(): WorkspaceFile[] {
  try {
    const raw = localStorage.getItem(IDE_STORAGE_KEY);
    if (!raw) return STARTER_FILES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((f) => typeof f?.path === 'string' && typeof f?.content === 'string')) {
      return parsed;
    }
    return STARTER_FILES;
  } catch {
    return STARTER_FILES;
  }
}

function guessLang(filePath: string): 'html' | 'css' | 'javascript' {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.css')) return 'css';
  return 'javascript';
}

function buildPreviewDoc(files: WorkspaceFile[]): string {
  const htmlFile = files.find((f) => f.path.toLowerCase() === 'index.html') || files.find((f) => f.path.toLowerCase().endsWith('.html'));
  const cssFile = files.find((f) => f.path.toLowerCase() === 'styles.css') || files.find((f) => f.path.toLowerCase().endsWith('.css'));
  const jsFile = files.find((f) => f.path.toLowerCase() === 'app.js') || files.find((f) => f.path.toLowerCase().endsWith('.js'));

  const errorCatcher = `<script>
window.addEventListener('error', function(e){
  try { parent.postMessage({ source: 'openagent-preview', type: 'error', message: (e.message || 'Runtime error') + (e.lineno ? ' (line ' + e.lineno + ')' : '') }, '*'); } catch {}
});
window.addEventListener('unhandledrejection', function(e){
  try { parent.postMessage({ source: 'openagent-preview', type: 'error', message: String(e.reason || 'Unhandled rejection') }, '*'); } catch {}
});
</script>`;

  if (!htmlFile) {
    return `<!DOCTYPE html><html><body style="font-family:system-ui;padding:24px;color:#525252">Create an <code>index.html</code> file to see live preview here.</body></html>`;
  }

  let doc = htmlFile.content;
  if (cssFile) {
    const inlineCss = `<style>\n${cssFile.content}\n</style>`;
    if (/<link[^>]*href=["'](?:\.\/)?styles\.css["'][^>]*>/i.test(doc)) {
      doc = doc.replace(/<link[^>]*href=["'](?:\.\/)?styles\.css["'][^>]*>/i, inlineCss);
    } else if (/<\/head>/i.test(doc)) {
      doc = doc.replace(/<\/head>/i, `${inlineCss}\n</head>`);
    } else {
      doc = `${inlineCss}\n${doc}`;
    }
  }
  if (jsFile) {
    const safeJs = jsFile.content.replace(/<\/script>/gi, '<\\/script>');
    const inlineJs = `<script>\n${safeJs}\n</script>`;
    if (/<script[^>]*src=["'](?:\.\/)?app\.js["'][^>]*><\/script>/i.test(doc)) {
      doc = doc.replace(/<script[^>]*src=["'](?:\.\/)?app\.js["'][^>]*><\/script>/i, inlineJs);
    } else if (/<\/body>/i.test(doc)) {
      doc = doc.replace(/<\/body>/i, `${inlineJs}\n</body>`);
    } else {
      doc = `${doc}\n${inlineJs}`;
    }
  }

  if (/<head[^>]*>/i.test(doc)) {
    doc = doc.replace(/<head[^>]*>/i, (m) => `${m}\n${errorCatcher}`);
  } else {
    doc = `${errorCatcher}\n${doc}`;
  }
  return doc;
}

async function readJsonSafe(res: Response) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { error: text.slice(0, 240) || `HTTP ${res.status}` };
  }
}

const TERM_PRESETS = [
  { label: 'UTF-8 Test', cmd: 'echo "UTF-8 OK — مرحبا — 日本語"' },
  { label: 'node -v', cmd: 'node -v' },
  { label: 'dir / ls', cmd: 'ls -la' },
  { label: 'ffmpeg', cmd: 'ffmpeg -version' },
  { label: 'git status', cmd: 'git status' },
];

export function IdeWorkbench({
  provider,
  model,
  thinkingLevel,
  bridgeConnected,
  onExecuteBridgeAction,
  onNavigate,
}: IdeWorkbenchProps) {
  const [localBackendAvailable, setLocalBackendAvailable] = useState(false);
  const [workspaceRoot, setWorkspaceRoot] = useState<string>('Browser workspace');
  const [files, setFiles] = useState<WorkspaceFile[]>(loadSavedIdeFiles);
  const [openTabs, setOpenTabs] = useState<string[]>(() => {
    const initial = loadSavedIdeFiles();
    return initial[0] ? [initial[0].path] : [];
  });
  const [activePath, setActivePath] = useState<string>(() => {
    const initial = loadSavedIdeFiles();
    return initial[0]?.path || '';
  });
  const [centerMode, setCenterMode] = useState<'code' | 'preview'>('code');
  const [fileSearch, setFileSearch] = useState('');
  const [creatingFile, setCreatingFile] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [dirtyPaths, setDirtyPaths] = useState<Set<string>>(new Set());
  const [saveNotice, setSaveNotice] = useState('');
  const [copied, setCopied] = useState(false);

  // Panel visibility
  const [showTerminal, setShowTerminal] = useState(true);
  const [showAgent, setShowAgent] = useState(true);

  // Preview runtime error capture
  const [previewError, setPreviewError] = useState('');
  const [previewKey, setPreviewKey] = useState(0);

  // Terminal state
  const [cmdInput, setCmdInput] = useState('');
  const [cmdRunning, setCmdRunning] = useState(false);
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [logs, setLogs] = useState<IdeLogEntry[]>([
    {
      id: 'init',
      cmd: 'workspace --ready',
      ok: true,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      output: 'UTF-8 Terminal ready (Arabic, English, CJK, emojis supported).',
    },
  ]);
  const termEndRef = useRef<HTMLDivElement | null>(null);

  // Agent state
  const [agentPrompt, setAgentPrompt] = useState('');
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentNotes, setAgentNotes] = useState<AgentNote[]>([
    {
      id: 'welcome',
      role: 'agent',
      text: 'Describe what you want to build or fix. I will write the files into your Explorer, open them here, and let you preview or auto-fix errors immediately.',
    },
  ]);
  const agentEndRef = useRef<HTMLDivElement | null>(null);

  const activeFile = useMemo(
    () => files.find((f) => f.path === activePath) || null,
    [files, activePath]
  );

  const filteredFiles = useMemo(() => {
    const q = fileSearch.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, fileSearch]);

  const previewDoc = useMemo(() => buildPreviewDoc(files), [files]);

  // Persist browser workspace
  useEffect(() => {
    if (localBackendAvailable) return;
    try {
      localStorage.setItem(IDE_STORAGE_KEY, JSON.stringify(files));
    } catch {
      // ignore storage quota errors
    }
  }, [files, localBackendAvailable]);

  // Detect built-in Electron / localhost workspace backend
  const refreshWorkspaceFromDisk = useCallback(async () => {
    try {
      const res = await fetch('/api/workspace/files');
      if (!res.ok) return false;
      const data = await readJsonSafe(res);
      const list = Array.isArray(data?.files) ? (data.files as string[]) : [];
      if (data?.root) setWorkspaceRoot(String(data.root));

      if (list.length === 0) {
        for (const sf of STARTER_FILES) {
          await fetch('/api/workspace/file', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: sf.path, content: sf.content }),
          });
        }
        setFiles(STARTER_FILES);
        setOpenTabs([STARTER_FILES[0].path]);
        setActivePath(STARTER_FILES[0].path);
        return true;
      }

      const loaded: WorkspaceFile[] = [];
      for (const rel of list.slice(0, 60)) {
        const fRes = await fetch(`/api/workspace/file?path=${encodeURIComponent(rel)}`);
        if (fRes.ok) {
          const fData = await readJsonSafe(fRes);
          loaded.push({ path: rel, content: String(fData?.content ?? '') });
        }
      }
      if (loaded.length > 0) {
        setFiles(loaded);
        setActivePath((prev) => (loaded.some((f) => f.path === prev) ? prev : loaded[0].path));
        setOpenTabs((prev) => {
          const kept = prev.filter((p) => loaded.some((f) => f.path === p));
          return kept.length > 0 ? kept : [loaded[0].path];
        });
      }
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    fetch('/api/workspace/status')
      .then((r) => (r.ok ? r.json() : null))
      .then(async (status) => {
        if (status?.available) {
          setLocalBackendAvailable(true);
          if (status.workspace) setWorkspaceRoot(String(status.workspace));
          await refreshWorkspaceFromDisk();
        }
      })
      .catch(() => undefined);
  }, [refreshWorkspaceFromDisk]);

  // Listen for runtime errors from the sandboxed preview iframe
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.data?.source === 'openagent-preview' && ev.data?.type === 'error') {
        setPreviewError(String(ev.data.message || 'Preview error'));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    termEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs, cmdRunning]);

  useEffect(() => {
    agentEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [agentNotes, agentBusy]);

  const openFile = (filePath: string) => {
    setActivePath(filePath);
    setOpenTabs((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
    setCenterMode('code');
  };

  const closeTab = (filePath: string) => {
    setOpenTabs((prev) => {
      const next = prev.filter((p) => p !== filePath);
      if (activePath === filePath) {
        setActivePath(next[next.length - 1] || '');
      }
      return next;
    });
  };

  const updateActiveContent = (content: string) => {
    if (!activePath) return;
    setFiles((prev) => prev.map((f) => (f.path === activePath ? { ...f, content } : f)));
    setDirtyPaths((prev) => new Set(prev).add(activePath));
  };

  const persistFile = useCallback(
    async (filePath: string, content: string) => {
      if (localBackendAvailable) {
        const res = await fetch('/api/workspace/file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: filePath, content }),
        });
        const data = await readJsonSafe(res);
        if (!res.ok) throw new Error(data?.error || 'Save failed');
      } else if (bridgeConnected) {
        const result = await onExecuteBridgeAction('write_file', filePath, content);
        if (!result.ok) throw new Error(result.msg);
      }
      setDirtyPaths((prev) => {
        const next = new Set(prev);
        next.delete(filePath);
        return next;
      });
    },
    [localBackendAvailable, bridgeConnected, onExecuteBridgeAction]
  );

  const handleSaveActive = useCallback(async () => {
    if (!activeFile) return;
    try {
      await persistFile(activeFile.path, activeFile.content);
      setSaveNotice(localBackendAvailable ? 'Saved to disk' : bridgeConnected ? 'Saved to PC bridge' : 'Saved locally');
      setTimeout(() => setSaveNotice(''), 1800);
    } catch (err) {
      setSaveNotice(err instanceof Error ? err.message : 'Save failed');
    }
  }, [activeFile, persistFile, localBackendAvailable, bridgeConnected]);

  const handleCreateFile = async () => {
    const clean = newFileName.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean) return;
    if (files.some((f) => f.path === clean)) {
      openFile(clean);
      setCreatingFile(false);
      setNewFileName('');
      return;
    }
    const nextFile: WorkspaceFile = { path: clean, content: '' };
    setFiles((prev) => [...prev, nextFile]);
    setCreatingFile(false);
    setNewFileName('');
    openFile(clean);
    try {
      await persistFile(clean, '');
    } catch {
      // kept locally
    }
  };

  const handleDeleteFile = async (filePath: string) => {
    setFiles((prev) => prev.filter((f) => f.path !== filePath));
    closeTab(filePath);
    if (localBackendAvailable) {
      await fetch(`/api/workspace/file?path=${encodeURIComponent(filePath)}`, { method: 'DELETE' }).catch(() => undefined);
    }
  };

  const handleRunCommand = async (raw?: string) => {
    const clean = (raw ?? cmdInput).trim();
    if (!clean || cmdRunning) return;
    if (!raw) setCmdInput('');
    setCmdHistory((prev) => [clean, ...prev.slice(0, 49)]);
    setHistIdx(-1);
    setCmdRunning(true);
    setShowTerminal(true);

    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    try {
      if (localBackendAvailable) {
        const res = await fetch('/api/workspace/terminal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: clean }),
        });
        const data = await readJsonSafe(res);
        const combined = [data.stdout, data.stderr, !data.stdout && !data.stderr && data.error ? data.error : '']
          .filter(Boolean)
          .join('\n')
          .trim();
        setLogs((prev) => [
          ...prev,
          {
            id: `l-${Date.now()}`,
            cmd: clean,
            ok: Boolean(data.ok),
            time,
            output: combined || '(completed with no output)',
          },
        ]);
      } else if (bridgeConnected) {
        const res = await onExecuteBridgeAction('run_command', clean);
        setLogs((prev) => [
          ...prev,
          {
            id: `l-${Date.now()}`,
            cmd: clean,
            ok: res.ok,
            time,
            output: res.msg || '(completed with no output)',
          },
        ]);
      } else {
        setLogs((prev) => [
          ...prev,
          {
            id: `l-${Date.now()}`,
            cmd: clean,
            ok: false,
            time,
            output:
              'Running in cloud browser preview — connect the local PC bridge (QR tab) or launch OpenAgent.exe to execute commands on your PC.',
          },
        ]);
      }
    } catch (err) {
      setLogs((prev) => [
        ...prev,
        {
          id: `l-${Date.now()}`,
          cmd: clean,
          ok: false,
          time,
          output: err instanceof Error ? err.message : 'Command failed',
        },
      ]);
    } finally {
      setCmdRunning(false);
    }
  };

  const runAgentCode = async (mode: 'generate' | 'fix', overridePrompt?: string) => {
    const clean = (overridePrompt ?? agentPrompt).trim();
    if ((!clean && mode === 'generate') || agentBusy) return;
    if (mode === 'generate' && !overridePrompt) setAgentPrompt('');
    setAgentBusy(true);
    setShowAgent(true);

    setAgentNotes((prev) => [
      ...prev,
      {
        id: `u-${Date.now()}`,
        role: 'user',
        text: mode === 'fix' ? `Auto-fix error: ${previewError}` : clean,
      },
    ]);

    try {
      const res = await fetch('/api/agent/code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          goal: mode === 'fix' ? 'Fix runtime errors cleanly' : clean,
          mode,
          errorLog: mode === 'fix' ? previewError : undefined,
          files: mode === 'fix' ? files.map((f) => ({ name: f.path, language: guessLang(f.path), content: f.content })) : undefined,
          provider,
          model,
          thinkingLevel,
        }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) throw new Error(data?.error || 'Code generation failed');

      const incoming: Array<{ name: string; content: string }> = Array.isArray(data?.files) ? data.files : [];
      if (incoming.length === 0) throw new Error('Model returned no files.');

      const updatedPaths: string[] = [];
      setFiles((prev) => {
        const map = new Map(prev.map((f) => [f.path, f]));
        for (const f of incoming) {
          const cleanPath = String(f.name || '').trim();
          if (!cleanPath) continue;
          map.set(cleanPath, { path: cleanPath, content: String(f.content ?? '') });
          updatedPaths.push(cleanPath);
        }
        return Array.from(map.values());
      });

      for (const f of incoming) {
        if (!f.name) continue;
        try {
          await persistFile(f.name, String(f.content ?? ''));
        } catch {
          // still available in memory
        }
      }

      if (updatedPaths.length > 0) {
        setOpenTabs((prev) => Array.from(new Set([...prev, ...updatedPaths])));
        const preferred = updatedPaths.find((p) => p.toLowerCase() === 'index.html') || updatedPaths[0];
        setActivePath(preferred);
        setPreviewError('');
        setPreviewKey((k) => k + 1);
        setCenterMode('preview');
      }

      setLogs((prev) => [
        ...prev,
        {
          id: `b-${Date.now()}`,
          cmd: `agent ${mode}`,
          ok: true,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          output: `${data.terminalSummary || 'Updated project files.'}\nFiles: ${updatedPaths.join(', ')}`,
        },
      ]);

      setAgentNotes((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'agent',
          text: String(data.explanation || data.terminalSummary || 'Project updated and loaded in Preview.'),
          filesUpdated: updatedPaths,
        },
      ]);
    } catch (err) {
      setAgentNotes((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'agent',
          text: err instanceof Error ? err.message : 'Something went wrong',
          isError: true,
        },
      ]);
    } finally {
      setAgentBusy(false);
    }
  };

  const resetStarter = () => {
    setFiles(STARTER_FILES);
    setOpenTabs([STARTER_FILES[0].path]);
    setActivePath(STARTER_FILES[0].path);
    setPreviewError('');
    setPreviewKey((k) => k + 1);
  };

  const lineCount = activeFile ? activeFile.content.split('\n').length : 1;

  return (
    <div className="h-full min-h-0 flex flex-col bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100">
      {/* Compact IDE Toolbar */}
      <div className="h-11 shrink-0 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 px-3 flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-900">
            <button
              type="button"
              onClick={() => setCenterMode('code')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                centerMode === 'code'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-sm'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              Code
            </button>
            <button
              type="button"
              onClick={() => {
                setCenterMode('preview');
                setPreviewKey((k) => k + 1);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                centerMode === 'preview'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-sm'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              Preview
            </button>
          </div>

          <span className="hidden lg:inline text-xs text-neutral-500 truncate max-w-[260px]" title={workspaceRoot}>
            {localBackendAvailable ? `Disk · ${workspaceRoot}` : bridgeConnected ? 'PC bridge linked' : 'Browser workspace'}
          </span>
          {saveNotice && (
            <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
              · {saveNotice}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('terminal')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 whitespace-nowrap"
          >
            <Film className="h-3.5 w-3.5" />
            Pro Video
          </button>
          <button
            type="button"
            onClick={() => onNavigate('hack')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 whitespace-nowrap"
          >
            <Shield className="h-3.5 w-3.5" />
            Toolkit
          </button>
          <button
            type="button"
            onClick={() => setShowTerminal((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium whitespace-nowrap ${
              showTerminal ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900' : 'border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400'
            }`}
            title="Toggle terminal"
          >
            <PanelBottom className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowAgent((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium whitespace-nowrap ${
              showAgent ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900' : 'border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400'
            }`}
            title="Toggle agent panel"
          >
            <PanelRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left: Explorer */}
        <aside className="hidden sm:flex w-52 lg:w-60 shrink-0 flex-col border-r border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 min-h-0">
          <div className="h-10 px-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
              <FolderOpen className="h-3.5 w-3.5 text-neutral-500" />
              Explorer
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCreatingFile((v) => !v)}
                className="p-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-900 text-neutral-600 dark:text-neutral-400"
                title="New file"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              {localBackendAvailable ? (
                <button
                  type="button"
                  onClick={() => refreshWorkspaceFromDisk()}
                  className="p-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-900 text-neutral-600 dark:text-neutral-400"
                  title="Refresh files"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={resetStarter}
                  className="p-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-900 text-neutral-600 dark:text-neutral-400"
                  title="Reset starter files"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="p-2 border-b border-neutral-100 dark:border-neutral-900 space-y-1.5">
            <div className="relative">
              <Search className="h-3 w-3 absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                value={fileSearch}
                onChange={(e) => setFileSearch(e.target.value)}
                placeholder="Filter files..."
                className="w-full h-7 pl-7 pr-2 rounded-md bg-neutral-100 dark:bg-neutral-900 text-xs outline-none placeholder:text-neutral-400"
              />
            </div>
            {creatingFile && (
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  autoFocus
                  value={newFileName}
                  onChange={(e) => setNewFileName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCreateFile();
                    if (e.key === 'Escape') setCreatingFile(false);
                  }}
                  placeholder="src/demo.js"
                  className="flex-1 min-w-0 h-7 px-2 rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-mono outline-none"
                />
                <button
                  type="button"
                  onClick={handleCreateFile}
                  className="h-7 px-2 rounded-md bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-xs font-medium"
                >
                  Add
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            {filteredFiles.map((f) => {
              const active = f.path === activePath;
              const dirty = dirtyPaths.has(f.path);
              return (
                <div
                  key={f.path}
                  className={`group flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-xs cursor-pointer transition-colors ${
                    active
                      ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 font-medium'
                      : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900'
                  }`}
                  onClick={() => openFile(f.path)}
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0 font-mono truncate">
                    <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    <span className="truncate">{f.path}</span>
                    {dirty && <span aria-label="Unsaved">*</span>}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteFile(f.path);
                    }}
                    className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/20 shrink-0"
                    aria-label={`Delete ${f.path}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Center: Editor / Preview + Docked UTF-8 Terminal */}
        <section className="flex-1 min-w-0 flex flex-col min-h-0">
          {/* Open File Tabs */}
          <div className="h-10 shrink-0 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-100/70 dark:bg-neutral-900/50 flex items-center justify-between gap-2 px-2 overflow-x-auto">
            <div className="flex items-center gap-1 min-w-0">
              {openTabs.map((tabPath) => {
                const isActive = tabPath === activePath && centerMode === 'code';
                return (
                  <div
                    key={tabPath}
                    onClick={() => {
                      setActivePath(tabPath);
                      setCenterMode('code');
                    }}
                    className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-mono cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                      isActive
                        ? 'bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white border border-neutral-200 dark:border-neutral-800'
                        : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    <span>{tabPath}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(tabPath);
                      }}
                      className="hover:opacity-100 opacity-60"
                      aria-label={`Close ${tabPath}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            {activeFile && centerMode === 'code' && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={handleSaveActive}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium hover:bg-neutral-200 dark:hover:bg-neutral-800"
                  title="Save (Ctrl+S)"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Save</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(activeFile.content).catch(() => undefined);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1400);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium hover:bg-neutral-200 dark:hover:bg-neutral-800"
                  title="Copy file"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => downloadTextFile(activeFile.path.split('/').pop() || 'file.txt', activeFile.content)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium hover:bg-neutral-200 dark:hover:bg-neutral-800"
                  title="Download file"
                >
                  <Download className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Code Editor or Live Preview */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-white dark:bg-neutral-950">
            {centerMode === 'code' ? (
              activeFile ? (
                <div className="flex-1 min-h-0 flex overflow-auto font-mono text-xs leading-6">
                  <div
                    aria-hidden="true"
                    className="select-none shrink-0 py-3 px-3 text-right text-neutral-400 dark:text-neutral-600 bg-neutral-50 dark:bg-neutral-950 border-r border-neutral-100 dark:border-neutral-900 tabular-nums"
                  >
                    {Array.from({ length: lineCount }, (_, i) => (
                      <div key={i}>{i + 1}</div>
                    ))}
                  </div>
                  <textarea
                    value={activeFile.content}
                    onChange={(e) => updateActiveContent(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                        e.preventDefault();
                        handleSaveActive();
                      }
                    }}
                    spellCheck={false}
                    className="flex-1 min-w-0 min-h-full p-3 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 outline-none resize-none whitespace-pre leading-6"
                  />
                </div>
              ) : (
                <div className="flex-1 flex items-center justify-center text-sm text-neutral-500 p-6">
                  Select or create a file in the Explorer to start editing.
                </div>
              )
            ) : (
              <div className="flex-1 min-h-0 flex flex-col">
                {previewError && (
                  <div className="shrink-0 px-3 py-2 border-b border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 flex items-center justify-between gap-2 text-xs text-red-700 dark:text-red-300">
                    <span className="truncate font-mono">{previewError}</span>
                    <button
                      type="button"
                      onClick={() => runAgentCode('fix')}
                      disabled={agentBusy}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-700 text-white font-sans font-medium whitespace-nowrap hover:bg-red-600 disabled:opacity-50"
                    >
                      <Wrench className="h-3 w-3" />
                      Auto-fix
                    </button>
                  </div>
                )}
                <iframe
                  key={previewKey}
                  title="OpenAgent Live Preview"
                  sandbox="allow-scripts allow-forms allow-modals"
                  srcDoc={previewDoc}
                  className="flex-1 w-full bg-white"
                />
              </div>
            )}
          </div>

          {/* Bottom: Docked Multi-Language UTF-8 Terminal */}
          {showTerminal && (
            <div className="h-52 shrink-0 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-950 text-neutral-100 flex flex-col min-h-0">
              <div className="h-8 shrink-0 px-3 border-b border-neutral-800 flex items-center justify-between gap-2 text-[11px] text-neutral-400">
                <div className="flex items-center gap-2 min-w-0">
                  <TerminalIcon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate font-medium text-neutral-200">UTF-8 Terminal</span>
                  <span className="hidden md:inline text-neutral-500">
                    · {localBackendAvailable ? 'Desktop PC' : bridgeConnected ? 'Bridge' : 'Preview'}
                  </span>
                </div>
                <div className="flex items-center gap-1 overflow-x-auto">
                  {TERM_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => handleRunCommand(p.cmd)}
                      disabled={cmdRunning}
                      className="hidden sm:inline-flex px-1.5 py-0.5 rounded text-[11px] text-neutral-400 hover:text-white hover:bg-neutral-800 whitespace-nowrap"
                    >
                      {p.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setLogs([])}
                    className="px-1.5 py-0.5 rounded text-[11px] text-neutral-400 hover:text-white hover:bg-neutral-800 whitespace-nowrap"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2 font-mono text-xs">
                {logs.map((entry) => (
                  <div key={entry.id} className="space-y-0.5">
                    <div dir="auto" className="text-neutral-400 break-words">
                      <span className="text-neutral-600 mr-2 tabular-nums">[{entry.time}]</span>
                      <span className="text-neutral-100">$ {entry.cmd}</span>
                    </div>
                    <pre
                      dir="auto"
                      className={`whitespace-pre-wrap break-words ${
                        entry.ok ? 'text-neutral-300' : 'text-red-400'
                      }`}
                    >
                      {entry.output}
                    </pre>
                  </div>
                ))}
                {cmdRunning && (
                  <div className="inline-flex items-center gap-1.5 text-neutral-400">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Running...
                  </div>
                )}
                <div ref={termEndRef} />
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleRunCommand();
                }}
                className="h-9 shrink-0 border-t border-neutral-800 px-2 flex items-center gap-2 bg-neutral-900/60"
              >
                <span className="text-xs font-mono text-neutral-500 pl-1">$</span>
                <input
                  type="text"
                  dir="auto"
                  value={cmdInput}
                  onChange={(e) => setCmdInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
                      e.preventDefault();
                      const next = Math.min(cmdHistory.length - 1, histIdx + 1);
                      setHistIdx(next);
                      setCmdInput(cmdHistory[next]);
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      if (histIdx <= 0) {
                        setHistIdx(-1);
                        setCmdInput('');
                      } else {
                        const next = histIdx - 1;
                        setHistIdx(next);
                        setCmdInput(cmdHistory[next]);
                      }
                    }
                  }}
                  placeholder="Type command in Arabic, English, or any language..."
                  className="flex-1 min-w-0 bg-transparent text-xs font-mono text-neutral-100 placeholder:text-neutral-500 outline-none"
                />
                <button
                  type="submit"
                  disabled={cmdRunning || !cmdInput.trim()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white text-neutral-950 text-[11px] font-semibold hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
                >
                  <Play className="h-3 w-3" />
                  Run
                </button>
              </form>
            </div>
          )}
        </section>

        {/* Right: Autonomous Agent Panel */}
        {showAgent && (
          <aside className="hidden md:flex w-72 lg:w-80 shrink-0 flex-col border-l border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 min-h-0">
            <div className="h-10 px-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 min-w-0">
                <ProviderLogo provider={provider} size="xs" />
                <span className="text-xs font-semibold truncate">Autonomous Agent</span>
              </div>
              {previewError && (
                <button
                  type="button"
                  onClick={() => runAgentCode('fix')}
                  disabled={agentBusy}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-600 text-white text-[11px] font-medium hover:bg-red-500 whitespace-nowrap"
                >
                  <Wrench className="h-3 w-3" />
                  Fix
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {agentNotes.map((note) => (
                <div
                  key={note.id}
                  className={`rounded-xl px-3 py-2.5 text-xs leading-relaxed ${
                    note.role === 'user'
                      ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 ml-4'
                      : note.isError
                        ? 'border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 bg-red-50/60 dark:bg-red-950/30'
                        : 'border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200'
                  }`}
                >
                  <div dir="auto" className="whitespace-pre-wrap">{note.text}</div>
                  {note.filesUpdated && note.filesUpdated.length > 0 && (
                    <div className="mt-2 pt-2 border-t border-neutral-200 dark:border-neutral-800 flex flex-wrap gap-1.5">
                      {note.filesUpdated.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => openFile(p)}
                          className="text-[11px] font-mono underline underline-offset-2 text-neutral-700 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white"
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {agentBusy && (
                <div className="inline-flex items-center gap-2 text-xs text-neutral-500 px-1">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Writing project files...
                </div>
              )}
              <div ref={agentEndRef} />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                runAgentCode('generate');
              }}
              className="p-2.5 border-t border-neutral-200 dark:border-neutral-800 space-y-2"
            >
              <textarea
                dir="auto"
                value={agentPrompt}
                onChange={(e) => setAgentPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    runAgentCode('generate');
                  }
                }}
                rows={3}
                placeholder="Build a dashboard, 2D game, portfolio, calculator, or animation... (Ctrl+Enter)"
                className="w-full rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 px-3 py-2 text-xs outline-none resize-none placeholder:text-neutral-400"
              />
              <button
                type="submit"
                disabled={agentBusy || !agentPrompt.trim()}
                className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-xl bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-xs font-semibold hover:opacity-90 disabled:opacity-40"
              >
                {agentBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Build &amp; Preview
              </button>
            </form>
          </aside>
        )}
      </div>
    </div>
  );
}
