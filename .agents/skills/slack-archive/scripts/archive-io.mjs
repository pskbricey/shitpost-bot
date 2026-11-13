import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
export async function createArchiveIO(directory,{fetchImpl=globalThis.fetch}={}){
 const root=path.resolve(directory);await fs.mkdir(root,{recursive:true});
 const resolve=name=>{const p=path.resolve(root,name);if(!p.startsWith(root+path.sep))throw Error('Path outside archive');return p;};
 const load=async name=>{try{return JSON.parse(await fs.readFile(resolve(name),'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}};
 const persist=async(name,value)=>{const p=resolve(name);await fs.mkdir(path.dirname(p),{recursive:true});const tmp=p+'.'+crypto.randomUUID()+'.part',f=await fs.open(tmp,'wx');try{await f.writeFile(JSON.stringify(value));await f.sync();}finally{await f.close();}await fs.rename(tmp,p);};
 const key=id=>{if(!/^F[A-Z0-9]+$/.test(id))throw Error('Invalid Slack file ID');return id;};
 const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
 const hasMedia=async id=>{const r=await load('media/'+key(id)+'.json');if(!r)return false;try{const bytes=await fs.readFile(resolve(r.path));return bytes.length===r.bytes&&hash(bytes)===r.sha256;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
 const download=async(id,raw)=>{
  key(id);if(await hasMedia(id))return;
  const s=raw.structuredContent||{},ref=s.file_uri||{},a=s.__attachments__?.[0],url=ref.download_url||a?.download_url;
  if(!url)throw Error('No original download URL');
  const response=await fetchImpl(url);if(!response.ok)throw Error('Download HTTP '+response.status);
  if(/text\/html/i.test(response.headers.get('content-type')||''))throw Error('HTML instead of original media');
  const bytes=Buffer.from(await response.arrayBuffer()),mime=s.mime_type||ref.mime_type||a?.mime_type||response.headers.get('content-type')||'';
  const ext=({'image/jpeg':'.jpg','image/png':'.png','image/gif':'.gif','video/mp4':'.mp4','video/quicktime':'.mov'})[mime]||'.bin';
  const relative='media/'+id+ext,p=resolve(relative);await fs.mkdir(path.dirname(p),{recursive:true});const tmp=p+'.part',f=await fs.open(tmp,'w');try{await f.writeFile(bytes);await f.sync();}finally{await f.close();}await fs.rename(tmp,p);
  await persist('media/'+id+'.json',{id,path:relative,mime_type:mime,original_name:s.file_name||ref.file_name||a?.name,bytes:bytes.length,sha256:hash(bytes)});
 };
 return {load,persist,hasMedia,download};
}
