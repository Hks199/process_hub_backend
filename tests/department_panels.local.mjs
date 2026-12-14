if(process.env.PROCESS_HUB_ALLOW_LOCAL_TEST!=='1')throw new Error('Local test opt-in required');
import assert from 'node:assert/strict';import bcrypt from 'bcryptjs';import {Types} from 'mongoose';
process.env.MONGODB_URI='mongodb://127.0.0.1:27092';process.env.PROCESS_DATABASE_NAME=`department_test_${process.pid}`;process.env.MANAGEMENT_DATABASE_NAME=`department_management_${process.pid}`;process.env.JWT_SECRET='department-panel-local-test-secret-at-least-32';process.env.LOG_LEVEL='silent';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');const {ProcessUserModel}=await import('../dist/process/process-user.model.js');const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');const {app}=await import('../dist/app.js');
await connectDatabase();let server;
try{
 const passwordHash=await bcrypt.hash('password-test-123',4),users={};
 for(const [role,name] of [['BH','bh'],['ABDH','abdh'],['BE','be'],['CP','cp'],['CP','other']])users[name]=await ProcessUserModel.create({name,email:`${name}@test.example`,role,passwordHash});
 const bank=await ProcessCaseModel.create({customer:new Types.ObjectId(),status:'BANK_LOAN_DONE',assignedBE:users.be.id,assignedCP:users.cp.id});
 const discom=await ProcessCaseModel.create({customer:new Types.ObjectId(),status:'DCR_DONE',assignedBE:users.be.id,assignedCP:users.cp.id});
 await ProcessCaseModel.create({customer:new Types.ObjectId(),status:'DCR_DONE',assignedCP:users.other.id});
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,token,body){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()}}
 async function login(name){const r=await req('/api/auth/login',null,{email:`${name}@test.example`,password:'password-test-123'});assert.equal(r.status,200);return r.data.token}
 const cp=await login('cp'),be=await login('be'),bh=await login('bh'),abdh=await login('abdh');
 for(const token of [cp,be,bh,abdh]){const b=await req('/api/cases/page?limit=25&panel=BANK',token),d=await req('/api/cases/page?limit=25&panel=DISCOM',token);assert.equal(b.status,200);assert.equal(d.status,200);assert.equal(b.data.total,1);assert.equal(b.data.items[0]._id,bank.id);assert.ok(d.data.items.some(x=>x._id===discom.id));assert.ok(!d.data.items.some(x=>x._id===bank.id));assert.ok(!b.data.visibleStages.includes('DCR_DONE'));assert.ok(d.data.visibleStages.includes('DCR_DONE'));if(token===cp||token===be)assert.equal(d.data.total,1)}
 const other=await login('other');
 assert.equal((await req(`/api/cases/${bank.id}/assign`,bh,{role:'CP',userId:users.other.id,reason:'Bank case reassignment'})).status,200);
 assert.equal((await req(`/api/cases/${bank.id}`,cp)).status,404);
 assert.ok((await req('/api/cases/page?panel=BANK',other)).data.items.some(x=>x._id===bank.id));
 assert.equal((await req(`/api/cases/${bank.id}/assign`,abdh,{role:'CP',userId:users.cp.id,reason:'Return to partner'})).status,200);
 const saved=await ProcessCaseModel.findById(bank.id);saved.documents.push({documentType:'DIGITAL_APPROVAL_LETTER_AND_QUOTATION',source:'S3',key:'approval.pdf',mimeType:'application/pdf',scanStatus:'NOT_SCANNED',updatedBy:users.bh.id});await saved.save();const approval=saved.documents[saved.documents.length-1];
 assert.equal((await req(`/api/cases/${bank.id}/assign`,abdh,{role:'BE',userId:users.be.id})).status,400);
 assert.equal((await req(`/api/cases/${bank.id}/review`,bh,{documentId:approval._id.toString(),decision:'VERIFIED'})).status,200);
 assert.equal((await req(`/api/cases/${bank.id}/assign`,abdh,{role:'BE',userId:users.be.id})).status,200);
 for(const token of [cp,be])assert.ok((await req('/api/cases/page?panel=BANK',token)).data.items.some(x=>x._id===bank.id));
 assert.equal((await req(`/api/cases/${discom.id}/transition`,cp,{status:'NET_METERING_IN_PROCESS'})).status,400);
 const unassigned=await ProcessCaseModel.create({customer:new Types.ObjectId(),status:'DCR_DONE'});
 assert.equal((await req(`/api/cases/${unassigned.id}/assign`,bh,{role:'BE',userId:users.be.id})).status,200);
 assert.equal((await req(`/api/cases/${unassigned.id}/transition`,be,{status:'NET_METERING_IN_PROCESS'})).status,200);
 assert.equal((await req(`/api/cases/${discom.id}/transition`,be,{status:'NET_METERING_IN_PROCESS'})).status,200);
 assert.equal((await req('/api/cases/page?panel=INVALID',bh)).status,400);
 console.log('Department panel filtering and role checks passed');
}finally{if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}
