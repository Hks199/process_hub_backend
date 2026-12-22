if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27092';
process.env.PROCESS_DATABASE_NAME = `district_filter_test_${process.pid}`;
process.env.MANAGEMENT_DATABASE_NAME = 'management_district_filter_test';
process.env.JWT_SECRET = 'vendor-filter-test-secret-at-least-32-characters';
process.env.PROCESS_S3_BUCKET = 'fake-test-bucket'; process.env.AWS_REGION = 'us-east-1'; process.env.LOG_LEVEL = 'silent';
const { connectDatabase, disconnectDatabase } = await import('../dist/database/connection.js');
const { ProcessUserModel } = await import('../dist/process/process-user.model.js');
const { ProcessCaseModel } = await import('../dist/process/process-case.model.js');
const { CustomerModel } = await import('../dist/models/customer.model.js');
const { ProcessCustomerModel } = await import('../dist/models/process-customer.model.js');
const { app } = await import('../dist/app.js');
await connectDatabase(); let server;
try {
 const passwordHash=await bcrypt.hash('password-test-123',4), users={};
 for (const [name,role,isActive] of [['ah','AH',true],['ae','AE',true],['other','AE',true],['v1','VDR',true],['v2','VDR',true],['old','VDR',false]]) users[name]=await ProcessUserModel.create({name,email:`${name}@example.test`,role,isActive,passwordHash});
 async function make(data) {return ProcessCaseModel.create({customer:new Types.ObjectId(),status:'SEND_TO_VENDOR',...data});}
 const a=await make({assignedAE:users.ae._id,selectedVendor:users.v1._id});
 const b=await make({assignedAE:users.ae._id,selectedVendor:users.v1._id,assignedVendor:users.v1._id,loanAmount:1000,loanAmountPaise:100000,bankProgress:{status:'LOAN_APPROVED',bankName:'Test Bank'},disbursements:[{amount:400,amountPaise:40000,utr:'TEST-UTR',submittedBy:users.ah._id,verifiedBy:users.ah._id}]});
 const c=await make({assignedAE:users.ae._id,selectedVendor:users.v1._id,assignedVendor:users.v2._id});
 await make({assignedAE:users.other._id,assignedVendor:users.old._id});
 server=await new Promise(resolve=>{const l=app.listen(0,'127.0.0.1',()=>resolve(l))});
 const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,token,body) {const r=await fetch(base+path,{method:body?'POST':'GET',headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};}
 async function login(name){const r=await req('/api/auth/login',null,{email:`${name}@example.test`,password:'password-test-123'});assert.equal(r.status,200);return r.data.token;}
 const ah=await login('ah'),ae=await login('ae'),v1=await login('v1'),v2=await login('v2');
 let r;
 await CustomerModel.create([{_id:a.customer,customerName:'A',state:' Gujarat '},{_id:b.customer,customerName:'B',state:'GUJARAT'},{_id:c.customer,customerName:'C',state:'Maharashtra'}]);
 const localCustomer=await ProcessCustomerModel.create({customerName:'Local',mobileNumber:'123',customerCode:'LOCAL',importKey:'local',createdBy:users.ah._id,state:'Gujarat'});
 const localCase=await make({customer:localCustomer._id,customerSource:'PROCESS',assignedAE:users.ae._id,assignedVendor:users.v1._id});
 const hiddenCustomer=await ProcessCustomerModel.create({customerName:'Hidden',mobileNumber:'456',customerCode:'HIDDEN',importKey:'hidden',createdBy:users.ah._id,state:'Gujarat'});
 await make({customer:hiddenCustomer._id,customerSource:'PROCESS',assignedAE:users.other._id,assignedVendor:users.v2._id});
 const privateCustomer=await ProcessCustomerModel.create({customerName:'Private',mobileNumber:'789',customerCode:'PRIVATE',importKey:'private',createdBy:users.ah._id,state:'Rajasthan'});
 await make({customer:privateCustomer._id,customerSource:'PROCESS',assignedAE:users.other._id,assignedVendor:users.v2._id});
 await Promise.all([
  CustomerModel.updateOne({_id:a.customer},{$set:{district:' Raipur '}}),
  CustomerModel.updateOne({_id:b.customer},{$set:{district:'RAIPUR'}}),
  CustomerModel.updateOne({_id:c.customer},{$set:{district:'Pune'}}),
  ProcessCustomerModel.updateOne({_id:localCustomer._id},{$set:{district:'Raipur'}}),
  ProcessCustomerModel.updateOne({_id:hiddenCustomer._id},{$set:{district:'Hidden District'}}),
  ProcessCustomerModel.updateOne({_id:privateCustomer._id},{$set:{district:'Private District'}})
 ]);
 r=await req('/api/cases/districts?state=gujarat',ah);assert.equal(r.status,200);assert.deepEqual(new Set(r.data.map(x=>x.toLowerCase())),new Set(['raipur','hidden district']));
 r=await req('/api/cases/districts?state=gujarat',ae);assert.equal(r.status,200);assert.deepEqual(r.data.map(x=>x.toLowerCase()),['raipur']);
 r=await req('/api/cases/districts',v1);assert.equal(r.status,200);assert.deepEqual(r.data.map(x=>x.toLowerCase()),['raipur']);
 r=await req('/api/cases/districts?state=',ah);assert.equal(r.status,400);
 let districtPath=`/api/cases/page?limit=1&state=gujarat&district=raipur&vendor=${users.v1.id}`,districtIds=[];
 do {r=await req(districtPath,ae);assert.equal(r.status,200);assert.equal(r.data.total,3);assert.equal(r.data.stageCounts.find(x=>x.status==='SEND_TO_VENDOR').count,3);districtIds.push(...r.data.items.map(x=>x._id));districtPath=r.data.nextCursor?`/api/cases/page?limit=1&state=gujarat&district=raipur&vendor=${users.v1.id}&cursor=${encodeURIComponent(r.data.nextCursor)}`:null;} while(districtPath);
 assert.deepEqual(new Set(districtIds),new Set([a.id,b.id,localCase.id]));
 r=await req('/api/cases/page?district=hidden%20district',ae);assert.equal(r.data.total,0);
 r=await req('/api/cases/page?district=raipur&state=Maharashtra',ah);assert.equal(r.data.total,0);
 r=await req('/api/cases/page?district=.%2A',ah);assert.equal(r.data.total,0);
 r=await req('/api/cases/page?district=',ah);assert.equal(r.status,400);
 console.log('District filtering and role visibility passed');
} finally {if(server)await new Promise(resolve=>server.close(resolve));await disconnectDatabase();}
