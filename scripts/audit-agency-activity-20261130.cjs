'use strict';
// Read-only audit. Results are encrypted before entering public Actions logs.
const crypto=require('node:crypto');
const {PrismaClient}=require('@st-michael/database');
const DAY='2026-11-30';
const p=new PrismaClient();
const report={day:DAY,startedAt:new Date().toISOString(),bases:{},errors:[]};
console.log('READ_ONLY_AUDIT_STARTED');
const keepalive=setInterval(()=>console.log('READ_ONLY_AUDIT_RUNNING'),30000);
const toDay=v=>v?String(v).slice(0,10):null;
const bucket=rows=>rows.reduce((a,v)=>(a[toDay(v)||'none']=(a[toDay(v)||'none']||0)+1,a),{});
const fields=(v,ks)=>Object.fromEntries(ks.filter(k=>v?.[k]!==undefined).map(k=>[k,v[k]]));
async function main(){
 const admin=await p.broker.findFirst({where:{role:'ADMIN',status:'ACTIVE',passwordHash:{not:null},mergedIntoId:null},select:{id:true,authVersion:true},orderBy:{createdAt:'asc'}});
 if(!admin)throw Error('No active administrator');
 const h=Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url');
 const b=Buffer.from(JSON.stringify({sub:admin.id,type:'access',authVersion:admin.authVersion,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+900})).toString('base64url');
 const token=`${h}.${b}.`+crypto.createHmac('sha256',process.env.JWT_SECRET).update(`${h}.${b}`).digest('base64url');
 const api=process.env.API_BASE||`http://localhost:${process.env.API_PORT||4000}/api`;
 async function req(path,body){const r=await fetch(api+path,{method:body?'POST':'GET',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(90000)});if(!r.ok)throw Error(`HTTP ${r.status} ${path.split('?')[0]}`);return r.json();}
 report.health=await req('/health');
 for(const base of ['ours','anna']){
  try{
   const list=[];let total=null;
   for(let page=1;page<=20;page++){
    const d=await req(`/loyalty-base/${base}/agencies/search`,{page,pageSize:100,archived:'exclude',sortBy:'name',sortOrder:'asc',search:'',filter:{includeLowSignal:true},columns:{}});
    total=d.total;list.push(...d.items);console.log('AUDIT_PAGE '+base+' '+page+' '+list.length);if(!d.items.length||list.length>=total)break;
   }
   const today=list.filter(v=>toDay(v.lastActivityAt)===DAY);
   report.bases[base]={total,scanned:list.length,lastActivityDistribution:bucket(list.map(v=>v.lastActivityAt)),updatedDistribution:bucket(list.map(v=>v.updatedAt)),today:today.map(v=>fields(v,['id','name','displayName','lastActivityAt','lastContactAt','lastCallAt','lastContactKind','updatedAt','metrics','metricSource','sourceFreshness'])),details:[]};
   const samples=today.length?today.slice(0,6):list.slice(0,3);
   for(const row of samples){
    const d=await req(`/loyalty-base/${base}/agencies/${encodeURIComponent(row.id)}`);
    const item=d.item||d.record||d;
    const out=fields(item,['id','name','displayName','lastActivityAt','lastContactAt','lastCallAt','updatedAt','metrics','sourceReported','sourceFreshness','metricSource']);
    out.responseKeys=Object.keys(d);out.itemKeys=Object.keys(item);
    for(const k of ['activities','calls','callHistory','events','engagementEvents']){
     const arr=Array.isArray(item[k])?item[k]:item[k]?.items;
     if(arr)out[k]=arr.slice(0,15).map(v=>fields(v,['id','type','date','occurredAt','createdAt','updatedAt','source','sourceId','status','evidence','exactness','attribution','duration','result']));
    }
    report.bases[base].details.push(out);
   }
  }catch(e){report.errors.push({base,message:e.message});}
 }
 const queries={
  brokerUpdates:`select updated_at::date as day,count(*)::int from brokers where updated_at >= '2026-11-26' group by 1 order by 1`,
  agencyUpdates:`select updated_at::date as day,count(*)::int from agencies where updated_at >= '2026-11-26' group by 1 order by 1`,
  clientCreates:`select created_at::date as day,count(*)::int from clients where created_at >= '2026-11-26' group by 1 order by 1`,
  meetingDates:`select date::date as day,status,type,count(*)::int,min(created_at),max(created_at) from meetings where date >= '2026-11-26' and date < '2026-12-02' group by 1,2,3 order by 1`,
  callDates:`select created_at::date as day,count(*)::int from call_logs where created_at >= '2026-11-26' group by 1 order by 1`,
  engagementDates:`select occurred_at::date as day,type,count(*)::int,min(created_at),max(created_at) from loyalty_engagement_events where occurred_at >= '2026-11-26' group by 1,2 order by 1`
 };
 report.database={};
 for(const [name,sql] of Object.entries(queries)){
  try {report.database[name]=await p.$transaction(async tx=>{await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');await tx.$executeRawUnsafe("SET LOCAL statement_timeout='20000ms'");return tx.$queryRawUnsafe(sql);});}
  catch(e){report.errors.push({query:name,message:e.code||e.name});}
 }
}
main().catch(e=>report.errors.push({fatal:e.message})).finally(async()=>{
 report.finishedAt=new Date().toISOString();
 const key=crypto.randomBytes(32),iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 const data=Buffer.concat([cipher.update(JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v)),cipher.final()]);
 const encryptedKey=crypto.publicEncrypt({key:Buffer.from(process.env.AUDIT_PUBLIC_KEY_B64,'base64'),oaepHash:'sha256'},key);
 const envelope=Buffer.from(JSON.stringify({key:encryptedKey.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')})).toString('base64');
 for(let offset=0;offset<envelope.length;offset+=6000)console.log('AUDIT_CHUNK='+envelope.slice(offset,offset+6000));
 console.log('READ_ONLY_AUDIT_FINISHED');
 await p.$disconnect();clearInterval(keepalive);
});
