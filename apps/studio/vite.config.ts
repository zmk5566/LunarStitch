import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { lunarAssistantPlugin } from './server/assistant.mjs';

export default defineConfig(({ mode }) => {
  const studioRoot = __dirname;
  const repoRoot = resolve(__dirname, '../..');
  // Load .env / .env.local from both repo root and apps/studio (studio takes precedence)
  const env = {
    ...loadEnv(mode, repoRoot, ''),
    ...loadEnv(mode, studioRoot, ''),
    ...process.env,
  } as Record<string, string>;
  const network = env.LUNAR_NETWORK === '1';

  return {
    plugins: [
      react(),
      lunarAssistantPlugin(env, {
        serverDir: resolve(studioRoot, 'server'),
      }),
    ],
    server: {
      host: network ? '0.0.0.0' : '127.0.0.1',
      port: Number(env.PORT) || 5178,
      allowedHosts: network ? true : undefined,
      fs: {
        allow: [repoRoot],
        deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '**/.git/**'],
      },
    },
    preview: {
      host: network ? '0.0.0.0' : '127.0.0.1',
      port: Number(env.PORT) || 4178,
      allowedHosts: network ? true : undefined,
    },
    resolve: {
      alias: {
        '@examples': resolve(repoRoot, 'examples'),
      },
    },
  };
});
