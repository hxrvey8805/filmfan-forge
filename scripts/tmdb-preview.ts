import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { createTmdbRecommendationCatalogue } from '../supabase/functions/_shared/tmdb-recommendations';

const route='/__preview/tmdb/recommendations', upcomingRoute='/__preview/tmdb/upcoming';
export function createTmdbPreviewHandler(deps:Parameters<typeof createTmdbRecommendationCatalogue>[0]) {
  const catalogue=createTmdbRecommendationCatalogue(deps);
  return async (req:IncomingMessage, res:ServerResponse, next:() => void) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== route && url.pathname !== upcomingRoute) { next(); return; }
    const reply = (status:number, body:unknown) => {
      res.writeHead(status, { 'Content-Type':'application/json', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' });
      res.end(JSON.stringify(body));
    };
    const host = req.headers.host ?? '';
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
      (req.headers.origin && req.headers.origin !== `http://${host}`)) { reply(403,{error:'Local preview only'}); return; }
    if (req.method !== 'GET') { reply(405,{error:'Read-only preview'}); return; }
    const type = url.searchParams.get('type'), id = Number(url.searchParams.get('id'));
    if (!['movie','tv'].includes(type ?? '') || !Number.isSafeInteger(id) || id <= 0 || id > 2147483647) {
      reply(400,{error:'Choose a valid movie or TV show'}); return;
    }
    try {
      reply(200,await catalogue(type as 'movie'|'tv',id,url.pathname===upcomingRoute?'upcoming':'recommendations'));
    } catch {
      // Never expose upstream URLs, keys or provider error bodies in logs/JSON.
      reply(502,{error:'TMDB recommendations are unavailable. Please retry.'});
    }
  };
}

export function tmdbPreviewPlugin(): Plugin {
  return {
    name:'cinegeek-local-tmdb-preview',
    configureServer(server) {
      server.middlewares.use(createTmdbPreviewHandler({ key:async () => {
        if (process.env.CINEGEEK_TMDB_KEY_FILE) return readFile(process.env.CINEGEEK_TMDB_KEY_FILE,'utf8');
        return process.env.TMDB_API_KEY ?? '';
      } }));
    },
  };
}
