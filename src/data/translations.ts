import type { LangCode, VoiceLangCode } from '../types/domain';

export const LANG_META: Record<
  LangCode,
  { label: string; nativeLabel: string; voiceCode: VoiceLangCode }
> = {
  en: { label: 'English', nativeLabel: 'English', voiceCode: 'en-IN' },
  hi: { label: 'Hindi', nativeLabel: 'हिन्दी', voiceCode: 'hi-IN' },
  te: { label: 'Telugu', nativeLabel: 'తెలుగు', voiceCode: 'te-IN' },
};

export interface Translations {
  appName: string;
  tagline: string;
  nav: {
    dashboard: string;
    voiceBill: string;
    customers: string;
    reminders: string;
    offers: string;
    askAi: string;
    inventory: string;
    settings: string;
    more: string;
  };
  dashboard: {
    greeting: string;
    subtitle: string;
    todaySales: string;
    todayProfit: string;
    pendingCredit: string;
    lowStock: string;
    quickActions: string;
    newVoiceBill: string;
    recordPayment: string;
    sendReminders: string;
    askAssistant: string;
    salesTrend: string;
    topBalances: string;
    recentBills: string;
    noBillsYet: string;
    viewAll: string;
  };
  status: {
    aiReady: string;
    aiNeedsKey: string;
    backendOffline: string;
  };
  common: {
    save: string;
    cancel: string;
    delete: string;
    edit: string;
    add: string;
    search: string;
    close: string;
    copy: string;
    copied: string;
    whatsapp: string;
    cash: string;
    upi: string;
    credit: string;
    split: string;
    paid: string;
    pending: string;
    items: string;
    total: string;
    profit: string;
    margin: string;
    stock: string;
    balance: string;
    phone: string;
    customer: string;
    walkIn: string;
  };
}

