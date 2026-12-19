if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Disposable test only');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
const objects=new Map();
S3Client.prototype.send=async function(command){const key=command.input.Key;if(command instanceof PutObjectCommand){assert.equal(command.input.ServerSideEncryption,'AES256');objects.set(key,{bytes:Buffer.from(command.input.Body),type:command.input.ContentType});return {}}if(command instanceof GetObjectCommand){const v=objects.get(key);if(!v)throw new Error('Missing');return {Body:{transformToByteArray:async()=>v.bytes},ContentLength:v.bytes.length,ContentType:v.type}}if(command instanceof DeleteObjectCommand){objects.delete(key);return {}}throw new Error('Unexpected S3 operation')};
process.env.PROCESS_S3_BUCKET='synthetic-test-bucket';process.env.AWS_REGION='us-east-1';process.env.MONGODB_URI='mongodb://127.0.0.1:27092';process.env.PROCESS_DATABASE_NAME=`process_hub_partners_${process.pid}`;process.env.MANAGEMENT_DATABASE_NAME='management_partner_test';process.env.JWT_SECRET='local-partner-test-secret-at-least-32-characters';process.env.LOG_LEVEL='silent';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');const {app}=await import('../dist/app.js');const {ProcessUserModel}=await import('../dist/process/process-user.model.js');const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');const {ProcessCustomerModel}=await import('../dist/models/process-customer.model.js');
await connectDatabase();let server;
try{
 await ProcessUserModel.createIndexes();const passwordHash=await bcrypt.hash('password-test-123',4);
 await ProcessUserModel.create({name:'Director',email:'md@example.test',role:'MD',isRoot:true,passwordHash});
 await ProcessUserModel.create({name:'Executive',email:'ae@example.test',role:'AE',passwordHash});
 server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener))});const base=`http://127.0.0.1:${server.address().port}`;
 async function request(path,token,method='GET',body,type='application/json'){const r=await fetch(base+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body!==undefined?{'Content-Type':type}:{})},...(body!==undefined?{body:Buffer.isBuffer(body)?body:JSON.stringify(body)}:{})});const bytes=Buffer.from(await r.arrayBuffer());return {status:r.status,data:r.headers.get('content-type')?.includes('application/json')?JSON.parse(bytes.toString()):bytes}}
 async function login(email){const r=await request('/api/auth/login',null,'POST',{email,password:'password-test-123'});assert.equal(r.status,200);return r.data.token}
 const md=await login('md@example.test'),ae=await login('ae@example.test');
 const accounts={};
 for(const role of ['CP','RM']){
  const user=await request('/api/users',md,'POST',{name:role,email:`${role.toLowerCase()}@example.test`,password:'password-test-123',role,mobile:role==='CP'?'9876543210':undefined});assert.equal(user.status,201,JSON.stringify(user.data)); accounts[role]=user.data;
  const root=`/api/users/${user.data.id}/identity-documents`, bytes=Buffer.from('%PDF-synthetic-test-content');
  assert.equal((await request(root,ae)).status,403);
  assert.equal((await request(`${root}/AADHAAR`,ae,'PUT',bytes,'application/pdf')).status,403);
  assert.equal((await request(`${root}/AADHAAR`,md,'PUT',Buffer.from('not a real pdf'),'application/pdf')).status,400);
  assert.equal((await request(`${root}/INVALID`,md,'PUT',bytes,'application/pdf')).status,400);
  assert.equal((await request(`${root}/AADHAAR?fileName=test.pdf`,md,'PUT',bytes,'application/pdf')).status,200);
  assert.equal((await request(`${root}/PAN?fileName=pan.pdf`,md,'PUT',bytes,'application/pdf')).status,200);
  const list=await request(root,md);assert.equal(list.status,200);assert.deepEqual(list.data.map(d=>d.kind).sort(),['AADHAAR','PAN']);assert.ok(list.data.every(d=>!('key' in d)));
  const downloaded=await request(`${root}/AADHAAR`,md);assert.equal(downloaded.status,200);assert.deepEqual(downloaded.data,bytes);
  assert.equal((await request(`${root}/AADHAAR`,ae)).status,403);
  const stored=await ProcessUserModel.findById(user.data.id).lean();assert.equal(stored.identityDocuments,undefined);
  assert.equal((await request(`${root}/AADHAAR`,md,'PUT',Buffer.from('%PDF-replacement-content'),'application/pdf')).status,200);
  assert.equal(objects.size,role==='CP'?2:4);
 }
 for(const role of ['CP','RM']){
  const root=`/api/users/${accounts[role].id}/identity-details`;
  assert.equal((await request(root,ae)).status,403);
  assert.equal((await request(root,md,'PUT',{aadhaar:'123',pan:'invalid'})).status,400);
  const saved=await request(root,md,'PUT',{aadhaar:'123456789012',pan:'ABCDE1234F'});assert.equal(saved.status,200);assert.equal(saved.data.aadhaar,'XXXXXXXX9012');assert.equal(saved.data.pan,'XXXXXX234F');
  const fetched=await request(root,md);assert.equal(fetched.status,200);assert.equal(fetched.data.aadhaar,'XXXXXXXX9012');assert.equal(fetched.data.pan,'XXXXXX234F');
  assert.equal((await request(root,ae,'PUT',{aadhaar:'123456789012'})).status,403);
 }
 for (const [payload,field] of [[{email:'cp@example.test'},'email'],[{email:'duplicate-mobile@example.test',mobile:'9876543210'},'mobile']]) {
  const duplicate=await request('/api/users',md,'POST',{name:'Duplicate',password:'password-test-123',role:'RM',...payload});assert.equal(duplicate.status,409);assert.match(duplicate.data.error,new RegExp(field,'i'));
 }
 const other=await request('/api/users',md,'POST',{name:'Other partner',email:'othercp@example.test',password:'password-test-123',role:'CP'});assert.equal(other.status,201);
 const cp=await login('cp@example.test'),rm=await login('rm@example.test'),otherCp=await login('othercp@example.test');
 const director=await ProcessUserModel.findOne({email:'md@example.test'});
 const customer=await ProcessCustomerModel.create({customerName:'Assigned Customer',mobileNumber:'9999999999',customerCode:'PARTNER-1',importKey:'partner-test',createdBy:director._id});
 const secondCustomer=await ProcessCustomerModel.create({customerName:'Other Customer',mobileNumber:'9999999998',customerCode:'PARTNER-2',importKey:'partner-other',createdBy:director._id});
 const item=await ProcessCaseModel.create({customer:customer._id,customerSource:'PROCESS'}), otherCase=await ProcessCaseModel.create({customer:secondCustomer._id,customerSource:'PROCESS'});
 const path=`/api/cases/${item.id}`;
 for(const token of [cp,rm,otherCp])assert.equal((await request(path,token)).status,404);
 for(const role of ['CP','RM']){const assigned=await request(`${path}/assign`,md,'POST',{role,userId:accounts[role].id});assert.equal(assigned.status,200,JSON.stringify(assigned.data));}
 for(const token of [cp,rm]){
  assert.equal((await request(path,token)).status,200);assert.equal((await request(`/api/cases/${otherCase.id}`,token)).status,404);
  const page=await request('/api/cases/page',token);assert.equal(page.status,200);assert.equal(page.data.total,1);assert.equal(page.data.items[0]._id,item.id);
  const dashboard=await request('/api/dashboard',token);assert.equal(dashboard.status,200);assert.equal(dashboard.data.total,1);
  assert.equal((await request(`${path}/transition`,token,'POST',{status:'LOGIN_DONE'})).status,400);
 }
 assert.equal((await request(path,otherCp)).status,404);
 const cpNotices=await request('/api/notifications',cp);assert.ok(cpNotices.data.items.some(n=>n.caseId===item.id&&n.message.includes('Channel Partner')));
 const recipientList=await request(`/api/queries/recipients?caseId=${item.id}&role=CP`,md);assert.equal(recipientList.status,200);assert.deepEqual(recipientList.data.map(x=>x._id),[accounts.CP.id]);
 const badQuery=await request('/api/queries',md,'POST',{caseId:item.id,recipientId:other.data.id,subject:'Test',message:'Hello'});assert.equal(badQuery.status,403);
 const query=await request('/api/queries',md,'POST',{caseId:item.id,recipientId:accounts.CP.id,subject:'Test',message:'Hello'});assert.equal(query.status,201);
 assert.equal((await request(`/api/queries/${query.data.id}`,cp)).status,200);
 assert.equal((await request(`${path}/assign`,md,'POST',{role:'CP',userId:other.data.id,reason:'Reassign'})).status,200);
 assert.equal((await request(path,cp)).status,404);assert.equal((await request(`/api/queries/${query.data.id}`,cp)).status,404);assert.equal((await request(path,otherCp)).status,200);
 const invalidAssignment=await request('/api/process-customers',md,'POST',{customerName:'Invalid Selection',mobileNumber:'9999999977',assignedCP:accounts.RM.id});assert.equal(invalidAssignment.status,400);assert.equal(await ProcessCustomerModel.countDocuments({customerName:'Invalid Selection'}),0);
 await ProcessUserModel.updateOne({_id:other.data.id},{$set:{isActive:false}});const inactiveAssignment=await request('/api/process-customers',md,'POST',{customerName:'Inactive Selection',mobileNumber:'9999999975',assignedCP:other.data.id});assert.equal(inactiveAssignment.status,400);assert.equal(await ProcessCustomerModel.countDocuments({customerName:'Inactive Selection'}),0);await ProcessUserModel.updateOne({_id:other.data.id},{$set:{isActive:true}});
 const {MasterDataModel}=await import('../dist/models/master-data.model.js');
 await MasterDataModel.createIndexes();
 for(const [category,code,label] of [['PANEL_BRAND','EXAMPLE','Example Solar'],['PANEL_CAPACITY','P540','540'],['PANEL_TYPE','MONO','Mono PERC']]){const added=await request('/api/master-data',md,'POST',{category,code,label});assert.equal(added.status,201,JSON.stringify(added.data));}
 assert.equal((await request('/api/master-data',md,'POST',{category:'PANEL_CAPACITY',code:'BAD',label:'not-a-number'})).status,400);
 assert.equal((await request('/api/master-data',ae,'POST',{category:'PANEL_TYPE',code:'BAD',label:'Bad'})).status,403);
 assert.equal((await request('/api/process-customers',md,'POST',{customerName:'Invalid master panel',mobileNumber:'9999999973',panelBrand:'Unknown'})).status,400);
 const createdWithTeam=await request('/api/process-customers',md,'POST',{customerName:'New Customer',mobileNumber:'9999999976',assignedCP:other.data.id,assignedRM:accounts.RM.id,state:'Chhattisgarh',district:'Raipur',panelBrand:'Example Solar',panelQuantity:'8',panelCapacity:'540',panelTechnology:'Mono PERC',rate:'4.5',batteryInverter:'Yes',directInverter:'No'});assert.equal(createdWithTeam.status,201,JSON.stringify(createdWithTeam.data));assert.match(createdWithTeam.data.customer.customerCode,/^PH-\d{6}-(?:[A-F0-9]{4}-){3}[A-F0-9]{4}$/);
 const storedCustomer=await ProcessCustomerModel.findById(createdWithTeam.data.customer.id).lean();assert.equal(storedCustomer.panelBrand,'Example Solar');assert.equal(storedCustomer.panelQuantity,'8');assert.equal(storedCustomer.panelCapacity,'540');assert.equal(storedCustomer.panelTechnology,'Mono PERC');assert.equal(storedCustomer.rate,'4.5');assert.equal(storedCustomer.batteryInverter,'Yes');assert.equal(storedCustomer.directInverter,'No');assert.equal(storedCustomer.district,'Raipur');const detail=await request(`/api/cases/${createdWithTeam.data.caseId}`,md);assert.equal(detail.status,200);assert.equal(detail.data.customer.panelQuantity,'8');assert.equal(detail.data.customer.rate,'4.5');
 const invalidPanel=await request('/api/process-customers',md,'POST',{customerName:'Invalid Panel',mobileNumber:'9999999974',panelQuantity:'-1'});assert.equal(invalidPanel.status,400);assert.equal(await ProcessCustomerModel.countDocuments({customerName:'Invalid Panel'}),0);
 const assignedCase=await ProcessCaseModel.findById(createdWithTeam.data.caseId).lean();assert.equal(String(assignedCase.assignedCP),other.data.id);assert.equal(String(assignedCase.assignedRM),accounts.RM.id);assert.equal(assignedCase.history.filter(h=>h.kind==='ASSIGNMENT').length,2);assert.equal((await request(`/api/cases/${createdWithTeam.data.caseId}`,otherCp)).status,200);assert.equal((await request(`/api/cases/${createdWithTeam.data.caseId}`,rm)).status,200);assert.ok((await request('/api/notifications',rm)).data.items.some(n=>n.caseId===createdWithTeam.data.caseId));
 const editPath=`/api/users/${accounts.CP.id}`;
 assert.equal((await request(editPath,ae,'PATCH',{name:'Unauthorized'})).status,403);
 assert.equal((await request(editPath,md,'PATCH',{email:'invalid'})).status,400);
 const edited=await request(editPath,md,'PATCH',{name:'Updated Partner',email:'updated@example.test',employeeId:'cp-updated',mobile:'9876543211'});assert.equal(edited.status,200,JSON.stringify(edited.data));
 const savedAccount=await ProcessUserModel.findById(accounts.CP.id).lean();assert.equal(savedAccount.name,'Updated Partner');assert.equal(savedAccount.email,'updated@example.test');assert.equal(savedAccount.employeeId,'CP-UPDATED');assert.equal(savedAccount.mobile,'9876543211');
 assert.equal((await request('/api/auth/login',null,'POST',{email:'CP-UPDATED',password:'password-test-123'})).status,200);
 console.log('Partner identity storage, assignment, isolation, notifications and reassignment checks passed');
}finally{if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}
