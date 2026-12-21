if(process.env.PROCESS_HUB_ALLOW_LOCAL_TEST!=='1')throw new Error('Disposable database required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
process.env.MONGODB_URI='mongodb://127.0.0.1:27092';process.env.PROCESS_DATABASE_NAME=`rate_limit_test_${process.pid}`;process.env.MANAGEMENT_DATABASE_NAME='rate_limit_management';process.env.JWT_SECRET='test-secret-at-least-32-characters-long';process.env.LOG_LEVEL='silent';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');
const {app}=await import('../dist/app.js');
const {ProcessUserModel}=await import('../dist/process/process-user.model.js');
await connectDatabase();let server;
try {
 const passwordHash=await bcrypt.hash('password-test-123',4);
 await ProcessUserModel.create([{name:'Director',email:'md@sample.test',role:'MD',passwordHash},{name:'Executive',email:'ae@sample.test',role:'AE',passwordHash}]);
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});const base=`http://127.0.0.1:${server.address().port}`;
 async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'password-test-123'})});assert.equal(r.status,200);return (await r.json()).token}
 const first=await login('md@sample.test'),second=await login('ae@sample.test');
 for(let batch=0;batch<30;batch++) {const responses=await Promise.all(Array.from({length:20},()=>fetch(base+'/api/me',{headers:{Authorization:`Bearer ${first}`}})));assert.ok(responses.every(r=>r.status===200),`user batch ${batch}: ${responses.map(r=>r.status)}`);await Promise.all(responses.map(r=>r.body?.cancel()));}
 const limited=await fetch(base+'/api/me',{headers:{Authorization:`Bearer ${first}`}});assert.equal(limited.status,429);assert.match(limited.headers.get('retry-after'),/^\d+$/);await limited.body.cancel();
 const other=await fetch(base+'/api/me',{headers:{Authorization:`Bearer ${second}`}});assert.equal(other.status,200);await other.body.cancel();
 for(let batch=0;batch<30;batch++){const responses=await Promise.all(Array.from({length:20},()=>fetch(base+'/api/me',{headers:{Authorization:'Bearer invalid'}})));assert.ok(responses.every(r=>r.status===401),`unauthenticated batch ${batch}: ${responses.map(r=>r.status)}`);await Promise.all(responses.map(r=>r.body?.cancel()));}
 const unauthLimited=await fetch(base+'/api/me',{headers:{Authorization:'Bearer invalid'}});assert.equal(unauthLimited.status,429);await unauthLimited.body.cancel();
 const secondStillValid=await fetch(base+'/api/me',{headers:{Authorization:`Bearer ${second}`}});assert.equal(secondStillValid.status,200);await secondStillValid.body.cancel();
 console.log('Actual authenticated and unauthenticated limits passed');
} finally {if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}
