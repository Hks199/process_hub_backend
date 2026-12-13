if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Explicit local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
process.env.MONGODB_URI='mongodb://127.0.0.1:27092';
process.env.PROCESS_DATABASE_NAME=`process_hub_parity_test_${process.pid}`;
process.env.MANAGEMENT_DATABASE_NAME='management_parity_test';
process.env.JWT_SECRET='local-parity-test-secret-at-least-32-characters';
process.env.LOG_LEVEL='silent';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');
const {ProcessUserModel}=await import('../dist/process/process-user.model.js');
const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');
const {ProcessCustomerModel}=await import('../dist/models/process-customer.model.js');
const {app}=await import('../dist/app.js');
const {availableTransitions}=await import('../dist/process/workflow.js');
await connectDatabase();let server;
try {
 const passwordHash=await bcrypt.hash('password-test-123',4), users={};
 for(const role of ['BH','DISCOM','BE','AH','AE'])users[role]=await ProcessUserModel.create({name:role,email:`${role.toLowerCase()}@example.test`,role,passwordHash});
 const customer=await ProcessCustomerModel.create({customerName:'Test customer',mobileNumber:'9999999999',customerCode:'PH-PARITY',importKey:'parity',createdBy:users.BH._id});
 const item=await ProcessCaseModel.create({customer:customer._id,customerSource:'PROCESS',status:'BANK_LOAN_DONE',notifications:[{targetRole:'BH',message:'Bank notice',readBy:[]},{targetRole:'DISCOM',message:'Discom notice',readBy:[]}]});
 server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener))});const base=`http://127.0.0.1:${server.address().port}`;
 async function request(path,token,body,method=body?'POST':'GET'){const res=await fetch(base+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:res.status,data:res.status===204?null:await res.json()}}
 async function login(role){const r=await request('/api/auth/login',null,{email:`${role.toLowerCase()}@example.test`,password:'password-test-123'});assert.equal(r.status,200);return r.data.token}
 const director=await ProcessUserModel.create({name:'Director',email:'md@example.test',role:'MD',isRoot:true,passwordHash});
 const md=await login('MD');
 const identity=await request('/api/auth/login',null,{email:'discom@example.test',password:'password-test-123'});assert.equal(identity.data.user.role,'BH');
 assert.equal((await request('/api/me',identity.data.token)).data.role,'BH');
 const directory=await request('/api/users',md);assert.equal(directory.status,200);assert.equal(directory.data.find(p=>p._id===users.DISCOM.id).role,'BH');
 const legacyCreate=await request('/api/users',md,{name:'Invalid Role',email:'invalid-role@example.test',password:'password-test-123',role:'DISCOM'});assert.equal(legacyCreate.status,400);
 const recipients=await request(`/api/queries/recipients?caseId=${item.id}&role=BH`,md);assert.equal(recipients.status,200);assert.ok(recipients.data.some(p=>p._id===users.BH.id));assert.ok(recipients.data.some(p=>p._id===users.DISCOM.id));assert.ok(recipients.data.every(p=>p.role==='BH'));
 const bh=await login('BH'),discom=await login('DISCOM');
 for(const path of ['/api/cases/page','/api/cases/'+item.id+'/available-actions','/api/cases/'+item.id+'/documents','/api/users','/api/dashboard?department=BANK']){
  const a=await request(path,bh),b=await request(path,discom);assert.equal(a.status,200,path+' BH');assert.equal(b.status,200,path+' DISCOM');
  if(path.endsWith('/available-actions'))assert.deepEqual(a.data.availableTransitions,b.data.availableTransitions);
  if(path==='/api/users')assert.deepEqual(a.data.map(x=>x.role),b.data.map(x=>x.role));
 }
 const bhPage=await request('/api/cases/page',bh),discomPage=await request('/api/cases/page',discom);
 assert.deepEqual(bhPage.data.overviewStages,discomPage.data.overviewStages);
 assert.ok(bhPage.data.visibleStages.includes('ADMIN_REVIEW'));
 assert.ok(!bhPage.data.overviewStages.includes('ADMIN_REVIEW'));
 assert.ok(bhPage.data.overviewStages.includes('NAME_CORRECTION'));
 const first=await request('/api/notifications',bh),second=await request('/api/notifications',discom);
 assert.equal(first.status,200);assert.equal(second.status,200);assert.equal(first.data.unreadCount,2);assert.equal(second.data.unreadCount,2);
 const notice=first.data.items.find(x=>x.message==='Bank notice');assert.ok(notice);
 assert.equal((await request(`/api/cases/${item.id}/notifications/${notice.id}/read`,discom,{},'POST')).status,204);
 assert.equal((await request('/api/notifications',discom)).data.unreadCount,1);
 assert.equal((await request('/api/notifications',bh)).data.unreadCount,2);
 const ah=await login('AH'),ae=await login('AE'),be=await login('BE');
 const otherBe=await ProcessUserModel.create({name:'Other BE',email:'otherbe@example.test',role:'BE',passwordHash});
 const otherLogin=await request('/api/auth/login',null,{email:otherBe.email,password:'password-test-123'});
 assert.equal(otherLogin.status,200);
 for(const [index, sender, receiver, status] of [[1,ah,bh,'NAME_CORRECTION'],[2,ae,discom,'NAME_CORRECTION'],[3,ah,discom,'NAME_CHANGE'],[4,ae,bh,'NAME_CHANGE']]){
  const customer=await ProcessCustomerModel.create({customerName:`Correction ${index}`,mobileNumber:`999999999${index}`,customerCode:`CORRECTION-${index}`,importKey:`correction-${index}`,createdBy:users.AH._id});
  const correction=await ProcessCaseModel.create({customer:customer._id,customerSource:'PROCESS',status:'ADMIN_REVIEW',assignedAE:users.AE._id});
  const actions=await request(`/api/cases/${correction.id}/available-actions`,sender);
  assert.ok(actions.data.availableTransitions.includes('NAME_CHANGE'));
  assert.ok(actions.data.availableTransitions.includes('NAME_CORRECTION'));
  const updated=await request(`/api/cases/${correction.id}/transition`,sender,{status,remark:'Update customer name'});
  assert.equal(updated.status,200,JSON.stringify(updated.data));
  for(const token of [bh,discom]){
   const page=await request(`/api/cases/page?status=${status}`,token);
   assert.ok(page.data.items.some(entry=>entry._id===correction.id));
   const notices=await request('/api/notifications',token);
   assert.ok(notices.data.items.some(entry=>entry.caseId===correction.id&&entry.message.includes(status === 'NAME_CORRECTION' ? 'name correction' : 'name change')));
  }
  const path=`/api/cases/${correction.id}`;
  const progress=status === 'NAME_CHANGE' ? 'NAME_CHANGE_IN_PROCESS' : 'NAME_CORRECTION_IN_PROCESS';
  assert.equal((await request(path,be)).status,404);
  const assigned=await request(`${path}/assign`,receiver,{role:'BE',userId:users.BE.id});
  assert.equal(assigned.status,200,JSON.stringify(assigned.data));
  const bePage=await request(`/api/cases/page?status=${status}`,be);
  assert.ok(bePage.data.items.some(entry=>entry._id===correction.id));
  const beNotices=await request('/api/notifications',be);
  assert.ok(beNotices.data.items.some(entry=>entry.caseId===correction.id&&entry.message.includes('assigned to BANK and DISCOM Executive')));
  assert.equal((await request(`${path}/transition`,otherLogin.data.token,{status:progress})).status,404);
  const actionsForBe=await request(`${path}/available-actions`,be);
  assert.ok(actionsForBe.data.availableTransitions.includes(progress));
  const started=await request(`${path}/transition`,be,{status:progress});
  assert.equal(started.status,200,JSON.stringify(started.data));
  assert.equal(started.data.status,progress);
  const completion=status === 'NAME_CHANGE' ? 'NAME_MODIFICATION_DONE' : 'NAME_CORRECTION_DONE';
  const wrongCompletion=status === 'NAME_CHANGE' ? 'NAME_CORRECTION_DONE' : 'NAME_MODIFICATION_DONE';
  assert.equal((await request(`${path}/transition`,otherLogin.data.token,{status:completion})).status,404);
  const finishActions=await request(`${path}/available-actions`,be);
  assert.ok(finishActions.data.availableTransitions.includes(completion));
  assert.ok(!finishActions.data.availableTransitions.includes(wrongCompletion));
  const done=await request(`${path}/transition`,be,{status:completion});
  assert.equal(done.status,200,JSON.stringify(done.data));
  assert.equal(done.data.status,completion);
  for(const token of [ah,ae,bh,discom]){
   const notices=await request('/api/notifications',token);
   assert.ok(notices.data.items.some(entry=>entry.caseId===correction.id&&entry.message.includes(completion.toLowerCase().replaceAll('_',' '))));
  }
  const next=await request(`${path}/available-actions`,ae);
  assert.equal(next.status,200);
  assert.equal(next.data.status,completion);
  assert.ok(next.data.responsibleRoles.includes('AE'));
  assert.ok(availableTransitions(completion,'AE',true,false).includes('BANK_LOAN_DONE'));
  const reviewers=[ah,ae,bh,discom];
  for(let cycle=0;cycle<reviewers.length;cycle++){
   const reviewer=reviewers[cycle], remark=`Portal still incorrect, return ${index}-${cycle}`;
   assert.equal((await request(`${path}/transition`,reviewer,{status,remark:'  '})).status,400);
   const sent=await request(`${path}/transition`,reviewer,{status,remark});
   assert.equal(sent.status,200,JSON.stringify(sent.data));
   assert.equal(sent.data.status,status);
   assert.ok(sent.data.history.some(entry=>entry.fromStatus===completion&&entry.toStatus===status&&entry.remark===remark));
   for(const token of [be,bh,discom]){
    const notices=await request('/api/notifications',token);
    assert.ok(notices.data.items.some(entry=>entry.caseId===correction.id&&entry.message.includes(remark)));
   }
   assert.equal((await request(`${path}/transition`,otherLogin.data.token,{status:progress})).status,404);
   assert.equal((await request(`${path}/transition`,be,{status:progress})).status,200);
   assert.equal((await request(`${path}/transition`,be,{status:completion})).status,200);
  }
 }
 console.log('BH and DISCOM API visibility, actions and per-user notification checks passed');
} finally {if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}
