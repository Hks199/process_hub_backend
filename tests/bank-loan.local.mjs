if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { startFakeClamd } from './helpers/fake-clamd.mjs';
const objects = new Map();
S3Client.prototype.send = async function(command) {
  if (command instanceof PutObjectCommand) { objects.set(command.input.Key, command.input.Body); return {}; }
  if (command instanceof DeleteObjectCommand) { objects.delete(command.input.Key); return {}; }
  throw new Error('Unexpected S3 operation');
};
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27092';
process.env.PROCESS_DATABASE_NAME = `process_hub_bank_completion_test_${process.pid}`;
process.env.MANAGEMENT_DATABASE_NAME = 'management_bank_completion_test';
process.env.JWT_SECRET = 'bank-completion-test-secret-at-least-32-characters';
process.env.PROCESS_S3_BUCKET = 'fake-test-bucket'; process.env.AWS_REGION = 'us-east-1'; process.env.LOG_LEVEL = 'silent';
const scanner = await startFakeClamd(); process.env.MALWARE_SCAN_HOST = '127.0.0.1'; process.env.MALWARE_SCAN_PORT = String(scanner.port);
const { connectDatabase, disconnectDatabase } = await import('../dist/database/connection.js');
const { ProcessUserModel } = await import('../dist/process/process-user.model.js');
const { ProcessCaseModel } = await import('../dist/process/process-case.model.js');
const { app } = await import('../dist/app.js');
await connectDatabase(); let server;
try {
  const passwordHash = await bcrypt.hash('password-test-123', 4), users = {};
  for (const [name,role,active] of [['ah','AH',true],['ae','AE',true],['other','AE',true],['bh','BH',true],['be','BE',true],['vendor','VDR',true],['inactive','VDR',false]]) users[name] = await ProcessUserModel.create({ name, email:`${name}@example.test`, role, isActive:active, passwordHash });
  const item = await ProcessCaseModel.create({customer:new Types.ObjectId(), status:'BANK_LOAN', assignedAE:users.ae._id, assignedBE:users.be._id});
  server = await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));});
  const base=`http://127.0.0.1:${server.address().port}`;
  async function request(path,token,body,method=body?'POST':'GET',type='application/json') { const response=await fetch(base+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':type}:{})},...(body?{body:Buffer.isBuffer(body)?body:JSON.stringify(body)}:{})});return {status:response.status,data:await response.json()}; }
  async function login(name) {const r=await request('/api/auth/login',null,{email:`${name}@example.test`,password:'password-test-123'});assert.equal(r.status,200);return r.data.token;}
  const ah=await login('ah'), ae=await login('ae'), other=await login('other'), bh=await login('bh'), be=await login('be'), vendor=await login('vendor');
  const root=`/api/cases/${item.id}`, doc=`${root}/documents/DIGITAL_APPROVAL_LETTER_AND_QUOTATION`;
  const vendors=await request(`${root}/bank-loan/vendors`,ae); assert.equal(vendors.status,200); assert.deepEqual(vendors.data.map(v=>v.name),['vendor']);
  assert.equal((await request(`${root}/bank-loan/vendors`,other)).status,404);
  assert.equal((await request(`${root}/bank-loan/vendors`,be)).status,403);
  assert.equal((await request(`${root}/transition`,ae,{status:'BANK_LOAN_DONE',vendorId:users.vendor.id})).status,400);
  assert.equal((await request(`${doc}/link`,ah,{url:'https://drive.google.com/file/d/test/view'},'PUT')).status,400);
  assert.equal((await request(`${doc}/content`,ae,Buffer.from('invalid'),'PUT','application/pdf')).status,400);
  assert.equal((await request(`${doc}/content`,ae,Buffer.from('%PDF-TEST-INFECTED'),'PUT','application/pdf')).status,422);
  assert.equal((await request(`${doc}/content`,other,Buffer.from('%PDF-example'),'PUT','application/pdf')).status,404);
  assert.equal((await request(`${doc}/content`,ae,Buffer.from('%PDF-example'),'PUT','application/pdf')).status,200);
  assert.equal(objects.size,1);
  assert.equal((await request(`${root}/transition`,ae,{status:'BANK_LOAN_DONE',vendorId:users.inactive.id})).status,400);
  assert.equal((await request(`${root}/transition`,ae,{status:'BANK_LOAN_DONE',vendorId:users.be.id})).status,400);
  assert.equal((await request(`${root}/transition`,be,{status:'BANK_LOAN_DONE',vendorId:users.vendor.id})).status,400);
  assert.equal((await request(`${root}/transition`,ae,{status:'BANK_LOAN_DONE',vendorId:users.vendor.id})).status,200);
  const saved=await ProcessCaseModel.findById(item.id); assert.equal(saved.status,'BANK_LOAN_DONE'); assert.equal(String(saved.selectedVendor),users.vendor.id); assert.equal(saved.assignedVendor,undefined);
  let approval=(await request(`${root}/documents`,bh)).data.find(d=>d.documentType==='DIGITAL_APPROVAL_LETTER_AND_QUOTATION');
  assert.equal(approval.verificationStatus,'PENDING');
  assert.equal((await request(`${root}/assign`,bh,{role:'BE',userId:users.be.id})).status,400);
  assert.equal((await request(`${root}/transition`,be,{status:'DOCUMENT_SUBMITTED_TO_BANK'})).status,400);
  assert.equal((await request(`${root}/review`,ah,{documentId:approval._id,decision:'VERIFIED'})).status,403);
  assert.equal((await request(`${root}/review`,bh,{customerVerified:true})).status,400);
  assert.equal((await request(`${root}/review`,bh,{documentId:approval._id,decision:'REJECTED',remark:'Please correct'})).status,200);
  assert.equal((await request(`${root}/assign`,bh,{role:'BE',userId:users.be.id})).status,400);
  assert.equal((await request(`${doc}/content`,ae,Buffer.from('%PDF-corrected'),'PUT','application/pdf')).status,200);
  const replacement=(await request(`${root}/documents`,bh)).data.find(d=>d.documentType==='DIGITAL_APPROVAL_LETTER_AND_QUOTATION');
  assert.notEqual(replacement._id,approval._id); assert.equal(replacement.verificationStatus,'PENDING');
  assert.equal((await request(`${root}/review`,bh,{documentId:approval._id,decision:'VERIFIED'})).status,404);
  assert.equal((await request(`${root}/assign`,bh,{role:'BE',userId:users.be.id})).status,400);
  assert.equal((await request(`${root}/review`,bh,{documentId:replacement._id,decision:'VERIFIED'})).status,200);
  assert.equal((await request(`${root}/assign`,bh,{role:'BE',userId:users.be.id})).status,200);
  assert.equal((await request(`${root}/available-actions`,be)).status,200);
  const actions=(await request(`${root}/available-actions`,be)).data.availableTransitions;
  assert.ok(actions.includes('DOCUMENT_SUBMITTED_TO_BANK')); assert.ok(!actions.includes('DISBURSEMENT_SUBMITTED'));
  assert.equal((await request(`${root}/documents`,be)).status,200);
  assert.equal((await request(`${root}/transition`,be,{status:'DISBURSEMENT_SUBMITTED',utr:'T1',loanAmount:100,disbursementAmount:50})).status,400);
  assert.equal((await request(`${root}/transition`,ae,{status:'DOCUMENT_SUBMITTED_TO_BANK'})).status,400);
  assert.equal((await request(`${root}/transition`,be,{status:'DOCUMENT_SUBMITTED_TO_BANK'})).status,200);
  const submitted=await ProcessCaseModel.findById(item.id); assert.equal(submitted.status,'DOCUMENT_SUBMITTED_TO_BANK'); assert.equal(submitted.bankProgress.status,'DOCUMENT_SENT_TO_BANK');
  assert.ok((await request(`${root}/available-actions`,be)).data.availableTransitions.includes('DISBURSEMENT_SUBMITTED'));
  assert.equal((await request(`${root}/available-actions`,vendor)).status,404);
  assert.equal((await request(`${doc}/content`,ah,Buffer.from('%PDF-new'),'PUT','application/pdf')).status,400);
  console.log('Bank loan completion authorization, PDF validation, vendor selection and handoff passed');
} finally {if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase();await scanner.close();}
