import { defineConfig } from 'vite';
import { mkdirSync, writeFileSync, appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { assetVersions, previewCacheHeaders } from './scripts/build/asset-versions';
import { slimPhaser } from './scripts/build/phaser-slim';
const buildHash=createHash('sha256');
for(const path of readdirSync('src',{recursive:true}).map(String).filter(path=>/\.(ts|css)$/.test(path)).sort()){buildHash.update(path);buildHash.update(readFileSync(`src/${path}`));}
export default defineConfig({define:{__OVF_BUILD_ID__:JSON.stringify(buildHash.digest('hex'))},server:{host:'127.0.0.1',port:5173,strictPort:true},build:{chunkSizeWarningLimit:1600,rollupOptions:{input:{main:'index.html',editor:'editor.html'},output:{manualChunks(id){if(id.includes('phaser-slim'))return 'phaser';}}}},plugins:[slimPhaser(),assetVersions(),previewCacheHeaders(),{name:'local-qa-evidence',configureServer:installEvidence,configurePreviewServer:installEvidence}]});
function installEvidence(server:any){server.middlewares.use('/__qa', (req,res)=>{if(req.method!=='POST'){res.statusCode=405;res.end();return;}let body='';req.on('data',chunk=>{body+=chunk;if(body.length>500000)req.destroy();});req.on('end',()=>{try{const data=JSON.parse(body);mkdirSync('work',{recursive:true});writeFileSync('work/browser-latest.json',JSON.stringify(data,null,2));appendFileSync('work/browser-session.jsonl',JSON.stringify(data)+'\n');res.end('ok');}catch{res.statusCode=400;res.end('invalid');}});});}
