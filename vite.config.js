import { defineConfig, loadEnv } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

const PRODUCTION_PROJECT_ID = 'msiatguide';

/**
 * SEO output is build-mode aware so staging can never be indexed.
 * - Production (mode=production AND project=msiatguide): indexable homepage, sitemap submitted.
 * - Everything else (staging, preview channels, local builds): noindex + Disallow: /.
 * Tour codes and operator/review pages are intentionally never listed in the sitemap.
 */
function seoForBuildMode(env, mode) {
  const isProduction = mode === 'production' && env.VITE_FIREBASE_PROJECT_ID === PRODUCTION_PROJECT_ID;

  return {
    name: 'seo-for-build-mode',
    transformIndexHtml(html) {
      if (isProduction) return html;
      return html.replace('</head>', '  <meta name="robots" content="noindex, nofollow, noarchive" />\n  </head>');
    },
    writeBundle(options) {
      const outDir = path.resolve(process.cwd(), options.dir || 'dist');

      const robots = isProduction
        ? [
            'User-agent: *',
            'Allow: /',
            '',
            'Sitemap: https://msiatguide.web.app/sitemap.xml',
            ''
          ].join('\n')
        : ['User-agent: *', 'Disallow: /', ''].join('\n');

      const sitemap = isProduction
        ? [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
            '  <url>',
            '    <loc>https://msiatguide.web.app/</loc>',
            '    <changefreq>monthly</changefreq>',
            '    <priority>1.0</priority>',
            '  </url>',
            '</urlset>',
            ''
          ].join('\n')
        : [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
            '</urlset>',
            ''
          ].join('\n');

      fs.writeFileSync(path.join(outDir, 'robots.txt'), robots);
      fs.writeFileSync(path.join(outDir, 'sitemap.xml'), sitemap);
      // Precache only the static build output, not arbitrary network responses.
      const files=[];
      function walk(dir,rel=''){
        for(const name of fs.readdirSync(dir).sort()){
          const file=path.join(dir,name),relative=rel?rel+'/'+name:name;
          if(fs.statSync(file).isDirectory())walk(file,relative);
          else if(relative!=='sw.js'&&/\.(html|js|css|svg|png|jpe?g|webp|woff2?|webmanifest)$/i.test(relative))files.push(relative);
        }
      }
      walk(outDir);
      const swFile=path.join(outDir,'sw.js');
      let worker=fs.readFileSync(swFile,'utf8');
      const hash=createHash('sha256').update(worker);
      for(const name of files)hash.update(name).update(fs.readFileSync(path.join(outDir,name)));
      worker=worker.replace('__BUILD_HASH__',hash.digest('hex').slice(0,20))
        .replace(/\/\*__PRECACHE_START__\*\/[\s\S]*?\/\*__PRECACHE_END__\*\//,JSON.stringify(files.map(f=>'/'+f)));
      fs.writeFileSync(swFile,worker);

    }
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [seoForBuildMode(env, mode)],
    server: {
      host: true,
      allowedHosts: true
    },
    build: {
      rollupOptions: {
        input: { main: 'index.html', passenger: 'passenger.html' },
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/@firebase') || id.includes('node_modules/firebase')) {
              return 'firebase';
            }
            if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) {
              return 'react';
            }
          }
        }
      }
    }
  };
});
