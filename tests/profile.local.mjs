if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Disposable test only');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { startFakeClamd } from './helpers/fake-clamd.mjs';
const objects = new Map();
S3Client.prototype.send = async function(command) {
 const key=command.input.Key;
 if(command instanceof PutObjectCommand){objects.set(key,{bytes:Buffer.from(command.input.Body),type:command.input.ContentType});return {}}
 if(command instanceof DeleteObjectCommand){objects.delete(key);return {}}
 if(command instanceof GetObjectCommand){const item=objects.get(key);if(!item)throw new Error('missing');return {Body:{transformToByteArray:async()=>item.bytes},ContentLength:item.bytes.length,ContentType:item.type}}
 throw new Error('Unexpected operation');
};
process.env.PROCESS_S3_BUCKET='synthetic-bucket';process.env.AWS_REGION='us-east-1';
const scanner=await startFakeClamd();process.env.MALWARE_SCAN_HOST='127.0.0.1';process.env.MALWARE_SCAN_PORT=String(scanner.port);
process.env.MONGODB_URI='mongodb://127.0.0.1:27091';process.env.PROCESS_DATABASE_NAME=`process_hub_profile_test_${process.pid}`;process.env.MANAGEMENT_DATABASE_NAME='management_profile_test';process.env.JWT_SECRET='local-test-secret-with-at-least-32-characters';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');const {app}=await import('../dist/app.js');const {ProcessUserModel}=await import('../dist/process/process-user.model.js');
await connectDatabase();let server;
try {
 await ProcessUserModel.create({name:'First',email:'first@example.test',passwordHash:await bcrypt.hash('password-test-123',4),role:'AE'});
 await ProcessUserModel.create({name:'Second',email:'second@example.test',passwordHash:await bcrypt.hash('password-test-123',4),role:'BE'});
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,method='GET',body,token,type){const response=await fetch(base+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(type?{'Content-Type':type}:{})},...(body!==undefined?{body}: {})});return {status:response.status,data:response.status===204?null:await response.json()}}
 async function login(email){const r=await req('/api/auth/login','POST',JSON.stringify({email,password:'password-test-123'}),null,'application/json');assert.equal(r.status,200);return r.data.token}
 const origin='http://localhost:5173';
 const webLogin=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json','Origin':origin,'X-Process-Hub-Web':'1'},body:JSON.stringify({identifier:'first@example.test',password:'password-test-123'})});
 assert.equal(webLogin.status,200);assert.equal((await webLogin.json()).token,undefined);const setCookie=webLogin.headers.get('set-cookie');assert.match(setCookie,/HttpOnly/i);assert.match(setCookie,/SameSite=Strict/i);const cookie=setCookie.split(';')[0];
 const me=await fetch(base+'/api/me',{headers:{Cookie:cookie,Origin:origin}});assert.equal(me.status,200);assert.equal((await me.json()).email,undefined);
 const bad=await fetch(base+'/api/me/profile',{method:'PATCH',headers:{Cookie:cookie,'Content-Type':'application/json',Origin:'http://evil.test','X-Process-Hub-Request':'1'},body:JSON.stringify({name:'Attack'})});assert.equal(bad.status,403);
 const absent=await fetch(base+'/api/me/profile',{method:'PATCH',headers:{Cookie:cookie,'Content-Type':'application/json',Origin:origin},body:JSON.stringify({name:'Attack'})});assert.equal(absent.status,403);
 const good=await fetch(base+'/api/me/profile',{method:'PATCH',headers:{Cookie:cookie,'Content-Type':'application/json',Origin:origin,'X-Process-Hub-Request':'1'},body:JSON.stringify({name:'First'})});assert.equal(good.status,200);
 const logout=await fetch(base+'/api/logout',{method:'POST',headers:{Cookie:cookie,Origin:origin,'X-Process-Hub-Request':'1'}});assert.equal(logout.status,204);assert.match(logout.headers.get('set-cookie'),/process_hub_session=;/);assert.equal((await fetch(base+'/api/me',{headers:{Cookie:cookie}})).status,401);
 const badLogin=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:'http://evil.test','X-Process-Hub-Web':'1'},body:JSON.stringify({identifier:'first@example.test',password:'password-test-123'})});assert.equal(badLogin.status,403);
 const one=await login('first@example.test'),two=await login('second@example.test');
 assert.equal((await req('/api/me/profile')).status,401);
 const before=await req('/api/me/profile','GET',undefined,one);assert.equal(before.data.email,'first@example.test');assert.equal(before.data.passwordHash,undefined);assert.equal(before.data.profilePhotoKey,undefined);
 assert.equal((await req('/api/me/profile','PATCH',JSON.stringify({role:'MD'}),one,'application/json')).status,400);
 const updated=await req('/api/me/profile','PATCH',JSON.stringify({name:'Updated',jobTitle:'Engineer',bio:'Hello'}),one,'application/json');assert.equal(updated.status,200);assert.equal(updated.data.jobTitle,'Engineer');assert.equal((await req('/api/me/profile','GET',undefined,two)).data.name,'Second');
 const png=Buffer.from('89504e470d0a1a0a00000000','hex');
 assert.equal((await req('/api/me/photo','PUT',Buffer.from('not an image'),one,'image/png')).status,400);
 delete process.env.MALWARE_SCAN_HOST;assert.equal((await req('/api/me/photo','PUT',png,one,'image/png')).status,503);process.env.MALWARE_SCAN_HOST='127.0.0.1';
 assert.equal((await req('/api/me/photo','PUT',png,one,'image/png')).status,200);assert.equal(objects.size,1);
 const photo=await req('/api/me/photo','GET',undefined,one);assert.equal(photo.status,200);assert.equal(photo.data.data,png.toString('base64'));assert.equal((await req('/api/me/photo','GET',undefined,two)).status,404);
 assert.equal((await req('/api/me/photo','PUT',png,one,'image/png')).status,200);assert.equal(objects.size,1);
 assert.equal((await req('/api/me/photo','DELETE',undefined,one)).status,200);assert.equal(objects.size,0);assert.equal((await req('/api/me/photo','GET',undefined,one)).status,404);
 console.log('Profile integration checks passed');
} finally {if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase();await scanner.close()}
