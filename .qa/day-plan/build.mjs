import {build} from 'vite';
import {writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
if(process.env.CF_PAGES_BRANCH!=='qa/maig-day-plan') throw Error('Isolated preview branch only');
execFileSync('npm',['run','test:unit'],{stdio:'inherit'});
execFileSync('node',['test_route_builder.mjs'],{stdio:'inherit'});
execFileSync('node',['--test','test_ai_provider.mjs'],{stdio:'inherit'});
await build({mode:'staging'});
execFileSync('node',['test_integration.mjs'],{stdio:'inherit',env:{PATH:process.env.PATH,HOME:process.env.HOME}});
await build({configFile:false,root:'.qa/day-plan',publicDir:false,build:{outDir:'../../dist',emptyOutDir:true}});
writeFileSync('dist/_routes.json',JSON.stringify({version:1,include:['/api/weather'],exclude:[]}));
writeFileSync('dist/_headers','/*\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: no-referrer\n  Permissions-Policy: geolocation=(), microphone=(), camera=()\n');

execFileSync('npm',['install','--no-fund','--ignore-scripts','--no-audit','--prefix','.qa/day-plan/browser','@sparticuz/chromium@131.0.1'],{stdio:'inherit'});
execFileSync('node',['.qa/day-plan/mobile.mjs'],{stdio:'inherit'});
