// AKB48 Official Blog から劇場公演の予定を集めて data/schedule.json を更新する
// 使い方: node scripts/fetch.mjs            … 新着記事（RSS）だけ確認
//        node scripts/fetch.mjs --recheck  … 出演人数がおかしい公演だけ、関係する記事を探して読み直す
//        node scripts/fetch.mjs --ids=123,456 … 指定した記事だけ読み直す
//        node scripts/fetch.mjs --backfill … 全部を最初から取り込み直す（時間がかかる）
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
const args=process.argv.slice(2);
const backfill=args.includes('--backfill'),recheck=args.includes('--recheck');
const idsArg=(args.find(a=>a.startsWith('--ids='))||'').slice(6).split(/[,\s]+/).filter(x=>/^\d+$/.test(x));
st.index=st.index||{};
let added=0,changed=0;const report=[];
const regular=p=>/^「/.test(p.show);
// 公演を登録（メンバーが空の情報で、既にあるメンバーを消さない）
function upsert(p,src){const cur=db.perfs[p.id];
  if(cur&&!p.members.length&&cur.members.length){db.perfs[p.id]={...cur,show:p.show||cur.show,notes:p.notes.length?p.notes:cur.notes,tags:p.tags.length?p.tags:cur.tags};return}
  db.perfs[p.id]={...p,src,...(cur&&cur.changed?{changed:cur.changed}:{})};added++}
function applyChange(c,e,text){
  const fm=prepText(text).join('\n').match(/出演メンバー】\s*\n+([^\n]+)/);const full=fm?splitNames(fm[1]):[];
  const ps=Object.values(db.perfs).filter(p=>p.date===c.date&&(!c.times.length||c.times.includes(p.time)));
  ps.forEach(p=>{
    if(full.length>=3)p.members=full;
    else if(p.members.length)p.members=[...new Set(p.members.filter(m=>!c.out.includes(m)).concat(c.inn))];
    p.changed=(p.changed||[]).filter(x=>x.src!==e.id).concat([{out:c.out,inn:c.inn,src:e.id}]);changed++});
  report.push('変更 '+c.date+' 休演:'+c.out.join('・')+' 出演:'+c.inn.join('・')+(ps.length?'':'（該当公演なし）')+(ps.some(p=>!p.members.length)?'（元の出演メンバー不明）':''));
}
// 記事を読んで反映する。onlyDates を渡すとその日付の公演だけ更新する
async function processEntries(list,onlyDates){
  const pending=[];
  for(const e of list){
    const html=await get(BLOG+'/entry-'+e.id+'.html');if(!html)continue;
    const text=entryBody(html);const pd=entryDate(html)||new Date().toISOString().slice(0,10);
    if(args.includes('--dump'))console.log('===== '+e.id+' '+pd+'\n'+text.replace(/\n{3,}/g,'\n\n').slice(0,6000)+'\n=====');
    if(isChangeTitle(e.title)&&!/公演スケジュール/.test(e.title))pending.push({e,text,pd});
    else{
      let ps=parseSchedule(text,pd.slice(0,7)).filter(p=>p.date>=START&&!/変更|中止|延期/.test(p.show));
      if(onlyDates)ps=ps.filter(p=>onlyDates.has(p.date));
      // 同じ日の公演は、新しい記事の時刻を正とする（開演時間の変更で古い時刻の公演が残らないように）
      const byDate={};ps.forEach(p=>(byDate[p.date]=byDate[p.date]||[]).push(p));
      for(const [d,np] of Object.entries(byDate)){
        const nt=new Set(np.map(p=>p.time));const sk=new Set(np.map(p=>p.show));const old=Object.values(db.perfs).filter(p=>p.date===d&&!nt.has(p.time)&&p.time&&sk.has(p.show)&&np.every(x=>x.time));
        if(old.some(p=>+p.src>+e.id)){np.length=0;continue}   // もっと新しい記事の情報がある
        old.sort((a,b)=>a.time.localeCompare(b.time));np.sort((a,b)=>a.time.localeCompare(b.time));
        old.forEach((o,i)=>{const n=old.length===np.length?np[i]:null;if(n&&!n.members.length&&o.members.length){n.members=o.members}if(n&&o.changed)n.changed=o.changed;delete db.perfs[o.id];changed++;report.push('時刻変更 '+o.id+(n?' → '+n.time:' 削除'))});
        np.forEach(p=>{const cur=db.perfs[p.id];if(cur&&!p.members.length&&cur.members.length)return;db.perfs[p.id]={...p,src:e.id,...((p.changed||cur&&cur.changed)?{changed:p.changed||cur.changed}:{})};added++;p._done=1});
      }
      ps.filter(p=>!p._done&&byDate[p.date].includes(p)).forEach(p=>upsert(p,e.id));
      report.push((ps.length?ps.length+'公演 ':'該当なし ')+e.id+' '+e.title);
    }
    st.seen[e.id]=1;await sleep(1000);
  }
  const known=[...new Set(Object.values(db.perfs).flatMap(p=>p.members))].sort((a,b)=>b.length-a.length);
  for(const {e,text,pd} of pending){const c=parseChange(text,e.title,pd,known);
    if(!c||(onlyDates&&!onlyDates.has(c.date))){if(!c)report.push('読めず(変更) '+e.id+' '+e.title);continue}
    applyChange(c,e,text)}
}
// 取り込み済みデータの整理（読み直し不要の軽い修正）
function cleanup(){let n=0;const WD=/^[月火水木金土日](・?祝)?\)/;
  for(const [id,p] of Object.entries(db.perfs)){
    if(/変更|中止|延期/.test(p.show)){delete db.perfs[id];n++;continue}
    if(/_--$/.test(id)&&(!p.show||p.show==='公演')){delete db.perfs[id];n++;continue}
    if(!p.show){p.show='特別公演';n++}
    if(WD.test(p.show)){p.show=p.show.replace(WD,'');n++}
    if(p.notes&&p.notes.some(x=>WD.test(x))){p.notes=p.notes.map(x=>x.replace(WD,'')).filter(Boolean);n++}
    const ct=[...new Set((p.tags||[]).flatMap(t=>t.split(/(?<=生誕祭)/)).map(t=>t.replace(/^[^)]*\)/,'').replace(/^\d{1,2}:\d{2}公演[;:→⇒]?/,'').trim()).filter(Boolean))];
    if(JSON.stringify(ct)!==JSON.stringify(p.tags||[])){p.tags=ct;n++}
    const inn=new Set((p.changed||[]).flatMap(c=>c.inn||[]));
    if(inn.size&&p.members.length&&p.members.every(m=>inn.has(m))){p.members=[];n++}   // 元のメンバーが不明なまま代役だけ入っている
  }
  if(n)added++;report.push('整理 '+n+'件')}
