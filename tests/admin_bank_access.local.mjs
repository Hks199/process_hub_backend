if(process.env.PROCESS_HUB_ALLOW_LOCAL_TEST!=='1')throw new Error('Local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
process.env.MONGODB_URI='mongodb://127.0.0.1:27092';process.env.PROCESS_DATABASE_NAME=`bank_access_test_${process.pid}`;process.env.MANAGEMENT_DATABASE_NAME=`bank_management_test_${process.pid}`;process.env.JWT_SECRET='admin-bank-access-test-secret-at-least-32';process.env.LOG_LEVEL='silent';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');
const {ProcessUserModel}=await import('../dist/process/process-user.model.js');
const {ProcessCustomerModel}=await import('../dist/models/process-customer.model.js');
const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');
const {app}=await import('../dist/app.js');
await connectDatabase();let server;
try{
 const passwordHash=await bcrypt.hash('password-test-123',4),users={};
 for(const [role,email] of [['AH','ah'],['AE','ae'],['AE','other'],['BE','be']])users[email]=await ProcessUserModel.create({name:email,email:`${email}@test.example`,role,passwordHash});
 const customer=await ProcessCustomerModel.create({customerName:'Test Customer',mobileNumber:'9999999999',customerCode:'PH-TEST',importKey:'test',createdBy:users.ah.id});
 const item=await ProcessCaseModel.create({customer:customer.id,customerSource:'PROCESS',status:'DISBURSEMENT_DONE',assignedAE:users.ae.id,assignedBE:users.be.id,bankProgress:{status:'LOAN_APPROVED',bankName:'Test Bank',branch:'Test Branch',loanReference:'REF-1'},loanAmountPaise:100000,disbursements:[{amount:500,amountPaise:50000,utr:'UTR-TEST',submittedBy:users.be.id,verifiedBy:users.ah.id}]});
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,token,body,method){const r=await fetch(base+path,{method:method||(body?'POST':'GET'),headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()}}
 async function login(user){const r=await req('/api/auth/login',null,{email:`${user}@test.example`,password:'password-test-123'});assert.equal(r.status,200);return r.data.token}
 const ah=await login('ah'),ae=await login('ae'),other=await login('other');
 for(const token of [ah,ae]){const r=await req(`/api/cases/${item.id}`,token);assert.equal(r.status,200);for(const field of ['bankProgress','financialSummary','loanAmount','loanAmountPaise','pendingDisbursement','disbursements','rejectedDisbursements','utrKeys'])assert.equal(r.data[field],undefined,field);assert.equal((await req(`/api/cases/${item.id}/bank-progress`,token,{status:'LOAN_APPROVED'},'PUT')).status,403)}
 const be=await login('be');const bank=await req(`/api/cases/${item.id}`,be);assert.equal(bank.status,200);assert.equal(bank.data.bankProgress.bankName,'Test Bank');assert.equal(bank.data.disbursements[0].utr,'UTR-TEST');
 assert.equal((await req(`/api/cases/${item.id}`,other)).status,404);
 console.log('AH and AE bank details hidden checks passed');
}finally{if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}
