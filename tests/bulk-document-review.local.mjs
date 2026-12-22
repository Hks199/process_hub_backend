// Uses only an explicitly started disposable local MongoDB.
if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Explicit local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import {Types} from 'mongoose';
process.env.MONGODB_URI='mongodb://127.0.0.1:27092';
process.env.PROCESS_DATABASE_NAME=`bulk_review_test_${process.pid}`;
process.env.MANAGEMENT_DATABASE_NAME=`bulk_review_management_${process.pid}`;
process.env.JWT_SECRET='bulk-review-test-secret-at-least-32-characters';process.env.LOG_LEVEL='silent';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');
const {ProcessUserModel}=await import('../dist/process/process-user.model.js');
const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');
const {ProcessCustomerModel}=await import('../dist/models/process-customer.model.js');
const {app}=await import('../dist/app.js');
await connectDatabase();let server;
try {
 const passwordHash=await bcrypt.hash('synthetic-password',4),users={};
 for(const [name,role] of [['ah','AH'],['ae','AE'],['bh','BH'],['abdh','ABDH']])users[name]=await ProcessUserModel.create({name,email:`${name}@example.test`,role,passwordHash});
 const customer=await ProcessCustomerModel.create({customerName:'Synthetic',customerCode:'TEST',mobileNumber:'9999999999',importKey:'test',createdBy:users.ah._id});
 const doc=(type)=>({_id:new Types.ObjectId(),documentType:type,source:'S3',key:`fake/${type}`,fileName:type,mimeType:'application/pdf',scanStatus:'NOT_SCANNED',updatedBy:users.ah._id});
 const aadhaar=doc('AADHAAR_FRONT'),pan=doc('PAN'),approval=doc('DIGITAL_APPROVAL_LETTER_AND_QUOTATION'),quote=doc('VENDOR_QUOTATION'),ppa=doc('PPA_AGREEMENT');
 const item=await ProcessCaseModel.create({customer:customer._id,customerSource:'PROCESS',status:'BANK_LOAN_DONE',assignedAE:users.ae._id,documents:[aadhaar,pan,approval,quote,ppa]});
 server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener))});const base=`http://127.0.0.1:${server.address().port}`;
 async function request(path,token,body){const response=await fetch(base+path,{method:body?'POST':'GET',headers:{...(token?{authorization:`Bearer ${token}`} : {}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,data:await response.json()}}
 async function login(name){const result=await request('/api/auth/login',null,{identifier:`${name}@example.test`,password:'synthetic-password'});assert.equal(result.status,200);return result.data.token}
 const ah=await login('ah'),ae=await login('ae'),bh=await login('bh'),abdh=await login('abdh');
 const path=`/api/cases/${item.id}/documents/verify-pending`;const ids=(...docs)=>docs.map(d=>d._id.toString());
 let result=await request(path,ae,{documentIds:ids(aadhaar),expectedVersion:0});assert.equal(result.status,403);
 result=await request(path,ah,{documentIds:ids(aadhaar,approval),expectedVersion:0});assert.equal(result.status,403);
 result=await request(path,ah,{documentIds:[aadhaar._id.toString(),new Types.ObjectId().toString()],expectedVersion:0});assert.equal(result.status,404);
 result=await request(path,ah,{documentIds:ids(ppa),expectedVersion:0});assert.equal(result.status,403);
 let saved=await ProcessCaseModel.findById(item.id);assert.equal(saved.adminReview?.documentReviews?.length??0,0);assert.equal(saved.__v,0);
 result=await request(path,ah,{documentIds:ids(aadhaar,pan),expectedVersion:0});assert.equal(result.status,200);assert.equal(result.data.verified,2);
 saved=await ProcessCaseModel.findById(item.id);assert.equal(saved.adminReview.documentReviews.length,2);assert.ok(saved.adminReview.documentReviews.every(r=>r.decision==='VERIFIED'&&r.reviewedBy.toString()===users.ah.id));assert.equal(saved.history.filter(h=>h.kind==='REVIEW').length,2);
 result=await request(path,ah,{documentIds:ids(aadhaar),expectedVersion:0});assert.equal(result.status,409);
 result=await request(path,bh,{documentIds:ids(approval,quote),expectedVersion:saved.__v});assert.equal(result.status,200);assert.equal(result.data.verified,2);
 saved=await ProcessCaseModel.findById(item.id);assert.equal(saved.bankApprovalReview.decision,'VERIFIED');assert.equal(saved.vendorQuotationReview.decision,'VERIFIED');assert.equal(saved.history.filter(h=>h.kind==='REVIEW').length,4);
 const extra=doc('ELECTRICITY_BILL');saved.documents.push(extra);saved.adminReview.documentReviews.push({document:extra._id,decision:'REJECTED',reviewedBy:users.ah._id,reviewedAt:new Date()});await saved.save();
 result=await request(path,ah,{documentIds:ids(extra),expectedVersion:saved.__v});assert.equal(result.status,409);
 result=await request(path,abdh,{documentIds:ids(approval),expectedVersion:saved.__v});assert.equal(result.status,409);
 console.log('Bulk review integration passed: roles, atomicity, versions, pending-only and audit history.');
} finally {if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}
