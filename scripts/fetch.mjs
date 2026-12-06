// AKB48 Official Blog から劇場公演の予定を集めて data/schedule.json を更新する
// 使い方: node scripts/fetch.mjs            … 新着記事（RSS）だけ確認
//        node scripts/fetch.mjs --backfill … 記事一覧をさかのぼって過去分も取り込む
import fs from 'node:fs';
import {parseSchedule,parseChange,isScheduleTitle,isChangeTitle,prepText,splitNames} from './parse.mjs';
const BLOG='https://ameblo.jp/akihabara48';
const START='2024-12-08';          // ここより前の公演は取り込まない
const STOP_ID=12876000000;         // 記事一覧をさかのぼるのはこのIDまで（2024年11月下旬）
const UA='Mozilla/5.0 (compatible; gekijo-note/1.0; +https://github.com)';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const SCHED='data/schedule.json',STATE='data/state.json';
const load=(f,d)=>{try{return JSON.parse(fs.readFileSync(f,'utf8'))}catch(e){return d}};
const db=load(SCHED,{updated:null,perfs:{}});const st=load(STATE,{seen:{}});
const log=[];
async function get(url){for(let i=0;i<3;i++){try{const r=await fetch(url,{headers:{'User-Agent':UA,'Accept-Language':'ja'}});if(r.ok)return await r.text();log.push('HTTP '+r.status+' '+url)}catch(e){log.push('ERR '+url+' '+e.message)}await sleep(2000*(i+1))}return null}
const dec=s=>s.replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&#x([0-9a-f]+);/gi,(_,h)=>String.fromCodePoint(parseInt(h,16))).replace(/&#(\d+);/g,(_,d)=>String.fromCodePoint(+d));
function htmlToText(h){return dec(h.replace(/<(script|style)[\s\S]*?<\/\1>/gi,'').replace(/<br\s*\/?>/gi,'\n').replace(/<\/(p|div|h\d|li|tr)>/gi,'\n').replace(/<[^>]+>/g,''))}
function entryBody(html){
  const i=html.search(/id="entryBody"|data-uranus-component="entryBody"|class="[^"]*articleText[^"]*"/);
  if(i<0)return htmlToText(html);
  const rest=html.slice(i);const end=rest.search(/id="entryBottom"|data-uranus-component="entryFooter"|class="[^"]*(skin-entryFooter|articleFooter|js-entryFooter)/);
  return htmlToText(rest.slice(rest.indexOf('>')+1,end>0?end:undefined));
}
function entryDate(html){const m=html.match(/datetime="(\d{4}-\d{2}-\d{2})/)||html.match(/"entry_created_datetime":"(\d{4}-\d{2}-\d{2})/)||html.match(/"datePublished":"(\d{4}-\d{2}-\d{2})/);return m?m[1]:null}
function listEntries(html){const map=new Map();
  for(const m of html.matchAll(/href="(?:https:\/\/ameblo\.jp)?\/akihabara48\/entry-(\d+)\.html"[^>]*>([\s\S]*?)<\/a>/g)){const t=dec(m[2].replace(/<[^>]+>/g,'')).trim();if(t&&(!map.get(m[1])||t.length>map.get(m[1]).length))map.set(m[1],t)}
  for(const m of html.matchAll(/"entry_id":(\d+)[^{}]*?"entry_title":"((?:\\.|[^"\\])*)"/g)){if(!map.has(m[1]))map.set(m[1],JSON.parse('"'+m[2]+'"'))}
  return [...map].map(([id,title])=>({id,title}))}
async function fromRss(){const x=await get('https://rssblog.ameba.jp/akihabara48/rss20.xml');if(!x)return [];
  return [...x.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m=>{const it=m[1];const t=dec((it.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/)||[])[1]||'');const id=((it.match(/entry-(\d+)\.html/)||[])[1]);return {id,title:t.trim()}}).filter(e=>e.id)}
async function fromList(){const all=[];for(let p=1;p<=200;p++){const h=await get(BLOG+'/entrylist'+(p>1?'-'+p:'')+'.html');if(!h)break;const es=listEntries(h);if(!es.length){log.push('一覧が空: '+p);break}all.push(...es);process.stdout.write('page '+p+' ('+es.length+')\n');if(Math.max(...es.map(e=>+e.id))<STOP_ID)break;await sleep(1000)}return all}
const backfill=process.argv.includes('--backfill');
if(backfill){db.perfs={};st.seen={}}
const entries=(backfill?await fromList():await fromRss());
const targets=[...new Map(entries.map(e=>[e.id,e])).values()].filter(e=>+e.id>=STOP_ID&&!st.seen[e.id]&&(isScheduleTitle(e.title)||isChangeTitle(e.title))).sort((a,b)=>a.id.localeCompare(b.id,undefined,{numeric:true}));
console.log('対象記事: '+targets.length+'件');
let dbg=0,dbg2=0;let added=0,changed=0;const report=[];const pending=[];
for(const e of targets){
  const html=await get(BLOG+'/entry-'+e.id+'.html');if(!html)continue;
  const text=entryBody(html);const pd=entryDate(html)||new Date().toISOString().slice(0,10);
  if(isChangeTitle(e.title)&&!/公演スケジュール/.test(e.title))pending.push({e,text,pd});
  else{
    const ps=parseSchedule(text,pd.slice(0,7)).filter(p=>p.date>=START);
    ps.forEach(p=>{db.perfs[p.id]={...p,src:e.id};added++});
    report.push((ps.length?ps.length+'公演 ':'読めず ')+e.id+' '+e.title);
  }
  st.seen[e.id]=1;await sleep(1000);
}
const known=[...new Set(Object.values(db.perfs).flatMap(p=>p.members))].sort((a,b)=>b.length-a.length);
for(const {e,text,pd} of pending){
  const c=parseChange(text,e.title,pd,known);
  if(!c){report.push('読めず(変更) '+e.id+' '+e.title);continue}
  const ps=Object.values(db.perfs).filter(p=>p.date===c.date&&(!c.times.length||c.times.includes(p.time)));
  const fm=prepText(text).join('\n').match(/出演メンバー】\s*\n+([^\n]+)/);const full=fm?splitNames(fm[1]):[];
  ps.forEach(p=>{p.members=full.length>=3?full:[...new Set(p.members.filter(m=>!c.out.includes(m)).concat(c.inn))];p.changed=(p.changed||[]).filter(x=>x.src!==e.id).concat([{out:c.out,inn:c.inn,src:e.id}]);changed++});
  report.push('変更 '+c.date+' 休演:'+c.out.join('・')+' 出演:'+c.inn.join('・')+(ps.length?'':'（該当公演なし）'));
}
console.log(report.join('\n'));if(log.length)console.log('--- 通信ログ ---\n'+log.join('\n'));
console.log('追加・更新 '+added+'件 / 変更反映 '+changed+'件 / 合計 '+Object.keys(db.perfs).length+'公演');
if(added||changed||!fs.existsSync(SCHED)){db.updated=new Date().toISOString();db.perfs=Object.fromEntries(Object.entries(db.perfs).sort());fs.mkdirSync('data',{recursive:true});fs.writeFileSync(SCHED,JSON.stringify(db))}
fs.writeFileSync(STATE,JSON.stringify(st));
