export function lunarAssistantPlugin(
  baseEnv?: Record<string, string | undefined>,
  options?: { serverDir?: string },
): {
  name: string;
  configureServer: (viteServer: {
    httpServer: unknown;
    middlewares: { use: (fn: (req: unknown, res: unknown, next: () => void) => void) => void };
  }) => void;
  configurePreviewServer: (previewServer: {
    httpServer: unknown;
    middlewares: { use: (fn: (req: unknown, res: unknown, next: () => void) => void) => void };
  }) => void;
};
