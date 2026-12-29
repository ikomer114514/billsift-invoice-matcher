function exportDialog(){
 const rows=batch.rows,count=k=>rows.filter(x=>x.status===k).length;
 const manual=count('manual'),auto=count('matched'),open=count('review')+count('missing');
 const check=rows.filter(r=>r.status==='manual'&&r.flags.length).length;
 const tally=(a,b)=>'<div class="between listitem"><span>'+a+'</span><b>'+b+'</b></div>';
 dialog(t('确认交接内容','Review before export'),
  '<div class="box">'+tally(t('人工确认','Manually confirmed'),manual)+tally(t('自动匹配','Automatic matches'),auto)+tally(t('待复核及缺票','Unresolved or missing'),open)+'</div>'+
  (check?'<div class="hint">'+check+' '+t('笔人工配对存在提示，请核实原件。','manual links carry warnings. Verify originals.')+'</div>':'')+
  '<label class="row" style="cursor:pointer"><input style="width:auto" id="strict" type="checkbox">'+t('只附人工确认的 PDF','Only include manually confirmed PDFs')+'</label>'+
  '<p class="muted">'+t('待复核和缺票项不附原件。完整流水清单包括已排除项、备注和原始文件名。ZIP 未加密，分享前请核对。','Unresolved items have no attachments. The ledger includes excluded expenses, notes and file names. Inspect the unencrypted ZIP before sharing.')+'</p>'+
  '<div id="summary" class="box"></div><div class="actions">'+btn('packNow',down+t('下载 ZIP','Download ZIP'),'primary')+btn('backReview',t('返回复核','Back'))+'</div>');
 function summary(){
  const n=manual+($('#strict').checked?0:auto);
  $('#summary').textContent=n+' '+t('份 PDF','PDFs')+' · '+($('#strict').checked?5:4)+' CSV · README'+(n?'':' · '+t('没有随附票据','No originals'))
 }
 summary();$('#strict').onchange=summary;on('backReview',()=>modal.close());
 on('packNow',()=>work(async()=>{
  const flag=$('#strict').checked;
  await download('export',(batch.demo?'DEMO-':'')+'BillSift-'+rows.map(r=>r.date).sort()[0]+(flag?'-confirmed':'')+'.zip',{confirmedOnly:flag});
  modal.close()
 }))
}
function validateProject(p){
 const fail=()=>{throw Error(t('无效的 BillSift 存档，请使用原始文件。','Invalid BillSift project. Use the original file.'))};
 if(!p||p.format!=='BillSift/1'||typeof p.csv!=='string'||p.csv.length>2900000||
   !Array.isArray(p.docs)||p.docs.length>150||typeof p.buyer!=='string'||p.buyer.length>1500||
   !Number.isInteger(p.window)||p.window<0||p.window>31||
   !Array.isArray(p.duplicates)||p.duplicates.some(x=>typeof x!=='string')||
   p.docs.some(f=>!f||typeof f.name!=='string'||typeof f.data!=='string'||f.name.length>255||!f.data.startsWith('JVBERi0')||!f.name.toLowerCase().endsWith('.pdf')))fail();
 for(const obj of [p.manual,p.notes]){
  if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.keys(obj).some(k=>!/^(0|[1-9]\d{0,3})$/.test(k)||Number(k)>=2000))fail()
 }
 if(Object.values(p.notes).some(s=>typeof s!=='string'||s.length>300)||
  Object.values(p.manual).some(x=>!['missing','excluded'].includes(x)&&!(Number.isInteger(x)&&x>=0&&x<p.docs.length)))fail();
 return {saved:true,docs:p.docs.map(f=>({name:f.name,data:f.data})),csv:p.csv,buyer:p.buyer,positive:!!p.positive,us:!!p.us,window:p.window,manual:p.manual,notes:p.notes,duplicates:p.duplicates}
}
function projectDialog(){
 const real=batch&&!batch.demo;
 dialog(t('本地存档','Local project'),(real?
 '<p>'+t('把流水、PDF 原件、已保存的备注和配对决定保存在一个 .billsift 文件中。','Save your CSV, PDFs, saved notes and decisions in a .billsift file.')+'</p>'+
 '<div class="hint">'+t('文件未加密，仅供自己续作，不要发给会计或上传公开网盘。','Unencrypted. Keep this file private. Do not share it with your accountant.')+'</div><div class="actions">'+btn('saveProject',down+t('保存进度','Save progress'),'primary')+'</div>':'')+
 '<label for="resume">'+t('打开之前保存的 .billsift','Open a .billsift project')+'</label><input type="file" accept=".billsift" id="resume">'+
 '<p class="muted">'+t('仅打开自己保存的文件。继续后替换当前批次，重新解析 PDF 并保留人工决定。请使用原来的版本打开。','Use only your own files. Restoring replaces this batch and reruns extraction, keeping your decisions. Use the same edition.')+'</p>'+
 '<div class="actions">'+btn('resumeNow',t('恢复进度','Resume'))+'</div>');
 on('saveProject',()=>work(async()=>{
  await download('save','BillSift-'+batch.rows[0].date+'.billsift');modal.close()
 }));
 on('resumeNow',()=>work(async()=>{
  const f=$('#resume').files[0];
  if(!f||f.size>86*1024*1024)throw Error(t('请选择不超过 86 MiB 的存档','Select a project up to 86 MiB'));
  const data=validateProject(JSON.parse(await f.text()));
  if(real&&!confirm(t('确定替换当前批次？','Replace this batch?')))return;
  batch=await api('load',data);modal.close();resetView();tell(t('已恢复本地存档','Project restored'))
 }))
}
