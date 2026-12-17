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
 for(const role of ['AH','AE','BH','ABDH','CP','RM','BE','VDR','OH','AOH','OE'])users[role]=await ProcessUserModel.create({name:role,email:`${role.toLowerCase()}@discom.test`,role,passwordHash});
 const other=await ProcessUserModel.create({name:'Other CP',email:'other@discom.test',role:'CP',passwordHash});
 async function create(name,state){const c=await ProcessCustomerModel.create({customerName:name,customerCode:name,mobileNumber:'9999999999',importKey:name,siteAddress:'Site <script>',district:'District',state,requiredCapacityKW:3,createdBy:users.AH.id});return ProcessCaseModel.create({customer:c.id,customerSource:'PROCESS',status:'DCR_DONE',assignedCP:other.id,assignedVendor:users.VDR.id})}
 const cg=await create('CG Customer','Chhattisgarh'),od=await create('Odisha Customer','Odisha');
 server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener))});const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,token,body,contentType){const response=await fetch(base+path,{method:contentType?'PUT':body?'POST':'GET',headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':contentType||'application/json'}:{})},...(body?{body:contentType?body:JSON.stringify(body)}:{})});return {status:response.status,data:await response.json().catch(()=>null)}}
 async function login(email){const response=await req('/api/auth/login',null,{email,password:'password-test-123'});assert.equal(response.status,200);return response.data.token}
 const tokens={};for(const role of Object.keys(users))tokens[role]=await login(`${role.toLowerCase()}@discom.test`);tokens.other=await login('other@discom.test');
 const quoteCase=await create('Quotation Assignment','Odisha');quoteCase.status='ADMIN_REVIEW';await quoteCase.save();
 assert.equal((await req(`/api/cases/${quoteCase.id}/assign`,tokens.AH,{role:'AE',userId:users.AE.id})).status,400);
 quoteCase.status='QUOTATION_SENT';await quoteCase.save();
 for(const role of ['CP','RM'])assert.equal((await req(`/api/cases/${quoteCase.id}/assign`,tokens.AH,{role,userId:users[role].id})).status,400);
 assert.equal((await req(`/api/cases/${quoteCase.id}/assign`,tokens.AH,{role:'AE',userId:users.AE.id})).status,200);
 assert.equal((await req(`/api/cases/${quoteCase.id}`,tokens.AE)).status,200);
 assert.equal((await req(`/api/cases/${quoteCase.id}/transition`,tokens.AE,{status:'LOGIN_DONE'})).status,400);
 assert.equal((await req(`/api/cases/${quoteCase.id}/transition`,tokens.AH,{status:'CUSTOMER_VERIFICATION_DONE'})).status,200);
 for(const role of ['CP','RM'])assert.equal((await req(`/api/cases/${quoteCase.id}/assign`,tokens.AH,{role,userId:users[role].id})).status,400);
 assert.equal((await req(`/api/cases/${quoteCase.id}/assign`,tokens.AH,{role:'AE',userId:users.AE.id})).status,200);
 const quoteDetail=await req(`/api/cases/${quoteCase.id}`,tokens.AE);assert.ok(quoteDetail.data.availableTransitions.includes('LOGIN_DONE'));
 // Admin Head and the assigned Admin Executive can open case documents after bank loan submission.
 const adminDocs=await ProcessCaseModel.findById(quoteCase.id);adminDocs.status='BANK_LOAN_DONE';
 for(const type of ['DIGITAL_APPROVAL_LETTER_AND_QUOTATION','VENDOR_QUOTATION','PPA_AGREEMENT'])adminDocs.documents.push({documentType:type,source:'S3',key:`test/${type}.pdf`,fileName:`${type}.pdf`,mimeType:'application/pdf',updatedBy:users.AH.id,updatedAt:new Date()});
 adminDocs.documents.push({documentType:'DISBURSEMENT_PROOF',source:'S3',key:'test/proof.pdf',fileName:'proof.pdf',mimeType:'application/pdf',updatedBy:users.AH.id,updatedAt:new Date()});
 adminDocs.attachments.push({kind:'DCR_CERTIFICATE',key:'test/dcr.pdf',uploadedBy:users.AH.id,uploadedAt:new Date()});await adminDocs.save();
 for(const role of ['AH','AE']) {const listed=await req(`/api/cases/${quoteCase.id}/documents`,tokens[role]);assert.equal(listed.status,200);for(const type of ['DIGITAL_APPROVAL_LETTER_AND_QUOTATION','VENDOR_QUOTATION','PPA_AGREEMENT']) {const doc=listed.data.find(d=>d.documentType===type);assert.ok(doc,role+' '+type);assert.equal((await req(`/api/cases/${quoteCase.id}/documents/${doc._id}`,tokens[role])).status,200);}assert.ok(!listed.data.some(d=>d.documentType==='DISBURSEMENT_PROOF'));const detail=await req(`/api/cases/${quoteCase.id}`,tokens[role]);assert.equal(detail.data.attachments.length,1);assert.equal((await req(`/api/cases/${quoteCase.id}/attachments/${detail.data.attachments[0]._id}`,tokens[role])).status,200);}
 const otherAE=await ProcessUserModel.create({name:'Other AE',email:'other-ae@discom.test',role:'AE',passwordHash});const otherAEToken=await login('other-ae@discom.test');assert.equal((await req(`/api/cases/${quoteCase.id}/documents`,otherAEToken)).status,404);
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
 assert.equal((await req(`/api/cases/${od.id}/transition`,tokens.BE,{status:'FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER'})).status,200);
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



 // Each panel exposes its own assignment, including name-change DISCOM work.
 const nameCase=await create('Name Change','Odisha'); nameCase.status='NAME_CHANGE'; nameCase.bankAssignee=users.BE.id; nameCase.bankAssigneeRole='BE'; await nameCase.save();
 assert.equal((await req(`/api/cases/${nameCase.id}/assign`,tokens.ABDH,cpAssign)).status,200);
 let panel=await req('/api/cases/page?panel=DISCOM',tokens.BH);
 let row=panel.data.items.find(item=>item._id===nameCase.id); assert.equal(row.discomAssignee.name,'CP');assert.equal(row.discomAssigneeRole,'CP');assert.equal(row.bankAssignee.name,'BE');
 assert.equal((await req(`/api/cases/${nameCase.id}/transition`,tokens.CP,{status:'NAME_DOCUMENT_SUBMITTED_TO_DISCOM'})).status,200);
 assert.equal((await req(`/api/cases/${nameCase.id}/assign`,tokens.BH,{...beAssign,reason:'DISCOM reassignment'})).status,200);
 panel=await req('/api/cases/page?panel=DISCOM',tokens.ABDH);row=panel.data.items.find(item=>item._id===nameCase.id);assert.equal(row.discomAssignee.name,'BE');assert.equal(row.discomAssigneeRole,'BE');
 assert.notEqual((await req(`/api/cases/${nameCase.id}/transition`,tokens.CP,{status:'NAME_CHANGE_IN_PROCESS',remark:'Follow-up'})).status,200);
 assert.equal((await req(`/api/cases/${nameCase.id}/transition`,tokens.BE,{status:'NAME_CHANGE_IN_PROCESS',remark:'Follow-up'})).status,200);
 // The assigned executive records follow-up notes, inspection, and the state-specific outcome.
 const fileStatus='FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER';
 for (const role of ['OH','AOH','BH','BE','VDR']) {const page=await req('/api/cases/page',tokens[role]);assert.ok(!page.data.visibleStages.includes('GENERATION_METER_SENT_TO_OH'));assert.ok(!page.data.overviewStages.includes('GENERATION_METER_SENT_TO_OH'));}
 assert.equal((await req(`/api/cases/${cg.id}/transition`,tokens.CP,{status:fileStatus})).status,404);
 assert.equal((await req(`/api/cases/${cg.id}/transition`,tokens.BE,{status:fileStatus})).status,200);
 assert.equal((await req(`/api/cases/${cg.id}/notes`,tokens.BE,{remark:'Followed up with DISCOM'})).status,201);
 assert.equal((await req(`/api/cases/${cg.id}/transition`,tokens.BE,{status:'GENERATION_METER_ISSUED'})).status,400);
 assert.equal((await req(`/api/cases/${cg.id}/transition`,tokens.BE,{status:'INSPECTION_DONE'})).status,200);
 const cgDetail=await req(`/api/cases/${cg.id}`,tokens.BE); assert.deepEqual(cgDetail.data.availableTransitions,['GENERATION_METER_ISSUED']);
 assert.equal((await req(`/api/cases/${cg.id}/transition`,tokens.BE,{status:'GENERATION_METER_INSTALLATION_DONE'})).status,400);
 assert.equal((await req(`/api/cases/${cg.id}/transition`,tokens.BE,{status:'GENERATION_METER_ISSUED'})).status,200);
 for(const role of ['VDR','OH','AOH']) {const alerts=await req('/api/notifications',tokens[role]);assert.ok(alerts.data.items.some(n=>n.caseId===cg.id&&n.message.includes('Generation meter issued')),role);assert.equal((await req(`/api/cases/${cg.id}`,tokens[role])).status,200,role)}
 // Vendors can filter and see only their own issued-meter cases.
 const vendorPage=await req('/api/cases/page?stage=GENERATION_METER_ISSUED',tokens.VDR);
 assert.equal(vendorPage.status,200);assert.ok(vendorPage.data.visibleStages.includes('GENERATION_METER_ISSUED'));assert.ok(vendorPage.data.overviewStages.includes('GENERATION_METER_ISSUED'));assert.ok(vendorPage.data.items.some(row=>row._id===cg.id));
 const otherVendor=await ProcessUserModel.create({name:'Other Vendor',email:'other-vendor@discom.test',role:'VDR',passwordHash});
 const otherVendorToken=await login('other-vendor@discom.test');
 const otherPage=await req('/api/cases/page?stage=GENERATION_METER_ISSUED',otherVendorToken);assert.equal(otherPage.status,200);assert.ok(!otherPage.data.items.some(row=>row._id===cg.id));assert.equal((await req(`/api/cases/${cg.id}`,otherVendorToken)).status,404);
 // A previous solar installation assignment does not grant the meter task.
 const meterCase=await ProcessCaseModel.findById(cg.id);meterCase.assignedOE=users.OE._id;await meterCase.save();
 assert.equal((await req(`/api/cases/${cg.id}`,tokens.OE)).status,404);
 assert.notEqual((await req(`/api/cases/${cg.id}/transition`,tokens.BE,{status:'GENERATION_METER_INSTALLATION_DONE'})).status,200);
 const beforeMeterPage=await req('/api/cases/page?stage=GENERATION_METER_ISSUED',tokens.OH);assert.equal(beforeMeterPage.status,200);assert.ok(!beforeMeterPage.data.items.find(row=>row._id===cg.id).generationMeterAssignee);
 assert.equal((await req(`/api/cases/${cg.id}/assign`,tokens.AOH,{role:'OE',userId:users.OE.id})).status,200);
 for(const role of ['OH','AOH']) {const page=await req('/api/cases/page?stage=GENERATION_METER_ISSUED',tokens[role]);assert.equal(page.status,200);assert.equal(page.data.items.find(row=>row._id===cg.id).generationMeterAssignee.name,'OE');}
 const vendorAfterAssign=await req('/api/cases/page?stage=GENERATION_METER_ISSUED',tokens.VDR);assert.equal(vendorAfterAssign.data.items.find(row=>row._id===cg.id).generationMeterAssignee,undefined);
 const meterDetail=await req(`/api/cases/${cg.id}`,tokens.OE);assert.equal(meterDetail.status,200);assert.deepEqual(meterDetail.data.availableTransitions,['GENERATION_METER_INSTALLATION_DONE']);
 const oeAlerts=await req('/api/notifications',tokens.OE);assert.ok(oeAlerts.data.items.some(n=>n.caseId===cg.id&&n.message.includes('assigned')));
 assert.equal((await req(`/api/cases/${cg.id}/transition`,tokens.OE,{status:'GENERATION_METER_INSTALLATION_DONE'})).status,200);
 const installedCg=await req(`/api/cases/${cg.id}`,tokens.OE);assert.equal(installedCg.status,200);assert.deepEqual(installedCg.data.availableTransitions,['INVERTER_ON']);
 assert.notEqual((await req(`/api/cases/${cg.id}/transition`,tokens.BE,{status:'INVERTER_ON'})).status,200);
 assert.equal((await req(`/api/cases/${cg.id}/transition`,tokens.OE,{status:'INVERTER_ON'})).status,200);assert.equal((await req(`/api/cases/${cg.id}`,tokens.OE)).status,200);

 assert.equal((await req(`/api/cases/${od.id}/transition`,tokens.BE,{status:'INSPECTION_DONE'})).status,404);
 assert.equal((await req(`/api/cases/${od.id}/transition`,tokens.CP,{status:'INSPECTION_DONE'})).status,200);
 const odDetail=await req(`/api/cases/${od.id}`,tokens.CP);assert.deepEqual(odDetail.data.availableTransitions,['GENERATION_METER_INSTALLATION_DONE']);
 assert.equal((await req(`/api/cases/${od.id}/transition`,tokens.CP,{status:'GENERATION_METER_ISSUED'})).status,400);
 assert.equal((await req(`/api/cases/${od.id}/transition`,tokens.CP,{status:'GENERATION_METER_INSTALLATION_DONE'})).status,200);
 for(const role of ['OH','AOH']) {const odAlerts=await req('/api/notifications',tokens[role]);assert.ok(odAlerts.data.items.some(n=>n.caseId===od.id&&n.message.includes('Generation meter installation completed')),role);assert.equal((await req(`/api/cases/${od.id}`,tokens[role])).status,200,role);}
 assert.equal((await req(`/api/cases/${od.id}/transition`,tokens.OE,{status:'INVERTER_ON'})).status,404);
 assert.equal((await req(`/api/cases/${od.id}/assign`,tokens.AOH,{role:'OE',userId:users.OE.id})).status,200);
 const odOeAlerts=await req('/api/notifications',tokens.OE);assert.ok(odOeAlerts.data.items.some(n=>n.caseId===od.id&&n.message.includes('assigned')));
 const odOeCase=await req(`/api/cases/${od.id}`,tokens.OE);assert.deepEqual(odOeCase.data.availableTransitions,['INVERTER_ON']);
 assert.equal((await req(`/api/cases/${od.id}/transition`,tokens.OE,{status:'INVERTER_ON'})).status,200);

 // Assigned users see one PPA, preferring the newest PDF over older HTML records.
 const duplicate=await create('PPA Duplicate','Chhattisgarh');
 const one=await req(`/api/cases/${duplicate.id}/ppa`,tokens.BH,{city:'Raipur',bpNumber:'FIRST',agreementDate:'2026-12-16'});assert.equal(one.status,201);
 const second=await req(`/api/cases/${duplicate.id}/ppa`,tokens.BH,{city:'Raipur',bpNumber:'SECOND',agreementDate:'2026-12-16'});assert.equal(second.status,201);
 const storedDuplicate=await ProcessCaseModel.findById(duplicate.id);
 storedDuplicate.documents.push({documentType:'PPA_AGREEMENT',source:'S3',key:'legacy.html',fileName:'Power Purchase Agreement.html',mimeType:'text/html',updatedBy:users.BH.id,updatedAt:new Date(Date.now()+10000)});await storedDuplicate.save();
 assert.equal((await req(`/api/cases/${duplicate.id}/assign`,tokens.BH,cpAssign)).status,200);
 const cpList=await req(`/api/cases/${duplicate.id}/documents`,tokens.CP);const cpPpas=cpList.data.filter(d=>d.documentType==='PPA_AGREEMENT');assert.equal(cpPpas.length,1);assert.equal(cpPpas[0]._id,second.data.documentId);
 assert.equal((await req(`/api/cases/${duplicate.id}/assign`,tokens.BH,{...beAssign,reason:'Reassigned'})).status,200);
 const beList=await req(`/api/cases/${duplicate.id}/documents`,tokens.BE);const bePpas=beList.data.filter(d=>d.documentType==='PPA_AGREEMENT');assert.equal(bePpas.length,1);assert.equal(bePpas[0]._id,second.data.documentId);
 assert.equal((await ProcessCaseModel.findById(duplicate.id)).documents.filter(d=>d.documentType==='PPA_AGREEMENT').length,3);
 // A case that only has a legacy HTML agreement remains usable.
 const onlyOld=await create('PPA Legacy Only','Chhattisgarh');
 onlyOld.documents.push({documentType:'PPA_AGREEMENT',source:'S3',key:'only-legacy.html',fileName:'Power Purchase Agreement.html',mimeType:'text/html',updatedBy:users.BH.id,updatedAt:new Date()});await onlyOld.save();
 assert.equal((await req(`/api/cases/${onlyOld.id}/assign`,tokens.BH,cpAssign)).status,200);
 const legacyList=await req(`/api/cases/${onlyOld.id}/documents`,tokens.CP);assert.equal(legacyList.data.filter(d=>d.documentType==='PPA_AGREEMENT').length,1);
 console.log('DISCOM state documents, prerequisites, assignments, access and notifications passed');
} finally {if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}
