(async function collectArchive({call,persist,load,download,hasMedia,channel_id,oldest,latest,include_zero=false,media=true,refresh=false}){
 if(!load)throw Error('load adapter required for resume');
 const scope={channel_id,oldest:String(oldest),latest:String(latest),include_zero};
 let state=await load('checkpoint.json');
 if(state&&(state.version!==2||JSON.stringify(state.scope)!==JSON.stringify(scope)))throw Error('Checkpoint scope/version mismatch: use another archive directory');
 state ||= {version:2,scope,messages:{},history:{next:'',done:false},threads:{},files:{}};
 if(refresh){state.history={next:'',done:false};for(const t of Object.values(state.threads)){t.next='';t.done=false;}}
 const errors=[];let writes=Promise.resolve();
 const save=()=>{const copy=JSON.parse(JSON.stringify(state));writes=writes.then(()=>persist('checkpoint.json',copy));return writes;};
 const unwrap=r=>{if(!r||r.isError)throw Error(JSON.stringify(r?.content||'connector error'));return r.structuredContent||JSON.parse(r.content.find(c=>c.type==='text').text);};
 const retry=async(kind,args)=>{let error;for(let i=0;i<3;i++)try{const raw=await call(kind,args);return {raw,data:unwrap(raw)};}catch(e){error=e;}throw error;};
 const cursor=d=>{const p=d.pagination_info||'';return (typeof p==='object'?p.next_cursor:/cursor:\s*`([^`]+)`/.exec(p)?.[1])||d.response_metadata?.next_cursor||'';};
 const rx=s=>Object.fromEntries([...(s||'').matchAll(/([^,]+) \((\d+)\)/g)].map(m=>[m[1].trim(),+m[2]]));
 const parse=(text,parent)=>{
  const blocks=parent?text.split(/--- Reply \d+ of \d+ ---/).slice(1):text.split(/(?==== Message from )/).slice(1);
  if(!parent&&text.includes('Message TS:')&&!blocks.length)throw Error('Unrecognized history format');
  if(parent&&!blocks.length&&!/THREAD PARENT MESSAGE|THREAD REPLIES \(0 total\)/.test(text))throw Error('Unrecognized thread format');
  return blocks.map(source_text=>{
   const t=/Message TS: ([\d.]+)/.exec(source_text);if(!t)throw Error('Missing message timestamp');
   const m=parent?/From: (.*?) \((U[A-Z0-9]+)\)/.exec(source_text):/^=== Message from (.*?) \((U[A-Z0-9]+)\) at (.*?) ===/.exec(source_text);
   const body=source_text.slice(source_text.indexOf(t[0])+t[0].length).trimStart();
   return {ts:t[1],...(parent?{thread_ts:parent}:{}),user:m?.[2],name:m?.[1],date:parent?/Time: (.*)/.exec(source_text)?.[1]:m?.[3],text:body.split(/\n(?:Thread:|Reactions:|Files:)/)[0].trim(),reactions:rx(/^Reactions: (.*)/m.exec(body)?.[1]),reply_count:+(/Thread: (\d+)/.exec(body)?.[1]||0),source_text};
  });
 };
 const files=d=>{for(const m of JSON.stringify(d).matchAll(/ID: (F[A-Z0-9]+),/g))state.files[m[1]] ||= {};const walk=x=>{if(!x||typeof x!=='object')return;if(Array.isArray(x)){x.forEach(walk);return;}if(Array.isArray(x.files))for(const f of x.files)if(f.id)state.files[f.id] ||= {};Object.values(x).forEach(walk);};walk(d);};
 const sum=m=>Array.isArray(m.reactions)?m.reactions.reduce((s,r)=>s+(r.count||0),0):Object.values(m.reactions||{}).reduce((s,n)=>s+n,0);
 const notice=m=>['channel_join','channel_leave'].includes(m.subtype)||/has (left|joined) the channel/.test(m.text||'');
 const put=(m,extra={})=>{if(!m.ts)throw Error('Message without timestamp');state.messages[m.ts]={...state.messages[m.ts],...m,...extra};};
 async function pages(kind,task,args,parent){
  const seen=new Set();let restarted=false;
  while(!task.done){
   const c=task.next;if(seen.has(c))throw Error('Repeated pagination cursor');seen.add(c);
   let result;try{result=await retry(kind,{...args,...(c?{cursor:c}:{})});}
   catch(e){if(c&&!restarted&&/invalid[_ -]?cursor|expired.*cursor|cursor.*expired/i.test(String(e))){task.next='';seen.clear();restarted=true;await save();continue;}throw e;}
   const d=result.data,next=cursor(d);
   if(!next&&(d.has_more===true||(typeof d.pagination_info==='string'&&/more messages/i.test(d.pagination_info)&&!/no more/i.test(d.pagination_info))))throw Error('Pagination unresolved');
   const ms=Array.isArray(d.messages)?d.messages:parse(d.messages||'',parent);
   for(const m of ms){
    if(parent){if(m.ts===parent)continue;put(m,{thread_ts:parent});if(!task.reply_ids.includes(m.ts))task.reply_ids.push(m.ts);files(m);}
    else if(Number(m.ts)>=Number(oldest)&&Number(m.ts)<Number(latest))put(m,{in_history:true});
   }
   task.next=next;task.done=!next;await save();
  }
 }
 await pages('history',state.history,{channel_id,oldest,latest,limit:100,response_format:'detailed'});
 const posts=Object.values(state.messages).filter(m=>m.in_history&&!notice(m)&&(!m.thread_ts||m.thread_ts===m.ts)&&(include_zero||sum(m)>0)).sort((a,b)=>Number(a.ts)-Number(b.ts));
 posts.forEach(files);const parents=posts.filter(m=>m.reply_count>0);
 for(let i=0;i<parents.length;i+=6)await Promise.all(parents.slice(i,i+6).map(async p=>{const task=state.threads[p.ts] ||= {next:'',done:false,reply_ids:[]};try{await pages('thread',task,{channel_id,message_ts:p.ts,limit:1000,response_format:'detailed'},p.ts);}catch(e){errors.push({thread:p.ts,error:String(e)});}}));
 const ids=Object.keys(state.files);
 if(media)for(let i=0;i<ids.length;i+=4)await Promise.all(ids.slice(i,i+4).map(async id=>{
  const task=state.files[id];try{
   if(hasMedia&&await hasMedia(id)){task.downloaded=true;await save();return;}
   task.downloaded=false;
   if(!task.metadata||download){const {raw}=await retry('file',{file_id:id});task.metadata=raw;}
   if(download){try{await download(id,task.metadata);}catch(e){const {raw}=await retry('file',{file_id:id});task.metadata=raw;await download(id,raw);}task.downloaded=true;}
   await save();
  }catch(e){errors.push({file:id,error:String(e)});}
 }));
 const post_ids=posts.filter(m=>!state.messages[m.ts].thread_ts||state.messages[m.ts].thread_ts===m.ts).map(m=>m.ts),keep=new Set(post_ids);
 const threads={};for(const id of post_ids)if(state.threads[id]){threads[id]={reply_ids:state.threads[id].reply_ids,complete:state.threads[id].done};threads[id].reply_ids.forEach(x=>keep.add(x));}
 const service_notice_ids=Object.values(state.messages).filter(m=>m.in_history&&notice(m)).map(m=>m.ts);service_notice_ids.forEach(x=>keep.add(x));
 const messages=[...keep].map(id=>state.messages[id]).sort((a,b)=>Number(a.ts)-Number(b.ts));
 const manifest={schema_version:2,...scope,collected_at:new Date().toISOString(),posts:post_ids.length,messages:messages.length,threads:parents.length,files:ids.length,errors,pagination_complete:state.history.done&&parents.every(p=>state.threads[p.ts]?.done),media_complete:media&&ids.every(id=>state.files[id].downloaded),notice:'One canonical record per channel + timestamp. Fields not exposed by connector cannot be recovered.'};
 await persist('archive.json',{manifest,messages,post_ids,threads,service_notice_ids,files:state.files});await persist('manifest.json',manifest);await save();
 return {posts:post_ids.length,messages:messages.length,threads:parents.length,files:ids.length,errors,media_download_required:media&&!manifest.media_complete};
})