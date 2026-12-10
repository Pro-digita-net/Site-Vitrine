import { createServer } from 'vite';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { pages, origin, metadata, tags } from '../src/seo.js';
const escape = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const template=await readFile('dist/index.html','utf8');
// Coquille de l'application (sans contenu pré-rendu) : servie pour les pages publiées depuis l'administration.
await writeFile('dist/_app.html',template);
// Coquille du rendu serveur (nginx SSI) : en-tête et contenu insérés par le backend avec les contenus publiés.
// Si le backend ne répond pas, les blocs de repli gardent le titre par défaut et laissent l'application s'afficher.
const head0=(template.match(/<title>[\s\S]*?<\/title>/)||[''])[0]+'\n'+(template.match(/<meta\s+name="description"[\s\S]*?\/>/)||[''])[0];
await writeFile('dist/_ssr.html',template.replace(/<title>[\s\S]*?<\/title>/,'').replace(/<meta\s+name="description"[\s\S]*?\/>/,'')
 .replace('</head>','<!--# block name="pd_head" -->'+head0+'<!--# endblock --><!--# block name="pd_none" --><!--# endblock -->\n<!--# include virtual="/__ssr/head" stub="pd_head" -->\n</head>')
 .replace('<div id="root"></div>','<div id="root"><!--# include virtual="/__ssr/body" stub="pd_none" --></div>'));
const server=await createServer({server:{middlewareMode:true},appType:'custom'});
try {
 const {render}=await server.ssrLoadModule('/src/entry-server.jsx');
 for(const path of [...Object.keys(pages),'/404']) {
  const m=metadata(path);
  const head='<title>'+escape(m.title)+'</title>\n<link rel="canonical" href="'+origin+path+'">\n'+Object.entries(tags(path)).map(([k,v])=>'<meta '+(k.startsWith('og:')?'property':'name')+'="'+k+'" content="'+escape(v)+'">').join('\n');
  const html=template.replace(/<title>[\s\S]*?<\/title>/,'').replace(/<meta\s+name="description"[\s\S]*?\/>/,'').replace('</head>',head+'\n</head>').replace('<div id="root"></div>','<div id="root">'+render(path)+'</div>');
  const target=path==='/'?'dist/index.html':path==='/404'?'dist/404.html':'dist'+path+'.html';
  await mkdir(target.slice(0,target.lastIndexOf('/')),{recursive:true}); await writeFile(target,html);
 }
 await writeFile('dist/sitemap.xml','<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+Object.keys(pages).map(p=>'<url><loc>'+origin+p+'</loc></url>').join('')+'</urlset>');
 await writeFile('dist/robots.txt','User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\nSitemap:'+origin+'/sitemap.xml\n');
 console.log('SEO : '+Object.keys(pages).length+' pages HTML, sitemap et robots générés.');
} finally { await server.close(); }
