import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { VitePWA } from "vite-plugin-pwa";
import { authNavigationPattern } from "./src/lib/auth-navigation";
import { tmdbPreviewPlugin } from "./scripts/tmdb-preview";

// https://vitejs.dev/config/
export default defineConfig(({ mode, command }) => ({
  server: {
    host: "::",
    port: 8080,
  },
  build: { outDir: mode === "native" ? "dist-native" : "dist" },
  plugins: [
    react(),
    mode === "mobile-preview" && command === "serve" && tmdbPreviewPlugin(),
    mode === "development" && componentTagger(),
    VitePWA({
      disable: mode === "native",
      registerType: "autoUpdate",
      includeAssets: ["favicon.ico", "robots.txt", "cinegeek-mark.svg", "apple-touch-icon.png", "icon-192.png", "icon-512.png"],
      manifest: {
        name: "CineGeek - Your Cinematic Companion",
        short_name: "CineGeek",
        description: "Movie and TV tracking, Focus rewards, arcade games and collectibles",
        theme_color: "#ffc107",
        background_color: "#141619",
        display: "standalone",
        orientation: "portrait",
        scope: "/",
        start_url: "/",
        icons: [
          {
            src: "icon-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any maskable",
          },
          {
            src: "icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any maskable",
          },
        ],
      },
      workbox: {
        navigateFallbackDenylist: [authNavigationPattern],
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff,woff2}"],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/image\.tmdb\.org\/.*/i,
            handler: "CacheFirst",
            options: {
              cacheName: "tmdb-images",
              expiration: {
                maxEntries: 100,
                maxAgeSeconds: 60 * 60 * 24 * 7, // 1 week
              },
            },
          },
        ],
      },
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      ...(mode === "mobile-preview" && command === "serve" ? {
        "@/integrations/supabase/client": path.resolve(__dirname, "./src/preview/client.ts"),
      } : {}),
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
