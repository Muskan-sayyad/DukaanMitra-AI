import React, { useState } from 'react';
import { Layout } from './components/Layout';
import { AskAIPage } from './pages/AskAIPage';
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

export function App() {
  return (
    <ShopProvider>
      <AppContent />
    </ShopProvider>
  );
}

export default App;
