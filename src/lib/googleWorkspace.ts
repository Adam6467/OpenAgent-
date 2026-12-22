import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/documents.readonly',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
] as const;

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

let isSigningIn = false;
// Strictly in-memory token cache (never stored in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;

export function initWorkspaceAuth(
  onAuthSuccess: (user: User, token: string) => void,
  onAuthFailure: () => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user && cachedAccessToken) {
      onAuthSuccess(user, cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onAuthFailure();
    }
  });
}

export async function signInWithGoogleWorkspace(): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google access token.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getWorkspaceToken(): string | null {
  return cachedAccessToken;
}

export async function signOutWorkspace(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
}

export interface GmailSummary {
  id: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
}

export async function fetchGmailMessages(token: string, maxResults = 10): Promise<GmailSummary[]> {
  const listRes = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${maxResults}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!listRes.ok) {
    const err = new Error(`Gmail API error (${listRes.status})`) as Error & { status?: number };
    err.status = listRes.status;
    throw err;
  }
  const listData = await listRes.json();
  const ids: Array<{ id: string }> = Array.isArray(listData.messages) ? listData.messages : [];
  if (ids.length === 0) return [];

  const details = await Promise.all(
    ids.slice(0, maxResults).map(async ({ id }) => {
      const r = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!r.ok) return null;
      const d = await r.json();
      const headers: Array<{ name: string; value: string }> = d?.payload?.headers ?? [];
      const h = (name: string) => headers.find((x) => x.name.toLowerCase() === name.toLowerCase())?.value ?? '';
      return {
        id,
        subject: h('Subject') || '(No subject)',
        from: h('From') || 'Unknown',
        date: h('Date'),
        snippet: String(d?.snippet || ''),
      };
    })
  );
  return details.filter(Boolean) as GmailSummary[];
}

export async function sendGmailMessage(token: string, to: string, subject: string, body: string): Promise<void> {
  const rawEmail = [
    `To: ${to}`,
    `Subject: =?UTF-8?B?${btoa(unescape(encodeURIComponent(subject)))}?=`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    body,
  ].join('\r\n');

  const base64Url = btoa(unescape(encodeURIComponent(rawEmail)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw: base64Url }),
  });
  if (!res.ok) {
    const err = new Error(`Failed to send email (${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export async function fetchDriveFiles(token: string, pageSize = 12): Promise<DriveFileItem[]> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?pageSize=${pageSize}&orderBy=modifiedTime%20desc&fields=files(id,name,mimeType,modifiedTime,webViewLink)`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) {
    const err = new Error(`Drive API error (${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  return Array.isArray(data.files) ? data.files : [];
}

export interface CalendarEventItem {
  id: string;
  summary: string;
  start: string;
  end: string;
  htmlLink?: string;
}

export async function fetchCalendarEvents(token: string): Promise<CalendarEventItem[]> {
  const timeMin = new Date().toISOString();
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=10&singleEvents=true&orderBy=startTime&timeMin=${encodeURIComponent(timeMin)}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) {
    const err = new Error(`Calendar API error (${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  const items: Array<Record<string, unknown>> = Array.isArray(data.items) ? data.items : [];
  return items.map((ev) => {
    const s = ev.start as { dateTime?: string; date?: string } | undefined;
    const e = ev.end as { dateTime?: string; date?: string } | undefined;
    return {
      id: String(ev.id || ''),
      summary: String(ev.summary || '(Untitled event)'),
      start: s?.dateTime || s?.date || '',
      end: e?.dateTime || e?.date || '',
      htmlLink: typeof ev.htmlLink === 'string' ? ev.htmlLink : undefined,
    };
  });
}

export async function createCalendarEvent(token: string, summary: string, startIso: string, endIso: string): Promise<void> {
  const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      summary,
      start: { dateTime: startIso },
      end: { dateTime: endIso },
    }),
  });
  if (!res.ok) {
    const err = new Error(`Failed to create event (${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
}

export interface GoogleTaskItem {
  id: string;
  listId: string;
  title: string;
  status: 'needsAction' | 'completed';
}

export async function fetchGoogleTasks(token: string): Promise<{ listId: string; tasks: GoogleTaskItem[] }> {
  const listsRes = await fetch('https://tasks.googleapis.com/tasks/v1/users/@me/lists', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!listsRes.ok) {
    const err = new Error(`Tasks API error (${listsRes.status})`) as Error & { status?: number };
    err.status = listsRes.status;
    throw err;
  }
  const listsData = await listsRes.json();
  const listId = listsData?.items?.[0]?.id || '@default';
  const tasksRes = await fetch(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(listId)}/tasks?showCompleted=true&maxResults=15`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!tasksRes.ok) {
    const err = new Error(`Tasks fetch error (${tasksRes.status})`) as Error & { status?: number };
    err.status = tasksRes.status;
    throw err;
  }
  const tasksData = await tasksRes.json();
  const items: Array<Record<string, unknown>> = Array.isArray(tasksData.items) ? tasksData.items : [];
  return {
    listId,
    tasks: items.map((item) => ({
      id: String(item.id || ''),
      listId,
      title: String(item.title || ''),
      status: item.status === 'completed' ? 'completed' : 'needsAction',
    })),
  };
}

export async function createGoogleTask(token: string, listId: string, title: string): Promise<void> {
  const res = await fetch(`https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(listId)}/tasks`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title }),
  });
  if (!res.ok) {
    const err = new Error(`Failed to add task (${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
}
