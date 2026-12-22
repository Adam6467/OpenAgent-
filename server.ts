import express from 'express';
import dotenv from 'dotenv';
import fs from 'node:fs';
import os from 'node:os';
import path from 'path';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const isProduction = process.env.NODE_ENV === 'production';

type ProviderId =
  | 'gemini'
  | 'nvidia'
  | 'openai'
  | 'anthropic'
  | 'groq'
  | 'deepseek'
  | 'openrouter'
  | 'mistral'
  | 'xai'
  | 'ollama';

const ALLOWED_PROVIDERS = new Set<ProviderId>([
  'gemini',
  'nvidia',
  'openai',
  'anthropic',
  'groq',
  'deepseek',
  'openrouter',
  'mistral',
  'xai',
  'ollama',
]);
const ALLOWED_GEMINI_MODELS = new Set(['gemini-helium', 'gemini-3.5-flash-lite']);
const ALLOWED_THINKING = new Set(['minimal', 'low', 'medium', 'high']);

const OPENAI_COMPAT_CONFIG: Record<
  Exclude<ProviderId, 'gemini' | 'anthropic' | 'ollama'>,
  { envVar: string; baseUrl: string; useEnvBaseUrl?: string; supportsJsonObject?: boolean }
> = {
  nvidia: { envVar: 'NVIDIA_API_KEY', baseUrl: 'https://integrate.api.nvidia.com/v1' },
  openai: {
    envVar: 'OPENAI_API_KEY',
    baseUrl: 'https://api.openai.com/v1',
    useEnvBaseUrl: 'OPENAI_BASE_URL',
    supportsJsonObject: true,
  },
  groq: { envVar: 'GROQ_API_KEY', baseUrl: 'https://api.groq.com/openai/v1' },
  deepseek: { envVar: 'DEEPSEEK_API_KEY', baseUrl: 'https://api.deepseek.com' },
  openrouter: { envVar: 'OPENROUTER_API_KEY', baseUrl: 'https://openrouter.ai/api/v1' },
  mistral: { envVar: 'MISTRAL_API_KEY', baseUrl: 'https://api.mistral.ai/v1' },
  xai: { envVar: 'XAI_API_KEY', baseUrl: 'https://api.x.ai/v1' },
};

const DEFAULT_MODEL_BY_PROVIDER: Record<ProviderId, string> = {
  gemini: 'gemini-helium',
  nvidia: 'meta/llama-3.3-70b-instruct',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-sonnet-4-20250514',
  groq: 'llama-3.3-70b-versatile',
  deepseek: 'deepseek-chat',
  openrouter: 'deepseek/deepseek-chat',
  mistral: 'mistral-large-latest',
  xai: 'grok-3-mini',
  ollama: 'llama3.2',
};

function normalizeProvider(raw?: unknown): ProviderId {
  const val = String(raw || 'gemini').toLowerCase().trim() as ProviderId;
  return ALLOWED_PROVIDERS.has(val) ? val : 'gemini';
}

function sanitizeModelId(raw: unknown, fallback: string): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned || cleaned.length > 80 || !/^[a-zA-Z0-9._:/-]+$/.test(cleaned)) {
    return fallback;
  }
  return cleaned;
}

function getModel(requested?: string, provider: ProviderId = 'gemini'): string {
  if (provider === 'gemini') {
    if (requested && ALLOWED_GEMINI_MODELS.has(requested)) return requested;
    return 'gemini-helium';
  }
  return sanitizeModelId(requested, DEFAULT_MODEL_BY_PROVIDER[provider]);
}

function getThinkingLevel(model: string, requested?: string): 'minimal' | 'low' | 'medium' | 'high' | undefined {
  if (!requested || !ALLOWED_THINKING.has(requested)) return undefined;
  if (model === 'gemini-3.5-flash-lite' && requested === 'high') return 'medium';
  return requested as 'minimal' | 'low' | 'medium' | 'high';
}

function isEnvConfigured(name: string): boolean {
  const value = process.env[name]?.trim();
  return Boolean(value && !value.startsWith('MY_'));
}

