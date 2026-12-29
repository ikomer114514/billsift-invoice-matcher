'use strict';
const $=s=>document.querySelector(s), main=$('#main'), modal=$('#modal');
const token=$('meta[name=local-session]').content, pdf=$('meta[name=pdf]').content==='1';
let en=typeof navigator!=='undefined'&&typeof window!=='undefined'&&!!window.navigator&&!/^zh/i.test(navigator.language), batch=null, active=0, filter='all', query='', page=0, timer, lock=false;
const t=(zh,eng)=>en?eng:zh;
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=(d)=>'<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+d+'"/></svg>';
const down=icon('M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5'),up=icon('M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5');
const names=()=>({matched:t('已匹配','Matched'),manual:t('已确认','Confirmed'),missing:t('缺票','Missing'),review:t('待复核','Review'),excluded:t('已排除','Excluded'),all:t('全部','All'),done:t('已配对','Paired')});
const flags=()=>({buyer:t('未找到指定抬头或税号','Buyer text not found'),receipt:t('可能是收据，请核实单据类型','Looks like a receipt'),credit:t('可能为退款或贷项单据','Possible credit note'),dup:t('流水 ID 重复','Duplicate transaction ID'),fx:t('按原币金额匹配，请复核','Matched on original currency'),vendor:t('未识别到商户名','Vendor not found'),date:t('未识别日期','No date found'),multiple:t('有多份候选票据','Multiple candidates'),shared:t('其他支出也可能使用此票','Shared candidate'),dates:t('票面有多个日期','Multiple dates'),totals:t('存在多个合计金额','Multiple totals'),override:t('人工指定，未通过自动匹配','Manually linked outside rules')});
const badge=s=>`<span class="badge ${s}"><i class="dot"></i>${names()[s]}</span>`;
const paired=r=>['matched','manual'].includes(r.status);
const btn=(id,label,cls='',extra='')=>`<button id="${id}" class="${cls}" ${extra}>${label}</button>`;
const on=(id,fn)=>{const e=document.getElementById(id);if(e)e.onclick=fn};
const external=(url,title)=>`<a class="btn small" href="${url}" target="_blank" rel="noreferrer noopener">${title} ↗</a>`;
const guides={
 'OpenAI':'https://help.openai.com/en/articles/12356340-finding-past-chatgpt-invoices',
 'GitHub':'https://github.com/account/billing/history',
 'Anthropic':'https://support.claude.com/en/articles/16607638-understanding-your-pro-max-or-ultra-plan-invoices'
};
const hue=['#e9e3fd','#e0ede9','#ffe9cf','#f4e4e9','#e0eafa'];
function avatar(r){return `<span class="avatar" style="background:${hue[r.brand.codePointAt(0)%5]}">${esc(Array.from(r.brand)[0]?.toUpperCase())}</span>`}
function tell(msg){
 if(modal.open){$('#modalMsg').hidden=false;$('#modalMsg').textContent=msg;return}
 const toast=$('#toast');toast.textContent=msg;toast.hidden=false;clearTimeout(timer);timer=setTimeout(()=>toast.hidden=true,5000)
}
async function api(path,data={},binary=false){
 const response=await fetch('/'+path,{method:'POST',headers:{'Content-Type':'application/json','X-BillSift':token},body:JSON.stringify({...data,version:batch?.version})});
 if(!response.ok)throw new Error((await response.json()).error||t('请刷新页面再试','Reload the page'));
 return binary?response.blob():response.json()
}
async function work(fn){
 if(lock)return;
 lock=true;$('#busy').hidden=false;$('#busy span').textContent=t('正在本机处理…','Processing locally…');
 const buttons=[...modal.querySelectorAll('button:not(:disabled)')];buttons.forEach(b=>b.disabled=true);
 try{await fn()}catch(e){tell(e.message)}finally{lock=false;$('#busy').hidden=true;buttons.forEach(b=>b.disabled=false)}
}
async function download(path,name,data={}){
 const blob=await api(path,data,true),url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
}
function dialog(title,html){
 modal.innerHTML=`<div class="between"><h2>${title}</h2>${btn('close','✕','plain')}</div>${html}<div class="hint" id="modalMsg" hidden></div>`;
 on('close',()=>modal.close());if(!modal.open)modal.showModal()
}
function resetView(){active=0;filter='all';query='';page=0;render()}
function demo(){return work(async()=>{batch=await api('load',{demo:true});resetView()})}
function render(){
 document.documentElement.lang=en?'en':'zh-CN';$('#lang').textContent=en?'中文':'EN';
 $('#local').textContent=t('仅本机处理','Local only');
 document.title='BillSift · '+t('票据核对','Receipt check');
 if(!batch){
  main.innerHTML=`<section class="welcome panel"><h1>${t('找出还缺的订阅发票','Find the missing invoices')}</h1><p>${t('用银行流水核对手里的 PDF，整理给会计的材料。无需授权银行或邮箱。','Check your statement against PDFs and pack the files for your accountant. No bank or inbox connection.')}</p><div class="group">${btn('import',up+t('导入账单','Import files'),'primary')}${btn('demo',t('查看示例','Try demo'))}</div></section>`;
  main.querySelector('.group').insertAdjacentHTML('beforeend',btn('project',t('打开存档','Open project')));
  on('project',projectDialog);on('import',()=>imports(false));on('demo',demo);return
 }
 const rows=batch.rows,n=rows.length,ok=rows.filter(paired).length,missing=rows.filter(r=>r.status==='missing').length,
 review=rows.filter(r=>r.status==='review').length,excluded=n-ok-review-missing,base=n-excluded;
 const dates=rows.map(r=>r.date).sort(),percent=base?Math.round(ok/base*100):0;
 const metric=(s,v,color)=>`<div class="metric"><div class="label"><span class="dot" style="color:${color}"></span>${names()[s]}</div><strong>${v}</strong></div>`;
 const unread=batch.docs.filter(d=>!d.snippet||!d.amounts.length).length;
 main.innerHTML=`
 <div class="title"><div><div class="row"><h1>${t('月末票据核对','Invoice check')}</h1>${batch.demo?`<span class="demo">${t('示例数据','Sample data')}</span>`:''}</div>
 <p class="subtitle">${dates[0]} — ${dates.at(-1)} &nbsp; · &nbsp; ${n} ${t('笔支出','expenses')} &nbsp; · &nbsp; ${batch.docs.length} ${t('份票据','PDFs')}</p></div>
 <div class="group">${btn('project',batch.demo?t('打开存档','Open project'):t('保存 / 恢复','Save / Resume'))}${btn('import',up+t('导入账单','Import files'))}${btn('export',down+t('导出交接包','Export ZIP'),'primary')}</div></div>
 ${!pdf?`<div class="hint">${t('未检测到 pdftotext。示例可用，导入的 PDF 只能手动配对。','No pdftotext found. Demo works. Imported PDFs require manual linking.')}</div>`:''}
 ${unread||batch.duplicates.length?`<div class="hint">${unread} ${t('份未识别合计，可能造成缺票误报','files without a recognized total. Missing results may be incomplete')} · ${batch.duplicates.length} ${t('份相同文件已去重','byte duplicates skipped')}　${btn('inspect',t('查看票据','Inspect PDFs'),'link')}</div>`:''}
 <section class="metrics panel"><div class="metric"><div class="between"><span class="label">${t('配对进度','Paired')}</span><strong>${base?percent+'%':'—'}</strong></div><div class="bar">${[[ok,'#248264'],[review,'#ecb34c'],[missing,'#dc715c']].filter(([x])=>x).map(([x,c])=>`<i style="flex:${x};background:${c}"></i>`).join('')}</div></div>
 ${metric('done',ok,'#248264')}${metric('review',review,'#ecb34c')}${metric('missing',missing,'#dc715c')}</section>
 <div class="workspace"><div><section class="panel left"><div class="between controls"><div class="tabs" id="tabs"></div>
 <div class="search">${icon('M20 20l-5-5a7 7 0 1 0-1 1')}<input type="search" id="query" aria-label="Search" placeholder="${t('搜索商户或金额','Vendor or amount')}" value="${esc(query)}"></div></div>
 <div id="table"></div></section><div class="between bottom"><span class="muted">${batch.skipped} ${t('笔非支出已跳过','non-expenses skipped')} · ±${batch.window} ${t('天','days')} · ${batch.terms.length} ${t('项抬头检查','buyer checks')}</span>
 ${btn('pending',down+t('待办清单 CSV','To-do CSV'),'plain small')}</div></div>
 <aside class="panel detail" id="detail"></aside></div>
 <div class="between bottom"><div class="group">${btn('files',t('所有票据','All PDFs')+' ('+batch.docs.length+')','small')}${batch.demo?'':btn('add','＋ '+t('补充 PDF','Add PDFs'),'small')}</div>
 ${btn('clear',t('清空本批数据','Clear batch'),'plain small')}</div>`;
 on('import',()=>imports(false));on('add',()=>imports(true));on('files',files);on('inspect',files);
 on('export',exportDialog);on('project',projectDialog);
 on('pending',()=>work(()=>download('missing',(batch.demo?'DEMO-':'')+'BillSift-todo.csv')));
 on('clear',()=>{if(confirm(t('清空当前批次和所有修改？','Clear this batch and all edits?')))work(async()=>{await api('reset');batch=null;render()})});
 $('#query').oninput=e=>{query=e.target.value;page=0;table()};table()
}
function table(){
 const accept=r=>filter==='all'||(filter==='done'?paired(r):r.status===filter);
 const rows=batch.rows.filter(r=>accept(r)&&[r.merchant,r.brand,r.amount,r.currency,r.date,r.ref].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const size=10,total=Math.max(1,Math.ceil(rows.length/size));page=Math.min(page,total-1);
 const visible=rows.slice(page*size,page*size+size);
 if(!visible.some(r=>r.id===active))active=visible[0]?.id;
 $('#tabs').innerHTML=['all','missing','review','done',...(batch.rows.some(r=>r.status==='excluded')?['excluded']:[])].map(k=>btn('tab-'+k,names()[k],k===filter?'active':'')).join('');
 document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{filter=b.id.slice(4);page=0;table()});
 $('#table').innerHTML=`<table><thead><tr><th>${t('商户','Merchant')}</th><th>${t('扣款日期','Date')}</th><th class="right">${t('金额','Expense')}</th><th class="right">${t('状态','Status')}</th></tr></thead><tbody>${visible.map(r=>`<tr tabindex="0" data-row="${r.id}" class="${active===r.id?'selected':''}"><td><div class="row">${avatar(r)}<span class="clip">${esc(r.brand)}</span></div></td><td>${r.date}</td><td class="right"><b>${r.amount}</b> <small>${r.currency}</small></td><td class="right">${badge(r.status)}</td></tr>`).join('')}</tbody></table>
 ${!rows.length?`<div class="empty">${t('没有符合条件的记录','No results')}</div>`:''}
 <div class="between foot"><small>${rows.length} ${t('条记录','records')}</small><div class="row">${btn('prev','‹','small',page?'':'disabled')}<small>${page+1} / ${total}</small>${btn('next','›','small',page+1<total?'':'disabled')}</div></div>`;
 on('prev',()=>{page--;table()});on('next',()=>{page++;table()});
 document.querySelectorAll('[data-row]').forEach(el=>{el.onclick=()=>{active=Number(el.dataset.row);table();if(innerWidth<=850)$('#detail').scrollIntoView({behavior:'smooth'})};el.onkeydown=e=>{if(e.key==='Enter')el.click()}});
 detail()
}
function detail(){
 const r=batch.rows[active],el=$('#detail');
 if(!r){el.innerHTML='<div class="empty">'+t('请选择一笔支出','Select an expense')+'</div>';return}
 const occupied=new Set(batch.rows.filter(x=>paired(x)&&x.id!==r.id).map(x=>x.doc));
 const picks=new Set(r.choices.map(c=>c.doc));
 const order=[...new Set([...picks,...batch.docs.map((_,i)=>i)])];
 const options=order.map(i=>`<option value="${i}" ${r.doc===i?'selected':''} ${occupied.has(i)?'disabled':''}>${occupied.has(i)?t('已配对 · ','Taken · '):picks.has(i)?t('候选 · ','Suggested · '):''}${esc(batch.docs[i].name)}</option>`).join('');
 const warnings=[...new Set([...r.flags,...(r.duplicate?['dup']:[])])];
 el.innerHTML=`<div class="between"><h2>${t('核对详情','Expense details')}</h2>${badge(r.status)}</div>
 <div class="row summary">${avatar(r)}<div><h3>${esc(r.brand)}</h3><b>${r.amount} ${r.currency}</b></div></div>
 <div class="muted">${r.date} · ${esc(r.merchant)} ${r.fx?' · '+r.fx.join(' '):''}<br>${t('流水行','CSV row')} ${r.line}　${esc(r.ref)}</div>
 ${warnings.length?`<div class="hint">${warnings.map(f=>'<p>• '+flags()[f]+'</p>').join('')}</div>`:''}
 ${r.status==='missing'?`<div class="box"><h3>${t('到账单后台补票','Find the invoice')}</h3><p class="subtitle">${t('未找到可用配对。请先检查未识别的 PDF，再按日期和金额查找。','No usable match. Check unreadable PDFs, then search by date and amount.')}</p>
 ${Object.hasOwn(guides,r.brand)?external(guides[r.brand],r.brand+t(' 账单指引',' billing guide')):''}
 <div class="actions">${btn('draft',t('生成英文索票邮件','Draft email'),'small')}</div></div>`:''}
 <div class="section"><div class="between"><h3>${t('关联票据','Link a PDF')}</h3><small>${picks.size} ${t('份候选','suggested')}</small></div>
 <select id="doc" style="margin-top:10px" aria-label="PDF"><option value="">${t('选择一份 PDF…','Select a PDF…')}</option>${options}</select>
 <div id="proof"></div>
 <label for="note">${t('给会计的备注','Note for accountant')}</label>
 <input id="note" maxlength="300" placeholder="${t('可选，点击下方操作保存','Optional · save with an action')}" value="${esc(batch.notes[active]||'')}">
 <div class="actions">${btn('confirm',t('确认配对','Confirm link'),'primary full')}${btn('miss',t('标记缺票','Mark missing'))}${btn('exclude',t('排除此笔','Exclude'))}</div>
 <div class="between bottom">${btn('noteSave',t('仅保存备注','Save note'),'link')}${Object.hasOwn(batch.manual,active)?btn('undo',t('恢复自动判断','Reset decision'),'link'):''}</div></div>`;
 function proof(){
  const val=$('#doc').value;$('#confirm').disabled=!val;
  if(!val){$('#proof').innerHTML='';return}
  const idx=Number(val),d=batch.docs[idx],hit=r.choices.find(c=>c.doc===idx);
  $('#proof').innerHTML=`<div class="box"><b>${esc(d.name)}</b><p>${d.amounts.map(a=>a.join(' ')).join(' / ')||t('未识别合计','Unknown total')} · ${d.dates.join(' / ')||t('未识别日期','Unknown date')}</p>
  <p>${hit?(hit.vendor?t('商户吻合','Vendor found'):t('商户未确认','Check vendor'))+(hit.gap===null?'':' · '+t('相差 ','Gap ')+hit.gap+t(' 天',' days')):t('请人工核实原件','Verify the original manually')}</p>
  ${batch.terms.map(term=>`<p class="${d.missing.includes(term)?'error':'ok'}">${d.missing.includes(term)?t('未找到','Not found'):t('已找到','Found')} · ${esc(term)}</p>`).join('')}
  ${d.snippet?`<details><summary>${t('查看提取文本','Extracted text')}</summary><pre>${esc(d.snippet)}</pre></details>`:''}
  ${btn('original',down+t('下载原件','Original PDF'),'small')}</div>`;
  on('original',()=>work(()=>download('file',d.name,{doc:idx})))
 }
 $('#doc').onchange=proof;proof();
 on('draft',()=>draft(r));on('miss',()=>edit('missing'));on('exclude',()=>edit('excluded'));on('undo',()=>edit(null));on('noteSave',()=>edit(undefined));
 on('confirm',()=>{const idx=Number($('#doc').value);if((idx!==r.doc||r.flags.length)&&!confirm(t('已核实原件并确认配对？此 PDF 将进入交接包。','Verified the original? This PDF will be included in your export.')))return;edit(idx)})
}
function edit(value){
 const manual={...batch.manual},notes={...batch.notes,[active]:$('#note').value};
 if(value===null)delete manual[active];else if(value!==undefined)manual[active]=value;
 work(async()=>{batch=await api('edit',{manual,notes});render();tell(t('本批修改已生效','Batch updated'))})
}
function draft(r){
 const s='Subject: Invoice request – '+r.date+' / '+r.currency+' '+r.amount+'\n\nHello '+r.brand+' billing team,\n\nCould you send the invoice for the '+(r.fx?r.fx.join(' '):r.currency+' '+r.amount)+' charge posted on '+r.date+'? Our account email is [email]. Please include our billing details: '+(batch.terms.join(' / ')||'[company and billing ID]')+'.\n\nThank you,\n[name]';
 dialog(t('索票邮件草稿','Invoice request'),`<p class="muted">${t('请检查并替换方括号内容。本工具不会发送邮件。','Check the placeholders. Nothing will be sent.')}</p><textarea id="draftText" rows="10">${esc(s)}</textarea><div class="actions">${btn('copy',t('复制草稿','Copy draft'),'primary')}</div>`);
 on('copy',async()=>{try{await navigator.clipboard.writeText($('#draftText').value);modal.close();tell(t('已复制','Copied'))}catch{$('#draftText').select()}})
}
function files(){
 const used=new Set(batch.rows.filter(paired).map(r=>r.doc));
 dialog(t('票据清单','PDF inventory'),`<p class="muted">${batch.docs.length-used.size} ${t('份尚未配对','unpaired')} · ${batch.duplicates.length} ${t('份已去重','duplicates skipped')}</p>`+
 batch.docs.map((d,i)=>`<div class="listitem"><div class="between"><b>${esc(d.name)}</b>${btn('f'+i,down,'small','aria-label="PDF"')}</div><small>${used.has(i)?t('已配对','Paired'):t('未配对','Unpaired')} · ${d.amounts.map(x=>x.join(' ')).join(' / ')||t('未识别合计','Unknown total')} · ${d.dates.join(', ')}</small></div>`).join('')+
 batch.duplicates.map(n=>'<p>'+esc(n)+' · '+t('重复文件','Duplicate bytes')+'</p>').join(''));
 batch.docs.forEach((d,i)=>on('f'+i,()=>work(()=>download('file',d.name,{doc:i}))))
}
function base64(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(Error('File read failed'));reader.readAsDataURL(file)})}
function imports(add){
 const drop=(id,name,type,multi)=>`<label class="drop">${name}<input id="${id}" type="file" accept="${type}" ${multi?'multiple':''}></label>`;
 dialog(add?t('补充票据','Add PDFs'):t('新建核对批次','New batch'),`
 <p class="muted">${add?t('保留人工决定。已标记缺票的支出需恢复自动判断。','Manual decisions stay. Reset marked missing rows to retry.'):t('导入成功后将替换当前批次，请先导出需要保留的数据。','A successful import replaces this batch. Export current work first.')}</p>
 ${add?'':drop('csv',t('银行账单 · UTF-8 CSV','Bank statement · UTF-8 CSV'),'.csv',false)+`<div class="between"><small>Date, Merchant, Amount, Currency</small><a class="link" href="/template.csv" download="statement.csv">${t('下载模板','Get template')}</a></div>`}
 ${drop('pdfs',t('发票或收据 · 多选 PDF','Invoices and receipts · select PDFs'),'.pdf',true)}
 <small>${t('支持拖入对应框。仅导入可信来源，最多 150 份 / 60 MiB。','Drop trusted files into their fields. Up to 150 PDFs / 60 MiB.')}</small>
 ${add?'':`<label for="buyer">${t('票面必含文字 · 可选，每行一项','Required PDF text · optional, one per line')}</label>
 <textarea id="buyer" rows="2" placeholder="Moss Studio&#10;DEMO-7788"></textarea>
 <div class="fields"><div><label for="sign">${t('支出符号','Expenses')}</label><select id="sign"><option value="-">${t('负数（Wise）','Negative (Wise)')}</option><option value="+">${t('正数','Positive')}</option></select></div>
 <div><label for="format">${t('流水日期','Statement dates')}</label><select id="format"><option value="d">DD/MM/YYYY · ISO</option><option value="m">MM/DD/YYYY · ISO</option></select></div></div>
 <label for="win">${t('日期允许相差天数','Date window in days')}</label><input id="win" type="number" value="2" min="0" max="31">`}
 <div class="actions">${btn('load',t('开始核对','Check expenses'),'primary')}</div>`);
 modal.querySelectorAll('.drop').forEach(label=>{
  label.ondragover=e=>{e.preventDefault();label.classList.add('over')};label.ondragleave=()=>label.classList.remove('over');
  label.ondrop=e=>{e.preventDefault();label.classList.remove('over');const input=label.querySelector('input');if(!input.multiple&&e.dataTransfer.files.length!==1)return tell(t('请选择一个 CSV','One CSV only'));input.files=e.dataTransfer.files}
 });
 on('load',()=>work(async()=>{
  const list=Array.from($('#pdfs').files),csv=$('#csv')?.files[0];
  if(!add&&!csv)return tell(t('请选择一份 CSV 流水','Choose a statement CSV'));
  if(add&&!list.length)return tell(t('请选择 PDF','Choose PDFs'));
  if(list.length>150||list.reduce((n,f)=>n+f.size,0)>60*1024*1024||csv?.size>2*1024*1024)return tell(t('超出限制：150 份 PDF 共 60 MiB，CSV 2 MiB','Limit: 150 PDFs, 60 MiB total, 2 MiB CSV'));
  if(!add&&!$('#win').checkValidity())return tell(t('日期范围为 0 到 31 天','Use 0–31 days'));
  $('#load').textContent=t('正在本机核对…','Checking locally…');
  try{
   const docs=await Promise.all(list.map(async f=>({name:f.name,data:await base64(f)})));
   batch=await api(add?'add':'load',add?{docs}:{docs,csv:await base64(csv),positive:$('#sign').value==='+',us:$('#format').value==='m',buyer:$('#buyer').value,window:$('#win').value||0});
   modal.close();resetView()
  }finally{$('#load').textContent=t('开始核对','Check expenses')}
 }))
}
on('lang',()=>{en=!en;render()});
on('help',()=>dialog(t('使用说明','How it works'),`
<p>${t('导入一份带符号的银行 CSV 和一批文本 PDF。按金额、币种、日期与商户匹配，原币金额、候选冲突和指定文字缺失会进入复核。','Import a signed bank CSV and text PDFs. We check currency, amount, date and merchant. FX, collisions and missing buyer text need review.')}</p>
<p>${t('只读取每份 PDF 的前 5 页，不做 OCR。未找到匹配不等于没有发票。文字检查仅查找字串，不验证税务合规或真伪。','First five pages only. No OCR. Unmatched does not prove absence. Text checks do not validate tax compliance or authenticity.')}</p>
<p>${t('在详情中手动选择 PDF 或排除不需要发票的支出。交接包只含已匹配和人工确认的原件，另附全表和待办。发送前请核对。','Manually pair PDFs or exclude expenses. ZIP includes only paired originals plus CSV reports. Check before sharing.')}</p>
<p>${t('仅单标签使用。刷新或退出前请导出。清空批次或停止服务可释放本地会话。','Use one tab. Export before refreshing or exiting. Clear the batch or stop the server to release the session.')}</p>`));
modal.oncancel=e=>{if(lock)e.preventDefault()};
window.addEventListener('beforeunload',e=>{if(batch&&!batch.demo){e.preventDefault();e.returnValue=''}});
render();demo();
