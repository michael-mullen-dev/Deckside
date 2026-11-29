/* Loads Deckside's own code out of index.html for the tests: the core script, plus a few functions from the
   app script that the tests need. No installs. */
'use strict';
const fs=require('fs'), path=require('path'), vm=require('vm');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const coreStart=html.indexOf('<script id="core">')+'<script id="core">'.length;
const core=html.slice(coreStart,html.indexOf('</script>',coreStart));
const appStart=html.indexOf('<script>',coreStart)+'<script>'.length;
const app=html.slice(appStart,html.indexOf('</script>',appStart));
function grab(src,head){   // the source of one top-level function or const, by matching braces
  const i=src.indexOf(head); if(i<0) throw new Error('not found in index.html: '+head);
  if(head.startsWith('const ')&&!head.includes('function')){ const j=src.indexOf('\n',i); return src.slice(i,j); }
  let d=0, q=null;
  for(let k=src.indexOf('{',i);k<src.length;k++){ const c=src[k];
    if(q){ if(c==='\\'){ k++; continue; } if(c===q) q=null; continue; }
    if(c==='"'||c==="'"||c==='`'){ q=c; continue; }
    if(c==='{') d++; else if(c==='}'&&--d===0) return src.slice(i,k+1); }
  throw new Error('unbalanced: '+head);
}
function load(appParts){
  const ctx={console,Math,Date,JSON,Set,Map,Number,String,Object,Array,isFinite,RegExp,Promise,setTimeout};
  vm.createContext(ctx);
  vm.runInContext(core,ctx,{filename:'index.html#core'});
  const parts=['const clone=','const MEET_STRUCT=','const SW_FIELDS=','function mergeMeet(a,b)','function entryTime(sw)'].concat(appParts||[]);
  vm.runInContext(parts.map(h=>grab(app,h)).join('\n'),ctx,{filename:'index.html#app'});
  return ctx;
}
module.exports={load,html,core,app,grab};
