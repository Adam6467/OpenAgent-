import { useCallback, useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Mail,
  HardDrive,
  Calendar,
  CheckSquare,
  ExternalLink,
  RefreshCw,
  LogOut,
  Send,
  Plus,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import {
  CalendarEventItem,
  createCalendarEvent,
  createGoogleTask,
  DriveFileItem,
  fetchCalendarEvents,
  fetchDriveFiles,
  fetchGmailMessages,
  fetchGoogleTasks,
  GmailSummary,
  GoogleTaskItem,
  initWorkspaceAuth,
  sendGmailMessage,
  signInWithGoogleWorkspace,
  signOutWorkspace,
} from '../lib/googleWorkspace';

type ServiceTab = 'gmail' | 'drive' | 'calendar' | 'tasks';

interface PendingConfirm {
  title: string;
  details: string;
  onConfirm: () => Promise<void>;
}

export function GoogleWorkspacePanel() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState('');

  const [tab, setTab] = useState<ServiceTab>('gmail');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [confirmAction, setConfirmAction] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [emails, setEmails] = useState<GmailSummary[]>([]);
  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [tasks, setTasks] = useState<GoogleTaskItem[]>([]);
  const [taskListId, setTaskListId] = useState('@default');

  const [mailTo, setMailTo] = useState('');
  const [mailSubject, setMailSubject] = useState('');
  const [mailBody, setMailBody] = useState('');
  const [eventTitle, setEventTitle] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    const unsub = initWorkspaceAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setToken(null);
        setIsCheckingAuth(false);
      }
    );
    return unsub;
  }, []);

  const loadTabData = useCallback(async (activeToken: string, target: ServiceTab) => {
    setLoading(true);
    setError('');
    try {
      if (target === 'gmail') {
        setEmails(await fetchGmailMessages(activeToken));
      } else if (target === 'drive') {
        setFiles(await fetchDriveFiles(activeToken));
      } else if (target === 'calendar') {
        setEvents(await fetchCalendarEvents(activeToken));
      } else {
        const data = await fetchGoogleTasks(activeToken);
        setTaskListId(data.listId);
        setTasks(data.tasks);
      }
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 401) {
        setToken(null);
        setAuthNotice('Session expired. Please sign in again.');
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load data');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (token) loadTabData(token, tab);
  }, [token, tab, loadTabData]);

  const handleSignIn = async () => {
    setIsSigningIn(true);
    setAuthNotice('');
    try {
      const res = await signInWithGoogleWorkspace();
      setUser(res.user);
      setToken(res.accessToken);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const msg = err instanceof Error ? err.message : '';
      const origin = window.location.origin;
      if (code === 'auth/unauthorized-domain' || /invalid_request|redirect_uri_mismatch/i.test(msg)) {
        setAuthNotice(
          `Google rejected sign-in from "${origin}" (${code || 'invalid_request'}). Open this app from the authorized web URL, or add "${window.location.hostname}" to Firebase Auth → Settings → Authorized domains.`
        );
      } else if (code === 'auth/popup-blocked') {
        setAuthNotice('Pop-up was blocked. Allow pop-ups for this site and try again.');
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthNotice('Sign-in window was closed before finishing.');
      } else {
        setAuthNotice(msg ? `Google sign-in error: ${msg}` : 'Sign-in failed. Please try again.');
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOutWorkspace();
    setUser(null);
    setToken(null);
    setEmails([]);
    setFiles([]);
    setEvents([]);
    setTasks([]);
  };

  const runConfirmed = async () => {
    if (!confirmAction) return;
    setConfirmBusy(true);
    try {
      await confirmAction.onConfirm();
      setConfirmAction(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  if (isCheckingAuth) {
    return (
      <div className="h-full flex items-center justify-center bg-neutral-50 dark:bg-neutral-950">
        <Loader2 className="h-5 w-5 animate-spin text-neutral-500" />
      </div>
    );
  }

  if (!token || !user) {
    return (
      <div className="h-full flex items-center justify-center p-6 bg-neutral-50 dark:bg-neutral-950">
        <div className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-7 text-center space-y-5">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-neutral-900 text-white dark:bg-white dark:text-neutral-900">
            <Mail className="h-5 w-5" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">
              Connect Google Workspace & Gmail
            </h1>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Sign in with Google to access Gmail, Drive, Calendar, Tasks, Docs, and Sheets live inside OpenAgent with your permission.
            </p>
          </div>

          <button
            type="button"
            onClick={handleSignIn}
            disabled={isSigningIn}
            className="mx-auto inline-flex h-11 items-center justify-center gap-3 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-5 text-sm font-medium text-neutral-800 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors disabled:opacity-50"
          >
            <svg viewBox="0 0 48 48" className="h-5 w-5 shrink-0">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            <span>{isSigningIn ? 'Signing in...' : 'Sign in with Google'}</span>
          </button>

          {authNotice && (
            <p className="text-xs text-red-600 dark:text-red-400">{authNotice}</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-neutral-50 dark:bg-neutral-950">
      <div className="mx-auto w-full max-w-5xl px-4 sm:px-6 py-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-4">
          <div>
            <h1 className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">
              Google Workspace
            </h1>
            <p className="text-xs text-neutral-500 mt-0.5">{user.email}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadTabData(token, tab)}
              className="inline-flex h-9 items-center gap-1.5 px-3 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-900"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex h-9 items-center gap-1.5 px-3 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-900"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-200/70 dark:bg-neutral-900 overflow-x-auto">
          {[
            { id: 'gmail' as ServiceTab, label: 'Gmail', icon: Mail },
            { id: 'drive' as ServiceTab, label: 'Drive', icon: HardDrive },
            { id: 'calendar' as ServiceTab, label: 'Calendar', icon: Calendar },
            { id: 'tasks' as ServiceTab, label: 'Tasks', icon: CheckSquare },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setStatusMsg('');
                  setTab(item.id);
                }}
                className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                  tab === item.id
                    ? 'bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white shadow-sm'
                    : 'text-neutral-500'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {statusMsg && (
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 px-4 py-2.5 text-xs text-neutral-700 dark:text-neutral-300">
            {statusMsg}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-neutral-950 px-4 py-3 text-xs text-red-700 dark:text-red-400 flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}

        {tab === 'gmail' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 space-y-2.5">
              {loading ? (
                <div className="py-10 text-center text-xs text-neutral-500">
                  <Loader2 className="h-4 w-4 animate-spin mx-auto" />
                </div>
              ) : emails.length === 0 ? (
                <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-6 text-center text-xs text-neutral-500">
                  No messages found.
                </div>
              ) : (
                emails.map((em) => (
                  <div
                    key={em.id}
                    className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-4 space-y-1"
                  >
                    <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                      {em.subject}
                    </div>
                    <div className="text-xs text-neutral-500 truncate">{em.from}</div>
                    <p className="text-xs text-neutral-600 dark:text-neutral-400 line-clamp-2 pt-1">
                      {em.snippet}
                    </p>
                  </div>
                ))
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!mailTo.trim() || !mailSubject.trim()) return;
                setConfirmAction({
                  title: 'Confirm sending email',
                  details: `Send email to ${mailTo} with subject "${mailSubject}"?`,
                  onConfirm: async () => {
                    await sendGmailMessage(token, mailTo.trim(), mailSubject.trim(), mailBody);
                    setMailTo('');
                    setMailSubject('');
                    setMailBody('');
                    setStatusMsg('Email sent successfully.');
                  },
                });
              }}
              className="lg:col-span-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-3"
            >
              <h2 className="text-sm font-semibold">Compose Email</h2>
              <input
                type="email"
                value={mailTo}
                onChange={(e) => setMailTo(e.target.value)}
                placeholder="recipient@example.com"
                className="w-full h-10 px-3 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs"
              />
              <input
                type="text"
                value={mailSubject}
                onChange={(e) => setMailSubject(e.target.value)}
                placeholder="Subject"
                className="w-full h-10 px-3 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs"
              />
              <textarea
                rows={4}
                value={mailBody}
                onChange={(e) => setMailBody(e.target.value)}
                placeholder="Message body..."
                className="w-full p-3 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs resize-none"
              />
              <button
                type="submit"
                disabled={!mailTo.trim() || !mailSubject.trim()}
                className="w-full inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-xs font-medium disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                Review & Send
              </button>
            </form>
          </div>
        )}

        {tab === 'drive' && (
          <div className="space-y-2">
            {loading ? (
              <div className="py-10 text-center">
                <Loader2 className="h-4 w-4 animate-spin mx-auto text-neutral-500" />
              </div>
            ) : files.length === 0 ? (
              <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-6 text-center text-xs text-neutral-500">
                No Drive files found.
              </div>
            ) : (
              files.map((f) => (
                <div
                  key={f.id}
                  className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{f.name}</div>
                    <div className="text-[11px] text-neutral-500 truncate">{f.mimeType}</div>
                  </div>
                  {f.webViewLink && (
                    <a
                      href={f.webViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs underline underline-offset-4 shrink-0"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open
                    </a>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'calendar' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 space-y-2.5">
              {loading ? (
                <div className="py-10 text-center">
                  <Loader2 className="h-4 w-4 animate-spin mx-auto text-neutral-500" />
                </div>
              ) : events.length === 0 ? (
                <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-6 text-center text-xs text-neutral-500">
                  No upcoming events.
                </div>
              ) : (
                events.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-4 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-sm font-medium">{ev.summary}</div>
                      <div className="text-xs text-neutral-500 font-mono mt-0.5">{ev.start}</div>
                    </div>
                    {ev.htmlLink && (
                      <a href={ev.htmlLink} target="_blank" rel="noopener noreferrer" className="text-xs underline">
                        Open
                      </a>
                    )}
                  </div>
                ))
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!eventTitle.trim() || !eventDate) return;
                const start = new Date(eventDate);
                const end = new Date(start.getTime() + 60 * 60 * 1000);
                setConfirmAction({
                  title: 'Confirm creating event',
                  details: `Create event "${eventTitle}" at ${start.toLocaleString()}?`,
                  onConfirm: async () => {
                    await createCalendarEvent(token, eventTitle.trim(), start.toISOString(), end.toISOString());
                    setEventTitle('');
                    setEventDate('');
                    setStatusMsg('Event created.');
                    loadTabData(token, 'calendar');
                  },
                });
              }}
              className="lg:col-span-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-3"
            >
              <h2 className="text-sm font-semibold">New Event</h2>
              <input
                type="text"
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                placeholder="Event title"
                className="w-full h-10 px-3 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs"
              />
              <input
                type="datetime-local"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs"
              />
              <button
                type="submit"
                disabled={!eventTitle.trim() || !eventDate}
                className="w-full inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-xs font-medium disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Event
              </button>
            </form>
          </div>
        )}

        {tab === 'tasks' && (
          <div className="space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!taskTitle.trim()) return;
                setConfirmAction({
                  title: 'Confirm adding task',
                  details: `Add task "${taskTitle}" to Google Tasks?`,
                  onConfirm: async () => {
                    await createGoogleTask(token, taskListId, taskTitle.trim());
                    setTaskTitle('');
                    setStatusMsg('Task added.');
                    loadTabData(token, 'tasks');
                  },
                });
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="Add a new Google Task..."
                className="flex-1 h-10 px-3.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs sm:text-sm"
              />
              <button
                type="submit"
                disabled={!taskTitle.trim()}
                className="h-10 px-4 rounded-xl bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-xs font-medium disabled:opacity-40"
              >
                Add
              </button>
            </form>

            {loading ? (
              <div className="py-10 text-center">
                <Loader2 className="h-4 w-4 animate-spin mx-auto text-neutral-500" />
              </div>
            ) : tasks.length === 0 ? (
              <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-6 text-center text-xs text-neutral-500">
                No tasks found.
              </div>
            ) : (
              <div className="space-y-2">
                {tasks.map((tk) => (
                  <div
                    key={tk.id}
                    className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 px-4 py-3 text-sm flex items-center justify-between gap-2"
                  >
                    <span className={tk.status === 'completed' ? 'line-through text-neutral-400' : ''}>
                      {tk.title}
                    </span>
                    <span className="text-xs text-neutral-500">
                      {tk.status === 'completed' ? 'Done' : 'Open'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
              {confirmAction.title}
            </h3>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
              {confirmAction.details}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                disabled={confirmBusy}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={runConfirmed}
                disabled={confirmBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-xs font-medium"
              >
                {confirmBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
