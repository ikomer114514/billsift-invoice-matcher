/* Node 20+. Exercise the actual embedded engine, without browser or network. */
const fs=require('node:fs'),assert=require('node:assert/strict'),zlib=require('node:zlib');
const js=fs.readFileSync(__dirname+'/BillSift.html','utf8').split('<script>')[1].split('</script>')[0];
new Function(js);
const api=new Function(js.slice(js.indexOf('function portable('),js.indexOf('async function download('))+'return api;')();
const b64=x=>Buffer.from(x).toString('base64');
async function check(){
 const sample=await api('load',{demo:true});
 assert.deepEqual(sample.rows.map(r=>r.status),['missing','review','matched','review','matched','missing','review','matched','matched','matched']);
 assert.deepEqual(sample.rows[1].flags,['buyer','receipt']);
 assert.deepEqual(sample.rows[3].flags,['fx']);
 // Unit-test the markup builders with plain value objects, no browser required.
 const parts=new Map();
 const get=k=>{if(!parts.has(k))parts.set(k,{content:'1',value:'',innerHTML:''});return parts.get(k)};
 const stub={querySelector:get,querySelectorAll:()=>[],getElementById:id=>get('#'+id),documentElement:{}};
 const mount=new Function('document','window','sample',js.slice(0,js.lastIndexOf('render();demo();'))+
  'batch=sample;render();return (id,isEnglish)=>{active=id;en=isEnglish;render()}');
 const select=mount(stub,{addEventListener:()=>{}},sample);
 assert.match(get('#main').innerHTML,/50%/);
 assert.match(get('#table').innerHTML,/Cloudflare/);
 assert.match(get('#detail').innerHTML,/OpenAI/);
 select(1,true);
 assert.match(get('#detail').innerHTML,/Buyer text not found/);
 select(6,false);
 assert.match(get('#detail').innerHTML,/多份候选/);
 const buffer=Buffer.from(await (await api('export')).arrayBuffer());
 assert.equal(buffer.readUInt32LE(0),0x04034b50);
 assert.equal(buffer.readUInt16LE(buffer.length-12),10);
 if(process.argv[2])fs.writeFileSync(process.argv[2],buffer,{flag:'wx'});
 const next=await api('edit',{manual:{0:'excluded',1:sample.rows[1].doc},notes:{1:'confirmed'}});
 assert.equal(next.rows[1].status,'manual');
 assert.equal(next.rows[0].status,'excluded');
 await assert.rejects(api('edit',{manual:{1:0,3:0},notes:{}}));
 const csv=b64('Date;Merchant;Amount;Currency\n20-11-2026;Acme;-12,40;EUR\n20-11-2026;Refund;12;EUR');
 const opts={csv,buyer:'Moss Ltd',window:2,docs:[]};
 assert.equal((await api('load',opts)).rows[0].status,'missing');
 const doc={name:'acme.pdf',data:b64(Buffer.concat([Buffer.from('%PDF-1.4\n<< /Filter /FlateDecode >>\nstream\n'),zlib.deflateSync('BT (Acme) Tj 0 1 Td (2026-11-20) Tj 0 1 Td (Moss Ltd) Tj 0 1 Td (Total: EUR 12.40) Tj ET'),Buffer.from('\nendstream\n%%EOF')]))};
 const imported=await api('add',{docs:[doc,doc]});
 assert.equal(imported.rows[0].status,'matched');
 assert.equal(imported.duplicates.length,1);
 assert.equal(imported.skipped,1);
 const validate=new Function('t',js.slice(js.indexOf('function validateProject('),js.indexOf('function projectDialog('))+'return validateProject;')((zh,en)=>en);
 await api('edit',{manual:{0:0},notes:{0:'saved'}});
 const project=JSON.parse(await (await api('save')).text());
 await api('reset');
 const restored=await api('load',validate(project));
 assert.equal(restored.docs.length,1);
 assert.equal(restored.notes[0],'saved');
 assert.equal(restored.rows[0].status,'manual');
 assert.equal(restored.duplicates.length,1);
 assert.throws(()=>validate({...project,manual:{0:'<div>'}}));
 assert.throws(()=>validate({...project,window:-1}));
 const strict=Buffer.from(await (await api('export',{confirmedOnly:true})).arrayBuffer());
 assert.ok(strict.includes('unconfirmed.csv'));
 await assert.rejects(api('load',{...opts,csv:b64('invalid')}));
 assert.equal((await api('load',{...opts,buyer:'NO-ID',docs:[doc]})).rows[0].status,'review');
 console.log('Portable: sample, ZIP, decisions, collisions, CSV, deflate, deduplication, buyer checks passed.');
}
check().catch(e=>{console.error(e);process.exitCode=1});
