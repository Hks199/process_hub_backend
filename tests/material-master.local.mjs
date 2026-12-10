if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
process.env.MONGODB_URI='mongodb://127.0.0.1:27092';process.env.PROCESS_DATABASE_NAME=`material_master_test_${process.pid}`;process.env.MANAGEMENT_DATABASE_NAME='management_material_master_test';process.env.JWT_SECRET='local-material-master-test-secret-at-least-32-characters';process.env.LOG_LEVEL='silent';
const {connectDatabase,disconnectDatabase}=await import('../dist/database/connection.js');
const {ProcessUserModel}=await import('../dist/process/process-user.model.js');
const {ProcessCaseModel}=await import('../dist/process/process-case.model.js');
const {ProcessSettingModel}=await import('../dist/process/process-setting.model.js');
const {MasterDataModel}=await import('../dist/models/master-data.model.js');
const {app}=await import('../dist/app.js');await connectDatabase();let server;
try {
 const hash=await bcrypt.hash('password-test-123',4),users={};for(const role of ['MD','PC','OH'])users[role]=await ProcessUserModel.create({name:role,email:`${role.toLowerCase()}@example.test`,role,passwordHash:hash});
 await ProcessSettingModel.create([{key:'material_names',values:['Panel','Inverter','Retired'],updatedBy:users.MD.id},{key:'material_units',values:['pcs','set'],updatedBy:users.MD.id},{key:'min_installation_photos',values:['5'],updatedBy:users.MD.id}]);
 await MasterDataModel.create([{category:'MATERIAL_NAME',code:'PANEL',label:'Panel',createdBy:users.MD.id,updatedBy:users.MD.id},{category:'MATERIAL_NAME',code:'RETIRED',label:'Retired',isActive:false,createdBy:users.MD.id,updatedBy:users.MD.id}]);
 const item=await ProcessCaseModel.create({customer:new Types.ObjectId(),status:'DISBURSEMENT_DONE'});
 server=await new Promise(resolve=>{const l=app.listen(0,'127.0.0.1',()=>resolve(l))});const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,token,body,method=body?'POST':'GET'){const r=await fetch(base+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};}
 async function login(role){const r=await req('/api/auth/login',null,{email:`${role.toLowerCase()}@example.test`,password:'password-test-123'});assert.equal(r.status,200);return r.data.token;}
 const md=await login('MD'),pc=await login('PC'),oh=await login('OH');
 const blocked=await req('/api/master-data?includeInactive=1',md);assert.equal(blocked.status,503);assert.match(blocked.data.error,/index is not initialized/);
 assert.equal((await ProcessSettingModel.findOne({key:'material_names'}).select('+migratedToMasterAt').lean()).migratedToMasterAt,undefined);
 await MasterDataModel.collection.createIndex({category:1,code:1},{name:'unique_master_category_code',unique:true});
 const results=await Promise.all([req('/api/master-data?includeInactive=1',md),req('/api/master-data?includeInactive=1',pc)]);for(const r of results)assert.equal(r.status,200);
 let names=await MasterDataModel.find({category:'MATERIAL_NAME'}).lean(),units=await MasterDataModel.find({category:'MATERIAL_UNIT'}).lean();
 assert.deepEqual(new Set(names.map(x=>x.label)),new Set(['Panel','Inverter','Retired']));assert.equal(names.length,3);assert.equal(names.find(x=>x.label==='Retired').isActive,false);assert.deepEqual(new Set(units.map(x=>x.label)),new Set(['pcs','set']));
 assert.equal((await req('/api/settings/material_names',md,{values:['hidden']},'PUT')).status,400);
 assert.equal((await req('/api/settings/material_units',oh,{values:['hidden']},'PUT')).status,403);
 const settings=await req('/api/settings',md);assert.deepEqual(settings.data.map(x=>x.key),['min_installation_photos']);
 const path=`/api/cases/${item.id}/materials`,send=(name,unit)=>req(path,oh,{materials:[{name,unit,quantity:1}],reason:'Test material'},'PUT');
 assert.equal((await send('Inverter','pcs')).status,200);assert.equal((await send('Retired','pcs')).status,400);assert.equal((await send('Unknown','pcs')).status,400);
 const inverter=names.find(x=>x.label==='Inverter');await MasterDataModel.updateOne({_id:inverter._id},{$set:{isActive:false}});
 await req('/api/master-data?includeInactive=1',md);names=await MasterDataModel.find({category:'MATERIAL_NAME'}).lean();assert.equal(names.find(x=>x.label==='Inverter').isActive,false);assert.equal(names.length,3);
 const fresh=await ProcessCaseModel.create({customer:new Types.ObjectId(),status:'DISBURSEMENT_DONE'});assert.equal((await req(`/api/cases/${fresh.id}/materials`,oh,{materials:[{name:'Inverter',unit:'pcs',quantity:1}],reason:'Test'},'PUT')).status,400);
 assert.equal((await send('Inverter','pcs')).status,200);
 assert.equal((await req('/api/settings/min_installation_photos',md,{values:['3']},'PUT')).status,200);
 console.log('Legacy material migration, idempotence, deactivation, material validation and settings checks passed');
}finally{if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase();}
