import { useEffect, useState } from 'react';
import { Leaf } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Layout } from './components/Layout';
import { AuthPage } from './pages/AuthPage';
import { ChatPage } from './pages/ChatPage';
import { InsightsPage } from './pages/InsightsPage';
import { MemoryPage } from './pages/MemoryPage';
import { SettingsPage } from './pages/SettingsPage';
import type { View } from './types';

function AppContent() {
  const { user, loading, logout } = useAuth();
  const [view, setView] = useState<View>('chat');

  // Always open a fresh session on Chat, including after signing out and back in.
  useEffect(() => {
    setView('chat');
  }, [user?.id]);

  if (loading) {
    return (
      <div className="boot-screen">
        <span className="wordmark-mark">
          <Leaf size={18} strokeWidth={1.8} />
        </span>
        <span className="boot-text">Serenity</span>
      </div>
    );
  }

  if (!user) {
    return <AuthPage />;
  }

  return (
    <Layout user={user} active={view} onNavigate={setView} onLogout={logout}>
      {view === 'chat' && <ChatPage />}
      {view === 'insights' && <InsightsPage />}
      {view === 'memory' && <MemoryPage />}
      {view === 'settings' && <SettingsPage />}
    </Layout>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