export const TRANSLATIONS: Record<LangCode, Translations> = {
  en: {
    appName: 'DukaanMitra AI',
    tagline: 'Smart Kirana Assistant',
    nav: {
      dashboard: 'Dashboard',
      voiceBill: 'Voice Bill',
      customers: 'Customers',
      reminders: 'Reminders',
      offers: 'Smart Offers',
      askAi: 'Ask AI',
      inventory: 'Inventory',
      settings: 'Settings',
      more: 'More',
    },
    dashboard: {
      greeting: 'Namaste',
      subtitle: 'Here is how your shop is performing today.',
      todaySales: "Today's Sales",
      todayProfit: "Today's Profit",
      pendingCredit: 'Total Credit Due',
      lowStock: 'Low Stock Items',
      quickActions: 'Quick Actions',
      newVoiceBill: 'Voice Bill',
      recordPayment: 'Add Payment',
      sendReminders: 'Reminders',
      askAssistant: 'Ask Shop AI',
      salesTrend: '7-Day Sales & Profit',
      topBalances: 'Top Pending Balances',
      recentBills: 'Recent Bills',
      noBillsYet: 'No bills created yet.',
      viewAll: 'View all',
    },
    status: {
      aiReady: 'Gemini AI Ready',
      aiNeedsKey: 'AI Key Needed',
      backendOffline: 'API Proxy Offline',
    },
    common: {
      save: 'Save',
      cancel: 'Cancel',
      delete: 'Delete',
      edit: 'Edit',
      add: 'Add',
      search: 'Search',
      close: 'Close',
      copy: 'Copy',
      copied: 'Copied',
      whatsapp: 'WhatsApp',
      cash: 'Cash',
      upi: 'UPI',
      credit: 'Credit',
      split: 'Split',
      paid: 'Paid',
      pending: 'Pending',
      items: 'items',
      total: 'Total',
      profit: 'Profit',
      margin: 'Margin',
      stock: 'Stock',
      balance: 'Balance',
      phone: 'Phone',
      customer: 'Customer',
      walkIn: 'Walk-in Customer',
    },
  },
  hi: {
    appName: 'DukaanMitra AI',
    tagline: 'स्मार्ट किराना सहायक',
    nav: {
      dashboard: 'डैशबोर्ड',
      voiceBill: 'वॉइस बिल',
      customers: 'ग्राहक व खाता',
      reminders: 'रिमाइंडर',
      offers: 'स्मार्ट ऑफ़र',
      askAi: 'AI से पूछें',
      inventory: 'सामान / स्टॉक',
      settings: 'सेटिंग्स',
      more: 'अधिक',
    },
    dashboard: {
      greeting: 'नमस्ते',
      subtitle: 'आज आपकी दुकान का पूरा हिसाब यहाँ है।',
      todaySales: 'आज की बिक्री',
      todayProfit: 'आज का मुनाफा',
      pendingCredit: 'कुल उधार बाकी',
      lowStock: 'कम स्टॉक सामान',
      quickActions: 'तुरंत काम',
      newVoiceBill: 'वॉइस बिल बनाएं',
      recordPayment: 'पेमेंट लिखें',
      sendReminders: 'रिमाइंडर भेजें',
      askAssistant: 'AI से पूछें',
      salesTrend: '7 दिन की बिक्री व मुनाफा',
      topBalances: 'सबसे ज़्यादा बाकी खाता',
      recentBills: 'हाल के बिल',
      noBillsYet: 'अभी कोई बिल नहीं बना है।',
      viewAll: 'सभी देखें',
    },
    status: {
      aiReady: 'Gemini AI चालू',
      aiNeedsKey: 'API Key चाहिए',
      backendOffline: 'सर्वर बंद है',
    },
    common: {
      save: 'सेव करें',
      cancel: 'रद्द करें',
      delete: 'हटाएं',
      edit: 'बदलें',
      add: 'जोड़ें',
      search: 'खोजें',
      close: 'बंद करें',
      copy: 'कॉपी करें',
      copied: 'कॉपी हो गया',
      whatsapp: 'WhatsApp',
      cash: 'नकद',
      upi: 'UPI',
      credit: 'उधार',
      split: 'आधा-आधा',
      paid: 'चुक्ता',
      pending: 'बाकी',
      items: 'सामान',
      total: 'कुल',
      profit: 'मुनाफा',
      margin: 'मार्जिन',
      stock: 'स्टॉक',
      balance: 'बाकी',
      phone: 'फ़ोन',
      customer: 'ग्राहक',
      walkIn: 'सीधा ग्राहक',
    },
  },
  te: {
    appName: 'DukaanMitra AI',
    tagline: 'స్మార్ట్ కిరాణా సహాయకుడు',
    nav: {
      dashboard: 'డ్యాష్‌బోర్డ్',
      voiceBill: 'వాయిస్ బిల్',
      customers: 'కస్టమర్లు & ఖాతా',
      reminders: 'రిమైండర్లు',
      offers: 'స్మార్ట్ ఆఫర్లు',
      askAi: 'AI ని అడగండి',
      inventory: 'సరుకులు / స్టాక్',
      settings: 'సెట్టింగ్స్',
      more: 'మరిన్ని',
    },
    dashboard: {
      greeting: 'నమస్కారం',
      subtitle: 'ఈరోజు మీ షాప్ వ్యాపార వివరాలు ఇక్కడ ఉన్నాయి.',
      todaySales: 'ఈరోజు అమ్మకాలు',
      todayProfit: 'ఈరోజు లాభం',
      pendingCredit: 'మొత్తం బాకీ',
      lowStock: 'తక్కువ స్టాక్ సరుకులు',
      quickActions: 'త్వరిత పనులు',
      newVoiceBill: 'వాయిస్ బిల్',
      recordPayment: 'చెల్లింపు నమోదు',
      sendReminders: 'రిమైండర్లు',
      askAssistant: 'AI ని అడగండి',
      salesTrend: '7 రోజుల అమ్మకాలు & లాభం',
      topBalances: 'ఎక్కువ బాకీ ఉన్న కస్టమర్లు',
      recentBills: 'ఇటీవలి బిల్లులు',
      noBillsYet: 'ఇంకా బిల్లులు లేవు.',
      viewAll: 'అన్నీ చూడండి',
    },
    status: {
      aiReady: 'Gemini AI సిద్ధం',
      aiNeedsKey: 'API కీ అవసరం',
      backendOffline: 'సర్వర్ ఆఫ్‌లైన్',
    },
    common: {
      save: 'సేవ్ చేయి',
      cancel: 'రద్దు',
      delete: 'తొలగించు',
      edit: 'మార్చు',
      add: 'జోడించు',
      search: 'వెతకండి',
      close: 'మూసివేయి',
      copy: 'కాపీ',
      copied: 'కాపీ అయింది',
      whatsapp: 'WhatsApp',
      cash: 'నగదు',
      upi: 'UPI',
      credit: 'ఖాతా / బాకీ',
      split: 'పాక్షిక చెల్లింపు',
      paid: 'చెల్లించారు',
      pending: 'బాకీ',
      items: 'వస్తువులు',
      total: 'మొత్తం',
      profit: 'లాభం',
      margin: 'మార్జిన్',
      stock: 'స్టాక్',
      balance: 'బాకీ',
      phone: 'ఫోన్',
      customer: 'కస్టమర్',
      walkIn: 'సాధారణ కస్టమర్',
    },
  },
};
