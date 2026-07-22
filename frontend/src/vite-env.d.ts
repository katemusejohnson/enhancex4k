/// <reference types="vite/client" />

interface TelegramWebApp {
  ready: () => void;
  expand: () => void;
  initData: string;
  switchInlineQuery: (query: string, choose_chat_types?: string[]) => void;
  initDataUnsafe?: {
    user?: {
      id: number;
      username?: string;
      first_name?: string;
    };
  };
  themeParams?: Record<string, string>;
  colorScheme?: 'light' | 'dark';
}

interface TelegramWindow {
  WebApp: TelegramWebApp;
}

interface Window {
  Telegram?: TelegramWindow;
}
