import {readFile,readdir,lstat} from 'node:fs/promises';
import {join,relative,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

export function checkRoute(route){
  assert(typeof route==='string' && /^\/(?:[a-z0-9][a-z0-9-]*\/)*$/.test(route) &&
    !/(?:^|\/)(?:admin|api|login|work|backups?|database|scripts|reports|node_modules|project-memory|uploads|drafts?|debug|editor)(?:\/|$)/i.test(route),'Unexpected public route');
}

export async function verifyPackage(root){
  const files=new Set();
  async function visit(dir){
    assert((await lstat(dir)).isDirectory(),'Unexpected directory or symbolic link');
    for(const entry of await readdir(dir,{withFileTypes:true})){
      const path=join(dir,entry.name);
      if(entry.isDirectory())await visit(path);
      else{
        assert(entry.isFile(),'Links and special files are not allowed');
        files.add(relative(root,path).replaceAll('\\','/'));
      }
    }
  }
  await visit(root);
  const read=path=>readFile(join(root,path),'utf8');
  const m=JSON.parse(await read('site-manifest.json'));
  assert(m.ready===true && m.preview===false && m.media.skipped===false && m.domain==='openlocalguide.com');
  assert.equal((await read('CNAME')).trim(),m.domain);
  const allowed=new Set(['.nojekyll','CNAME','404.html','robots.txt','sitemap.xml','site-manifest.json','assets/client.js','assets/styles.css','data/places.json']);
  for(const path of m.publicPaths){
    checkRoute(path);
    allowed.add(path.slice(1)+'index.html');
  }
  assert(m.publicPaths.includes('/') && m.publicPaths.length===m.pages);
  let entries=0,sections=0;
  for(const path of files){
    if(!/^data\/[a-z0-9-]+\.json$/.test(path) || path==='data/places.json')continue;
    const data=JSON.parse(await read(path));
    assert(path==='data/'+data.slug+'.json' && allowed.has(data.slug+'/index.html'));
    allowed.add(path);
    sections++;
    for(const b of data.businesses){
      assert(allowed.has(data.slug+'/attivita/'+b.slug+'/index.html'));
      entries++;
      for(const field of ['image','logo'])if(b[field]){
        assert(/^[a-f0-9-]{36}$/.test(b.id) && b[field]==='/assets/media/'+b.id+'-'+field+'.webp');
        allowed.add(b[field].slice(1));
      }
    }
  }
  assert(sections>0 && entries>0 && m.niches===sections && m.assignments===entries);
  for(const path of files){
    assert(allowed.has(path),'Unexpected file in static package');
    if(path.endsWith('.webp')){
      const bytes=await readFile(join(root,path));
      assert(bytes.length<=5_000_000 && bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP');
      continue;
    }
    const text=await read(path);
    assert(!/-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|postgres(?:ql)?:\/\/|(?:SESSION_SECRET|N8N_ENCRYPTION_KEY|INTERNAL_API_TOKEN|PINATA_JWT|DATABASE_URL|ADMIN_PASSWORD)["']?\s*[:=]|(?:gh[pousr]_|github_pat_)[a-zA-Z0-9_]{24,}|sourceMappingURL\s*=/i.test(text),'Private material in public package');
    if(path.endsWith('.html')){
      assert(text.includes('http-equiv="Content-Security-Policy"') && text.includes('script-src &#39;self&#39;'));
      const scripts=text.match(/<script\b[^>]*>/gi)||[];
      assert(scripts.filter(tag=>tag==='<script defer src="/assets/client.js">').length===1);
      assert(scripts.every(tag=>['<script defer src="/assets/client.js">','<script type="application/json" id="static-context">','<script type="application/ld+json">'].includes(tag)));
      assert(!/<[a-z][^>]*\son[a-z]+\s*=|<(?:iframe|embed|object|base)\b/i.test(text),'Unexpected active content');
    }
  }
  for(const path of allowed)assert(files.has(path),'Missing static asset');
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  await verifyPackage(resolve('site'));
