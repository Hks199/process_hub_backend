if(process.env.PROCESS_HUB_ALLOW_LOCAL_TEST!=='1')throw new Error('Local test opt-in required');
import assert from 'node:assert/strict';import bcrypt from 'bcryptjs';
process.env.MONGODB_URI='mongodb://127.0.0.1:27160';process.env.PROCESS_DATABASE_NAME=`bank_flow_test_${process.pid}`;process.env.MANAGEMENT_DATABASE_NAME=`bank_flow_management_${process.pid}`;process.env.JWT_SECRET='name-loop-local-test-secret-at-least-32';process.env.LOG_LEVEL='silent';process.env.AWS_REGION='ap-southeast-2';process.env.PROCESS_S3_BUCKET='local-test-bucket';process.env.AWS_ACCESS_KEY_ID='LOCALTEST';process.env.AWS_SECRET_ACCESS_KEY='LOCALTESTSECRET';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');const {ProcessUserModel}=await import('../dist/process/process-user.model.js');const {ProcessCustomerModel}=await import('../dist/models/process-customer.model.js');const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');const {s3}=await import('../dist/controllers/api.shared.js');const {app}=await import('../dist/app.js');
const files=new Map();s3.send=async command=>{const input=command.input;if(command.constructor.name==='PutObjectCommand'){files.set(input.Key,input);return {}}if(command.constructor.name==='HeadObjectCommand'){const f=files.get(input.Key);return {ContentLength:f.Body.length,ContentType:f.ContentType,Metadata:f.Metadata}}return {}};
await connectDatabase();let server;
try{
 const passwordHash=await bcrypt.hash('password-test-123',4),users={};for(const role of ['AH','AE','BH','ABDH','BE','CP','OH','AOH','ACCOUNTANT','VDR'])users[role]=await ProcessUserModel.create({name:role,email:`${role.toLowerCase()}@test.example`,role,passwordHash});
 const vendor=await ProcessUserModel.create({name:'Vendor',email:'vendor@test.example',role:'VDR',passwordHash});const inactive=await ProcessUserModel.create({name:'Inactive Vendor',email:'inactive@test.example',role:'VDR',isActive:false,passwordHash});
 const other=await ProcessUserModel.create({name:'Other CP',email:'other@test.example',role:'CP',passwordHash});
 const customer=await ProcessCustomerModel.create({customerName:'Name customer',mobileNumber:'9999999999',customerCode:'NAME-1',importKey:'name1',createdBy:users.AH.id});
 const item=await ProcessCaseModel.create({customer:customer.id,customerSource:'PROCESS',status:'BANK_LOAN_DONE',selectedVendor:users.VDR.id,assignedAE:users.AE.id,assignedBE:users.BE.id,assignedCP:users.CP.id,adminReview:{customerVerified:true}});
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,token,body,method,contentType){const r=await fetch(base+path,{method:method||(body?'POST':'GET'),headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':contentType||'application/json'}:{})},...(body?{body:contentType?body:JSON.stringify(body)}:{})});return {status:r.status,data:r.status===204?null:await r.json()}}
 async function login(email){const r=await req('/api/auth/login',null,{email,password:'password-test-123'});assert.equal(r.status,200);return r.data.token}const tokens={};for(const role of Object.keys(users))tokens[role]=await login(`${role.toLowerCase()}@test.example`);tokens.other=await login('other@test.example');const path=`/api/cases/${item.id}`;
 async function stage(role,status,remark,keys){return req(`${path}/transition`,tokens[role],{status,remark,attachmentKeys:keys||[]})}
 async function upload(role,kind){const reg=await req(`${path}/uploads`,tokens[role],{kind,contentType:'application/pdf'});assert.equal(reg.status,200,JSON.stringify(reg.data));const data=Buffer.from('%PDF-1.4\nLocal test\n%%EOF');const sent=await req(`${path}/uploads/${reg.data.uploadId}/content`,tokens[role],data,'PUT','application/pdf');assert.equal(sent.status,204,JSON.stringify(sent.data));return reg.data.key}
 await ProcessCaseModel.syncIndexes();
 const current=await ProcessCaseModel.findById(item.id);current.documents.push({documentType:'DIGITAL_APPROVAL_LETTER_AND_QUOTATION',source:'S3',key:'approval.pdf',mimeType:'application/pdf',scanStatus:'NOT_SCANNED',updatedBy:users.AH.id});const approval=current.documents[current.documents.length-1];current.set('bankApprovalReview',{document:approval._id,decision:'VERIFIED',reviewedBy:users.BH.id,reviewedAt:new Date()});await current.save();
 const cpDocs=await req(`${path}/documents`,tokens.CP);assert.ok(cpDocs.data.some(d=>d.documentType==='DIGITAL_APPROVAL_LETTER_AND_QUOTATION'));
 assert.equal((await stage('other','DOCUMENT_SUBMITTED_TO_BANK','Sent')).status,404);
 assert.equal((await stage('CP','DOCUMENT_SUBMITTED_TO_BANK')).status,400);
 assert.equal((await stage('CP','DOCUMENT_SUBMITTED_TO_BANK','Sent to bank')).status,200);
 assert.equal((await stage('BE','PHS_DONE')).status,400);
 assert.equal((await stage('BE','PHS_DONE','Survey complete')).status,200);
 assert.equal((await stage('CP','LOAN_SANCTION_DONE','Sanction complete')).status,200);
 const command={status:'DISBURSEMENT_SUBMITTED',utr:'UTR123',loanAmount:'100000',disbursementAmount:'50000'};
 assert.equal((await req(`${path}/transition`,tokens.CP,command)).status,400);
 const doc=await upload('CP','DISBURSEMENT_PROOF');
 const result=await req(`${path}/transition`,tokens.CP,{...command,attachmentKeys:[doc]});assert.equal(result.status,200,JSON.stringify(result.data));
 const saved=await ProcessCaseModel.findById(item.id).lean();assert.equal(saved.status,'DISBURSEMENT_SUBMITTED');assert.equal(saved.pendingDisbursement.utr,'UTR123');assert.equal(saved.pendingDisbursement.amountPaise,5000000);const proof=saved.documents.find(d=>d.documentType==='DISBURSEMENT_PROOF');assert.ok(proof);assert.ok(saved.history.some(h=>h.toStatus==='DISBURSEMENT_SUBMITTED'&&h.after?.proofDocumentId===proof._id.toString()));
 for(const role of ['BH','ABDH','CP','BE']){const page=await req('/api/cases/page?panel=BANK',tokens[role]);assert.ok(page.data.items.some(row=>row._id===item.id),role)}
 const bhDocs=await req(`${path}/documents`,tokens.BH);assert.ok(bhDocs.data.some(d=>d.documentType==='DISBURSEMENT_PROOF'));const aeDocs=await req(`${path}/documents`,tokens.AE);assert.ok(!aeDocs.data.some(d=>d.documentType==='DISBURSEMENT_PROOF'));
 const verification=await stage('ABDH','DISBURSEMENT_DONE');assert.equal(verification.status,200,JSON.stringify(verification.data));
 for(const role of ['ACCOUNTANT','OH','AOH','CP','BE','VDR']) { const n=await req('/api/notifications',tokens[role]);const alert=n.data.items.find(x=>x.caseId===item.id&&x.message==='Disbursement verified and marked done');assert.ok(alert,role);assert.equal((await req(`${path}/notifications/${alert.id}/read`,tokens[role],{},'POST')).status,204,role); }
 const otherNotices=await req('/api/notifications',tokens.other);assert.ok(!otherNotices.data.items.some(x=>x.caseId===item.id));
 assert.equal((await req(path,tokens.VDR)).status,404);
 const pre=await req(path,tokens.AOH);assert.equal(pre.status,200);assert.ok(!(await req(`${path}/available-actions`,tokens.OH)).data.availableTransitions.includes('SEND_TO_VENDOR'));
 assert.equal((await stage('OH','SEND_TO_VENDOR')).status,400);
 const solar={panelBrand:'Sun Panel',panelQuantity:'6',panelCapacity:'550',panelTechnology:'Mono',batteryInverter:'No',directInverter:'Yes',systemType:'On grid',phase:'Single'};
 assert.equal((await req(`${path}/dispatch-review`,tokens.AOH,{expectedVersion:pre.data.__v,solar:{...solar,rate:'999'},customerVerified:'YES',vendorVerified:'YES',conversationNotes:''},'PUT')).status,400);
 assert.equal((await req(`${path}/dispatch-review`,tokens.CP,{expectedVersion:pre.data.__v,solar,customerVerified:'YES',vendorVerified:'YES',conversationNotes:''},'PUT')).status,403);
 const partial=await req(`${path}/dispatch-review`,tokens.AOH,{expectedVersion:pre.data.__v,solar,customerVerified:'YES',vendorVerified:'NO',conversationNotes:'Vendor requested changes'},'PUT');assert.equal(partial.status,200,JSON.stringify(partial.data));
 assert.equal((await stage('OH','SEND_TO_VENDOR')).status,400);
 const latest=await ProcessCaseModel.findById(item.id);latest.materials.push({name:'Panel',quantity:6,unit:'pieces'});await latest.save();
 const updated=await req(path,tokens.AOH);const finalReview=await req(`${path}/dispatch-review`,tokens.AOH,{expectedVersion:updated.data.__v,solar,customerVerified:'YES',vendorVerified:'YES',conversationNotes:'Customer and vendor confirmed'},'PUT');assert.equal(finalReview.status,200,JSON.stringify(finalReview.data));
 assert.ok((await req(`${path}/available-actions`,tokens.OH)).data.availableTransitions.includes('SEND_TO_VENDOR'));
 const handoff=await stage('OH','SEND_TO_VENDOR');assert.equal(handoff.status,200,JSON.stringify(handoff.data));

 const vendorCase=await req(path,tokens.VDR);assert.equal(vendorCase.status,200);assert.equal(vendorCase.data.dispatchReview.solar.panelBrand,'Sun Panel');assert.equal(vendorCase.data.dispatchReview.conversationNotes,undefined);assert.ok(vendorCase.data.history.some(h=>h.toStatus==='SEND_TO_VENDOR'));assert.equal(vendorCase.data.loanAmountPaise,10000000);for(const field of ['bankProgress','financialSummary','pendingDisbursement','disbursements','rejectedDisbursements','utrKeys','subsidy'])assert.equal(vendorCase.data[field],undefined,field);
 assert.ok(!JSON.stringify(vendorCase.data.history).includes('UTR123'));const vendorList=await req('/api/cases/page',tokens.VDR);assert.ok(vendorList.data.items.some(row=>row._id===item.id));assert.ok(vendorList.data.items.every(row=>row.subsidy===undefined));assert.equal((await req('/api/dashboard?disbursement=PARTIAL',tokens.VDR)).status,403);
 const bankCase=await req(path,tokens.BH);assert.equal(bankCase.status,200);assert.equal(bankCase.data.disbursements[0].utr,'UTR123');

 console.log('Bank survey, sanction and disbursement workflow passed');
}finally{if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}