const byId=(a,b)=>a.id.localeCompare(b.id,undefined,{numeric:true});
const isTarget=e=>isScheduleTitle(e.title)||isChangeTitle(e.title);
if(backfill){
  db.perfs={};st.seen={};
  const all=await fromList();all.forEach(e=>{if(+e.id>=STOP_ID)st.index[e.id]=e.title});
  const t=[...new Map(all.map(e=>[e.id,e])).values()].filter(e=>+e.id>=STOP_ID&&isTarget(e)).sort(byId);
  console.log('対象記事: '+t.length+'件');await processEntries(t);
}else if(idsArg.length){
  // 指定した記事だけ読み直す
  const t=idsArg.map(id=>({id,title:st.index[id]||''}));console.log('指定記事: '+t.length+'件');await processEntries(t.sort(byId));
}else if(args.includes('--retag')){
  // 同じ日に複数回ある公演の注記・生誕祭と、時刻の重複を直すため、その出典記事だけ読み直す
  const by={};Object.values(db.perfs).forEach(p=>(by[p.date]=by[p.date]||[]).push(p));
  const src=new Set();for(const ps of Object.values(by))if(ps.length>1&&(ps.some(p=>(p.tags||[]).length||(p.notes||[]).length)||new Set(ps.map(p=>p.src)).size>1))ps.forEach(p=>p.src&&src.add(String(p.src)));
  const t=[...src].map(id=>({id,title:st.index[id]||''})).sort(byId);
  // まず該当日の注記をいったん消す（読み直しで付け直す）
  const ds=new Set(Object.entries(by).filter(([d,ps])=>ps.some(p=>src.has(String(p.src)))).map(([d])=>d));
  Object.values(db.perfs).forEach(p=>{if(ds.has(p.date)){p.tags=[];p.notes=[]}});
  console.log('読み直す記事: '+t.length+'件');await processEntries(t);
}else if(recheck){
  // 怪しい公演だけ、その日付がタイトルにある記事を探して読み直す
  if(Object.keys(st.index).length<300){const all=await fromList();all.forEach(e=>{if(+e.id>=STOP_ID)st.index[e.id]=e.title})}
  cleanup();
  const bad=Object.values(db.perfs).filter(p=>regular(p)?(p.members.length<4||(![8,16].includes(p.members.length)&&!(p.changed||[]).length)):!p.members.length);
  const dates=new Set(bad.map(p=>p.date));
  bad.forEach(p=>{p.members=[];delete p.changed});console.log('要確認の公演: '+bad.length+'件（'+dates.size+'日）');
  const cand=Object.entries(st.index).map(([id,title])=>({id,title})).filter(e=>{const t=prepText(e.title).join('');return [...dates].some(d=>{const [,m,dd]=d.split('-').map(Number);return t.includes(m+'月'+dd+'日')||t.includes(m+'/'+dd+'(')})&&/公演|劇場|出演|休演/.test(t)}).sort(byId);
  const ch=Object.entries(st.index).map(([id,title])=>({id,title})).filter(e=>isChangeTitle(e.title)&&!cand.some(c=>c.id===e.id));
  cand.push(...ch);cand.sort(byId);
  console.log('読み直す記事: '+cand.length+'件');await processEntries(cand,dates);
  const still=Object.values(db.perfs).filter(p=>dates.has(p.date)&&(regular(p)?(p.members.length<4||(![8,16].includes(p.members.length)&&!(p.changed||[]).length)):!p.members.length));
  report.push('--- まだ要確認 '+still.length+'件 ---',...still.map(p=>p.id+' '+p.show+' '+p.members.length+'人'));
}else{
  const rss=await fromRss();rss.forEach(e=>st.index[e.id]=e.title);
  const t=rss.filter(e=>+e.id>=STOP_ID&&!st.seen[e.id]&&isTarget(e)).sort(byId);
  console.log('新着の対象記事: '+t.length+'件');await processEntries(t);
}
if(!recheck)cleanup();
console.log(report.join('\n'));if(log.length)console.log('--- 通信ログ ---\n'+log.join('\n'));
console.log('追加・更新 '+added+'件 / 変更反映 '+changed+'件 / 合計 '+Object.keys(db.perfs).length+'公演');
if(added||changed||!fs.existsSync(SCHED)){db.updated=new Date().toISOString();db.perfs=Object.fromEntries(Object.entries(db.perfs).sort());fs.mkdirSync('data',{recursive:true});fs.writeFileSync(SCHED,JSON.stringify(db))}
fs.writeFileSync(STATE,JSON.stringify(st));
