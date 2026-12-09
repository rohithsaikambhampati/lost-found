import { useEffect, useState, useCallback } from 'react';
import ReportForm from './components/ReportForm.jsx';
import BrowsePage from './components/BrowsePage.jsx';
import MatchesPage from './components/MatchesPage.jsx';
import TimelinePage from './components/TimelinePage.jsx';
import AdminDashboard from './components/AdminDashboard.jsx';

const BASE_NAV_ITEMS = ['Home', 'Report Lost', 'Report Found', 'Matches', 'Timeline'];
const ROLES = ['Owner', 'Finder', 'Admin'];

const DEFAULT_USER_BY_ROLE = {
  Owner: 'Demo Owner',
  Finder: 'Demo Finder',
  Admin: 'Admin',
};

export default function App() {
  const [activePage, setActivePage] = useState('Home');
  const [role, setRole] = useState('Owner');
  const [currentUser, setCurrentUser] = useState('Demo Owner');
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [bellOpen, setBellOpen] = useState(false);

  const navItems = role === 'Admin' ? [...BASE_NAV_ITEMS, 'Admin'] : BASE_NAV_ITEMS;

  const loadNotifications = useCallback(async () => {
    try {
      const res = await fetch('/api/notifications', {
        headers: { 'x-role': role, 'x-user': currentUser },
      });
      if (!res.ok) return;
      const data = await res.json();
      setNotifications(Array.isArray(data.notifications) ? data.notifications : []);
      setUnreadCount(Number(data.unread_count) || 0);
    } catch {
      // Ignore transient polling errors
    }
  }, [role, currentUser]);

  useEffect(() => {
    loadNotifications();
    const timer = setInterval(loadNotifications, 4000);
    return () => clearInterval(timer);
  }, [loadNotifications]);

  function handleRoleChange(nextRole) {
    setRole(nextRole);
    setCurrentUser(DEFAULT_USER_BY_ROLE[nextRole] || '');
    if (nextRole !== 'Admin' && activePage === 'Admin') {
      setActivePage('Home');
    }
  }

  async function markRead(id) {
    try {
      await fetch(`/api/notifications/${id}/read`, { method: 'POST' });
      await loadNotifications();
    } catch {
      // Ignore
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-6">
            <span className="text-lg font-bold tracking-tight text-slate-900">
              Lost &amp; Found Detective
            </span>
            <nav className="flex flex-wrap items-center gap-1" aria-label="Main navigation">
              {navItems.map((item) => {
                const isActive = activePage === item;
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setActivePage(item)}
                    className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    {item}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            {/* Notifications Bell */}
            <div className="relative">
              <button
                type="button"
                aria-label="Notifications"
                onClick={() => setBellOpen((o) => !o)}
                className="relative rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
              >
                <span aria-hidden="true">🔔</span>
                {unreadCount > 0 && (
                  <span className="ml-1 inline-flex items-center justify-center rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>

              {bellOpen && (
                <div className="absolute right-0 z-20 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
                  <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-xs font-semibold uppercase text-slate-500">
                      Notifications
                    </span>
                    <button
                      type="button"
                      onClick={() => setBellOpen(false)}
                      className="text-xs text-slate-400 hover:text-slate-600"
                    >
                      Close
                    </button>
                  </div>
                  {notifications.length === 0 ? (
                    <p className="py-4 text-center text-xs text-slate-500">No notifications</p>
                  ) : (
                    <ul className="max-h-72 space-y-2 overflow-y-auto">
                      {notifications.map((n) => (
                        <li
                          key={n.id}
                          onClick={() => !n.read && markRead(n.id)}
                          className={`cursor-pointer rounded-lg border p-2.5 text-xs ${
                            n.read
                              ? 'border-slate-100 bg-slate-50 text-slate-500'
                              : 'border-indigo-100 bg-indigo-50/60 font-medium text-slate-900'
                          }`}
                        >
                          <p>{n.message}</p>
                          <span className="mt-1 block text-[10px] text-slate-400">{n.created_at}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <label htmlFor="user-input" className="text-xs font-medium text-slate-500">
                User
              </label>
              <input
                id="user-input"
                type="text"
                value={currentUser}
                onChange={(e) => setCurrentUser(e.target.value)}
                className="w-28 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="role-select" className="text-xs font-medium text-slate-500">
                Role
              </label>
              <select
                id="role-select"
                value={role}
                onChange={(e) => handleRoleChange(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {activePage === 'Home' && <BrowsePage role={role} />}
        {activePage === 'Report Lost' && <ReportForm key="lost" type="lost" role={role} />}
        {activePage === 'Report Found' && <ReportForm key="found" type="found" role={role} />}
        {activePage === 'Matches' && <MatchesPage role={role} currentUser={currentUser} />}
        {activePage === 'Timeline' && <TimelinePage />}
        {activePage === 'Admin' && role === 'Admin' && <AdminDashboard role={role} />}
      </main>
    </div>
  );
}
