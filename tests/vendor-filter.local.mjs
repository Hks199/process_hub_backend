if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27092';
process.env.PROCESS_DATABASE_NAME = `vendor_filter_test_${process.pid}`;
process.env.MANAGEMENT_DATABASE_NAME = 'management_vendor_filter_test';
process.env.JWT_SECRET = 'vendor-filter-test-secret-at-least-32-characters';
process.env.PROCESS_S3_BUCKET = 'fake-test-bucket'; process.env.AWS_REGION = 'us-east-1'; process.env.LOG_LEVEL = 'silent';
const { connectDatabase, disconnectDatabase } = await import('../dist/database/connection.js');
const { ProcessUserModel } = await import('../dist/process/process-user.model.js');
const { ProcessCaseModel } = await import('../dist/process/process-case.model.js');
const { app } = await import('../dist/app.js');
await connectDatabase(); let server;
try {
 const passwordHash=await bcrypt.hash('password-test-123',4), users={};
 for (const [name,role,isActive] of [['ah','AH',true],['ae','AE',true],['other','AE',true],['v1','VDR',true],['v2','VDR',true],['old','VDR',false]]) users[name]=await ProcessUserModel.create({name,email:`${name}@example.test`,role,isActive,passwordHash});
 async function make(data) {return ProcessCaseModel.create({customer:new Types.ObjectId(),status:'SEND_TO_VENDOR',...data});}
 const a=await make({assignedAE:users.ae._id,selectedVendor:users.v1._id});
 const b=await make({assignedAE:users.ae._id,selectedVendor:users.v1._id,assignedVendor:users.v1._id,loanAmount:1000,loanAmountPaise:100000,bankProgress:{status:'LOAN_APPROVED',bankName:'Test Bank'},disbursements:[{amount:400,amountPaise:40000,utr:'TEST-UTR',submittedBy:users.ah._id,verifiedBy:users.ah._id}]});
 const c=await make({assignedAE:users.ae._id,selectedVendor:users.v1._id,assignedVendor:users.v2._id});
 await make({assignedAE:users.other._id,assignedVendor:users.old._id});
 server=await new Promise(resolve=>{const l=app.listen(0,'127.0.0.1',()=>resolve(l))});
 const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,token,body) {const r=await fetch(base+path,{method:body?'POST':'GET',headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};}
 async function login(name){const r=await req('/api/auth/login',null,{email:`${name}@example.test`,password:'password-test-123'});assert.equal(r.status,200);return r.data.token;}
 const ah=await login('ah'),ae=await login('ae'),v1=await login('v1'),v2=await login('v2');
 let r=await req('/api/cases/vendors',ah);assert.equal(r.status,200);assert.deepEqual(r.data.map(x=>x.name),['old','v1','v2']);
 r=await req('/api/cases/vendors',ae);assert.deepEqual(r.data.map(x=>x.name),['v1','v2']);
 r=await req('/api/cases/vendors',v1);assert.deepEqual(r.data.map(x=>x.name),['v1']);
 r=await req('/api/cases/page',v1);assert.deepEqual(r.data.items.map(x=>x._id),[b.id]);
 r=await req('/api/cases',v1);assert.deepEqual(r.data.map(x=>x._id),[b.id]);
 r=await req(`/api/cases/${b.id}`,v1);assert.equal(r.status,200);assert.equal(r.data.financialSummary.sanctionedPaise,100000);assert.equal(r.data.financialSummary.verifiedPaise,40000);assert.equal(r.data.disbursements[0].utr,'TEST-UTR');assert.equal(r.data.disbursements[0].submittedBy.name,'ah');assert.equal(r.data.bankProgress.bankName,'Test Bank');assert.equal(r.data.subsidy,undefined);assert.equal(r.data.utrKeys,undefined);
 r=await req(`/api/cases/${c.id}`,v1);assert.equal(r.status,404);
 r=await req(`/api/cases/page?vendor=${users.v2.id}`,v1);assert.equal(r.data.items.length,0);
 r=await req('/api/cases/page',v2);assert.deepEqual(r.data.items.map(x=>x._id),[c.id]);
 r=await req(`/api/cases/${b.id}`,v2);assert.equal(r.status,404);
 let path=`/api/cases/page?limit=1&vendor=${users.v1.id}`, ids=[];
 do {r=await req(path,ah);assert.equal(r.status,200);ids.push(...r.data.items.map(x=>x._id));path=r.data.nextCursor?`/api/cases/page?limit=1&vendor=${users.v1.id}&cursor=${encodeURIComponent(r.data.nextCursor)}`:null;} while(path);
 assert.deepEqual(new Set(ids),new Set([a.id,b.id]));
 r=await req(`/api/cases/page?vendor=${users.v2.id}`,ae);assert.deepEqual(r.data.items.map(x=>x._id),[c.id]);
 r=await req(`/api/cases/page?vendor=${users.old.id}`,ae);assert.equal(r.data.items.length,0);
 r=await req('/api/cases/page?vendor=invalid',ah);assert.equal(r.status,400);
 r=await req(`/api/cases/page?vendor=${users.v1.id}&to=2000-01-01`,ah);assert.equal(r.data.items.length,0);
 console.log('Vendor filtering, assignment precedence, pagination, dates, and access scopes passed');
} finally {if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase();}
