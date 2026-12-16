if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
process.env.MONGODB_URI='mongodb://127.0.0.1:27160';
process.env.PROCESS_DATABASE_NAME=`installer_test_${process.pid}`;
process.env.MANAGEMENT_DATABASE_NAME=`installer_management_${process.pid}`;
process.env.JWT_SECRET='local-installer-test-secret-with-at-least-32-characters';
process.env.LOG_LEVEL='silent'; process.env.AWS_REGION='ap-southeast-2';
process.env.PROCESS_S3_BUCKET='local-test-bucket'; process.env.AWS_ACCESS_KEY_ID='LOCALTEST'; process.env.AWS_SECRET_ACCESS_KEY='LOCALTESTSECRET';
const { connectDatabase, disconnectDatabase } = await import('../dist/database/connection.js');
const { ProcessUserModel } = await import('../dist/process/process-user.model.js');
const { ProcessCustomerModel } = await import('../dist/models/process-customer.model.js');
const { ProcessCaseModel } = await import('../dist/process/process-case.model.js');
const { ProcessSettingModel } = await import('../dist/process/process-setting.model.js');
const { s3 } = await import('../dist/controllers/api.shared.js');
const { app } = await import('../dist/app.js');
const objects = new Map();
s3.send = async command => { const input=command.input; if(command.constructor.name==='PutObjectCommand') objects.set(input.Key,input); if(command.constructor.name==='DeleteObjectCommand') objects.delete(input.Key); if(command.constructor.name==='HeadObjectCommand'){const f=objects.get(input.Key);return {ContentLength:f.Body.length,ContentType:f.ContentType,Metadata:f.Metadata}} return {}; };
await connectDatabase(); let server;
try {
 const passwordHash=await bcrypt.hash('installer-test-password',4), users={};
 for(const role of ['OH','AOH','AH','BH','ABDH','ACCOUNTANT','VDR']) users[role]=await ProcessUserModel.create({name:role,email:`${role.toLowerCase()}@installer.test`,role,passwordHash});
 const customer=await ProcessCustomerModel.create({customerName:'Installation Test',mobileNumber:'9999999999',customerCode:'INST-1',importKey:'inst1',createdBy:users.AH.id});
 const item=await ProcessCaseModel.create({customer:customer.id,customerSource:'PROCESS',status:'MATERIAL_UNLOADED',assignedVendor:users.VDR.id});
 await ProcessSettingModel.create({key:'min_installation_photos',values:['1'],updatedBy:users.AH.id});
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,token,body,method,contentType){const r=await fetch(base+path,{method:method||(body?'POST':'GET'),headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':contentType||'application/json'}:{})},...(body?{body:contentType?body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json().catch(()=>null)}}
 const tokens={}; for(const role of Object.keys(users)){const r=await req('/api/auth/login',null,{email:`${role.toLowerCase()}@installer.test`,password:'installer-test-password'});assert.equal(r.status,200);tokens[role]=r.data.token;}
 const path=`/api/cases/${item.id}`;
 assert.equal((await req(`${path}/installer-link`,tokens.AH,{})).status,403);
 assert.equal((await req(`${path}/transition`,tokens.OH,{status:'INSTALLATION_DONE',attachmentKeys:[]})).status,400);
 let link=await req(`${path}/installer-link`,tokens.OH,{});assert.equal(link.status,201,JSON.stringify(link.data));
 let installer=link.data.token;
 assert.equal((await req('/api/installer/session',installer)).data.customerName,'Installation Test');
 assert.equal((await req('/api/installer/submit',installer,{})).status,400);
 assert.equal((await req('/api/installer/upload',installer,Buffer.from([255,216,255,0]),'PUT','image/jpeg')).status,201);
 assert.equal((await req('/api/installer/submit',installer,{})).status,400);
 assert.equal((await req('/api/installer/upload',installer,Buffer.from([0,0,0,16,102,116,121,112,0]),'PUT','video/mp4')).status,201);
 assert.equal((await req('/api/installer/submit',installer,{})).status,200);
 assert.equal((await req('/api/installer/session',installer)).status,401);
 let review=await req(`${path}/installer-review`,tokens.AOH);assert.equal(review.status,200);assert.equal(review.data.files.length,2);
 assert.equal((await req(`${path}/installer-files/${review.data.files[0].id}`,tokens.AH)).status,403);
 assert.equal((await req(`${path}/installer-verify`,tokens.AH,{})).status,403);
 assert.equal((await req(`${path}/installer-reject`,tokens.AOH,{remark:'Need clearer photographs'})).status,200);
 link=await req(`${path}/installer-link`,tokens.AOH,{});assert.equal(link.status,201);installer=link.data.token;
 assert.equal((await req('/api/installer/upload',installer,Buffer.from([255,216,255,0]),'PUT','image/jpeg')).status,201);
 assert.equal((await req('/api/installer/upload',installer,Buffer.from([0,0,0,16,102,116,121,112,0]),'PUT','video/mp4')).status,201);
 assert.equal((await req('/api/installer/submit',installer,{})).status,200);
 assert.equal((await req(`${path}/installer-verify`,tokens.OH,{})).status,200);
 assert.equal((await ProcessCaseModel.findById(item.id)).status,'INSTALLATION_DONE');

 const installMessage='Installation verified: vendor must upload DCR certificate, invoice and meter payment receipt';
 assert.equal((await req(`${path}/installer-verify`,tokens.OH,{})).status,409);
 for (const role of ['OH','AOH','BH','ABDH','ACCOUNTANT','VDR']) {
   const notices=await req('/api/notifications',tokens[role]);
   assert.equal(notices.status,200,role); assert.equal(notices.data.items.filter(n=>n.caseId===item.id && n.message===installMessage).length,1,role);
 }
 async function uploadDcr(kind) {
   const registration=await req(`${path}/uploads`,tokens.VDR,{kind,contentType:'application/pdf'}); assert.equal(registration.status,200,JSON.stringify(registration.data));
   const content=Buffer.from('%PDF-1.4\nDCR test\n%%EOF');
   assert.equal((await req(`${path}/uploads/${registration.data.uploadId}/content`,tokens.VDR,content,'PUT','application/pdf')).status,204);
   return registration.data.key;
 }
 const dcr=await uploadDcr('DCR_CERTIFICATE'), invoice=await uploadDcr('VENDOR_INVOICE');
 assert.equal((await req(`${path}/transition`,tokens.VDR,{status:'DCR_DONE',attachmentKeys:[dcr,invoice]})).status,400);
 const receipt=await uploadDcr('METER_PAYMENT_RECEIPT');
 const complete=await req(`${path}/transition`,tokens.VDR,{status:'DCR_DONE',attachmentKeys:[dcr,invoice,receipt]}); assert.equal(complete.status,200,JSON.stringify(complete.data));
 const vendorCase=await req(path,tokens.VDR); assert.equal(vendorCase.status,200); assert.equal(vendorCase.data.attachments.filter(f=>['DCR_CERTIFICATE','VENDOR_INVOICE','METER_PAYMENT_RECEIPT'].includes(f.kind)).length,3);
 const vendorPage=await req('/api/cases/page',tokens.VDR); assert.ok(vendorPage.data.overviewStages.includes('DCR_DONE'));
 for (const role of ['BH','ABDH']) { const notices=await req('/api/notifications',tokens[role]); assert.ok(notices.data.items.some(n=>n.caseId===item.id&&n.message==='Case status: dcr done'),role); }


 assert.equal(objects.size,7);
 console.log('Installer link, uploads, rework, access and verification passed');
} finally { if(server) await new Promise(resolve=>server.close(resolve)); await disconnectDatabase(); }
