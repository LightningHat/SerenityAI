import { useCallback, useEffect, useState } from 'react';
import { Leaf } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Layout } from './components/Layout';
import { AuthPage } from './pages/AuthPage';
import { ChatPage } from './pages/ChatPage';
import { InsightsPage } from './pages/InsightsPage';
import { MemoryPage } from './pages/MemoryPage';
import { ModePicker } from './pages/ModePicker';
import { ReportsPage } from './pages/ReportsPage';
import { SessionPage } from './pages/SessionPage';
import { SettingsPage } from './pages/SettingsPage';
import { TextCheckIn } from './pages/TextCheckIn';
import { api } from './services/api';
import type { View } from './types';

/** 'calibrate' is required before a voice session; 'recalibrate' is the user's choice and can be cancelled. */
type Picker = 'closed' | 'choose' | 'calibrate' | 'recalibrate';

function BootScreen() {
  return (
    <div className="boot-screen">
      <span className="wordmark-mark">
        <Leaf size={18} strokeWidth={1.8} />
      </span>
      <span className="boot-text">Serenity</span>
    </div>
  );
}

function AppContent() {
  const { user, loading, logout } = useAuth();
  const [view, setView] = useState<View>('chat');
  const [picker, setPicker] = useState<Picker>('closed');
  const [checkInDue, setCheckInDue] = useState(false);
  const [preparedFor, setPreparedFor] = useState<string | null>(null);

  const userId = user?.id;
  const mode = user?.preferences?.preferred_mode ?? 'hybrid';

  // Always open a fresh session on Chat, including after signing out and back in.
  useEffect(() => {
    setView('chat');
    setPicker(mode === 'hybrid' ? 'choose' : 'closed');
    setCheckInDue(false);
    setPreparedFor(null);
    if (!userId) {
      return;
    }
    let current = true;
    // Offer the check-in until it has been finished or skipped once.
    Promise.all([api.getCheckIns(), api.getCalibration()])
      .then(([checkIns, voice]) => {
        if (!current) {
          return;
        }
        setCheckInDue(checkIns.every((item) => item.status === 'in_progress'));
        if (mode === 'voice' || mode === 'video') {
          setPicker(voice.calibrated ? 'closed' : 'calibrate');
        }
      })
      .catch(() => {
        // Neither is essential, so the app still opens.
      })
      .finally(() => current && setPreparedFor(userId));
    return () => {
      current = false;
    };
    // Only a new sign-in should reset the app, not a change of mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const finishCheckIn = useCallback(() => setCheckInDue(false), []);

  if (loading || (user && preparedFor !== user.id)) {
    return <BootScreen />;
  }
  if (!user) {
    return <AuthPage />;
  }
  if (mode === 'hybrid' || picker !== 'closed') {
    return (
      <ModePicker
        calibrateFor={picker !== 'choose' && (mode === 'voice' || mode === 'video') ? mode : undefined}
        onDone={() => {
          setPicker('closed');
          setView('chat');
        }}
        onCancel={picker === 'recalibrate' || (picker === 'choose' && mode !== 'hybrid') ? () => setPicker('closed') : undefined}
      />
    );
  }

  return (
    <Layout user={user} active={view} onNavigate={setView} onLogout={logout}>
      {view === 'chat' &&
        (mode === 'text' ? (
          checkInDue ? (
            <TextCheckIn onDone={finishCheckIn} />
          ) : (
            <ChatPage onChangeMode={() => setPicker('choose')} />
          )
        ) : (
          <SessionPage
            key={mode}
            mode={mode}
            withCheckIn={checkInDue}
            onCheckInDone={finishCheckIn}
            onChangeMode={() => setPicker('choose')}
          />
        ))}
      {view === 'reports' && (
        <ReportsPage
          onNewCheckIn={() => {
            setCheckInDue(true);
            setView('chat');
          }}
        />
      )}
      {view === 'insights' && <InsightsPage />}
      {view === 'memory' && <MemoryPage />}
      {view === 'settings' && (
        <SettingsPage onChangeMode={() => setPicker('choose')} onCalibrate={() => setPicker('recalibrate')} />
      )}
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
