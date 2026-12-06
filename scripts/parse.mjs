// ブログ本文テキストから公演スケジュールを読み取る
export function prepText(text){
  return String(text||'').normalize('NFKC').replace(/\r/g,'').split('\n')
    .map(l=>l.replace(/[\u3000\t ]+/g,(m,o,s)=>/[A-Za-z]/.test(s[o-1]||'')&&/[A-Za-z]/.test(s[o+m.length]||'')?' ':'').trim());
}
const DRE=/^(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日|^(\d{1,2})\/(\d{1,2})\(/;
const TAGS=['初日','千秋楽','卒業','女性限定','周年','特別','お披露目','昇格','復帰'];
export function tagsOf(t){const out=[];const b=t.match(/[^\s・、;:「」()→⇒<>]{1,14}?生誕祭/g);if(b)out.push(...b);TAGS.forEach(k=>{if(t.includes(k)&&!out.some(o=>o.includes(k)))out.push(k)});return out}
export function splitNames(s){return s.replace(/(AKB48)?全(メンバー|\d+名)/g,'全メンバー').split(/[・,、/]+/).map(x=>x.replace(/[(].*?[)]/g,'').replace(/^.*[⇒→]/,'').replace(/^[^(]*\(/,'').replace(/[+＋].*$/,'').replace(/[()■▼▲●◆]/g,'').replace(/\s/g,'')).filter(x=>x&&x.length>=2&&x.length<=10&&(x==='全メンバー'||!/^※|\d|メンバー|全員|名$|ブログ|記事|一覧|^研究生$|期生$/.test(x)))}
function yearFor(mo,hint){const [hy,hm]=hint.split('-').map(Number);let y=hy;if(mo<hm-6)y++;else if(mo>hm+6)y--;return y}
// hint: 'YYYY-MM' 記事の投稿年月
export function parseSchedule(text,hint){
  const lines=prepText(text);const blocks=[];let cur=null;
  for(const l of lines){const m=l.match(DRE);if(m&&/^(に|の|から|まで|より|[~〜～、は]|を)/.test(l.slice(m[0].length).replace(/^\([^)]*\)/,'')))cur&&cur.lines.push(l);else if(m){cur={y:m[1]?+m[1]:0,mo:+(m[2]||m[4]),d:+(m[3]||m[5]),lines:[l]};blocks.push(cur)}else if(cur)cur.lines.push(l)}
  const out=[];
  for(const b of blocks){
    if(b.mo<1||b.mo>12||b.d<1||b.d>31)continue;
    const y=b.y||yearFor(b.mo,hint);const date=y+'-'+String(b.mo).padStart(2,'0')+'-'+String(b.d).padStart(2,'0');
    const headL=[],mem={};let mk=null,buf='',inHead=true;
    const flush=()=>{if(mk!=null&&buf)(mem[mk]=mem[mk]||[]).push(...splitNames(buf));buf=''};
    for(const l of b.lines){
      if(/出演(OG)?メンバー/.test(l)&&!/変更/.test(l)){flush();inHead=false;const t=l.match(/(\d{1,2}:\d{2})/),n=l.match(/(\d)回目/);mk=t?t[1]:n?'#'+n[1]:'all';buf=l.replace(/^.*出演(OG)?メンバー[^】]*】?[:]?/,'');continue}
      if(inHead){headL.push(l);continue}
      if(mk==null)continue;
      if(!l&&!buf)continue;
      if(!l||/^【|^※|。|ブログトップ/.test(l)){flush();mk=null;continue}
      buf+=l;
    }
    flush();
    let head=headL.join('').replace(DRE,'').replace(/^\s*\(?[^)(]{0,3}\)/,'');
    if(/休館/.test(head)&&!/開演/.test(head))continue;
    if(!/開演/.test(head)&&!Object.keys(mem).length)continue;
    const times=[];let m;const re=/(\d{1,2}:\d{2})開演/g;while((m=re.exec(head.replace(/\s/g,''))))if(!times.includes(m[1]))times.push(m[1]);
    head=head.replace(/(?<=「[^」]*) (?=[^」]*」)/g,'');
    const showM=head.match(/[^\s「]*「[^」]+」[^\s\d<]*/);
    const show=showM?showM[0].replace(/公演.*$/,'公演').replace(/^[^「]*/,''):(head.split(/\d{1,2}:\d{2}/)[0].replace(/<\d回目>/g,'').trim()||'公演');
    // 注記は行ごとに見て、どの回の公演のものかを決める（例「<2回目>17:30開演 ○○生誕祭」「17:30公演;女性限定公演」）
    const per={},gen=[];const add=(t,x)=>{x=x.replace(/^[\s:;→⇒\/、・]+|[\s\/、・]+$/g,'');if(!x)return;if(t)(per[t]=per[t]||[]).push(x);else gen.push(x)};
    const showKey=show.replace(/\s/g,'');
    headL.forEach((l0,li)=>{let l=l0;if(li===0)l=l.replace(DRE,'').replace(/^\s*\(?[^)(]{0,3}\)/,'');
      l=l.replace(/\s/g,'').split(showKey).join('').replace(/<\d回目>/g,'').replace(/^[(]|[)]$/g,'');if(!l)return;
      const pm=l.match(/^(\d{1,2}:\d{2})公演[;:→⇒](.+)$/);if(pm){add(pm[1],pm[2]);return}
      const ts=[...l.matchAll(/(\d{1,2}:\d{2})開演/g)];
      if(ts.length===1){add(ts[0][1],l.slice(0,ts[0].index));add(ts[0][1],l.slice(ts[0].index+ts[0][0].length));return}
      add('',l.replace(/(\d{1,2}:\d{2})開演/g,'').replace(/[\/]/g,' '));
    });
    if(!times.length&&!Object.values(mem).some(a=>a.length))continue;
    if(!times.length)times.push('');
    times.forEach((t,i)=>{
      const notes=[...gen,...(per[t]||[])];
      const members=[...new Set(mem[t]||mem['#'+(i+1)]||mem.all||Object.values(mem)[0]||[])];
      out.push({id:date+'_'+(t||'--'),date,time:t,show,members,notes,tags:tagsOf(show+' '+notes.join(' '))});
    });
  }
  return out;
}
// 出演メンバー変更のお知らせ
// postDate: 'YYYY-MM-DD' 投稿日, known: 既知のメンバー名の配列
export function parseChange(text,title,postDate,known=[]){
  const lines=prepText(text);const all=lines.join('\n');const flat=all.replace(/\n/g,'');
  const hint=postDate.slice(0,7);const T=prepText(title).join('');
  let date='';const bm=flat.match(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日/);const tm=T.match(/(\d{1,2})月(\d{1,2})日/);
  if(bm){const y=bm[1]?+bm[1]:yearFor(+bm[2],hint);date=y+'-'+bm[2].padStart(2,'0')+'-'+bm[3].padStart(2,'0')}
  else if(tm){date=yearFor(+tm[1],hint)+'-'+tm[1].padStart(2,'0')+'-'+tm[2].padStart(2,'0')}
  else if(/本日/.test(T))date=postDate;
  else if(/明日/.test(T)){const d=new Date(postDate+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+1);date=d.toISOString().slice(0,10)}
  if(!date)return null;
  const times=[...new Set([...flat.matchAll(/(\d{1,2}:\d{2})開演/g)].map(m=>m[1]))];
  const grab=re=>lines.flatMap(l=>{const m=l.match(re);return m?splitNames(m[1]):[]});
  let out=grab(/休演(?:メンバー)?[:]\s*(.+)$/),inn=grab(/(?<![休])出演(?:メンバー)?[:]\s*(.+)$/);
  if(!out.length&&!inn.length&&known.length){
    // 文章で書かれている場合：名前の直後に来る「休演」「出演」で判定
    for(const sen of flat.split(/。/)){
      const hits=[];for(const n of known){let i=sen.indexOf(n);while(i>=0){hits.push([i,n]);i=sen.indexOf(n,i+n.length)}}
      hits.sort((a,b)=>a[0]-b[0]);
      for(const [i,n] of hits){const rest=sen.slice(i+n.length);const k=rest.search(/休演|出演/);if(k<0)continue;(rest.slice(k,k+2)==='休演'?out:inn).push(n)}
    }
    out=[...new Set(out)];inn=[...new Set(inn.filter(n=>!out.includes(n)))];
  }
  if(!out.length&&!inn.length)return null;
  return {date,times,out,inn};
}
export function isScheduleTitle(t){t=prepText(t).join('');return /公演スケジュール/.test(t)||/\d{1,2}月\d{1,2}日.*公演.*(ご案内|出演メンバー|お申し?込み)/.test(t)}
export function isChangeTitle(t){t=prepText(t).join('');return /出演メンバー変更|休演/.test(t)&&!/公演のご案内|出演メンバー・お申し?込み/.test(t)}
