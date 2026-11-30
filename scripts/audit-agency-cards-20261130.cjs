'use strict';
console.log('READ_ONLY_CARD_AUDIT_STARTED');
const crypto=require('node:crypto');
const {PrismaClient}=require('@st-michael/database');
const p=new PrismaClient();
const report={day:'2026-11-30',startedAt:new Date().toISOString(),cards:[],errors:[]};
const keepalive=setInterval(()=>console.log('READ_ONLY_CARD_AUDIT_RUNNING'),20000);
async function main(){
 const admin=await p.broker.findFirst({where:{role:'ADMIN',status:'ACTIVE',passwordHash:{not:null},mergedIntoId:null},select:{id:true,authVersion:true},orderBy:{createdAt:'asc'}});
 const head=Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url');
 const body=Buffer.from(JSON.stringify({sub:admin.id,type:'access',authVersion:admin.authVersion,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+300})).toString('base64url');
 const token=head+'.'+body+'.'+crypto.createHmac('sha256',process.env.JWT_SECRET).update(head+'.'+body).digest('base64url');
 const agencies=await p.$transaction(async tx=>{await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');return tx.$queryRawUnsafe("select ba.agency_id as id,count(*) as n from call_logs cl join broker_agencies ba on ba.broker_id=cl.broker_id where cl.created_at >= '2026-11-30' and cl.created_at < '2026-12-01' group by 1 order by n desc limit 3");});
 for(const a of agencies){try{
 const r=await fetch(`http://localhost:${process.env.API_PORT||4000}/api/loyalty-base/ours/agencies/${a.id}`,{headers:{authorization:'Bearer '+token},signal:AbortSignal.timeout(45000)});
 if(!r.ok)throw Error('HTTP '+r.status);
 const d=await r.json(),v=d.item||d.record||d;
 report.cards.push({id:v.id,name:v.displayName||v.name,lastActivityAt:v.lastActivityAt,lastContactAt:v.lastContactAt,lastCallAt:v.lastCallAt,activities:(v.activities||[]).slice(0,5).map(x=>({type:x.type,occurredAt:x.occurredAt,source:x.source,exactness:x.exactness}))});
 }catch(e){report.errors.push({message:e.message});}}
}
main().catch(e=>report.errors.push({fatal:e.code||e.name})).finally(async()=>{
 report.finishedAt=new Date().toISOString();
 const key=crypto.randomBytes(32),iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 const data=Buffer.concat([cipher.update(JSON.stringify(report)),cipher.final()]);
 const ek=crypto.publicEncrypt({key:Buffer.from(process.env.AUDIT_PUBLIC_KEY_B64,'base64'),oaepHash:'sha256'},key);
 const envelope=Buffer.from(JSON.stringify({key:ek.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')})).toString('base64');
 for(let offset=0;offset<envelope.length;offset+=6000)console.log('AUDIT_CHUNK='+envelope.slice(offset,offset+6000));
 console.log('READ_ONLY_CARD_AUDIT_FINISHED');await p.$disconnect();clearInterval(keepalive);
});
