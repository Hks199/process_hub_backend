if(process.env.PROCESS_HUB_ALLOW_LOCAL_TEST!=='1')throw new Error('Local test opt-in required');
import assert from 'node:assert/strict';import bcrypt from 'bcryptjs';
process.env.MONGODB_URI='mongodb://127.0.0.1:27092';process.env.PROCESS_DATABASE_NAME=`name_handoff_test_${process.pid}`;process.env.MANAGEMENT_DATABASE_NAME=`name_handoff_management_${process.pid}`;process.env.JWT_SECRET='name-handoff-local-test-secret-at-least-32';process.env.LOG_LEVEL='silent';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');const {ProcessUserModel}=await import('../dist/process/process-user.model.js');const {ProcessCustomerModel}=await import('../dist/models/process-customer.model.js');const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');const {app}=await import('../dist/app.js');
await connectDatabase();let server;
try{
 const passwordHash=await bcrypt.hash('password-test-123',4),users={};for(const role of ['AH','AE','BH','ABDH','BE','CP'])users[role]=await ProcessUserModel.create({name:role,email:`${role.toLowerCase()}@test.example`,role,passwordHash});
 const customer=await ProcessCustomerModel.create({customerName:'Name Change Customer',mobileNumber:'9999999999',customerCode:'NAME-1',importKey:'name1',createdBy:users.AH.id});
 const item=await ProcessCaseModel.create({customer:customer.id,customerSource:'PROCESS',status:'CUSTOMER_VERIFICATION_DONE',assignedAE:users.AE.id,adminReview:{customerVerified:true}});
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,token,body){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:r.status===204?null:await r.json()}}
 async function login(role){const r=await req('/api/auth/login',null,{email:`${role.toLowerCase()}@test.example`,password:'password-test-123'});assert.equal(r.status,200);return r.data.token}
 const tokens={};for(const role of Object.keys(users))tokens[role]=await login(role);const path=`/api/cases/${item.id}`;
 for(const role of ['AH','AE']){const r=await req(`${path}/available-actions`,tokens[role]);assert.deepEqual(r.data.availableTransitions,['LOGIN_DONE'])}
 assert.equal((await req(`${path}/transition`,tokens.AE,{status:'NAME_CHANGE'})).status,400);assert.equal((await req(`${path}/transition`,tokens.AE,{status:'LOGIN_DONE',loginReference:'TEST-REF',electricityArrears:'0'})).status,200);assert.equal((await req(`${path}/transition`,tokens.AE,{status:'NAME_CHANGE'})).status,200);
 for(const role of ['BH','ABDH']){const panel=await req('/api/cases/page?panel=DISCOM',tokens[role]);assert.ok(panel.data.items.some(row=>row._id===item.id));const people=await req('/api/users',tokens[role]);assert.ok(people.data.some(person=>person._id===users.CP.id));const notices=await req('/api/notifications',tokens[role]);assert.ok(notices.data.items.some(n=>n.caseId===item.id&&n.message.includes('name change')))}
 assert.equal((await req(`${path}/assign`,tokens.BH,{role:'CP',userId:users.CP.id})).status,200);assert.equal((await req(`${path}/assign`,tokens.ABDH,{role:'BE',userId:users.BE.id})).status,200);
 for(const role of ['CP','BE']){const page=await req('/api/cases/page?panel=DISCOM',tokens[role]);assert.ok(page.data.items.some(row=>row._id===item.id));const detail=await req(path,tokens[role]);assert.equal(detail.status,200);assert.equal(detail.data.customer.customerName,'Name Change Customer')}
 assert.equal((await req(`${path}/transition`,tokens.CP,{status:'NAME_CHANGE_IN_PROCESS'})).status,400);assert.equal((await req(`${path}/transition`,tokens.CP,{status:'NAME_DOCUMENT_SUBMITTED_TO_DISCOM'})).status,200);assert.equal((await req(`${path}/transition`,tokens.BE,{status:'NAME_CHANGE_IN_PROCESS',remark:'Submitted'})).status,200);
 const stored=await ProcessCaseModel.findById(item.id).lean();assert.ok(stored.history.some(h=>h.kind==='ASSIGNMENT'&&h.after?.role==='CP'));assert.ok(stored.history.some(h=>h.kind==='ASSIGNMENT'&&h.after?.role==='BE'));
 console.log('Name Change handoff and panel checks passed');
}finally{if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}
