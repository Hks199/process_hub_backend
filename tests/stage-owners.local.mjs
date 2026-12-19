if(process.env.PROCESS_HUB_ALLOW_LOCAL_TEST!=='1')throw new Error('Disposable database required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
process.env.MONGODB_URI='mongodb://127.0.0.1:27092';process.env.PROCESS_DATABASE_NAME=`stage_owner_test_${process.pid}`;process.env.MANAGEMENT_DATABASE_NAME='stage_owner_management';process.env.JWT_SECRET='test-secret-at-least-32-characters-long';process.env.LOG_LEVEL='silent';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');
const {app}=await import('../dist/app.js');
const {ProcessUserModel}=await import('../dist/process/process-user.model.js');
const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');
const {ProcessCustomerModel}=await import('../dist/models/process-customer.model.js');
await connectDatabase();let server;
try{
 const passwordHash=await bcrypt.hash('password-test-123',4);
 const [md,ah,ae,cp]=await ProcessUserModel.create([{name:'Director',email:'md@sample.test',role:'MD',passwordHash},{name:'Admin Head',email:'ah@sample.test',role:'AH',passwordHash},{name:'Admin Executive',email:'ae@sample.test',role:'AE',passwordHash},{name:'Bank Partner',email:'cp@sample.test',role:'CP',passwordHash}]);
 const customers=await ProcessCustomerModel.create([{customerName:'Admin Stage',mobileNumber:'9999999901',customerCode:'STAGE-1',importKey:'stage-1',createdBy:md._id},{customerName:'Executive Stage',mobileNumber:'9999999902',customerCode:'STAGE-2',importKey:'stage-2',createdBy:md._id},{customerName:'Bank Stage',mobileNumber:'9999999903',customerCode:'STAGE-3',importKey:'stage-3',createdBy:md._id}]);
 await ProcessCaseModel.create([{customer:customers[0]._id,customerSource:'PROCESS',status:'ADMIN_REVIEW'},{customer:customers[1]._id,customerSource:'PROCESS',status:'LOGIN_DONE',assignedAE:ae._id},{customer:customers[2]._id,customerSource:'PROCESS',status:'PHS_DONE',bankAssignee:cp._id,bankAssigneeRole:'CP'}]);
 server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener))});const base=`http://127.0.0.1:${server.address().port}`;
 const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:md.email,password:'password-test-123'})});assert.equal(login.status,200);const {token}=await login.json();
 const page=await fetch(base+'/api/cases/page',{headers:{Authorization:`Bearer ${token}`}});assert.equal(page.status,200);const {items}=await page.json();
 const stage=name=>items.find(item=>item.customer.customerName===name).stageOwners;
 assert.ok(stage('Admin Stage').some(owner=>owner.name===ah.name&&owner.scope==='team'));
 assert.ok(stage('Executive Stage').some(owner=>owner.name===ae.name&&owner.scope==='assigned'));
 assert.ok(stage('Bank Stage').some(owner=>owner.name===cp.name&&owner.scope==='assigned'));
 assert.ok(!stage('Bank Stage').some(owner=>owner.role==='BE'));
 console.log('Stage owner list checks passed');
}finally{if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}
