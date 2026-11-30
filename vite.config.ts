import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'path';
import { NAVIGATE_FALLBACK_DENYLIST } from './src/lib/swNavigation';

export default defineConfig({
  // Allow overriding the base path for GitHub Pages deployments.
  // Set BASE_PATH=/<repo-name>/ in the CI environment.
  base: process.env.BASE_PATH ?? '/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      // Registration is handled by the ReloadPrompt component via the React hook,
      // so the plugin should not inject its own auto-registration script.
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Tracker - Fitness Logger',
        short_name: 'Tracker',
        lang: 'nl',
        description: 'Track your workouts offline',
        theme_color: '#0A0E1A',
        background_color: '#0A0E1A',
        display: 'standalone',
        orientation: 'portrait',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // Never let the SW navigation fallback intercept PocketBase API calls
        // (network or offline sync), the admin UI or the public share page /s/<token>.
        navigateFallbackDenylist: NAVIGATE_FALLBACK_DENYLIST,
        // Push reminder (TODO 4b): `push` + `notificationclick` handlers, kept in a plain
        // script next to the generated SW so precache and the denylist above stay as they are.
        importScripts: ['push-sw.js'],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
