if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Disposable test only');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
process.env.MONGODB_URI='mongodb://127.0.0.1:27092'; process.env.PROCESS_DATABASE_NAME=`process_bulk_${process.pid}`; process.env.MANAGEMENT_DATABASE_NAME='management_bulk_test'; process.env.JWT_SECRET='local-bulk-test-secret-at-least-32-characters'; process.env.LOG_LEVEL='silent';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js'); const {app}=await import('../dist/app.js'); const {ProcessUserModel}=await import('../dist/process/process-user.model.js');
await connectDatabase(); let server;
try {
 await ProcessUserModel.createIndexes(); const passwordHash=await bcrypt.hash('password-test-123',4);
 await ProcessUserModel.create([{name:'Director',email:'md@example.test',role:'MD',isRoot:true,passwordHash},{name:'Executive',email:'ae@example.test',role:'AE',passwordHash}]);
 server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener))}); const base=`http://127.0.0.1:${server.address().port}`, mime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
 async function request(path,token,method='GET',body,type='application/json',extra={}) {const r=await fetch(base+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body!==undefined?{'Content-Type':type}:{}),...extra},...(body!==undefined?{body:Buffer.isBuffer(body)?body:JSON.stringify(body)}:{})}); const bytes=Buffer.from(await r.arrayBuffer()); return {status:r.status,data:r.headers.get('content-type')?.includes('application/json')?JSON.parse(bytes.toString()):bytes};}
 async function login(email,password='password-test-123'){const r=await request('/api/auth/login',null,'POST',{email,password}); assert.equal(r.status,200,JSON.stringify(r.data));return r.data.token}
 const md=await login('md@example.test'),ae=await login('ae@example.test');
 assert.equal((await request('/api/users/bulk-template',ae)).status,403);
 const template=await request('/api/users/bulk-template',md);assert.equal(template.status,200);
 const book=new ExcelJS.Workbook();await book.xlsx.load(template.data);const sheet=book.worksheets[0];
 sheet.addRow(['Partner','cp@example.test','CP','CP-001','9876543210','new-password-123']);
 sheet.addRow(['Manager','rm@example.test','RM','RM-001','','new-password-456']);
 sheet.addRow(['Repeated','cp@example.test','CP','CP-002','','new-password-789']);
 const bytes=Buffer.from(await book.xlsx.writeBuffer());
 assert.equal((await request('/api/users/bulk-preview',ae,'POST',bytes,mime)).status,403);
 const preview=await request('/api/users/bulk-preview',md,'POST',bytes,mime);assert.equal(preview.status,200,JSON.stringify(preview.data));assert.equal(preview.data.rows.length,3);assert.equal(preview.data.rows[0].errors.length,0);assert.ok(preview.data.rows[2].errors.length);assert.ok(!JSON.stringify(preview.data).includes('new-password'));
 assert.equal((await request('/api/users/bulk-create',md,'POST',bytes,mime,{'x-workbook-sha256':'wrong'})).status,400);
 const created=await request('/api/users/bulk-create',md,'POST',bytes,mime,{'x-workbook-sha256':preview.data.sha256});assert.equal(created.status,200,JSON.stringify(created.data));assert.equal(created.data.created,2);assert.ok(!JSON.stringify(created.data).includes('new-password'));
 await login('CP-001','new-password-123'); await login('RM-001','new-password-456');
 const repeated=await request('/api/users/bulk-create',md,'POST',bytes,mime,{'x-workbook-sha256':preview.data.sha256});assert.equal(repeated.data.created,0);
 console.log('Bulk template, authorization, validation, credential login and duplicate checks passed');
} finally {if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase()}
