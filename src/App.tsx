import React, { useState } from 'react';
import { Loader2, Store } from 'lucide-react';
import { Layout } from './components/Layout';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AskAIPage } from './pages/AskAIPage';
import { AuthPage } from './pages/AuthPage';
import { CustomersPage } from './pages/CustomersPage';
import { DashboardPage } from './pages/DashboardPage';
import { InventoryPage } from './pages/InventoryPage';
import { OffersPage } from './pages/OffersPage';
import { RemindersPage } from './pages/RemindersPage';
import { SettingsPage } from './pages/SettingsPage';
import { VoiceBillPage } from './pages/VoiceBillPage';
import { ShopProvider } from './store/ShopContext';
import type { AppPage } from './types/domain';

const AppContent: React.FC = () => {
  const [currentPage, setCurrentPage] = useState<AppPage>('dashboard');
  const [focusedCustomerId, setFocusedCustomerId] = useState<string | null>(null);

  const openCustomer = (customerId: string) => {
    setFocusedCustomerId(customerId);
    setCurrentPage('customers');
  };

  const openReminderForCustomer = (customerId: string) => {
    setFocusedCustomerId(customerId);
    setCurrentPage('reminders');
  };

  const renderPage = () => {
    switch (currentPage) {
      case 'dashboard':
        return <DashboardPage onNavigate={setCurrentPage} onOpenCustomer={openCustomer} />;
      case 'voice-bill':
        return <VoiceBillPage />;
      case 'customers':
        return (
          <CustomersPage
            initialCustomerId={focusedCustomerId}
            onJumpToReminders={openReminderForCustomer}
          />
        );
      case 'reminders':
        return (
          <RemindersPage
            initialCustomerId={focusedCustomerId}
            onEditCustomer={openCustomer}
          />
        );
      case 'offers':
        return <OffersPage />;
      case 'ask-ai':
        return <AskAIPage />;
      case 'inventory':
        return <InventoryPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <DashboardPage onNavigate={setCurrentPage} onOpenCustomer={openCustomer} />;
    }
  };

  return (
    <Layout currentPage={currentPage} onNavigate={setCurrentPage}>
      {renderPage()}
    </Layout>
  );
};

const AuthenticatedApp: React.FC = () => {
  const { configured, loading, session, user, shopProfile } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#faf9f5]">
        <div className="flex flex-col items-center gap-3 text-[#0b4a3f]">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0f5f51] text-white">
            <Store className="h-6 w-6" />
          </div>
          <div className="flex items-center gap-2 text-sm font-bold">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading your shop...
          </div>
        </div>
      </div>
    );
  }

  if (!configured || !session || !user) {
    return <AuthPage />;
  }

  // Scope ShopProvider key to the authenticated user's shopId (or user.id while offline/initial fetch).
  // Remounting on account switch wipes in-memory state and cancels any pending write queue from the previous shop.
  const scopeKey = shopProfile?.shopId ?? user.id;

  return (
    <ShopProvider
      key={scopeKey}
      shopScopeKey={scopeKey}
      shopNameHint={shopProfile?.shopName}
      ownerEmailHint={user.email}
    >
      <AppContent />
    </ShopProvider>
  );
};

export function App() {
  return (
    <AuthProvider>
      <AuthenticatedApp />
    </AuthProvider>
  );
}

export default App;
