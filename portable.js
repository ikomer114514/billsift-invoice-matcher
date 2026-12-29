/* Browser-only edition. No network calls. Limited simple-font PDF reader.
   For complex encodings use the Python edition with pdftotext. */
function portable(sample,brands){
 const utf8=new TextEncoder(),bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
 const norm=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
 const brand=name=>Object.keys(brands).find(b=>brands[b].some(a=>norm(name).includes(a)))||name;
 let state=null;
 function money(v){
  v=v.trim().replace(/[\s\u00a0]/g,'').replace('−','-').replace(/^\((.+)\)$/,'-$1');
  if(/^[+-]?\d{1,3}(,\d{3})+\.\d{1,2}$/.test(v))v=v.replaceAll(',','');
  else if(/^[+-]?\d{1,3}(\.\d{3})+,\d{1,2}$/.test(v))v=v.replaceAll('.','').replace(',','.');
  else if(/^[+-]?\d+,\d{1,2}$/.test(v))v=v.replace(',','.');
  if(!/^[+-]?\d{1,14}(?:\.\d{1,2})?$/.test(v))throw Error('金额格式错误 / Invalid amount');
  const [whole,frac='']=v.replace(/^[+-]/,'').split('.');
  return String(BigInt(whole))+'.'+frac.padEnd(2,'0')
 }
 function date(v,us=false){
  let y,m,d;
  if(/^\d{4}[-/]\d\d?[-/]\d\d?$/.test(v))[y,m,d]=v.split(/[-/]/).map(Number);
  else if(/^\d\d?[./-]\d\d?[./-]\d{4}$/.test(v)){[d,m,y]=v.split(/[./-]/).map(Number);if(us&&!v.includes('.'))[m,d]=[d,m]}
  else if(/^[a-z]+ \d{1,2}, \d{4}$/i.test(v)||/^\d{1,2} [a-z]+ \d{4}$/i.test(v)){
   const p=v.replace(',','').split(' ');if(/^\d/.test(p[0]))p.splice(0,2,p[1],p[0]);
   y=+p[2];d=+p[1];m='jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(p[0].slice(0,3).toLowerCase())+1
  }
  const test=new Date(Date.UTC(y,m-1,d));
  if(test.getUTCFullYear()!==y||test.getUTCMonth()!==m-1||test.getUTCDate()!==d)throw Error('无效日期 / Invalid date');
  return test.toISOString().slice(0,10)
 }
 function csv(text){
  const lines=[],head=text.trim().split(/\r?\n/)[0];
  const sep=[',',';','\t'].sort((a,b)=>head.split(b).length-head.split(a).length)[0];
  let quoted=false,cell='',row=[];text=text.trim()+'\n';
  for(let i=0;i<text.length;i++){
   const c=text[i];
   if(c==='"'){
    if(quoted&&text[i+1]==='"'){cell+='"';i++}
    else quoted=!quoted;
   }else if(!quoted&&(c===sep||c==='\n')){
    row.push(cell.trim());cell='';
    if(c==='\n'){if(row.some(Boolean))lines.push(row);row=[]}
   }else if(c!=='\r')cell+=c
  }
  if(quoted||!lines.length)throw Error('无效 CSV / Invalid CSV');
  return lines
 }
 function parse(p){
  const list=csv(new TextDecoder('utf-8',{fatal:true}).decode(bytes(p.csv))),keys=list.shift().map(norm);
  const groups=['date 日期 交易日期 posteddate','amount 金额 交易金额','currency 币种 货币','merchant 商户 商家 vendor payee payeename description 描述'];
  if(keys.some((k,i)=>k&&keys.indexOf(k)!==i)||groups.some(g=>!g.split(' ').some(x=>keys.includes(x))))throw Error('请检查表头 / Expected Date, Merchant, Amount, Currency');
  const rows=[],refs=new Map();let skipped=0;
  list.forEach((values,k)=>{
   try{
    if(values.length!==keys.length)throw Error('列数错误 / Column count');
    const get=s=>s.split(' ').map(x=>values[keys.indexOf(x)]).find(Boolean)||'';
    const [dt,v,c,name]=groups.map(get),amount=money(v),currency=c.toUpperCase();
    if(amount==='0.00'||/^[-−(]/.test(v)===!!p.positive){skipped++;return}
    if(!name||!/^[A-Z]{3}$/.test(currency))throw Error('检查商户和币种 / Check merchant and currency');
    const ref=get('transferwiseid transactionid id 交易号'),alt=get('originalamount 原币金额 exchangetoamount'),code=get('originalcurrency 原币币种 exchangeto').toUpperCase();
    if(alt&&code&&!/^[A-Z]{3}$/.test(code))throw Error('Invalid FX currency');
    const fx=alt&&code&&code!==currency&&money(alt)!=='0.00'?[code,money(alt)]:null;
    if(ref)refs.set(ref,(refs.get(ref)||0)+1);
    rows.push({id:rows.length,line:k+2,date:date(dt,p.us),merchant:name,brand:brand(name),currency,amount,ref,fx})
   }catch(err){throw Error('CSV #'+(k+2)+' · '+err.message)}
  });
  if(!rows.length||rows.length>2000)throw Error('需 1–2000 笔支出，检查正负号 / Expected 1–2,000 expenses. Check sign.');
  for(const r of rows)r.duplicate=refs.get(r.ref)>1;
  return {rows,skipped}
 }
 function latin(a){
  let str='';for(let i=0;i<a.length;i+=8192)str+=String.fromCharCode(...a.subarray(i,i+8192));return str
 }
 async function inflate(a){
  const reader=new Blob([a]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  let s='';
  while(true){const {done,value}=await reader.read();if(done)break;if(s.length+value.length>3000000){await reader.cancel();return ''}s+=latin(value)}
  return s
 }
 function literal(s){
  return s.slice(1,-1).replace(/\\([0-7]{1,3}|.)/g,(_,x)=>/^\d/.test(x)?String.fromCharCode(parseInt(x,8)):({n:'\n',r:'\r',t:'\t'}[x]||x))
 }
 async function readPdf(data){
  const raw=latin(data);if(!raw.startsWith('%PDF-'))throw Error('无效 PDF / Invalid PDF');
  if(raw.includes('/Encrypt'))return '';
  let out='',seen=0,budget=8000000;
  const scan=/(?:^|[\r\n> \t])stream\r?\n/g;
  for(let m;(m=scan.exec(raw))&&seen<32&&budget>0;){
   const start=scan.lastIndex,end=raw.indexOf('endstream',start);if(end<0)break;
   scan.lastIndex=end+9;
   const dict=raw.slice(Math.max(0,start-600),start).split('endobj').at(-1);
   if(/\/(?:Image|FontFile)/.test(dict))continue;
   seen++;let content=raw.slice(start,end);
   if(dict.includes('FlateDecode')){
    let decoded='';
    const stops=[end];
    if(data[end-1]===10||data[end-1]===13)stops.push(end-1);
    if(data[end-1]===10&&data[end-2]===13)stops.push(end-2);
    for(const stop of stops){
     try{decoded=await inflate(data.subarray(start,stop));break}catch{}
    }
    content=decoded
   }
   budget-=content.length;
   if(!content.includes('BT'))continue;
   for(const line of content.matchAll(/\bBT\b([\s\S]*?)\bET\b/g)){
    let run='';
    for(const op of line[1].matchAll(/\((?:\\[\s\S]|[^()\\])*\)|\b(?:Td|TD|Tm)\b|T\*/g)){
     if(op[0][0]==='(')run+=literal(op[0]);else run+='\n'
    }
    out+=run+'\n';if(out.length>150000)return out.slice(0,150000)
   }
  }
  return out.trim()
 }
 function describe(name,text,terms){
  const search=norm(text),dates=new Set(),amounts=new Set();
  for(const line of text.split(/\r?\n/)){
   for(const m of line.matchAll(/\b(?:\d{4}[-/]\d\d?[-/]\d\d?|\d\d?[./-]\d\d?[./-]\d{4}|[a-z]{3,9} \d\d?, \d{4}|\d\d? [a-z]{3,9} \d{4})\b/gi)){
    try{dates.add(date(m[0]))}catch{}
   }
   if(!/\b(?:total|amount paid|amount due|paid on)\b|实付|价税合计/i.test(line)||/\b(?:sub\s*total|total tax|total before|total excluding)\b/i.test(line))continue;
   for(const m of line.matchAll(/(?<![a-z])([A-Z]{3}|[€£])\s*[$¥]?\s*(\d(?:[\d.,]*\d)?)(?![\d.,])|(?<![\d.,])(\d(?:[\d.,]*\d)?)\s*([A-Z]{3}|[€£])(?![a-z])/gi)){
    const c=(m[1]||m[4]).toUpperCase(),code=({'€':'EUR','£':'GBP'})[c]||c;
    if(!'USD EUR GBP AUD CAD NZD HKD SGD CNY JPY CHF INR PLN SEK DKK NOK BRL TWD KRW MXN AED ZAR ILS THB CZK'.split(' ').includes(code))continue;
    try{const a=money(m[2]||m[3]);if(a!=='0.00')amounts.add(code+' '+a)}catch{}
   }
  }
  return {name,snippet:text.slice(0,2200),search,dates:[...dates],amounts:[...amounts].map(x=>x.split(' ')),
   missing:terms.filter(x=>!search.includes(norm(x))),receipt:/^\s*receipt\b/im.test(text)&&!/^\s*(tax )?invoice\b/im.test(text),credit:/^\s*(credit note|credit memo|refund\b)/im.test(text)}
 }
 async function add(st,files){
  if(files.length+st.docs.length>150||[...st.files,...files].reduce((a,f)=>a+f.data.length,0)>60*1024*1024*4/3+300)throw Error('限 150 份 / 60 MiB max');
  for(const f of files){
   if(!f.name.toLowerCase().endsWith('.pdf')||f.data.length>16*1024*1024)throw Error('PDF only · max 12 MiB');
   if(st.files.some(old=>old.data===f.data)){st.duplicates.push(f.name);continue}
   const d=describe(f.name,await readPdf(bytes(f.data)),st.terms);
   st.docs.push(d);st.files.push(f)
  }
 }
 function reconcile(st){
  const used=new Set(),freq=new Map();
  for(const v of Object.values(st.manual))if(Number.isInteger(v)){
   if(used.has(v)||!st.docs[v])throw Error('文件重复配对 / Duplicate assignment');used.add(v)
  }
  const rows=st.rows.map(r=>{
   const choices=[],manual=st.manual[r.id];
   for(let i=0;i<st.docs.length;i++){
    if((manual!==undefined&&i!==manual)||(used.has(i)&&i!==manual))continue;
    const d=st.docs[i],match=d.amounts.some(a=>a[0]===r.currency&&a[1]===r.amount);
    if(!match&&!(r.fx&&d.amounts.some(a=>a[0]===r.fx[0]&&a[1]===r.fx[1])))continue;
    const vendor=(Object.hasOwn(brands,r.brand)?brands[r.brand]:[norm(r.brand)]).some(a=>a.length>=3&&d.search.includes(a));
    const gap=d.dates.length?Math.min(...d.dates.map(dt=>Math.abs(Date.parse(dt)-Date.parse(r.date))/86400000)):null;
    if(gap>st.window||(!vendor&&gap===null))continue;
    const flags=Object.entries({vendor:!vendor,date:gap===null,dates:d.dates.length>1,totals:d.amounts.length>1,buyer:d.missing.length,receipt:d.receipt,credit:d.credit,dup:r.duplicate,fx:!match}).filter(x=>x[1]).map(x=>x[0]);
    choices.push({doc:i,gap,vendor,flags});freq.set(i,(freq.get(i)||0)+1)
   }
   choices.sort((a,b)=>b.vendor-a.vendor||(a.gap??Infinity)-(b.gap??Infinity));
   return {...r,choices,doc:null,flags:[],status:'missing'}
  });
  for(const r of rows){
   const v=st.manual[r.id],b=r.choices[0];
   if(Number.isInteger(v)){r.status='manual';r.doc=v;r.flags=b?b.flags:['override'];r.choices=[]}
   else if(v!==undefined)r.status=v;
   else if(b){r.doc=b.doc;r.flags=[...b.flags];if(r.choices.length>1)r.flags.push('multiple');if(freq.get(b.doc)>1)r.flags.push('shared');r.status=r.flags.length?'review':'matched'}
  }
  return {...st,rows}
 }
 function encode(rows){
  return utf8.encode('\ufeff'+rows.map(row=>row.map(cell=>{let s=String(cell??'');if(/^\s*[=+@-]|^[\n\r\t]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}).join(',')).join('\r\n')+'\r\n')
 }
 function ledger(kinds){
  return encode([['csv_row','id','date','merchant','currency','expense','original_currency','original_amount','status','document_or_suggestion','warnings','buyer_terms_not_found','note'],
   ...state.rows.filter(r=>!kinds||kinds.includes(r.status)).map(r=>[r.line,r.ref,r.date,r.merchant,r.currency,r.amount,...(r.fx||['','']),r.status,state.docs[r.doc]?.name,[...new Set([...r.flags,...(r.duplicate?['dup']:[])])].join('|'),state.docs[r.doc]?.missing.join('|'),state.notes[r.id]])])
 }
 // ZIP32 store mode. File names are generated locally, never taken from user paths.
 function zip(entries){
  const le=(n,count=4)=>Array.from({length:count},(_,i)=>n>>>(8*i)&255),u=n=>le(n,2);
  const table=Array.from({length:256},(_,n)=>{for(let j=0;j<8;j++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n});
  const files=[],catalog=[];let offset=0,central=0;
  for(const [name,buf] of entries){
   const fn=utf8.encode(name);let crc=-1;
   for(const b of buf)crc=(crc>>>8)^table[(crc^b)&255];
   const common=[...u(20),...u(2048),...u(0),...u(0),...u(33),...le(~crc),...le(buf.length),...le(buf.length),...u(fn.length),...u(0)];
   const head=new Uint8Array([...le(0x04034b50),...common,...fn]),entry=new Uint8Array([...le(0x02014b50),...u(20),...common,...le(0),...u(0),...le(0),...le(offset),...fn]);
   files.push(head,buf);catalog.push(entry);offset+=head.length+buf.length;central+=entry.length
  }
  return new Blob([...files,...catalog,new Uint8Array([...le(0x06054b50),...le(0),...u(entries.length),...u(entries.length),...le(central),...le(offset),...u(0)])],{type:'application/zip'})
 }
 function pack(confirmedOnly=false){
  const used=new Set(),entries=[['ledger.csv',ledger()],['missing.csv',ledger(['missing'])],['review.csv',ledger(['review'])]];
  if(confirmedOnly)entries.push(['unconfirmed.csv',ledger(['matched'])]);
  for(const r of state.rows)if(r.status==='manual'||(!confirmedOnly&&r.status==='matched')){
   used.add(r.doc);entries.push(['documents/'+String(r.line).padStart(4,'0')+'_'+r.date+'_'+r.brand.replace(/[^\p{L}\p{N}-]/gu,'_').slice(0,45)+'_'+r.currency+'_'+r.amount+'.pdf',bytes(state.files[r.doc].data)])
  }
  entries.push(['unused.csv',encode([['filename','reason'],...state.docs.flatMap((d,i)=>used.has(i)?[]:[[d.name,d.snippet?'unused':'unreadable']]),...state.duplicates.map(n=>[n,'duplicate_bytes'])])]);
  entries.push(['README.txt',utf8.encode((state.demo?'DEMO ONLY\n':'')+'BillSift | '+state.skipped+' non-expenses skipped. '+(confirmedOnly?'Manually confirmed originals only. See unconfirmed.csv for automatic matches.':'Matched and manually linked originals included.')+' Check ledger.csv and all unresolved items. No tax or authenticity validation.')]);
  return zip(entries)
 }
 return async function(path,p={}){
  if(path==='load'){
   const config=p.demo?sample:p;
   const terms=config.buyer.split(/[\n|]/).map(s=>s.trim()).filter(norm);
   if(terms.length>6||terms.some(s=>s.length>100))throw Error('最多 6 项，每项 100 字 / Up to 6 terms, 100 characters each');
   const st={...parse(config),terms,window:+config.window,manual:{},notes:{},demo:!!p.demo,docs:[],files:[],duplicates:[]};
   st.source={csv:config.csv,buyer:config.buyer,window:st.window,us:!!config.us,positive:!!config.positive};
   await add(st,config.docs);
   if(config.saved){
    if(st.docs.length!==config.docs.length||Object.keys(config.manual).some(k=>!st.rows[k]))throw Error('存档不完整 / Incomplete project');
    st.manual=config.manual;st.notes=config.notes;st.duplicates=config.duplicates
   }
   state=reconcile(st)
  }else if(path==='edit'){state=reconcile({...state,manual:p.manual,notes:p.notes})}
  else if(path==='add'){const st={...state,files:[...state.files],docs:[...state.docs],duplicates:[...state.duplicates]};await add(st,p.docs);state=reconcile(st)}
  else if(path==='reset')state=null;
  else if(path==='file')return new Blob([bytes(state.files[p.doc].data)],{type:'application/pdf'});
  else if(path==='export')return pack(p.confirmedOnly);
  else if(path==='save')return new Blob([JSON.stringify({...state.source,format:'BillSift/1',docs:state.files,manual:state.manual,notes:state.notes,duplicates:state.duplicates})],{type:'application/json'});
  else if(path==='missing')return new Blob([ledger(['missing','review'])],{type:'text/csv'});
  return state
 }
}