function getSafeBaseUrl(envVar: string, fallback: string): string {
  const raw = process.env[envVar]?.trim();
  if (!raw) return fallback;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

function getProviderStatuses() {
  return [
    { id: 'gemini', name: 'Google Gemini', envVar: 'GEMINI_API_KEY', configured: isEnvConfigured('GEMINI_API_KEY') },
    { id: 'nvidia', name: 'NVIDIA NIM', envVar: 'NVIDIA_API_KEY', configured: isEnvConfigured('NVIDIA_API_KEY') },
    { id: 'openai', name: 'OpenAI', envVar: 'OPENAI_API_KEY', configured: isEnvConfigured('OPENAI_API_KEY') },
    { id: 'anthropic', name: 'Anthropic Claude', envVar: 'ANTHROPIC_API_KEY', configured: isEnvConfigured('ANTHROPIC_API_KEY') },
    { id: 'groq', name: 'Groq', envVar: 'GROQ_API_KEY', configured: isEnvConfigured('GROQ_API_KEY') },
    { id: 'deepseek', name: 'DeepSeek', envVar: 'DEEPSEEK_API_KEY', configured: isEnvConfigured('DEEPSEEK_API_KEY') },
    { id: 'openrouter', name: 'OpenRouter', envVar: 'OPENROUTER_API_KEY', configured: isEnvConfigured('OPENROUTER_API_KEY') },
    { id: 'mistral', name: 'Mistral AI', envVar: 'MISTRAL_API_KEY', configured: isEnvConfigured('MISTRAL_API_KEY') },
    { id: 'xai', name: 'xAI Grok', envVar: 'XAI_API_KEY', configured: isEnvConfigured('XAI_API_KEY') },
    { id: 'ollama', name: 'Ollama (Local)', envVar: 'OLLAMA_BASE_URL', configured: isEnvConfigured('OLLAMA_BASE_URL'), localOnly: true },
  ];
}

function getProviderMissingError(provider: ProviderId): string {
  const status = getProviderStatuses().find((p) => p.id === provider);
  const envVar = status?.envVar ?? 'API_KEY';
  return `${envVar} is not configured. Add it in AI Studio Settings > Secrets (or switch to a configured provider).`;
}

function getGeminiClient(): GoogleGenAI | null {
  if (!isEnvConfigured('GEMINI_API_KEY')) return null;
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY!,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function callExternalProvider(opts: {
  provider: Exclude<ProviderId, 'gemini'>;
  model: string;
  systemInstruction: string;
  prompt: string;
  expectJson?: boolean;
}): Promise<string> {
  const { provider, model, systemInstruction, prompt, expectJson } = opts;
  const sys = expectJson
    ? `${systemInstruction}\n\nIMPORTANT: Respond with ONLY a valid raw JSON object. Do not wrap in markdown fences or add commentary.`
    : systemInstruction;

  if (provider !== 'anthropic' && provider !== 'ollama') {
    const cfg = OPENAI_COMPAT_CONFIG[provider];
    if (!isEnvConfigured(cfg.envVar)) {
      throw Object.assign(new Error(getProviderMissingError(provider)), { statusCode: 503 });
    }
    const baseUrl = cfg.useEnvBaseUrl ? getSafeBaseUrl(cfg.useEnvBaseUrl, cfg.baseUrl) : cfg.baseUrl;

    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env[cfg.envVar]!.trim()}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: prompt },
        ],
        ...(expectJson && cfg.supportsJsonObject ? { response_format: { type: 'json_object' } } : {}),
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      error?: { message?: string };
      choices?: Array<{ message?: { content?: string } }>;
    };
    if (!resp.ok) {
      throw new Error(json?.error?.message || `${provider} returned HTTP ${resp.status}`);
    }
    return String(json?.choices?.[0]?.message?.content ?? '');
  }

  if (provider === 'anthropic') {
    if (!isEnvConfigured('ANTHROPIC_API_KEY')) {
      throw Object.assign(new Error(getProviderMissingError('anthropic')), { statusCode: 503 });
    }
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY!.trim(),
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        system: sys,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      error?: { message?: string };
      content?: Array<{ type?: string; text?: string }>;
    };
    if (!resp.ok) {
      throw new Error(json?.error?.message || `anthropic returned HTTP ${resp.status}`);
    }
    return (json?.content ?? [])
      .filter((b) => b.type === 'text' && b.text)
      .map((b) => b.text)
      .join('\n');
  }

  // Ollama local HTTP endpoint
  const ollamaUrl = getSafeBaseUrl('OLLAMA_BASE_URL', 'http://127.0.0.1:11434');
  const resp = await fetch(`${ollamaUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      ...(expectJson ? { format: 'json' } : {}),
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: prompt },
      ],
    }),
  });
  const json = (await resp.json().catch(() => ({}))) as {
    error?: string;
    message?: { content?: string };
  };
  if (!resp.ok) {
    throw new Error(json?.error || `ollama returned HTTP ${resp.status}`);
  }
  return String(json?.message?.content ?? '');
}

function parseJsonSafe<T>(text: string | undefined, fallback: T): T {
  if (!text) return fallback;
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

interface PairEvent {
  id: string;
  sender: 'desktop' | 'mobile';
  type: 'cursor' | 'click' | 'scroll' | 'prompt' | 'action' | 'nav' | 'status' | 'reply';
  payload: Record<string, unknown>;
  ts: number;
}

interface PairSession {
  code: string;
  createdAt: number;
  lastActive: number;
  desktopClients: Set<express.Response>;
  mobileClients: Set<express.Response>;
  lastState: {
    status: string;
    lastReply: string;
    bridgeConnected: boolean;
    view: string;
  };
}

const pairSessions = new Map<string, PairSession>();

function generatePairCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function cleanupExpiredPairs() {
  const cutoff = Date.now() - 1000 * 60 * 60 * 2; // 2 hours
  for (const [code, session] of pairSessions.entries()) {
    if (session.lastActive < cutoff && session.desktopClients.size === 0 && session.mobileClients.size === 0) {
      pairSessions.delete(code);
    }
  }
}

function broadcastEvent(session: PairSession, event: PairEvent) {
  const frame = `data: ${JSON.stringify(event)}\n\n`;
  const targets = event.sender === 'mobile' ? session.desktopClients : session.mobileClients;
  for (const client of targets) {
    try {
      client.write(frame);
    } catch {
      targets.delete(client);
    }
  }
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  setInterval(cleanupExpiredPairs, 1000 * 60 * 10);

  app.post('/api/pair/create', (_req, res) => {
    let code = generatePairCode();
    while (pairSessions.has(code)) code = generatePairCode();
    const session: PairSession = {
      code,
      createdAt: Date.now(),
      lastActive: Date.now(),
      desktopClients: new Set(),
      mobileClients: new Set(),
      lastState: {
        status: 'ready',
        lastReply: '',
        bridgeConnected: false,
        view: 'chat',
      },
    };
    pairSessions.set(code, session);
    res.json({ code });
  });

  app.get('/api/pair/:code/state', (req, res) => {
    const code = String(req.params.code || '').toUpperCase().trim();
    const session = pairSessions.get(code);
    if (!session) {
      res.status(404).json({ error: 'Pairing session not found or expired.' });
      return;
    }
    session.lastActive = Date.now();
    res.json({
      code: session.code,
      mobileCount: session.mobileClients.size,
      desktopCount: session.desktopClients.size,
      state: session.lastState,
    });
  });

  app.get('/api/pair/:code/stream', (req, res) => {
    const code = String(req.params.code || '').toUpperCase().trim();
    const role = req.query.role === 'mobile' ? 'mobile' : 'desktop';
    const session = pairSessions.get(code);
    if (!session) {
      res.status(404).json({ error: 'Pairing session not found.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    session.lastActive = Date.now();
    const pool = role === 'mobile' ? session.mobileClients : session.desktopClients;
    pool.add(res);

    // Notify peer about live presence count
    const presenceFrame = `data: ${JSON.stringify({
      id: `presence-${Date.now()}`,
      sender: role,
      type: 'status',
      payload: {
        presence: true,
        mobileCount: session.mobileClients.size,
        desktopCount: session.desktopClients.size,
        state: session.lastState,
      },
      ts: Date.now(),
    })}\n\n`;
    for (const c of session.desktopClients) c.write(presenceFrame);
    for (const c of session.mobileClients) c.write(presenceFrame);

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(heartbeat);
      pool.delete(res);
      const leaveFrame = `data: ${JSON.stringify({
        id: `leave-${Date.now()}`,
        sender: role,
        type: 'status',
        payload: {
          presence: true,
          mobileCount: session.mobileClients.size,
          desktopCount: session.desktopClients.size,
        },
        ts: Date.now(),
      })}\n\n`;
      for (const c of session.desktopClients) {
        try { c.write(leaveFrame); } catch { session.desktopClients.delete(c); }
      }
      for (const c of session.mobileClients) {
        try { c.write(leaveFrame); } catch { session.mobileClients.delete(c); }
      }
    });
  });

  app.post('/api/pair/:code/send', (req, res) => {
    const code = String(req.params.code || '').toUpperCase().trim();
    const session = pairSessions.get(code);
    if (!session) {
      res.status(404).json({ error: 'Pairing session not found.' });
      return;
    }

    const sender = req.body?.sender === 'desktop' ? 'desktop' : 'mobile';
    const type = String(req.body?.type || 'status') as PairEvent['type'];
    const payload = (req.body?.payload && typeof req.body.payload === 'object' ? req.body.payload : {}) as Record<string, unknown>;

    session.lastActive = Date.now();
    if (sender === 'desktop' && type === 'reply' && typeof payload.text === 'string') {
      session.lastState.lastReply = payload.text;
    }
    if (sender === 'desktop' && type === 'status') {
      if (typeof payload.status === 'string') session.lastState.status = payload.status;
      if (typeof payload.bridgeConnected === 'boolean') session.lastState.bridgeConnected = payload.bridgeConnected;
      if (typeof payload.view === 'string') session.lastState.view = payload.view;
    }

    const event: PairEvent = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      sender,
      type,
      payload,
      ts: Date.now(),
    };
    broadcastEvent(session, event);
    res.json({ ok: true, id: event.id });
  });

  app.get('/api/agent/models', (_req, res) => {
    const providers = getProviderStatuses();
    res.json({
      configured: providers.some((p) => p.configured),
      defaultProvider: 'gemini',
      defaultModel: 'gemini-helium',
      providers,
      models: [
        {
          id: 'gemini-helium',
          provider: 'gemini',
          name: 'Gemini Helium',
          descriptionEn: 'Balanced reasoning, coding, search grounding, and multimodal tasks.',
          defaultThinking: 'low',
        },
        {
          id: 'gemini-3.5-flash-lite',
          provider: 'gemini',
          name: 'Gemini Flash Lite',
          descriptionEn: 'Ultra-fast lightweight planning and quick edits.',
          defaultThinking: 'minimal',
        },
      ],
    });
  });

  app.post('/api/agent/plan', async (req, res) => {
    try {
      const prompt = String(req.body?.prompt ?? '').trim();
      const vibeMode = Boolean(req.body?.vibeMode);
      const provider = normalizeProvider(req.body?.provider);
      const model = getModel(req.body?.model, provider);
      const thinkingLevel = getThinkingLevel(model, req.body?.thinkingLevel ?? 'low');
      const activeSkills: Array<{ name?: string; instruction?: string }> = Array.isArray(req.body?.activeSkills)
        ? req.body.activeSkills.slice(0, 12)
        : [];
      const activeTools: Array<{ name?: string; description?: string; kind?: string; template?: string }> =
        Array.isArray(req.body?.activeTools) ? req.body.activeTools.slice(0, 20) : [];
      const skillBlock =
        activeSkills.length > 0
          ? `\n\nActive User Skills (follow these instructions closely):\n${activeSkills
              .map((s) => `- ${String(s.name || 'Skill')}: ${String(s.instruction || '')}`)
              .join('\n')}`
          : '';
      const toolsBlock =
        activeTools.length > 0
          ? `\n\nActive Custom User Tools (use these in osActions whenever relevant by substituting placeholders like {{query}} or {{target}}):\n${activeTools
              .map(
                (t) =>
                  `- [${String(t.kind || 'command')}] ${String(t.name || 'Tool')}: ${String(t.description || '')} | template: ${String(t.template || '')}`
              )
              .join('\n')}`
          : '';
      const vibeBlock = vibeMode
        ? `\n\nHACKING MODE IS ON:
Act as an elite, fast-moving systems hacker, game-dev prototyper, and defensive security engineer.
- Prefer direct, high-leverage terminal commands, compiler checks (cargo check, cmake, g++ -fsanitize=address, npm test), and crisp runnable file scaffolds.
- When asked about security, perform strictly defensive analysis, hardening, and authorized testing guidance (never provide malware, credential theft, or unauthorized exploit payloads).`
        : '';

      if (!prompt) {
        res.status(400).json({ error: 'Please enter a prompt first.' });
        return;
      }

      const systemInstruction = `You are OpenAgent, an autonomous computer-use AI agent connected to a user's REAL computer via a local desktop bridge (openagent-bridge.mjs).
Do NOT pretend to have an embedded fake editor. When the user mentions an app like VS Code, Chrome, Notepad, CapCut, DaVinci Resolve, Blender, Premiere, Terminal, Explorer, etc., plan REAL OS actions to launch and automate that actual app on their computer with mouse, clicks, typing, files, and shell commands.
For video editing, montage, motion graphics, and 3D scenes, prioritize REAL external workflows outside the app using:
- Remotion (npx create-video@latest, npx remotion studio, npx remotion render)
- Hyperframes (npx hyperframes@latest init, npx hyperframes@latest render)
- FFmpeg (ffmpeg -y -i ... for cutting, merging, resizing, captions, audio mixing, encoding)
- Three.js (npm create vite@latest, npm install three @types/three, WebGL 3D scenes/games)
When the user asks to open or visit any website or social app (TikTok, Instagram, YouTube, X/Twitter, Reddit, Facebook, WhatsApp Web, Discord, Twitch, GitHub, Google, etc.) or search a site directly, include an "open_url" action with the exact https:// URL (e.g. "https://www.tiktok.com", "https://www.instagram.com", "https://www.youtube.com/results?search_query=...").${vibeBlock}${toolsBlock}

Classify the request into one primary category:
- "desktop": opening real apps or websites (TikTok, Instagram, YouTube, etc.), Remotion/Hyperframes/FFmpeg/Three.js creation & rendering, moving mouse, clicking, typing, automating OS workflows, creating/editing/building/debugging projects directly on the user's computer
- "search": searching the live web for news, facts, tutorials, prices, or research
- "media": lightweight in-app storyboard/timeline plans when the user only wants a concept outline (NOT rendering or external montage)
- "chat": general questions, explanations, planning

Provide 1 to 6 concrete "osActions" that the local desktop bridge (or browser quick-open link) can execute:
- type "open_url": value is a full https:// URL (e.g. "https://www.tiktok.com", "https://www.instagram.com", "https://www.youtube.com", "https://www.google.com/search?q=...")
- type "open_app": value is the app name/command (e.g. "code", "chrome", "blender", "capcut", "resolve", "notepad", "explorer", "terminal")
- type "run_command": value is a safe shell command (e.g. "npx remotion studio", "npx hyperframes@latest render ...", "ffmpeg -y -i input.mp4 ...", "npm install three @types/three")
- type "write_file": value is the relative path inside the local workspace (e.g. "src/Video.tsx", "src/scene.ts", "app.js")
- type "type_text": value is text to type into the active window
- type "move_mouse": value is screen coordinates "x,y" (e.g. "640,360")
- type "click": value is "left", "right", or "double"

Return JSON with keys: category, title, summary, actionQuery, appToOpen, steps (array of {label, target}), osActions (array of {type, value, label}).
Write all human-readable labels and summary in concise English.${skillBlock}`;

      let outputText = '';
      if (provider === 'gemini') {
        const ai = getGeminiClient();
        if (!ai) {
          res.status(503).json({ error: getProviderMissingError('gemini') });
          return;
        }
        const interaction = await ai.interactions.create({
          model,
          store: false,
          system_instruction: systemInstruction,
          input: prompt,
          generation_config: thinkingLevel ? { thinking_level: thinkingLevel } : undefined,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                category: { type: 'string', enum: ['desktop', 'search', 'media', 'chat'] },
                title: { type: 'string' },
                summary: { type: 'string' },
                actionQuery: { type: 'string' },
                appToOpen: { type: 'string' },
                steps: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      label: { type: 'string' },
                      target: { type: 'string', enum: ['chat', 'browser', 'timeline', 'desktop'] },
                    },
                    required: ['label', 'target'],
                  },
                },
                osActions: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      type: { type: 'string', enum: ['open_url', 'open_app', 'run_command', 'write_file', 'type_text', 'move_mouse', 'click'] },
                      value: { type: 'string' },
                      label: { type: 'string' },
                    },
                    required: ['type', 'value', 'label'],
                  },
                },
              },
              required: ['category', 'title', 'summary', 'actionQuery', 'steps', 'osActions'],
            },
          },
        });
        outputText = interaction.output_text ?? '';
      } else {
        outputText = await callExternalProvider({
          provider,
          model,
          systemInstruction,
          prompt,
          expectJson: true,
        });
      }

      const data = parseJsonSafe(outputText, {
        category: 'chat' as const,
        title: 'Executing Task',
        summary: outputText,
        actionQuery: prompt,
        appToOpen: '',
        steps: [
          { label: 'Analyzing request', target: 'chat' as const },
        ],
        osActions: [],
      });

      res.json(data);
    } catch (err: unknown) {
      console.error('/api/agent/plan error:', err);
      const status = (err as { statusCode?: number })?.statusCode || 500;
      const message = err instanceof Error ? err.message : 'Failed to plan task';
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/agent/browse', async (req, res) => {
    try {
      const target = String(req.body?.target ?? '').trim();
      const question = String(req.body?.question ?? '').trim();
      const provider = normalizeProvider(req.body?.provider);
      const model = getModel(req.body?.model, provider);

      if (!target) {
        res.status(400).json({ error: 'Enter a URL or search query.' });
        return;
      }

      const isUrl = /^https?:\/\//i.test(target);
      const prompt = isUrl
        ? question
          ? `Read ${target} and answer this question clearly in English: ${question}`
          : `Summarize the key content, features, and actionable takeaways from ${target} clearly in English.`
        : `Search and provide a clean, structured browser briefing in English for: ${target}${question ? `\nFocus on: ${question}` : ''}`;
      const systemInstruction =
        'You are OpenAgent built-in AI Browser assistant. Return clear, scannable notes with concise headings and bullets.';

      const sources: Array<{ url: string; title?: string }> = [];
      let summary = '';

      if (provider === 'gemini') {
        const ai = getGeminiClient();
        if (!ai) {
          res.status(503).json({ error: getProviderMissingError('gemini') });
          return;
        }
        const interaction = await ai.interactions.create({
          model,
          store: false,
          system_instruction: systemInstruction,
          input: prompt,
          tools: isUrl ? [{ type: 'url_context' }] : [{ type: 'google_search' }],
        });
        const seen = new Set<string>();
        for (const step of interaction.steps ?? []) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url && !seen.has(ann.url)) {
                    seen.add(ann.url);
                    sources.push({ url: ann.url, title: ann.title });
                  }
                }
              }
            }
          }
        }
        summary = interaction.output_text ?? '';
      } else {
        summary = await callExternalProvider({
          provider,
          model,
          systemInstruction: `${systemInstruction} Note: Live web fetching/Google Search grounding is only active on Gemini, so provide your best structured guidance and note any uncertainty.`,
          prompt,
        });
      }

      res.json({
        mode: isUrl ? 'url' : 'search',
        target,
        summary,
        sources,
      });
    } catch (err: unknown) {
      console.error('/api/agent/browse error:', err);
      const status = (err as { statusCode?: number })?.statusCode || 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Browser request failed' });
    }
  });

  app.post('/api/agent/search', async (req, res) => {
    try {
      const query = String(req.body?.query ?? '').trim();
      const provider = normalizeProvider(req.body?.provider);
      const model = getModel(req.body?.model, provider);

      if (!query) {
        res.status(400).json({ error: 'Please enter a search query.' });
        return;
      }

      const sources: Array<{ url: string; title?: string }> = [];
      let answer = '';

      if (provider === 'gemini') {
        const ai = getGeminiClient();
        if (!ai) {
          res.status(503).json({ error: getProviderMissingError('gemini') });
          return;
        }
        const interaction = await ai.interactions.create({
          model,
          store: false,
          system_instruction:
            'You are OpenAgent Research Agent. Use Google Search to answer accurately, clearly, and concisely in clear English. Structure the answer with short paragraphs and bullet points when helpful.',
          input: query,
          tools: [{ type: 'google_search' }],
        });
        const seen = new Set<string>();
        for (const step of interaction.steps ?? []) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url && !seen.has(ann.url)) {
                    seen.add(ann.url);
                    sources.push({ url: ann.url, title: ann.title });
                  }
                }
              }
            }
          }
        }
        answer = interaction.output_text ?? '';
      } else {
        answer = await callExternalProvider({
          provider,
          model,
          systemInstruction:
            'You are OpenAgent Research Agent. Answer accurately, clearly, and concisely in clear English. Note: live Google Search grounding is available when Gemini is selected.',
          prompt: query,
        });
      }

      res.json({ answer, sources });
    } catch (err: unknown) {
      console.error('/api/agent/search error:', err);
      const status = (err as { statusCode?: number })?.statusCode || 500;
      const message = err instanceof Error ? err.message : 'Search failed';
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/agent/code', async (req, res) => {
    try {
      const goal = String(req.body?.goal ?? '').trim();
      const mode = req.body?.mode === 'fix' ? 'fix' : 'generate';
      const currentFiles = Array.isArray(req.body?.files) ? req.body.files : [];
      const errorLog = String(req.body?.errorLog ?? '').trim();
      const provider = normalizeProvider(req.body?.provider);
      const model = getModel(req.body?.model, provider);
      const thinkingLevel = getThinkingLevel(model, req.body?.thinkingLevel ?? 'medium');

      if (!goal && mode === 'generate') {
        res.status(400).json({ error: 'Please describe the app to build.' });
        return;
      }

      const userPrompt =
        mode === 'fix'
          ? `Fix all errors in the following web project.
Goal: ${goal || 'Make the app run cleanly without errors'}
Error log from terminal / browser preview:
${errorLog}

Current files:
${JSON.stringify(currentFiles)}

Return the complete updated files array (index.html, styles.css, app.js) with the bug completely fixed and clean monochrome styling.`
          : `Build a complete, polished, self-contained interactive web app for: "${goal}".
Return exactly 3 files:
1. "index.html" (valid HTML5, links styles.css and app.js via relative paths, supports clean layout)
2. "styles.css" (calm modern black & white minimalist aesthetic, responsive for mobile & desktop)
3. "app.js" (clean vanilla JavaScript with working event handlers, zero external CDN dependencies, zero syntax errors)

Ensure the app works immediately when inlined into a sandboxed iframe.`;

      const systemInstruction = `You are OpenAgent Autonomous Coder.
Always produce clean, complete, runnable code with zero placeholders or TODOs.
Do NOT include external scripts, CDNs, or network fetches inside generated code.
Return JSON with keys: explanation, terminalSummary, files (array of {name, language: "html"|"css"|"javascript", content}).
Write "explanation" and "terminalSummary" in concise English.`;

      let outputText = '';
      if (provider === 'gemini') {
        const ai = getGeminiClient();
        if (!ai) {
          res.status(503).json({ error: getProviderMissingError('gemini') });
          return;
        }
        const interaction = await ai.interactions.create({
          model,
          store: false,
          system_instruction: systemInstruction,
          input: userPrompt,
          generation_config: thinkingLevel ? { thinking_level: thinkingLevel } : undefined,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                explanation: { type: 'string' },
                terminalSummary: { type: 'string' },
                files: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      language: { type: 'string', enum: ['html', 'css', 'javascript'] },
                      content: { type: 'string' },
                    },
                    required: ['name', 'language', 'content'],
                  },
                },
              },
              required: ['explanation', 'terminalSummary', 'files'],
            },
          },
        });
        outputText = interaction.output_text ?? '';
      } else {
        outputText = await callExternalProvider({
          provider,
          model,
          systemInstruction,
          prompt: userPrompt,
          expectJson: true,
        });
      }

      const parsed = parseJsonSafe(outputText, {
        explanation: '',
        terminalSummary: 'Build complete.',
        files: [],
      });

      if (!Array.isArray(parsed.files) || parsed.files.length === 0) {
        res.status(502).json({
          error: 'Model did not return valid project files. Please try again.',
        });
        return;
      }

      res.json(parsed);
    } catch (err: unknown) {
      console.error('/api/agent/code error:', err);
      const status = (err as { statusCode?: number })?.statusCode || 500;
      const message = err instanceof Error ? err.message : 'Code generation failed';
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/agent/media', async (req, res) => {
    try {
      const prompt = String(req.body?.prompt ?? '').trim();
      const durationSec = Math.max(5, Math.min(180, Number(req.body?.durationSec) || 30));
      const provider = normalizeProvider(req.body?.provider);
      const model = getModel(req.body?.model, provider);

      if (!prompt) {
        res.status(400).json({ error: 'Please describe the video edit.' });
        return;
      }

      const systemInstruction = `You are OpenAgent Video & Media Editor Agent.
Create a crisp, ready-to-apply editing timeline plan for a ${durationSec}-second video.
Keep captions punchy and readable. Choose filterPreset from: "original", "monochrome", "noir", "fade".
Return JSON with keys: title, aspectRatio ("16:9"|"9:16"|"1:1"), filterPreset, summary, clips (array of {label, startSec, endSec, caption, transition, audioCue}).
Write all labels, captions, transitions, and voiceover notes in English.`;

      let outputText = '';
      if (provider === 'gemini') {
        const ai = getGeminiClient();
        if (!ai) {
          res.status(503).json({ error: getProviderMissingError('gemini') });
          return;
        }
        const interaction = await ai.interactions.create({
          model,
          store: false,
          system_instruction: systemInstruction,
          input: prompt,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                aspectRatio: { type: 'string', enum: ['16:9', '9:16', '1:1'] },
                filterPreset: { type: 'string', enum: ['original', 'monochrome', 'noir', 'fade'] },
                summary: { type: 'string' },
                clips: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      label: { type: 'string' },
                      startSec: { type: 'number' },
                      endSec: { type: 'number' },
                      caption: { type: 'string' },
                      transition: { type: 'string' },
                      audioCue: { type: 'string' },
                    },
                    required: ['label', 'startSec', 'endSec', 'caption', 'transition', 'audioCue'],
                  },
                },
              },
              required: ['title', 'aspectRatio', 'filterPreset', 'summary', 'clips'],
            },
          },
        });
        outputText = interaction.output_text ?? '';
      } else {
        outputText = await callExternalProvider({
          provider,
          model,
          systemInstruction,
          prompt,
          expectJson: true,
        });
      }

      const parsed = parseJsonSafe(outputText, {
        title: prompt.slice(0, 40),
        aspectRatio: '16:9' as const,
        filterPreset: 'monochrome' as const,
        summary: '',
        clips: [],
      });

      res.json(parsed);
    } catch (err: unknown) {
      console.error('/api/agent/media error:', err);
      const status = (err as { statusCode?: number })?.statusCode || 500;
      const message = err instanceof Error ? err.message : 'Media plan generation failed';
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/agent/hack', async (req, res) => {
    try {
      const mode = req.body?.mode === 'build' || req.body?.mode === 'harden' ? req.body.mode : 'audit';
      const language = sanitizeModelId(req.body?.language, 'auto');
      const inputText = String(req.body?.input ?? '').trim();
      const provider = normalizeProvider(req.body?.provider);
      const model = getModel(req.body?.model, provider);

      if (!inputText) {
        res.status(400).json({ error: 'Enter a prompt or paste code to analyze.' });
        return;
      }

      const modeInstruction =
        mode === 'build'
          ? 'Build a complete, clean, runnable prototype or utility script (CLI, game-dev helper, automation tool, or defensive script). Provide working code, zero placeholders, and concise terminal run commands.'
          : mode === 'harden'
          ? 'Refactor and harden the provided code against common bugs and security issues (injection, XSS, unsafe memory, race conditions, input validation, error handling). Explain each improvement clearly and return the hardened code.'
          : 'Perform a thorough DEFENSIVE security audit and code review of the provided code or architecture. Identify concrete issues with severity (critical/high/medium/low), explain the risk, and provide hardened replacement code. Never generate offensive exploits, malware, or unauthorized attack payloads.';

      const systemInstruction = `You are OpenAgent Hacking Studio — an elite developer prototyping and defensive security workbench.
Language preference: ${language}.
${modeInstruction}
Return ONLY valid JSON with keys:
- "title": short headline
- "summary": 1-3 sentence executive summary
- "findings": array of { "severity": "critical"|"high"|"medium"|"low"|"info", "title": string, "detail": string, "fix": string }
- "code": complete runnable or hardened code block (string, empty only if purely conceptual)
- "commands": array of safe developer terminal commands to test/build/run (strings)
Keep copy crisp and technical.`;

      let outputText = '';
      if (provider === 'gemini') {
        const ai = getGeminiClient();
        if (!ai) {
          res.status(503).json({ error: getProviderMissingError('gemini') });
          return;
        }
        const interaction = await ai.interactions.create({
          model,
          store: false,
          system_instruction: systemInstruction,
          input: inputText.slice(0, 24000),
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                summary: { type: 'string' },
                findings: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low', 'info'] },
                      title: { type: 'string' },
                      detail: { type: 'string' },
                      fix: { type: 'string' },
                    },
                    required: ['severity', 'title', 'detail', 'fix'],
                  },
                },
                code: { type: 'string' },
                commands: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: ['title', 'summary', 'findings', 'code', 'commands'],
            },
          },
        });
        outputText = interaction.output_text ?? '';
      } else {
        outputText = await callExternalProvider({
          provider,
          model,
          systemInstruction,
          prompt: inputText.slice(0, 24000),
          expectJson: true,
        });
      }

      const parsed = parseJsonSafe(outputText, {
        title: mode === 'build' ? 'Prototype Ready' : 'Analysis Complete',
        summary: outputText.slice(0, 600),
        findings: [],
        code: '',
        commands: [],
      });

      res.json(parsed);
    } catch (err: unknown) {
      console.error('/api/agent/hack error:', err);
      const status = (err as { statusCode?: number })?.statusCode || 500;
      const message = err instanceof Error ? err.message : 'Hacking request failed';
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/agent/video', async (req, res) => {
    try {
      const engine = String(req.body?.engine || 'remotion').toLowerCase();
      const prompt = String(req.body?.prompt || '').trim();
      const aspectRatio = String(req.body?.aspectRatio || '16:9');
      const resolution = String(req.body?.resolution || '1080p');
      const fps = Number(req.body?.fps || 60) === 30 ? 30 : 60;
      const durationSec = Math.max(5, Math.min(180, Number(req.body?.durationSec || 20)));
      const provider = normalizeProvider(req.body?.provider);
      const model = getModel(req.body?.model, provider);

      if (!prompt) {
        res.status(400).json({ error: 'Describe the video you want to create first.' });
        return;
      }

      const dims =
        resolution === '4k'
          ? aspectRatio === '9:16' ? '2160x3840' : aspectRatio === '1:1' ? '2160x2160' : '3840x2160'
          : aspectRatio === '9:16' ? '1080x1920' : aspectRatio === '1:1' ? '1080x1080' : '1920x1080';
      const totalFrames = durationSec * fps;

      const engineSpec =
        engine === 'hyperframes'
          ? `Engine: Hyperframes (HTML/CSS/JS motion video).
Produce a complete, visually stunning single-file HTML/CSS/JS composition (e.g. index.html) with smooth CSS/WAAPI keyframes, crisp typographic hierarchy, cinematic gradients, depth, eased transitions, and full RTL/Arabic/Unicode font support (include Google Fonts Cairo/Outfit).`
          : engine === 'threejs'
          ? `Engine: Three.js (WebGL 3D animated scene/intro).
Produce a complete TypeScript file (src/scene.ts) using modern Three.js with studio lighting (ambient + directional + rim/point lights), PBR materials, particle field or layered hero geometry, smooth cinematic camera motion over ${durationSec}s, responsive resize handling, and requestAnimationFrame loop.`
          : engine === 'ffmpeg'
          ? `Engine: FFmpeg (cinema-grade CLI editing pipeline).
Produce a complete runnable shell script / FFmpeg command pipeline targeting ${dims} at ${fps}fps for ${durationSec}s: scaling & letterbox-free crop/pad, smooth fade in/out, subtle filmic color grading (eq/curves/unsharp), clean audio normalization (loudnorm) + AAC, and H.264 high-quality faststart MP4 output.`
          : `Engine: Remotion (React/TypeScript programmatic video).
Produce a complete, runnable Remotion component file (src/ProVideo.tsx) using AbsoluteFill, useCurrentFrame, useVideoConfig, spring, interpolate, and Sequence. Design ${totalFrames} frames (${durationSec}s @ ${fps}fps, ${dims}) with staggered kinetic typography (Unicode/Arabic safe), smooth spring physics, dynamic camera zoom/pan, rich lighting gradients, crisp scene transitions, and clean pacing with ZERO placeholders.`;

      const systemInstruction = `You are a senior motion graphics director, film editor, and rendering engineer.
Create a HIGH-PRODUCTION, broadcast-quality video deliverable based on the user's brief (which may be written in Arabic, English, or any language — support Unicode cleanly inside titles/captions).
${engineSpec}
Return ONLY valid JSON with keys:
- "title": short project title
- "summary": concise production summary (pacing, mood, scenes)
- "filename": recommended relative workspace filename (e.g. "src/ProVideo.tsx", "index.html", "src/scene.ts", "render.sh")
- "code": COMPLETE, runnable production code or FFmpeg pipeline script
- "installCommands": array of exact setup commands to run in the terminal (e.g. npm/npx/ffmpeg checks)
- "renderCommand": single command to preview or render the final MP4 output
- "cameraAndStyleNotes": array of 3-5 concise directing notes (typography, color palette, motion easing, audio cues)`;

      let outputText = '';
      if (provider === 'gemini') {
        const ai = getGeminiClient();
        if (!ai) {
          res.status(503).json({ error: getProviderMissingError('gemini') });
          return;
        }
        const interaction = await ai.interactions.create({
          model,
          store: false,
          system_instruction: systemInstruction,
          input: `Video brief (${aspectRatio}, ${resolution} / ${dims}, ${fps}fps, ${durationSec}s):\n${prompt}`,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                summary: { type: 'string' },
                filename: { type: 'string' },
                code: { type: 'string' },
                installCommands: { type: 'array', items: { type: 'string' } },
                renderCommand: { type: 'string' },
                cameraAndStyleNotes: { type: 'array', items: { type: 'string' } },
              },
              required: ['title', 'summary', 'filename', 'code', 'installCommands', 'renderCommand', 'cameraAndStyleNotes'],
            },
          },
        });
        outputText = interaction.output_text ?? '';
      } else {
        outputText = await callExternalProvider({
          provider,
          model,
          systemInstruction,
          prompt: `Video brief (${aspectRatio}, ${resolution} / ${dims}, ${fps}fps, ${durationSec}s):\n${prompt}`,
          expectJson: true,
        });
      }

      const parsed = parseJsonSafe(outputText, {
        title: 'Pro Video Project',
        summary: outputText.slice(0, 400),
        filename: engine === 'hyperframes' ? 'index.html' : engine === 'threejs' ? 'src/scene.ts' : engine === 'ffmpeg' ? 'render.sh' : 'src/ProVideo.tsx',
        code: outputText,
        installCommands: [],
        renderCommand: engine === 'remotion' ? 'npx remotion studio' : engine === 'hyperframes' ? 'npx hyperframes@latest render index.html -o out/video.mp4' : engine === 'threejs' ? 'npm run dev' : 'ffmpeg -version',
        cameraAndStyleNotes: [],
      });

      res.json(parsed);
    } catch (err: unknown) {
      console.error('/api/agent/video error:', err);
      const status = (err as { statusCode?: number })?.statusCode || 500;
      const message = err instanceof Error ? err.message : 'Pro video generation failed';
      res.status(status).json({ error: message });
    }
  });

  // ---- Built-in Local Desktop Workspace & UTF-8 Terminal (Electron / Loopback only) ----
  const WORKSPACE_ROOT = path.resolve(
    process.env.OPENAGENT_WORKSPACE || path.join(process.cwd(), 'openagent-workspace')
  );

  const isLocalDesktopRequest = (req: express.Request): boolean => {
    if (process.env.OPENAGENT_ELECTRON === '1') return true;
    if (req.headers['x-forwarded-for']) return false;
    const addr = req.socket.remoteAddress || '';
    return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
  };

  const resolveSafeWorkspacePath = (rawRel: string): string | null => {
    const cleaned = String(rawRel || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
    if (!cleaned || cleaned.includes('\0')) return null;
    const resolved = path.resolve(WORKSPACE_ROOT, cleaned);
    const rootWithSep = WORKSPACE_ROOT.endsWith(path.sep)
      ? WORKSPACE_ROOT
      : `${WORKSPACE_ROOT}${path.sep}`;
    if (resolved !== WORKSPACE_ROOT && !resolved.startsWith(rootWithSep)) {
      return null;
    }
    return resolved;
  };

  const listWorkspaceFiles = (dir: string, base: string, acc: string[], limit = 300) => {
    if (!fs.existsSync(dir) || acc.length >= limit) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (acc.length >= limit) break;
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist' || entry.name === 'release') {
        continue;
      }
      const full = path.join(dir, entry.name);
      const rel = path.relative(base, full).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        listWorkspaceFiles(full, base, acc, limit);
      } else if (entry.isFile()) {
        acc.push(rel);
      }
    }
  };

  app.get('/api/workspace/status', (req, res) => {
    const available = isLocalDesktopRequest(req);
    res.json({
      available,
      platform: process.platform,
      workspace: available ? WORKSPACE_ROOT : null,
      electron: process.env.OPENAGENT_ELECTRON === '1',
    });
  });

  app.get('/api/workspace/files', (req, res) => {
    if (!isLocalDesktopRequest(req)) {
      res.status(403).json({ error: 'Local workspace is only enabled in the desktop app or localhost.' });
      return;
    }
    try {
      fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
      const files: string[] = [];
      listWorkspaceFiles(WORKSPACE_ROOT, WORKSPACE_ROOT, files);
      res.json({ root: WORKSPACE_ROOT, files: files.sort() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list workspace files' });
    }
  });

  app.get('/api/workspace/file', (req, res) => {
    if (!isLocalDesktopRequest(req)) {
      res.status(403).json({ error: 'Local workspace is only enabled in the desktop app or localhost.' });
      return;
    }
    const target = resolveSafeWorkspacePath(String(req.query.path || ''));
    if (!target) {
      res.status(400).json({ error: 'Invalid file path' });
      return;
    }
    try {
      if (!fs.existsSync(target)) {
        res.status(404).json({ error: 'File not found' });
        return;
      }
      const content = fs.readFileSync(target, 'utf8');
      res.json({ path: path.relative(WORKSPACE_ROOT, target).replace(/\\/g, '/'), content });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read file' });
    }
  });

  app.post('/api/workspace/file', (req, res) => {
    if (!isLocalDesktopRequest(req)) {
      res.status(403).json({ error: 'Local workspace is only enabled in the desktop app or localhost.' });
      return;
    }
    const target = resolveSafeWorkspacePath(String(req.body?.path || ''));
    if (!target) {
      res.status(400).json({ error: 'Invalid file path' });
      return;
    }
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, String(req.body?.content ?? ''), 'utf8');
      res.json({ ok: true, path: path.relative(WORKSPACE_ROOT, target).replace(/\\/g, '/') });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save file' });
    }
  });

  app.delete('/api/workspace/file', (req, res) => {
    if (!isLocalDesktopRequest(req)) {
      res.status(403).json({ error: 'Local workspace is only enabled in the desktop app or localhost.' });
      return;
    }
    const target = resolveSafeWorkspacePath(String(req.query.path || req.body?.path || ''));
    if (!target) {
      res.status(400).json({ error: 'Invalid file path' });
      return;
    }
    try {
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete file' });
    }
  });

  app.post('/api/workspace/terminal', (req, res) => {
    if (!isLocalDesktopRequest(req)) {
      res.status(403).json({ error: 'Local terminal is only enabled in the desktop app or localhost.' });
      return;
    }
    const rawCmd = String(req.body?.command || '').trim();
    if (!rawCmd) {
      res.status(400).json({ error: 'Command is required' });
      return;
    }
    try {
      fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
    } catch {
      // ignore mkdir errors
    }
    const isWin = process.platform === 'win32';
    const utf8Env = {
      ...process.env,
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
      LANG: isWin ? 'en_US.UTF-8' : 'C.UTF-8',
      LC_ALL: isWin ? 'en_US.UTF-8' : 'C.UTF-8',
    };
    const wrappedCmd = isWin ? `chcp 65001 >nul & ${rawCmd}` : rawCmd;
    exec(
      wrappedCmd,
      {
        cwd: WORKSPACE_ROOT,
        env: utf8Env,
        timeout: 180000,
        maxBuffer: 1024 * 1024 * 10,
      },
      (err, stdout, stderr) => {
        res.json({
          ok: !err,
          exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          cwd: WORKSPACE_ROOT,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          error: err ? err.message : undefined,
        });
      }
    );
  });

  // ---- LAN Network Info for Mobile QR Pairing ----
  app.get('/api/network/info', (_req, res) => {
    const nets = os.networkInterfaces();
    const addresses: string[] = [];
    for (const entries of Object.values(nets)) {
      if (!entries) continue;
      for (const info of entries) {
        if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
          addresses.push(info.address);
        }
      }
    }
    res.json({
      port: PORT,
      addresses,
      lanUrls: addresses.map((ip) => `http://${ip}:${PORT}`),
      isElectron: process.env.OPENAGENT_ELECTRON === '1',
    });
  });

  // ---- Safe In-App Browser Proxy (web preview fallback when Electron <webview> isn't available) ----
  const isPrivateHost = (hostname: string): boolean => {
    const h = hostname.toLowerCase().trim();
    if (!h || h === 'localhost' || h === '0.0.0.0' || h === '::1' || h.endsWith('.local')) return true;
    const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return false;
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  };

  app.get('/api/browser/proxy', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).send('Invalid URL');
      return;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      res.status(400).send('Only http/https URLs are supported');
      return;
    }
    if (isPrivateHost(parsed.hostname)) {
      res.status(403).send('Private or local addresses are blocked in proxy mode.');
      return;
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      const upstream = await fetch(parsed.toString(), {
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9,ar;q=0.8',
        },
      });
      clearTimeout(timeout);

      const contentType = upstream.headers.get('content-type') || 'text/html; charset=utf-8';
      if (!contentType.toLowerCase().includes('text/html')) {
        res.status(200).type('text/plain').send(`Loaded non-HTML resource (${contentType}). Use AI Reader or Electron desktop browser for full interactive playback.`);
        return;
      }

      let html = await upstream.text();
      const finalUrl = upstream.url || parsed.toString();
      const safeBase = finalUrl.replace(/"/g, '&quot;');
      const baseTag = `<base href="${safeBase}" target="_self" />`;
      // Strip meta CSP / frame-busting & script tags for safe sandboxed rendering inside web preview
      html = html
        .replace(/<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]*>/gi, '')
        .replace(/<meta[^>]+http-equiv=["']X-Frame-Options["'][^>]*>/gi, '')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');

      if (/<head[^>]*>/i.test(html)) {
        html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${baseTag}`);
      } else {
        html = `${baseTag}\n${html}`;
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(html);
    } catch (err) {
      res
        .status(502)
        .type('text/plain')
        .send(`Could not load ${parsed.hostname}: ${err instanceof Error ? err.message : 'Request failed'}`);
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = process.env.STATIC_DIR ? path.resolve(process.env.STATIC_DIR) : path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`OpenAgent server running on http://localhost:${PORT}`);
  });
}

createServer();
