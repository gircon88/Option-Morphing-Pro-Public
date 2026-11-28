import { createContext } from 'react';

/**
 * Set when an analytics tool is rendered as a tab inside the main window rather
 * than in its own window: the tool starts on the workspace's ticker and its
 * shell drops the full-window chrome.
 */
export const ToolEmbedContext = createContext<{ symbol: string } | null>(null);
