export {};

declare global {
  interface DesktopSettings {
    schemaVersion: number;
    ibkr: { enabled: boolean; gatewayPath: string; javaPath: string; port: number; mode: 'paper' | 'live' };
    smartFilter: { enabled: boolean; maxConcurrency: number; defaultSymbols: string[] };
    windows: Record<string, { x: number; y: number; width: number; height: number }>;
  }

  /** IPC envelope: main never throws across the bridge, it reports the reason. */
  interface DesktopResult<T> {
    ok: boolean;
    data?: T;
    error?: string;
    code?: 'signin-required' | 'error';
  }

  interface Window {
    desktopAPI?: {
      isDesktop: true;
      openWindow(tool: string, params?: Record<string, string>): Promise<boolean>;
      getSettings(): Promise<DesktopSettings>;
      updateSettings(patch: Partial<DesktopSettings>): Promise<DesktopSettings>;
      pickDirectory(): Promise<string>;
      ibkr: { openAuth(): Promise<boolean>; openDownload?(): Promise<boolean> };
      /** Opens one of the allowlisted AI chats (chatgpt, claude, gemini) in the browser. */
      openChat?(id: string): Promise<boolean>;
    };
  }
}
