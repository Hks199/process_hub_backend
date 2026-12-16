if(process.env.PROCESS_HUB_ALLOW_LOCAL_TEST!=='1')throw new Error('Local test opt-in required');
import assert from 'node:assert/strict';import bcrypt from 'bcryptjs';
process.env.MONGODB_URI='mongodb://127.0.0.1:27160';process.env.PROCESS_DATABASE_NAME=`bank_flow_test_${process.pid}`;process.env.MANAGEMENT_DATABASE_NAME=`bank_flow_management_${process.pid}`;process.env.JWT_SECRET='name-loop-local-test-secret-at-least-32';process.env.LOG_LEVEL='silent';process.env.AWS_REGION='ap-southeast-2';process.env.PROCESS_S3_BUCKET='local-test-bucket';process.env.AWS_ACCESS_KEY_ID='LOCALTEST';process.env.AWS_SECRET_ACCESS_KEY='LOCALTESTSECRET';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');const {ProcessUserModel}=await import('../dist/process/process-user.model.js');const {ProcessCustomerModel}=await import('../dist/models/process-customer.model.js');const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');const {s3}=await import('../dist/controllers/api.shared.js');const {app}=await import('../dist/app.js');
const files=new Map();s3.send=async command=>{const input=command.input;if(command.constructor.name==='PutObjectCommand'){files.set(input.Key,input);return {}}if(command.constructor.name==='HeadObjectCommand'){const f=files.get(input.Key);return {ContentLength:f.Body.length,ContentType:f.ContentType,Metadata:f.Metadata}}return {}};
await connectDatabase();let server;
try{
 const passwordHash=await bcrypt.hash('password-test-123',4),users={};for(const role of ['AH','AE','BH','ABDH','BE','CP','RM','OH','AOH','ACCOUNTANT','VDR'])users[role]=await ProcessUserModel.create({name:role,email:`${role.toLowerCase()}@test.example`,role,passwordHash});
 const vendor=await ProcessUserModel.create({name:'Vendor',email:'vendor@test.example',role:'VDR',passwordHash});const inactive=await ProcessUserModel.create({name:'Inactive Vendor',email:'inactive@test.example',role:'VDR',isActive:false,passwordHash});
 const other=await ProcessUserModel.create({name:'Other CP',email:'other@test.example',role:'CP',passwordHash});
 const customer=await ProcessCustomerModel.create({customerName:'Name customer',mobileNumber:'9999999999',customerCode:'NAME-1',importKey:'name1',createdBy:users.AH.id});
 const item=await ProcessCaseModel.create({customer:customer.id,customerSource:'PROCESS',status:'BANK_LOAN_DONE',selectedVendor:users.VDR.id,assignedAE:users.AE.id,assignedBE:users.BE.id,assignedCP:users.CP.id,assignedRM:users.RM.id,adminReview:{customerVerified:true}});
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,token,body,method,contentType){const r=await fetch(base+path,{method:method||(body?'POST':'GET'),headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':contentType||'application/json'}:{})},...(body?{body:contentType?body:JSON.stringify(body)}:{})});return {status:r.status,data:r.status===204?null:await r.json()}}
 async function login(email){const r=await req('/api/auth/login',null,{email,password:'password-test-123'});assert.equal(r.status,200);return r.data.token}const tokens={};for(const role of Object.keys(users))tokens[role]=await login(`${role.toLowerCase()}@test.example`);tokens.other=await login('other@test.example');const path=`/api/cases/${item.id}`;
 async function stage(role,status,remark,keys){return req(`${path}/transition`,tokens[role],{status,remark,attachmentKeys:keys||[]})}
 async function upload(role,kind){const reg=await req(`${path}/uploads`,tokens[role],{kind,contentType:'application/pdf'});assert.equal(reg.status,200,JSON.stringify(reg.data));const data=Buffer.from('%PDF-1.4\nLocal test\n%%EOF');const sent=await req(`${path}/uploads/${reg.data.uploadId}/content`,tokens[role],data,'PUT','application/pdf');assert.equal(sent.status,204,JSON.stringify(sent.data));return reg.data.key}
 await ProcessCaseModel.syncIndexes();
 const current=await ProcessCaseModel.findById(item.id);current.documents.push({documentType:'DIGITAL_APPROVAL_LETTER_AND_QUOTATION',source:'S3',key:'approval.pdf',mimeType:'application/pdf',scanStatus:'NOT_SCANNED',updatedBy:users.AH.id});const approval=current.documents[current.documents.length-1];current.set('bankApprovalReview',{document:approval._id,decision:'VERIFIED',reviewedBy:users.BH.id,reviewedAt:new Date()});await current.save();
 assert.equal((await stage('CP','DOCUMENT_SUBMITTED_TO_BANK','Sent to bank')).status,400);
 const withQuotation=await ProcessCaseModel.findById(item.id);withQuotation.documents.push({documentType:'VENDOR_QUOTATION',source:'S3',key:'vendor-quotation.pdf',mimeType:'application/pdf',scanStatus:'NOT_SCANNED',updatedBy:users.AH.id});const vendorDoc=withQuotation.documents[withQuotation.documents.length-1];await withQuotation.save();assert.equal((await stage('CP','DOCUMENT_SUBMITTED_TO_BANK','Sent to bank')).status,400);assert.equal((await req(`${path}/review`,tokens.ABDH,{documentId:vendorDoc._id.toString(),decision:'VERIFIED'})).status,200);
 const unassignedActions=await req(`${path}/available-actions`,tokens.CP);assert.equal(unassignedActions.data.assignmentIssue,'BANK_ASSIGNMENT_REQUIRED');assert.deepEqual(unassignedActions.data.availableTransitions,[]);
 const assignment=await req(`${path}/assign`,tokens.ABDH,{role:'CP',userId:users.CP.id});assert.equal(assignment.status,200,JSON.stringify(assignment.data));
 const caseForCp=await req(path,tokens.CP);const cpActions=await req(`${path}/available-actions`,tokens.CP);assert.equal(cpActions.data.version,caseForCp.data.__v);assert.ok(cpActions.data.availableTransitions.includes('DOCUMENT_SUBMITTED_TO_BANK'));assert.ok(caseForCp.data.availableTransitions.includes('DOCUMENT_SUBMITTED_TO_BANK'));
 const nonOwnerActions=await req(`${path}/available-actions`,tokens.BE);assert.equal(nonOwnerActions.data.assignmentIssue,'BANK_ASSIGNED_TO_OTHER');assert.deepEqual(nonOwnerActions.data.availableTransitions,[]);
 const cpDocs=await req(`${path}/documents`,tokens.CP);assert.ok(cpDocs.data.some(d=>d.documentType==='DIGITAL_APPROVAL_LETTER_AND_QUOTATION'));
 assert.equal((await stage('other','DOCUMENT_SUBMITTED_TO_BANK','Sent')).status,404);
 assert.equal((await stage('CP','DOCUMENT_SUBMITTED_TO_BANK')).status,400);
 assert.equal((await stage('CP','DOCUMENT_SUBMITTED_TO_BANK','Sent to bank')).status,200);
 assert.equal((await stage('BE','PHS_DONE')).status,400);
 assert.equal((await stage('BE','PHS_DONE','Survey complete')).status,400);
 assert.equal((await stage('CP','PHS_DONE','Survey complete')).status,200);
 assert.equal((await stage('CP','LOAN_SANCTION_DONE','Sanction complete')).status,200);
 const command={status:'DISBURSEMENT_SUBMITTED',utr:'UTR123',loanAmount:'100000',disbursementAmount:'50000',remark:'Payment submitted'};
 assert.equal((await req(`${path}/transition`,tokens.CP,command)).status,400);
 const doc=await upload('CP','DISBURSEMENT_PROOF');
 assert.equal((await req(`${path}/transition`,tokens.CP,{...command,remark:'',attachmentKeys:[doc]})).status,400);
 const result=await req(`${path}/transition`,tokens.CP,{...command,attachmentKeys:[doc]});assert.equal(result.status,200,JSON.stringify(result.data));
 const saved=await ProcessCaseModel.findById(item.id).lean();assert.equal(saved.status,'DISBURSEMENT_SUBMITTED');assert.equal(saved.pendingDisbursement.utr,'UTR123');assert.equal(saved.pendingDisbursement.amountPaise,5000000);const proof=saved.documents.find(d=>d.documentType==='DISBURSEMENT_PROOF');assert.ok(proof);assert.ok(saved.history.some(h=>h.toStatus==='DISBURSEMENT_SUBMITTED'&&h.after?.proofDocumentId===proof._id.toString()));
 for(const role of ['BH','ABDH','CP','BE']){const page=await req('/api/cases/page?panel=BANK',tokens[role]);assert.ok(page.data.items.some(row=>row._id===item.id),role)}
 const bhDocs=await req(`${path}/documents`,tokens.BH);assert.ok(bhDocs.data.some(d=>d.documentType==='DISBURSEMENT_PROOF'));const aeDocs=await req(`${path}/documents`,tokens.AE);assert.ok(!aeDocs.data.some(d=>d.documentType==='DISBURSEMENT_PROOF'));
 const beforeReview=await req(`${path}/available-actions`,tokens.BH);assert.ok(!beforeReview.data.availableTransitions.includes('DISBURSEMENT_DONE'));
 assert.equal((await stage('ABDH','DISBURSEMENT_DONE')).status,400);
 assert.equal((await req(`${path}/review`,tokens.CP,{documentId:proof._id.toString(),decision:'VERIFIED'})).status,403);
 const reviewReject=await req(`${path}/review`,tokens.BH,{documentId:proof._id.toString(),decision:'REJECTED',remark:'Needs review'});assert.equal(reviewReject.status,200,JSON.stringify(reviewReject.data));assert.equal((await stage('ABDH','DISBURSEMENT_DONE')).status,400);
 const review=await req(`${path}/review`,tokens.ABDH,{documentId:proof._id.toString(),decision:'VERIFIED'});assert.equal(review.status,200,JSON.stringify(review.data));
 const reviewedDocs=await req(`${path}/documents`,tokens.BH);assert.ok(reviewedDocs.data.some(d=>d._id===proof._id.toString()&&d.isCurrentDisbursementProof&&d.verificationStatus==='VERIFIED'));
 assert.ok((await req(`${path}/available-actions`,tokens.BH)).data.availableTransitions.includes('DISBURSEMENT_DONE'));
 const verification=await stage('ABDH','DISBURSEMENT_DONE');assert.equal(verification.status,200,JSON.stringify(verification.data));
 for(const role of ['ACCOUNTANT','OH','AOH','CP','VDR']) { const n=await req('/api/notifications',tokens[role]);const alert=n.data.items.find(x=>x.caseId===item.id&&x.message==='Disbursement verified and marked done');assert.ok(alert,role);assert.equal((await req(`${path}/notifications/${alert.id}/read`,tokens[role],{},'POST')).status,204,role); }
 const otherNotices=await req('/api/notifications',tokens.other);assert.ok(!otherNotices.data.items.some(x=>x.caseId===item.id));
 const vendorDocuments=await req(`${path}/documents`,tokens.VDR);assert.equal(vendorDocuments.status,200);assert.deepEqual(vendorDocuments.data.map(d=>d.documentType),['VENDOR_QUOTATION']);
 const vendorQuotation=vendorDocuments.data[0];assert.equal((await req(`${path}/documents/${vendorQuotation._id}`,tokens.VDR)).status,200);
 assert.equal((await req(`${path}/documents/${approval._id}`,tokens.VDR)).status,404);assert.equal((await req(`${path}/documents/${proof._id}`,tokens.VDR)).status,404);
 const otherVendorToken=await login('vendor@test.example');assert.equal((await req(`${path}/documents`,otherVendorToken)).status,404);
 const vendorBeforeDispatch=await req(path,tokens.VDR);assert.equal(vendorBeforeDispatch.status,200);assert.equal(vendorBeforeDispatch.data.vendorDisbursements[0].utr,'UTR123');assert.equal(vendorBeforeDispatch.data.vendorDisbursements[0].amountPaise,5000000);assert.equal(vendorBeforeDispatch.data.loanAmountPaise,undefined);assert.equal((await req(path,await login('vendor@test.example'))).status,404);const vendorBankPage=await req('/api/cases/page',tokens.VDR);assert.ok(vendorBankPage.data.overviewStages.includes('DISBURSEMENT_DONE'));assert.ok(vendorBankPage.data.items.some(row=>row._id===item.id));
 const pre=await req(path,tokens.AOH);assert.equal(pre.status,200);assert.ok(!(await req(`${path}/available-actions`,tokens.OH)).data.availableTransitions.includes('SEND_TO_VENDOR'));
 assert.equal((await stage('OH','SEND_TO_VENDOR')).status,400);
 const solar={panelBrand:'Sun Panel',panelQuantity:'6',panelCapacity:'550',panelTechnology:'Mono',batteryInverter:'No',directInverter:'Yes',systemType:'On grid',phase:'Single'};
 assert.equal((await req(`${path}/dispatch-review`,tokens.AOH,{expectedVersion:pre.data.__v,solar:{...solar,rate:'999'},customerVerified:'YES',vendorVerified:'YES',conversationNotes:''},'PUT')).status,400);
 assert.equal((await req(`${path}/dispatch-review`,tokens.CP,{expectedVersion:pre.data.__v,solar,customerVerified:'YES',vendorVerified:'YES',conversationNotes:''},'PUT')).status,403);
 assert.equal((await req(`${path}/dispatch-review`,tokens.OH,{expectedVersion:pre.data.__v,solar,customerVerified:'YES',vendorVerified:'YES',conversationNotes:''},'PUT')).status,403);
 assert.equal((await stage('AOH','SEND_TO_VENDOR')).status,400);
 const partial=await req(`${path}/dispatch-review`,tokens.AOH,{expectedVersion:pre.data.__v,solar,customerVerified:'YES',vendorVerified:'NO',conversationNotes:'Vendor requested changes'},'PUT');assert.equal(partial.status,200,JSON.stringify(partial.data));
 assert.equal((await stage('OH','SEND_TO_VENDOR')).status,400);
 const updated=await req(path,tokens.AOH);const finalReview=await req(`${path}/dispatch-review`,tokens.AOH,{expectedVersion:updated.data.__v,solar,customerVerified:'YES',vendorVerified:'YES',conversationNotes:'Customer and vendor confirmed'},'PUT');assert.equal(finalReview.status,200,JSON.stringify(finalReview.data));
 assert.ok((await req(`${path}/available-actions`,tokens.OH)).data.availableTransitions.includes('SEND_TO_VENDOR'));
 assert.ok((await req(path,tokens.OH)).data.availableTransitions.includes('SEND_TO_VENDOR'));
 assert.ok((await req('/api/notifications',tokens.OH)).data.items.some(n=>n.caseId===item.id&&n.message==='Assistant Operation Head completed the dispatch review'));
 assert.ok(!(await req(`${path}/available-actions`,tokens.AOH)).data.availableTransitions.includes('SEND_TO_VENDOR'));
 assert.equal((await stage('AOH','SEND_TO_VENDOR')).status,400);
 const handoff=await stage('OH','SEND_TO_VENDOR');assert.equal(handoff.status,200,JSON.stringify(handoff.data));
 const message='Your application is being processed for dispatch';
 for(const role of ['VDR','CP','RM']){const n=await req('/api/notifications',tokens[role]);const alerts=n.data.items.filter(x=>x.caseId===item.id&&x.message===message);assert.equal(alerts.length,1,role);assert.equal(alerts[0].read,false);assert.equal((await req(`${path}/notifications/${alerts[0].id}/read`,tokens[role],{},'POST')).status,204);const updated=await req('/api/notifications',tokens[role]);assert.equal(updated.data.items.find(x=>x.id===alerts[0].id).read,true)}
 assert.ok(!(await req('/api/notifications',tokens.other)).data.items.some(x=>x.caseId===item.id&&x.message===message));
 const account=await req(`${path}/customer-account`,tokens.AH,{});assert.equal(account.status,201,JSON.stringify(account.data));const initial=await req('/api/auth/login',null,{identifier:account.data.identifier,password:account.data.temporaryPassword});assert.equal(initial.status,200);assert.equal((await req('/api/auth/change-password',initial.data.token,{currentPassword:account.data.temporaryPassword,newPassword:'customer-password-123'})).status,204);const loginCustomer=await req('/api/auth/login',null,{identifier:account.data.identifier,password:'customer-password-123'});const portalToken=loginCustomer.data.token;const portal=await req('/api/customer-portal',portalToken);assert.equal(portal.status,200);const alert=portal.data.notifications.find(x=>x.message===message);assert.ok(alert);assert.equal(alert.read,false);assert.equal(portal.data.unreadCount,1);assert.equal((await req(`/api/customer-portal/notifications/${alert.id}/read`,portalToken,{},'POST')).status,204);const read=await req('/api/customer-portal',portalToken);assert.equal(read.data.unreadCount,0);assert.equal(read.data.notifications.find(x=>x.id===alert.id).read,true);assert.equal((await req('/api/customer-portal/notifications/aaaaaaaaaaaaaaaaaaaaaaaa/read',portalToken,{},'POST')).status,404);const otherCustomer=await ProcessCustomerModel.create({customerName:'Other customer',mobileNumber:'9999999998',customerCode:'NAME-2',importKey:'name2',createdBy:users.AH.id});const otherCase=await ProcessCaseModel.create({customer:otherCustomer.id,customerSource:'PROCESS',status:'ADMIN_REVIEW'});const otherAccount=await req(`/api/cases/${otherCase.id}/customer-account`,tokens.AH,{});const otherInitial=await req('/api/auth/login',null,{identifier:otherAccount.data.identifier,password:otherAccount.data.temporaryPassword});await req('/api/auth/change-password',otherInitial.data.token,{currentPassword:otherAccount.data.temporaryPassword,newPassword:'other-password-123'});const otherLogin=await req('/api/auth/login',null,{identifier:otherAccount.data.identifier,password:'other-password-123'});assert.equal((await req(`/api/customer-portal/notifications/${alert.id}/read`,otherLogin.data.token,{},'POST')).status,404);assert.ok(!(await req('/api/customer-portal',otherLogin.data.token)).data.notifications.some(x=>x.id===alert.id));


 const vendorCase=await req(path,tokens.VDR);assert.equal(vendorCase.status,200);assert.equal(vendorCase.data.dispatchReview.solar.panelBrand,'Sun Panel');assert.equal(vendorCase.data.dispatchReview.conversationNotes,undefined);assert.ok(vendorCase.data.history.some(h=>h.toStatus==='SEND_TO_VENDOR'));assert.equal(vendorCase.data.loanAmountPaise,undefined);assert.equal(vendorCase.data.vendorDisbursements[0].utr,'UTR123');for(const field of ['bankProgress','financialSummary','pendingDisbursement','disbursements','rejectedDisbursements','utrKeys','subsidy'])assert.equal(vendorCase.data[field],undefined,field);
 assert.ok(!JSON.stringify(vendorCase.data.history).includes('UTR123'));const vendorList=await req('/api/cases/page',tokens.VDR);assert.ok(vendorList.data.items.some(row=>row._id===item.id));assert.ok(vendorList.data.items.every(row=>row.subsidy===undefined));assert.equal((await req('/api/dashboard?disbursement=PARTIAL',tokens.VDR)).status,403);
 const bankCase=await req(path,tokens.BH);assert.equal(bankCase.status,200);assert.equal(bankCase.data.disbursements[0].utr,'UTR123');

 const executiveCustomer=await ProcessCustomerModel.create({customerName:'Executive workflow customer',mobileNumber:'9999999997',customerCode:'BE-1',importKey:'be1',createdBy:users.AH.id});
 const executiveCase=await ProcessCaseModel.create({customer:executiveCustomer.id,customerSource:'PROCESS',status:'BANK_LOAN_DONE',assignedCP:users.CP.id,documents:saved.documents.filter(d=>['DIGITAL_APPROVAL_LETTER_AND_QUOTATION','VENDOR_QUOTATION'].includes(d.documentType)),bankApprovalReview:saved.bankApprovalReview,vendorQuotationReview:saved.vendorQuotationReview});
 const executivePath=`/api/cases/${executiveCase.id}`;
 const executiveAssignment=await req(`${executivePath}/assign`,tokens.BH,{role:'BE',userId:users.BE.id});assert.equal(executiveAssignment.status,200,JSON.stringify(executiveAssignment.data));
 await ProcessCaseModel.collection.updateOne({_id:executiveCase._id},{$unset:{__v:''}});
 const caseForBe=await req(executivePath,tokens.BE);const beActions=await req(`${executivePath}/available-actions`,tokens.BE);assert.equal(beActions.data.version,caseForBe.data.__v);assert.ok(beActions.data.availableTransitions.includes('DOCUMENT_SUBMITTED_TO_BANK'));assert.ok(caseForBe.data.availableTransitions.includes('DOCUMENT_SUBMITTED_TO_BANK'));
 for(const status of ['DOCUMENT_SUBMITTED_TO_BANK','PHS_DONE','LOAN_SANCTION_DONE']){
  assert.equal((await req(`${executivePath}/transition`,tokens.CP,{status,remark:'Not assigned'})).status,400);
  assert.equal((await req(`${executivePath}/transition`,tokens.BE,{status})).status,400);
  const moved=await req(`${executivePath}/transition`,tokens.BE,{status,remark:'Completed'});assert.equal(moved.status,200,JSON.stringify(moved.data));
 }
 const registered=await req(`${executivePath}/uploads`,tokens.BE,{kind:'DISBURSEMENT_PROOF',contentType:'application/pdf'});assert.equal(registered.status,200,JSON.stringify(registered.data));
 const proofData=Buffer.from('%PDF-1.4\nExecutive test\n%%EOF');assert.equal((await req(`${executivePath}/uploads/${registered.data.uploadId}/content`,tokens.BE,proofData,'PUT','application/pdf')).status,204);
 const submitted=await req(`${executivePath}/transition`,tokens.BE,{status:'DISBURSEMENT_SUBMITTED',remark:'Submitted',utr:'UTR-BE-1',loanAmount:'100000',disbursementAmount:'50000',attachmentKeys:[registered.data.key]});assert.equal(submitted.status,200,JSON.stringify(submitted.data));
 const beProofs=await req(`${executivePath}/documents`,tokens.BH);const currentProof=beProofs.data.find(d=>d.documentType==='DISBURSEMENT_PROOF'&&d.isCurrentDisbursementProof);assert.ok(currentProof);
 assert.equal((await req(`${executivePath}/review`,tokens.BH,{documentId:proof._id.toString(),decision:'VERIFIED'})).status,404);
 assert.equal((await req(`${executivePath}/review`,tokens.BH,{documentId:currentProof._id,decision:'VERIFIED'})).status,200);
 assert.ok((await req(`${executivePath}/available-actions`,tokens.BH)).data.availableTransitions.includes('DISBURSEMENT_DONE'));

 assert.equal((await stage('VDR','MATERIAL_DISPATCHED','Dispatch')).status,400);
 const panelSerial=await upload('VDR','PANEL_SERIAL_PROOF');
 assert.equal((await stage('VDR','MATERIAL_DISPATCHED','Dispatch',[panelSerial])).status,400);
 const inverterSerial=await upload('VDR','INVERTER_SERIAL_PROOF');
 const dispatched=await stage('VDR','MATERIAL_DISPATCHED','Dispatch',[panelSerial,inverterSerial]);assert.equal(dispatched.status,200,JSON.stringify(dispatched.data));
 const dispatchedCase=await ProcessCaseModel.findById(item.id).lean();assert.ok(dispatchedCase.attachments.some(a=>a.kind==='PANEL_SERIAL_PROOF'&&a.key===panelSerial));assert.ok(dispatchedCase.attachments.some(a=>a.kind==='INVERTER_SERIAL_PROOF'&&a.key===inverterSerial));
 for(const role of ['OH','AOH']) {
  const notices=await req('/api/notifications',tokens[role]);assert.ok(notices.data.items.some(n=>n.caseId===item.id&&n.message==='Case status: material dispatched'),role);
  const page=await req('/api/cases/page',tokens[role]);assert.ok(page.data.overviewStages.includes('MATERIAL_DISPATCHED'),role);
  const view=await req(path,tokens[role]);assert.equal(view.status,200);for(const kind of ['PANEL_SERIAL_PROOF','INVERTER_SERIAL_PROOF']){const file=view.data.attachments.find(a=>a.kind===kind);assert.ok(file,role+kind);assert.equal((await req(`${path}/attachments/${file._id}`,tokens[role])).status,200);}
 }

 assert.equal((await stage('VDR','MATERIAL_UNLOADED','Unloaded')).status,400);
 async function uploadUnloading(kind,type,body) {const registration=await req(`${path}/uploads`,tokens.VDR,{kind,contentType:type});assert.equal(registration.status,200,JSON.stringify(registration.data));const uploaded=await req(`${path}/uploads/${registration.data.uploadId}/content`,tokens.VDR,body,'PUT',type);assert.equal(uploaded.status,204,JSON.stringify(uploaded.data));return registration.data.key;}
 const image=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);
 const materialPhoto=await uploadUnloading('UNLOADED_MATERIAL_PHOTO','image/png',image);
 const sitePhoto=await uploadUnloading('UNLOADED_SITE_PHOTO','image/png',image);
 assert.equal((await stage('VDR','MATERIAL_UNLOADED','Unloaded',[materialPhoto,sitePhoto])).status,400);
 const video=await uploadUnloading('UNLOADING_VIDEO','video/mp4',Buffer.from([0,0,0,16,102,116,121,112,105,115,111,109,0,0,0,0]));
 const unloaded=await stage('VDR','MATERIAL_UNLOADED','Unloaded',[materialPhoto,sitePhoto,video]);assert.equal(unloaded.status,200,JSON.stringify(unloaded.data));
 for(const role of ['OH','AOH','VDR']) {const page=await req('/api/cases/page',tokens[role]);assert.ok(page.data.overviewStages.includes('MATERIAL_UNLOADED'),role);}
 for(const role of ['OH','AOH']) {const notices=await req('/api/notifications',tokens[role]);assert.ok(notices.data.items.some(n=>n.caseId===item.id&&n.message==='Case status: material unloaded'),role);const view=await req(path,tokens[role]);for(const kind of ['UNLOADED_MATERIAL_PHOTO','UNLOADED_SITE_PHOTO','UNLOADING_VIDEO']){const file=view.data.attachments.find(a=>a.kind===kind);assert.ok(file,role+kind);assert.equal((await req(`${path}/attachments/${file._id}`,tokens[role])).status,200);}}
 console.log('Bank survey, sanction and disbursement workflow passed');
}finally{if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}
