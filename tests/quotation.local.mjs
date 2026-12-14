if(process.env.PROCESS_HUB_ALLOW_LOCAL_TEST!=='1') throw new Error('Local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
process.env.MONGODB_URI='mongodb://127.0.0.1:27092';
process.env.PROCESS_DATABASE_NAME=`quotation_test_${process.pid}`;
process.env.MANAGEMENT_DATABASE_NAME=`quotation_management_${process.pid}`;
process.env.JWT_SECRET='quotation-local-test-secret-at-least-32-characters';
process.env.AWS_REGION='ap-southeast-2';process.env.PROCESS_S3_BUCKET='quotation-test-bucket';
process.env.AWS_ACCESS_KEY_ID='LOCALTEST';process.env.AWS_SECRET_ACCESS_KEY='LOCALTESTSECRET';process.env.LOG_LEVEL='silent';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');
const {ProcessUserModel}=await import('../dist/process/process-user.model.js');
const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');
const {ProcessCustomerModel}=await import('../dist/models/process-customer.model.js');
const {s3}=await import('../dist/controllers/api.shared.js');
const {app}=await import('../dist/app.js');
const writes=[];s3.send=async command=>{if(command.constructor.name==='GetObjectCommand'){const bytes=writes[0].Body;return {ContentLength:bytes.length,Body:{transformToByteArray:async()=>bytes}}}writes.push(command.input);return {}};
await connectDatabase();let server;
try{
 const passwordHash=await bcrypt.hash('password-test-123',4);
 const md=await ProcessUserModel.create({name:'Director',email:'md@test.example',role:'MD',isRoot:true,passwordHash});
 await ProcessUserModel.create({name:'Admin Head',email:'ah@test.example',role:'AH',passwordHash});
 await ProcessUserModel.create({name:'Admin Executive',email:'ae@test.example',role:'AE',passwordHash});
 const customer=await ProcessCustomerModel.create({customerName:'Test Customer',mobileNumber:'9999999999',siteAddress:'Test address',state:'Chhattisgarh',requiredCapacityKW:2,customerCode:'PH-QUOTE',importKey:'quote',createdBy:md.id});
 const item=await ProcessCaseModel.create({customer:customer.id,customerSource:'PROCESS',status:'ADMIN_REVIEW'});
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});const base=`http://127.0.0.1:${server.address().port}`;
 async function request(path,token,body,method=body?'POST':'GET'){const r=await fetch(base+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:r.status===204?null:await r.json()}}
 async function login(email){const r=await request('/api/auth/login',null,{email,password:'password-test-123'});assert.equal(r.status,200);return r.data.token}
 const director=await login('md@test.example'),head=await login('ah@test.example'),exec=await login('ae@test.example');
 const initial=await request('/api/quotation-config',director);assert.equal(initial.status,200);assert.equal(initial.data.rules.length,6);
 assert.equal((await request('/api/quotation-subsidy-presets',head)).status,403);const presets=await request('/api/quotation-subsidy-presets',director);assert.equal(presets.status,200);assert.equal(presets.data.length,6);
 initial.data.rules=[{state:'Chhattisgarh',minKW:1,maxKW:2,central:'78000',stateAmount:'30000'}];
 assert.equal((await request('/api/quotation-config',head,initial.data,'PUT')).status,403);
 assert.equal((await request('/api/quotation-config',director,initial.data,'PUT')).status,200);
 const form={date:'2026-11-23',name:'Test Customer',phone:'9999999999',address:'Test address',state:'Chhattisgarh',capacity:'2',systemType:'On-Grid',phase:'1 Phase',category:'Residential',panel:'4 x 540W',inverter:'Test inverter',battery:'Not Included',payment:'Bank Finance',advisor:'Advisor',advisorPhone:'9999999999',price:'195000',remark:''};
 assert.equal((await request(`/api/cases/${item.id}/quotations`,exec,form)).status,403);
 const generated=await request(`/api/cases/${item.id}/quotations`,head,form);assert.equal(generated.status,201,JSON.stringify(generated.data));assert.equal(writes.length,1);assert.equal(writes[0].ContentType,'application/pdf');
 const saved=await ProcessCaseModel.findById(item.id).lean();assert.equal(saved.documents[0].documentType,'CUSTOMER_QUOTATION');assert.equal(saved.history[0].after.quotation.centralPaise,7800000);assert.equal(saved.history[0].after.quotation.statePaise,3000000);
 assert.equal((await request(`/api/cases/${item.id}/quotations/${generated.data.documentId}/share`,exec)).status,403);
 const filePath=`/api/cases/${item.id}/quotations/${generated.data.documentId}/content`;
 const forbidden=await fetch(base+filePath,{headers:{Authorization:`Bearer ${exec}`}});assert.equal(forbidden.status,403);
 const file=await fetch(base+filePath,{headers:{Authorization:`Bearer ${head}`}});assert.equal(file.status,200);assert.match(file.headers.get('content-type'),/application\/pdf/);assert.equal(Buffer.from(await file.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
 const share=await request(`/api/cases/${item.id}/quotations/${generated.data.documentId}/share`,head);assert.equal(share.status,200);assert.equal(share.data.expiresInSeconds,86400);
 console.log('Quotation authenticated integration checks passed');
}finally{if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}
