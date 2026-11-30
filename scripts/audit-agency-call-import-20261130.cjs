'use strict';
console.log('READ_ONLY_CALL_AUDIT_STARTED');
const crypto=require('node:crypto');
const {PrismaClient}=require('@st-michael/database');
const p=new PrismaClient();
const report={day:'2026-11-30',startedAt:new Date().toISOString(),database:{},errors:[]};
const queries={
 daily:`select created_at::date as day,count(*)::int as calls,count(distinct broker_id)::int as brokers,min(created_at) as first,max(created_at) as last,count(*) filter(where operator_id is not null)::int as with_operator from call_logs where created_at >= '2026-11-26' and created_at < '2026-12-01' group by 1 order by 1`,
 repeats:`with today as (select broker_id,result,coalesce(campaign,'') campaign,coalesce(comment,'') comment,count(*) n from call_logs where created_at >= '2026-11-30' and created_at < '2026-12-01' group by 1,2,3,4), yesterday as (select broker_id,result,coalesce(campaign,'') campaign,coalesce(comment,'') comment,count(*) n from call_logs where created_at >= '2026-11-29' and created_at < '2026-11-30' group by 1,2,3,4) select sum(t.n)::int as total_today,sum(case when y.n is not null then t.n else 0 end)::int as matching_yesterday,count(distinct t.broker_id)::int as brokers_today,count(distinct t.broker_id) filter(where y.n is not null)::int as brokers_matching from today t left join yesterday y using(broker_id,result,campaign,comment)`,
 agencies:`with today as (select broker_id,count(*) n,min(created_at) first,max(created_at) last from call_logs where created_at >= '2026-11-30' and created_at < '2026-12-01' group by 1) select a.id,a.name,count(distinct ba.broker_id)::int as brokers,sum(t.n)::int as calls,min(t.first) as first,max(t.last) as last from today t join broker_agencies ba using(broker_id) join agencies a on a.id=ba.agency_id group by a.id,a.name order by calls desc,a.name limit 30`,
 agencyCount:`select count(distinct ba.agency_id)::int as agencies,count(distinct cl.broker_id)::int as linked_brokers from call_logs cl join broker_agencies ba on ba.broker_id=cl.broker_id where cl.created_at >= '2026-11-30' and cl.created_at < '2026-12-01'`,
 sampleRepeats:`with sample as (select broker_id from call_logs where created_at >= '2026-11-30' and created_at < '2026-12-01' limit 1) select created_at::date as day,result,campaign,md5(coalesce(comment,'')) as comment_fingerprint,count(*)::int as copies,min(created_at) as first,max(created_at) as last from call_logs where broker_id in (select broker_id from sample) and created_at >= '2026-11-26' group by 1,2,3,4 order by day,result`
};
const keepalive=setInterval(()=>console.log('READ_ONLY_CALL_AUDIT_RUNNING'),20000);
async function main(){for(const [name,sql] of Object.entries(queries)){try{report.database[name]=await p.$transaction(async tx=>{await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');await tx.$executeRawUnsafe("SET LOCAL statement_timeout='15000ms'");return tx.$queryRawUnsafe(sql);},{timeout:20000});console.log('QUERY_FINISHED '+name);}catch(e){report.errors.push({query:name,code:e.code||e.name});}}}
main().catch(e=>report.errors.push({fatal:e.code||e.name})).finally(async()=>{
 report.finishedAt=new Date().toISOString();
 const key=crypto.randomBytes(32),iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 const data=Buffer.concat([cipher.update(JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v)),cipher.final()]);
 const ek=crypto.publicEncrypt({key:Buffer.from(process.env.AUDIT_PUBLIC_KEY_B64,'base64'),oaepHash:'sha256'},key);
 const envelope=Buffer.from(JSON.stringify({key:ek.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')})).toString('base64');
 for(let offset=0;offset<envelope.length;offset+=6000)console.log('AUDIT_CHUNK='+envelope.slice(offset,offset+6000));
 console.log('READ_ONLY_CALL_AUDIT_FINISHED');
 await p.$disconnect();clearInterval(keepalive);
});
