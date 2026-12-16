if(process.env.PROCESS_HUB_ALLOW_LOCAL_TEST!=='1')throw new Error('Local test opt-in required');
import assert from 'node:assert/strict'; import bcrypt from 'bcryptjs';
process.env.MONGODB_URI='mongodb://127.0.0.1:27160';process.env.PROCESS_DATABASE_NAME=`discom_test_${process.pid}`;process.env.MANAGEMENT_DATABASE_NAME=`discom_management_${process.pid}`;process.env.JWT_SECRET='local-discom-test-secret-at-least-32-characters';process.env.PROCESS_S3_BUCKET='fake-test-bucket';process.env.AWS_REGION='us-east-1';process.env.AWS_ACCESS_KEY_ID='local-test';process.env.AWS_SECRET_ACCESS_KEY='local-test-secret';process.env.LOG_LEVEL='silent';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');
const {ProcessUserModel}=await import('../dist/process/process-user.model.js');
const {ProcessCustomerModel}=await import('../dist/models/process-customer.model.js');
const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');
const {s3}=await import('../dist/controllers/api.shared.js');
const {app}=await import('../dist/app.js');
const objects=new Map(); s3.send=async command=>{if(command.constructor.name==='PutObjectCommand')objects.set(command.input.Key,command.input);if(command.constructor.name==='DeleteObjectCommand')objects.delete(command.input.Key);return {}};
await connectDatabase();let server;
try {
 const passwordHash=await bcrypt.hash('password-test-123',4),users={};
 for(const role of ['AH','BH','ABDH','CP','BE'])users[role]=await ProcessUserModel.create({name:role,email:`${role.toLowerCase()}@discom.test`,role,passwordHash});
 const other=await ProcessUserModel.create({name:'Other CP',email:'other@discom.test',role:'CP',passwordHash});
 async function create(name,state){const c=await ProcessCustomerModel.create({customerName:name,customerCode:name,mobileNumber:'9999999999',importKey:name,siteAddress:'Site <script>',district:'District',state,requiredCapacityKW:3,createdBy:users.AH.id});return ProcessCaseModel.create({customer:c.id,customerSource:'PROCESS',status:'DCR_DONE',assignedCP:other.id})}
 const cg=await create('CG Customer','Chhattisgarh'),od=await create('Odisha Customer','Odisha');
 server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener))});const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,token,body,contentType){const response=await fetch(base+path,{method:contentType?'PUT':body?'POST':'GET',headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':contentType||'application/json'}:{})},...(body?{body:contentType?body:JSON.stringify(body)}:{})});return {status:response.status,data:await response.json().catch(()=>null)}}
 async function login(email){const response=await req('/api/auth/login',null,{email,password:'password-test-123'});assert.equal(response.status,200);return response.data.token}
 const tokens={};for(const role of Object.keys(users))tokens[role]=await login(`${role.toLowerCase()}@discom.test`);tokens.other=await login('other@discom.test');
 const cpAssign={role:'CP',userId:users.CP.id};const beAssign={role:'BE',userId:users.BE.id};
 assert.equal((await req(`/api/cases/${cg.id}/assign`,tokens.BH,cpAssign)).status,400);
 assert.equal((await req(`/api/cases/${cg.id}/transition`,tokens.BH,{status:'NET_METERING_IN_PROCESS'})).status,400);
 assert.equal((await req(`/api/cases/${od.id}/assign`,tokens.ABDH,beAssign)).status,400);
 assert.equal((await req(`/api/cases/${od.id}/odisha-inspection`,tokens.CP,Buffer.from('%PDF-1.4\ninspection\n%%EOF'),'application/pdf')).status,403);
 const ppa=await req(`/api/cases/${cg.id}/ppa`,tokens.BH,{city:'Raipur',bpNumber:'12345',agreementDate:'2026-12-16'});assert.equal(ppa.status,201,JSON.stringify(ppa.data));
 assert.equal((await req(`/api/cases/${od.id}/odisha-inspection`,tokens.ABDH,Buffer.from('invalid-pdf-content'),'application/pdf')).status,400);
 const report=await req(`/api/cases/${od.id}/odisha-inspection`,tokens.ABDH,Buffer.from('%PDF-1.4\ninspection\n%%EOF'),'application/pdf');assert.equal(report.status,201,JSON.stringify(report.data));
 const reportFile=[...objects.values()].find(o=>o.ContentType==='application/pdf');assert.ok(reportFile);assert.ok(reportFile.Body.toString().startsWith('%PDF-'));
 assert.equal((await req(`/api/cases/${cg.id}/assign`,tokens.BH,cpAssign)).status,200);
 assert.equal((await req(`/api/cases/${od.id}/assign`,tokens.ABDH,beAssign)).status,200);
 assert.equal((await req(`/api/cases/${od.id}/transition`,tokens.BE,{status:'NET_METERING_IN_PROCESS'})).status,200);
 const saved=await ProcessCaseModel.findById(cg.id).lean();assert.equal(saved.assignedCP.toString(),other.id);assert.equal(saved.discomAssignee.toString(),users.CP.id);
 for(const [item,role,doc] of [[cg,'CP',ppa],[od,'BE',report]]){const path=`/api/cases/${item.id}`;const page=await req('/api/cases/page?panel=DISCOM',tokens[role]);assert.ok(page.data.items.some(row=>row._id===item.id),role);const docs=await req(`${path}/documents`,tokens[role]);assert.ok(docs.data.some(d=>d._id===doc.data.documentId),role);assert.equal((await req(`${path}/documents/${doc.data.documentId}`,tokens[role])).status,200);const alerts=await req('/api/notifications',tokens[role]);assert.ok(alerts.data.items.some(n=>n.caseId===item.id&&n.message.includes('assigned')),role)}
 const download=await req(`/api/cases/${cg.id}/documents/${ppa.data.documentId}?download=1`,tokens.CP);assert.equal(download.status,200);assert.match(new URL(download.data.url).searchParams.get('response-content-disposition'),/^attachment;.*pdf/);
 const updated=await req(`/api/cases/${cg.id}/assign`,tokens.BH,{...beAssign,reason:'Task reassigned'});assert.equal(updated.status,200);
 assert.equal((await req(`/api/cases/${cg.id}/documents/${ppa.data.documentId}?download=1`,tokens.CP)).status,404);
 const beDownload=await req(`/api/cases/${cg.id}/documents/${ppa.data.documentId}?download=1`,tokens.BE);assert.equal(beDownload.status,200);assert.match(new URL(beDownload.data.url).searchParams.get('response-content-disposition'),/^attachment;.*pdf/);
 const otherDocs=await req(`/api/cases/${cg.id}/documents`,tokens.other);assert.equal(otherDocs.status,200);assert.ok(!otherDocs.data.some(d=>d._id===ppa.data.documentId));assert.equal((await req(`/api/cases/${cg.id}/documents/${ppa.data.documentId}`,tokens.other)).status,404);

 // Old cases may have only the bank assignment; it grants the assigned person access until a DISCOM task is assigned.
 const bankLegacy=await create('Bank Legacy','Chhattisgarh');
 const bankPpa=await req(`/api/cases/${bankLegacy.id}/ppa`,tokens.BH,{city:'Raipur',bpNumber:'BANK1',agreementDate:'2026-12-16'});assert.equal(bankPpa.status,201);
 const bankStored=await ProcessCaseModel.findById(bankLegacy.id);bankStored.bankAssignee=users.CP._id;bankStored.bankAssigneeRole='CP';await bankStored.save();
 assert.equal((await req(`/api/cases/${bankLegacy.id}/documents/${bankPpa.data.documentId}`,tokens.CP)).status,200);
 assert.equal((await req(`/api/cases/${bankLegacy.id}/documents/${bankPpa.data.documentId}`,tokens.other)).status,404);
 // An explicit later DISCOM assignment takes precedence over the bank assignment.
 const task=await req(`/api/cases/${bankLegacy.id}/assign`,tokens.BH,beAssign);assert.equal(task.status,200);
 assert.equal((await req(`/api/cases/${bankLegacy.id}/documents/${bankPpa.data.documentId}`,tokens.CP)).status,404);
 assert.equal((await req(`/api/cases/${bankLegacy.id}/documents/${bankPpa.data.documentId}`,tokens.BE)).status,200);
 // A recorded pre-migration post-DCR task is also recognised, with the latest task winning.
 const legacy=await create('Recorded Legacy','Chhattisgarh');
 const legacyPpa=await req(`/api/cases/${legacy.id}/ppa`,tokens.BH,{city:'Raipur',bpNumber:'OLD1',agreementDate:'2026-12-16'});assert.equal(legacyPpa.status,201);
 const legacyStored=await ProcessCaseModel.findById(legacy.id);legacyStored.assignedBE=users.BE._id;legacyStored.bankAssignee=users.CP._id;legacyStored.bankAssigneeRole='CP';
 legacyStored.history.push({kind:'STATUS',actor:users.BH._id,actorName:'BH',actorRole:'BH',toStatus:'DCR_DONE',at:new Date()});
 legacyStored.history.push({kind:'ASSIGNMENT',actor:users.BH._id,actorName:'BH',actorRole:'BH',after:{role:'BE',userId:users.BE.id},at:new Date()});await legacyStored.save();
 assert.equal((await req(`/api/cases/${legacy.id}/documents/${legacyPpa.data.documentId}`,tokens.BE)).status,200);
 assert.equal((await req(`/api/cases/${legacy.id}/documents/${legacyPpa.data.documentId}`,tokens.CP)).status,404);
 // Reassignment remains possible after the case advances beyond DCR.
 const later=await req(`/api/cases/${od.id}/assign`,tokens.BH,{...cpAssign,reason:'Reassign DISCOM task'});assert.equal(later.status,200,JSON.stringify(later.data));
 assert.equal((await req(`/api/cases/${od.id}/documents/${report.data.documentId}`,tokens.CP)).status,200);
 assert.equal((await req(`/api/cases/${od.id}/documents/${report.data.documentId}`,tokens.BE)).status,404);
 console.log('DISCOM state documents, prerequisites, assignments, access and notifications passed');
} finally {if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}
