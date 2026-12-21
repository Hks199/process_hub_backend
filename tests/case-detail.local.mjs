// Uses only a disposable local MongoDB started explicitly by the test operator.
if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Explicit local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
process.env.MONGODB_URI='mongodb://127.0.0.1:27092';
process.env.PROCESS_DATABASE_NAME=`case_detail_test_${process.pid}`;
process.env.MANAGEMENT_DATABASE_NAME=`case_detail_management_${process.pid}`;
process.env.JWT_SECRET='case-detail-test-secret-at-least-32-characters';
process.env.LOG_LEVEL='silent';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');
const {ProcessUserModel}=await import('../dist/process/process-user.model.js');
const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');
const {ProcessCustomerModel}=await import('../dist/models/process-customer.model.js');
const {app}=await import('../dist/app.js');
await connectDatabase();let server;
try {
 const passwordHash=await bcrypt.hash('synthetic-test-password',4);
 const ah=await ProcessUserModel.create({name:'Test AH',email:'case-ah@example.test',role:'AH',passwordHash});
 const ae=await ProcessUserModel.create({name:'Test AE',email:'case-ae@example.test',role:'AE',passwordHash});
 const other=await ProcessUserModel.create({name:'Other AE',email:'case-other@example.test',role:'AE',passwordHash});
 const customer=await ProcessCustomerModel.create({customerName:'Synthetic customer',customerCode:'TEST-1',mobileNumber:'9999999999',importKey:'synthetic-test',createdBy:ah._id});
 const item=await ProcessCaseModel.create({customer:customer._id,customerSource:'PROCESS',assignedAE:ae._id,history:[{kind:'ASSIGNMENT',actor:ah._id,actorName:'Test AH',actorRole:'AH',at:new Date(),before:{role:'AE'},after:{role:'AE',userId:ae.id}}]});
 server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener))});const base=`http://127.0.0.1:${server.address().port}`;
 async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({identifier:email,password:'synthetic-test-password'})});assert.equal(r.status,200);return (await r.json()).token}
 async function get(path,token){return fetch(base+path,{headers:{authorization:`Bearer ${token}`}})}
 for(const user of [ah,ae]){const token=await login(user.email);const detail=await get(`/api/cases/${item.id}`,token);assert.equal(detail.status,200);const c=await detail.json();const actions=await get(`/api/cases/${item.id}/available-actions`,token);assert.equal(actions.status,200);assert.deepEqual(c.caseActions,await actions.json());assert.equal(c.customer.customerName,'Synthetic customer');assert.equal(c.assignedAE.name,'Test AE');assert.equal(c.history[0].actor.name,'Test AH');assert.equal(c.history[0].after.userName,'Test AE');assert.equal(c.caseActions.version,c.__v)}
 const token=await login(other.email);assert.equal((await get(`/api/cases/${item.id}`,token)).status,404);
 console.log('Case detail integration passed: action parity, version, populated names, and role visibility.');
} finally {if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}

