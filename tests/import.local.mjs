// Run only while a disposable local mongod is listening on 127.0.0.1:27091.
if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Explicitly opt in with PROCESS_HUB_ALLOW_LOCAL_TEST=1');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import { Readable } from 'node:stream';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
const objects = new Map(); let failStorage = false;
S3Client.prototype.send = async function(command) {
 if (command instanceof GetObjectCommand) {const object=objects.get(command.input.Key);if(!object)throw new Error('Missing object');return {Body:Readable.from([object.bytes]),ContentLength:object.bytes.length};}
 if (!(command instanceof PutObjectCommand)) throw new Error('Unexpected S3 operation');
 if (failStorage) throw new Error('Synthetic S3 failure');
 objects.set(command.input.Key, {bytes:Buffer.from(command.input.Body),type:command.input.ContentType,metadata:command.input.Metadata}); return {};
};
process.env.PROCESS_S3_BUCKET='synthetic-test-bucket';process.env.AWS_REGION='us-east-1';
process.env.MONGODB_URI='mongodb://127.0.0.1:27091';
process.env.PROCESS_DATABASE_NAME=`process_hub_import_test_${process.pid}`;
process.env.MANAGEMENT_DATABASE_NAME='management_import_test';
process.env.JWT_SECRET='local-test-secret-with-at-least-32-characters';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');
const {app}=await import('../dist/app.js');
const {ProcessUserModel}=await import('../dist/process/process-user.model.js');
const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');
const {ProcessCustomerModel}=await import('../dist/models/process-customer.model.js');
const {ImportJobModel}=await import('../dist/models/import-job.model.js');
const {CustomerModel}=await import('../dist/models/customer.model.js');
await connectDatabase();
let server;
try{
 await Promise.all([ProcessUserModel.createIndexes(),ProcessCaseModel.createIndexes(),ProcessCustomerModel.createIndexes()]);
 await ProcessUserModel.create({name:'Test MD',email:'md@example.test',passwordHash:await bcrypt.hash('password-test-123',4),role:'MD'});
 await ProcessUserModel.create({name:'Test BH',email:'bh@example.test',passwordHash:await bcrypt.hash('password-test-123',4),role:'BH'});
 await ProcessUserModel.create({name:'Test AH',email:'ah@example.test',passwordHash:await bcrypt.hash('password-test-123',4),role:'AH'});
 await ProcessUserModel.create({name:'Test BE',email:'be@example.test',passwordHash:await bcrypt.hash('password-test-123',4),role:'BE'});
 const cp=await ProcessUserModel.create({name:'Test CP',email:'cp@example.test',passwordHash:await bcrypt.hash('password-test-123',4),role:'CP'});
 const rm=await ProcessUserModel.create({name:'Test RM',email:'rm@example.test',passwordHash:await bcrypt.hash('password-test-123',4),role:'RM'});
 const ae1=await ProcessUserModel.create({name:'AE One',email:'ae1@example.test',passwordHash:await bcrypt.hash('password-test-123',4),role:'AE'});
 const ae2=await ProcessUserModel.create({name:'AE Two',email:'ae2@example.test',passwordHash:await bcrypt.hash('password-test-123',4),role:'AE'});
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,method='GET',body,token,headers={}){const r=await fetch(base+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...headers},...(body?{body}: {})});const result=r.status===204?null:await r.json();return {status:r.status,result}}
 async function login(email){const r=await req('/api/auth/login','POST',JSON.stringify({email,password:'password-test-123'}),null,{'Content-Type':'application/json'});assert.equal(r.status,200);return r.result.token}
 const md=await login('md@example.test'),be=await login('be@example.test'),ah=await login('ah@example.test'),bh=await login('bh@example.test'),aeOne=await login('ae1@example.test'),aeTwo=await login('ae2@example.test');
 const template=await fetch(`${base}/api/imports/customers/template`,{headers:{Authorization:`Bearer ${md}`}});assert.equal(template.status,200);assert.ok((await template.arrayBuffer()).byteLength>0);
 const wb=new ExcelJS.Workbook(),sheet=wb.addWorksheet('Customers');sheet.addRow(['Customer Name','Customer Mobile No.','Capacity','AADHAR CARD FRONT','CHANNEL PARTNER EMAIL','RELATIONSHIP MANAGER EMAIL','PAYMENT MODE']);sheet.addRow(['Test User','9999999999','2 kW','https://drive.google.com/open?id=original','cp@example.test','rm@example.test','Cash']);
 const bytes=Buffer.from(await wb.xlsx.writeBuffer()),ct={'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
 const denied=await req('/api/imports/customers/preview','POST',bytes,be,ct);assert.equal(denied.status,403);
 const preview=await req('/api/imports/customers/preview','POST',bytes,md,ct);assert.equal(preview.status,200);assert.equal(preview.result.rows[0].errors.length,0);
 failStorage=true;assert.equal((await req('/api/imports/customers/confirm','POST',bytes,md,{...ct,'x-workbook-sha256':preview.result.sha256})).status,503);assert.equal(await ProcessCustomerModel.countDocuments({customerName:'Test User'}),0);failStorage=false;
 const confirm=await req('/api/imports/customers/confirm','POST',bytes,md,{...ct,'x-workbook-sha256':preview.result.sha256});assert.equal(confirm.status,200);assert.equal(confirm.result.results[0].status,'IMPORTED');
 const importedCustomer=await ProcessCustomerModel.findOne({customerName:'Test User'});assert.equal(importedCustomer.paymentMode,'Cash');const importedCase=await ProcessCaseModel.findOne({customer:importedCustomer._id});assert.equal(String(importedCase.assignedCP),String(cp._id));assert.equal(String(importedCase.assignedRM),String(rm._id));
 const job=await req(`/api/imports/customers/jobs/${confirm.result.jobId}`,'GET',null,md);assert.equal(job.status,200);assert.equal(job.result.imported,1);assert.equal(job.result.status,'COMPLETED');assert.equal(job.result.workbookStorageStatus,'STORED');assert.equal(job.result.workbookStorageKey,undefined);assert.equal(objects.size,1);const saved=[...objects.values()][0];assert.deepEqual(saved.bytes,bytes);assert.equal(saved.type,ct['Content-Type']);assert.equal(saved.metadata.sha256,preview.result.sha256);assert.equal(saved.metadata.scan,undefined);
 assert.equal((await req(`/api/imports/customers/jobs/${confirm.result.jobId}`,'GET',null,be)).status,403);
 const savedPreview=await req(`/api/imports/customers/jobs/${confirm.result.jobId}/preview`,'GET',null,md);assert.equal(savedPreview.status,200);assert.equal(savedPreview.result.rows[0].customer.customerName,'Test User');assert.equal(savedPreview.result.rows[0].status,'IMPORTED');assert.deepEqual(savedPreview.result.rows[0].documentTypes,['AADHAAR_FRONT']);assert.equal(JSON.stringify(savedPreview.result).includes('drive.google.com'),false);
 assert.equal((await req(`/api/imports/customers/jobs/${confirm.result.jobId}/preview`,'GET',null,be)).status,403);
 saved.bytes=Buffer.from('tampered');assert.equal((await req(`/api/imports/customers/jobs/${confirm.result.jobId}/preview`,'GET',null,md)).status,503);saved.bytes=bytes;

 const pcUser=await ProcessUserModel.create({name:'Test PC',email:'pc@example.test',passwordHash:await bcrypt.hash('password-test-123',4),role:'PC'});const pc=await login('pc@example.test');assert.equal((await req(`/api/imports/customers/jobs/${confirm.result.jobId}/preview`,'GET',null,pc)).status,404);
 await ImportJobModel.insertMany(Array.from({length:75},(_,i)=>({workbookSha256:'a'.repeat(64),createdBy:pcUser._id,status:'COMPLETED',createdAt:new Date(i<65?'2025-02-15T12:00:00Z':'2025-02-16T12:00:00Z')})));
 let cursor,ids=[];do{const q=new URLSearchParams({limit:'20',from:'2025-02-15',to:'2025-02-15'});if(cursor)q.set('cursor',cursor);const page=await req(`/api/imports/customers/jobs/page?${q}`,'GET',null,pc);assert.equal(page.status,200);ids.push(...page.result.items.map(j=>j._id));cursor=page.result.nextCursor;}while(cursor);assert.equal(ids.length,65);assert.equal(new Set(ids).size,65);
 const scoped=await req('/api/imports/customers/jobs/page?limit=100','GET',null,pc);assert.equal(scoped.result.items.length,75);assert.ok(scoped.result.items.every(j=>j.createdBy===pcUser.id));
 assert.equal((await req('/api/imports/customers/jobs/page','GET',null,be)).status,403);assert.equal((await req('/api/imports/customers/jobs/page?from=2025-02-30','GET',null,md)).status,400);assert.equal((await req('/api/imports/customers/jobs/page?from=2025-03-01&to=2025-02-01','GET',null,md)).status,400);assert.equal((await req('/api/imports/customers/jobs/page?cursor=bad','GET',null,md)).status,400);

 const retry=await req('/api/imports/customers/confirm','POST',bytes,md,{...ct,'x-workbook-sha256':preview.result.sha256});assert.equal(retry.result.results[0].status,'DUPLICATE');
 const report=await fetch(`${base}/api/imports/customers/jobs/${retry.result.jobId}/errors.csv`,{headers:{Authorization:`Bearer ${md}`}});assert.equal(report.status,200);assert.match(await report.text(),/DUPLICATE/);
 const listing=await req('/api/cases/page','GET',null,md);assert.equal(listing.result.items[0].customer.customerName,'Test User');assert.equal(listing.result.items[0].documents,undefined);
 const caseId=listing.result.items[0]._id;
 const importedSearch=await req('/api/customers?q=Test%20User','GET',null,md);assert.equal(importedSearch.status,200);const processMatch=importedSearch.result.find(item=>item.customerName==='Test User');assert.equal(processMatch.customerSource,'PROCESS');assert.equal(processMatch.caseId,caseId);
 const byMobile=await req('/api/customers?q=9999999999','GET',null,md);assert.ok(byMobile.result.some(item=>item.caseId===caseId));
 const literalSearch=await req('/api/customers?q=Test.','GET',null,md);assert.equal(literalSearch.result.some(item=>item.customerName==='Test User'),false);
 assert.equal((await req('/api/customers?q=Test','GET',null,be)).status,403);
 const management=await CustomerModel.collection.insertOne({customerName:'Synthetic Management Customer',customerCode:'MGT-TEST',mobileNumber:'9876500000'});
 const managementSearch=await req('/api/customers?q=MGT-TEST','GET',null,md);assert.equal(managementSearch.result[0].customerSource,'MANAGEMENT');assert.equal(managementSearch.result[0].caseId,null);
 const createdCase=await req('/api/cases','POST',JSON.stringify({customerId:management.insertedId.toString()}),md,{'Content-Type':'application/json'});assert.equal(createdCase.status,201);
 const linkedSearch=await req('/api/customers?q=MGT-TEST','GET',null,md);assert.equal(linkedSearch.result[0].caseId,createdCase.result._id);

 const json={'Content-Type':'application/json'};
 assert.equal((await req(`/api/cases/${caseId}`,'GET',null,aeOne)).status,404);
 assert.equal((await req(`/api/cases/${caseId}/assign`,'POST',JSON.stringify({role:'AE',userId:ae1.id}),ah,json)).status,400);
 assert.equal((await req(`/api/cases/${caseId}/review`,'POST',JSON.stringify({customerVerified:true}),ah,json)).status,200);
 assert.equal((await req(`/api/cases/${caseId}/assign`,'POST',JSON.stringify({role:'AE',userId:ae1.id}),ah,json)).status,200);
 for(const principal of [ah,md,aeOne]){const page=await req('/api/cases/page','GET',null,principal);const found=page.result.items.find(item=>item._id===caseId);assert.equal(found.assignedAE.name,'AE One');assert.equal(found.status,'ADMIN_REVIEW');assert.equal(found.assignedAE.email,undefined);const detail=await req(`/api/cases/${caseId}`,'GET',null,principal);assert.equal(detail.status,200);assert.equal(detail.result.assignedAE.name,'AE One');assert.equal(detail.result.status,'ADMIN_REVIEW');}
 assert.equal((await req(`/api/cases/${caseId}`,'GET',null,aeTwo)).status,404);
 assert.equal((await req(`/api/cases/${caseId}/assign`,'POST',JSON.stringify({role:'AE',userId:ae2.id}),ah,json)).status,400);
 assert.equal((await req(`/api/cases/${caseId}/assign`,'POST',JSON.stringify({role:'AE',userId:ae2.id,reason:'Workload reassignment'}),ah,json)).status,200);
 assert.equal((await req(`/api/cases/${caseId}`,'GET',null,aeOne)).status,404);
 assert.equal((await req(`/api/cases/${caseId}`,'GET',null,aeTwo)).result.assignedAE.name,'AE Two');
 assert.equal((await req('/api/cases/page','GET',null,aeOne)).result.items.some(item=>item._id===caseId),false);
 assert.equal((await req('/api/cases/page','GET',null,aeTwo)).result.items.find(item=>item._id===caseId).status,'ADMIN_REVIEW');
 const reassignedDetail=await req(`/api/cases/${caseId}`,'GET',null,md);const assignments=reassignedDetail.result.history.filter(entry=>entry.kind==='ASSIGNMENT');assert.equal(assignments[0].before.userName,'Unassigned');assert.equal(assignments[0].after.userName,'AE One');assert.equal(assignments[1].before.userName,'AE One');assert.equal(assignments[1].after.userName,'AE Two');assert.equal(assignments[1].actorName,'Test AH');assert.equal(assignments[1].actorRole,'AH');
 const missingId=new (await import('mongoose')).Types.ObjectId();await ProcessCaseModel.updateOne({_id:caseId},{$push:{history:{kind:'ASSIGNMENT',actor:ae1._id,before:{role:'AE',userId:ae1.id},after:{role:'AE',userId:missingId.toString()},at:new Date()}}});
 const legacyDetail=await req(`/api/cases/${caseId}`,'GET',null,md);const legacy=legacyDetail.result.history.find(entry=>entry.kind==='ASSIGNMENT'&&entry.after?.userId===missingId.toString());assert.equal(legacy.before.userName,'AE One');assert.equal(legacy.after.userName,'Unknown user');assert.equal(legacy.before.userId,ae1.id);
 const timeline=await req(`/api/cases/${caseId}/timeline`,'GET',null,md);const timelineEntry=timeline.result.items.find(entry=>entry.kind==='ASSIGNMENT'&&entry.after?.userId===missingId.toString());assert.equal(timelineEntry.before.userName,'AE One');assert.equal(timelineEntry.after.userName,'Unknown user');assert.equal((await req(`/api/cases/${caseId}/timeline`,'GET',null,aeOne)).status,404);

 const bankCase=await ProcessCaseModel.create({customer:new (await import('mongoose')).Types.ObjectId(),customerSource:'PROCESS',status:'BANK_LOAN',assignedAE:ae2._id});
 const bankList=await req('/api/cases/page','GET',null,bh);assert.equal(bankList.result.items.find(item=>item._id===bankCase.id).assignedAE.name,'AE Two');
 const bankDetail=await req(`/api/cases/${bankCase.id}`,'GET',null,bh);assert.equal(bankDetail.status,200);assert.equal(bankDetail.result.assignedAE.name,'AE Two');
 assert.equal((await req(`/api/cases/${caseId}`,'GET',null,bh)).status,200);

 const deniedDoc=await req(`/api/cases/${caseId}/documents`,'GET',null,be);assert.equal(deniedDoc.status,404);
 const docs=await req(`/api/cases/${caseId}/documents`,'GET',null,md);assert.equal(docs.result.length,1);
 const review=await req(`/api/cases/${caseId}/review`,'POST',JSON.stringify({documentId:docs.result[0]._id,decision:'VERIFIED'}),md,{'Content-Type':'application/json'});assert.equal(review.status,200);
 const reviewed=await req(`/api/cases/${caseId}/documents`,'GET',null,md);assert.equal(reviewed.result[0].verificationStatus,'VERIFIED');
 const first=await req(`/api/cases/${caseId}/documents/${docs.result[0]._id}`,'GET',null,md);assert.match(first.result.url,/original/);
 const bad=await req(`/api/cases/${caseId}/documents/AADHAAR_FRONT/link`,'PUT',JSON.stringify({url:'https://drive.google.com.evil.example/file'}),md,{'Content-Type':'application/json'});assert.equal(bad.status,400);
 const replacement=await req(`/api/cases/${caseId}/documents/AADHAAR_FRONT/link`,'PUT',JSON.stringify({url:'https://drive.google.com/open?id=replacement'}),md,{'Content-Type':'application/json'});assert.equal(replacement.status,200);
 const after=await req(`/api/cases/${caseId}/documents`,'GET',null,md);assert.equal(after.result.length,1);assert.notEqual(after.result[0]._id,docs.result[0]._id);
 assert.equal(after.result[0].verificationStatus,'PENDING');
 const old=await req(`/api/cases/${caseId}/documents/${docs.result[0]._id}`,'GET',null,md);assert.equal(old.status,404);
 const latest=await req(`/api/cases/${caseId}/documents/${after.result[0]._id}`,'GET',null,md);assert.match(latest.result.url,/replacement/);
 const invalid=await req('/api/process-customers','POST',JSON.stringify({customerName:'Manual Customer',mobileNumber:'9876543210',documents:[{documentType:'PAN',url:'https://drive.google.com.evil.test/file'}]}),md,json);assert.equal(invalid.status,400);assert.equal(await ProcessCustomerModel.countDocuments({customerName:'Manual Customer'}),0);
 const manual=await req('/api/process-customers','POST',JSON.stringify({customerName:'Manual Customer',mobileNumber:'9876543210',state:'Karnataka',email:'sample@example.test',remark:'Synthetic',documents:[{documentType:'PAN',url:'https://drive.google.com/file/d/test'}]}),md,json);assert.equal(manual.status,201);
 const manualDocs=await req(`/api/cases/${manual.result.caseId}/documents`,'GET',null,md);assert.equal(manualDocs.result.length,1);assert.equal(manualDocs.result[0].documentType,'PAN');assert.equal(manualDocs.result[0].verificationStatus,'PENDING');
 const manualCustomer=await ProcessCustomerModel.findById(manual.result.customer.id).lean();assert.equal(manualCustomer.state,'Karnataka');assert.equal(manualCustomer.email,'sample@example.test');assert.equal(manualCustomer.remark,'Synthetic');
 const invalidDuplicate=await req('/api/process-customers','POST',JSON.stringify({customerName:'Other Manual',mobileNumber:'9876543212',documents:[{documentType:'PAN',url:'https://drive.google.com/file/d/a'},{documentType:'PAN',url:'https://drive.google.com/file/d/b'}]}),md,json);assert.equal(invalidDuplicate.status,400);

 const duplicate=await req('/api/process-customers','POST',JSON.stringify({customerName:'Manual Customer',mobileNumber:'9876543210'}),md,{'Content-Type':'application/json'});assert.equal(duplicate.status,409);
 const detail=await req(`/api/cases/${manual.result.caseId}`,'GET',null,md);assert.equal(detail.status,200);assert.equal(detail.result.customer.__v,0);
 const edit={customerName:'Manual Customer',mobileNumber:'9876543210',siteAddress:'Test village',district:'Test district',state:'Karnataka',email:'sample@example.test',remark:'Updated',requiredCapacityKW:3,expectedVersion:0};
 assert.equal((await req(`/api/cases/${manual.result.caseId}/customer`,'PATCH',JSON.stringify(edit),be,json)).status,403);
 assert.equal((await req(`/api/cases/${manual.result.caseId}/review`,'POST',JSON.stringify({customerVerified:true}),md,json)).status,200);
 assert.equal((await req(`/api/cases/${manual.result.caseId}/customer`,'PATCH',JSON.stringify(edit),md,json)).status,200);
 const updated=await req(`/api/cases/${manual.result.caseId}`,'GET',null,md);assert.equal(updated.result.customer.siteAddress,'Test village');assert.equal(updated.result.customer.editHistory.length,1);assert.equal(updated.result.customer.editHistory[0].actorRole,'MD');assert.equal(updated.result.adminReview.customerVerified,false);assert.equal(updated.result.customer.__v,1);
 assert.equal((await req(`/api/cases/${manual.result.caseId}/customer`,'PATCH',JSON.stringify(edit),md,json)).status,409);

 assert.equal((await req('/api/process-customers','POST',JSON.stringify({customerName:'Forbidden',mobileNumber:'9876543211'}),be,{'Content-Type':'application/json'})).status,403);
 await ProcessCaseModel.collection.updateOne({_id:new (await import('mongoose')).Types.ObjectId(caseId)},{$set:{createdAt:new Date('2025-02-15T23:59:59.999Z')}});
 await ProcessCaseModel.collection.updateOne({_id:new (await import('mongoose')).Types.ObjectId(manual.result.caseId)},{$set:{createdAt:new Date('2025-02-16T00:00:00.000Z')}});
 const dated=await req('/api/cases/page?from=2025-02-15&to=2025-02-15','GET',null,md);assert.equal(dated.status,200);assert.deepEqual(dated.result.items.map(i=>i._id),[caseId]);
 const nextDay=await req('/api/cases/page?from=2025-02-16&to=2025-02-16','GET',null,md);assert.equal(nextDay.status,200);assert.deepEqual(nextDay.result.items.map(i=>i._id),[manual.result.caseId]);
 assert.equal((await req('/api/cases/page?from=2025-02-30','GET',null,md)).status,400);assert.equal((await req('/api/cases/page?from=2025-03-01&to=2025-02-01','GET',null,md)).status,400);
 const hidden=await req('/api/cases/page?from=2025-02-16&to=2025-02-16','GET',null,be);assert.equal(hidden.status,200);assert.equal(hidden.result.items.length,0);

 console.log('Disposable MongoDB import, duplicate retry, document replacement, and role isolation checks passed.');
}finally{if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase();}
