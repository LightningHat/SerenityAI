import type { ReactNode } from 'react';
import {
  BarChart3,
  BookOpen,
  ClipboardList,
  Leaf,
  LogOut,
  MessageCircle,
  Settings as SettingsIcon,
  type LucideIcon,
} from 'lucide-react';
import type { User, View } from '../types';

interface LayoutProps {
  user: User;
  active: View;
  onNavigate: (view: View) => void;
  onLogout: () => void;
  children: ReactNode;
}

const NAV_ITEMS: Array<{ id: View; label: string; icon: LucideIcon }> = [
  { id: 'chat', label: 'Chat', icon: MessageCircle },
  { id: 'reports', label: 'Reports', icon: ClipboardList },
  { id: 'insights', label: 'Insights', icon: BarChart3 },
  { id: 'memory', label: 'Memory', icon: BookOpen },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
];

export function Layout({ user, active, onNavigate, onLogout, children }: LayoutProps) {
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-top">
          <div className="wordmark">
            <span className="wordmark-mark">
              <Leaf size={16} strokeWidth={1.8} />
            </span>
            <span>Serenity</span>
          </div>

          <nav className="sidebar-nav" aria-label="Primary">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`nav-item ${active === id ? 'active' : ''}`}
                onClick={() => onNavigate(id)}
                aria-current={active === id ? 'page' : undefined}
              >
                <Icon size={17} strokeWidth={1.8} />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="sidebar-footer">
          <p className="sidebar-note">
            A quiet space to reflect. Serenity is not a therapist or emergency service.
          </p>

          <div className="user-chip">
            <div className="user-avatar" aria-hidden="true">
              {user.name.slice(0, 1).toUpperCase()}
            </div>
            <div className="user-meta">
              <span className="user-name">{user.name}</span>
              <span className="user-email">{user.email}</span>
            </div>
          </div>

          <button type="button" className="signout-btn" onClick={onLogout}>
            <LogOut size={15} strokeWidth={1.8} />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <main className="main">{children}</main>
    </div>
  );
}
