if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
const objects = new Map();
S3Client.prototype.send = async function(command) {
 if (command instanceof PutObjectCommand) { objects.set(command.input.Key, command.input); return {}; }
 if (command instanceof DeleteObjectCommand) { objects.delete(command.input.Key); return {}; }
 throw new Error('Unexpected S3 operation');
};
process.env.MONGODB_URI='mongodb://127.0.0.1:27092';process.env.PROCESS_DATABASE_NAME=`cspdcl_test_${process.pid}`;process.env.MANAGEMENT_DATABASE_NAME='management_cspdcl_test';process.env.JWT_SECRET='local-cspdcl-test-secret-at-least-32-characters';process.env.PROCESS_S3_BUCKET='fake-bucket';process.env.AWS_REGION='us-east-1';process.env.AWS_ACCESS_KEY_ID='local-test-key';process.env.AWS_SECRET_ACCESS_KEY='local-test-secret';process.env.LOG_LEVEL='silent';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');
const {ProcessUserModel}=await import('../dist/process/process-user.model.js');
const {ProcessCustomerModel}=await import('../dist/models/process-customer.model.js');
const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');
const {app}=await import('../dist/app.js');
await connectDatabase();let server;
try {
 const hash=await bcrypt.hash('password-test-123',4),users={};
 for(const role of ['PC','AH','MD','DISCOM','AE'])users[role]=await ProcessUserModel.create({name:role,email:`${role.toLowerCase()}@example.test`,role,passwordHash:hash});
 async function make(name,state,status) {const customer=await ProcessCustomerModel.create({customerName:name,customerCode:name,mobileNumber:'123456',importKey:name,createdBy:users.PC.id,siteAddress:'Street <script>',state,district:'Raipur',requiredCapacityKW:3});return ProcessCaseModel.create({customer:customer.id,customerSource:'PROCESS',status,assignedAE:users.AE.id});}
 const cg=await make('Customer A','Chhattisgarh','DCR_DONE'),other=await make('Customer B','Gujarat','DCR_DONE'),early=await make('Customer C','CG','INSTALLATION_DONE');
 server=await new Promise(resolve=>{const l=app.listen(0,'127.0.0.1',()=>resolve(l))});const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,token,body){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};}
 async function login(role){const r=await req('/api/auth/login',null,{email:`${role.toLowerCase()}@example.test`,password:'password-test-123'});assert.equal(r.status,200);return r.data.token;}
 const pc=await login('PC'),ah=await login('AH'),md=await login('MD'),discom=await login('DISCOM'),ae=await login('AE');
 const data={city:'Raipur',division:'Raipur Division',pin:'492001',reference:'NP-CG123',bpNumber:'001234',applicationDate:'2026-12-10'},root=`/api/cases/${cg.id}`;
 assert.equal((await req(`${root}/cspdcl-application`,ah,data)).status,403);
 assert.equal((await req(`/api/cases/${other.id}/cspdcl-application`,pc,data)).status,400);
 assert.equal((await req(`/api/cases/${early.id}/cspdcl-application`,pc,data)).status,400);
 assert.equal((await req(`${root}/cspdcl-application`,pc,{...data,bpNumber:''})).status,400);
 assert.equal((await req(`${root}/cspdcl-application`,pc,{...data,applicationDate:'2026-02-30'})).status,400);
 let made=await req(`${root}/cspdcl-application`,pc,data);assert.equal(made.status,201);assert.match(made.data.url,/^https:\/\//);assert.equal(objects.size,1);
 const stored=[...objects.values()][0];assert.equal(stored.ContentType,'text/html; charset=utf-8');const html=stored.Body.toString('utf8');
 for(const text of ['APPLICATION FOR INSTALLATION','Customer A','Raipur','001234','3 KW','Street &lt;script&gt;','CSPDCL','NP-CG123','492001','Power Purchase Agreement'])assert.ok(html.includes(text),text);
 assert.ok(!html.includes('Customer B'));assert.ok(!html.includes('<script>'));
 for(const token of [pc,ah,md,discom]){const docs=await req(`${root}/documents`,token);assert.equal(docs.status,200);assert.ok(docs.data.some(d=>d._id===made.data.documentId));assert.equal((await req(`${root}/documents/${made.data.documentId}`,token)).status,200);}
 const hidden=await req(`${root}/documents`,ae);assert.equal(hidden.data.some(d=>d._id===made.data.documentId),false);assert.equal((await req(`${root}/documents/${made.data.documentId}`,ae)).status,403);
 assert.ok((await req('/api/notifications',discom)).data.items.some(n=>n.caseId===cg.id&&n.message.includes('CSPDCL application created')));
 console.log('CSPDCL generation, customer data, scoped access and mocked S3 checks passed');
} finally {if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase();}
