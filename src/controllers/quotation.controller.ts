import { randomUUID } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Types } from 'mongoose';
import type { RequestHandler } from 'express';
import { CustomerModel } from '../models/customer.model.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { QuotationConfigModel } from '../models/quotation-config.model.js';
import { defaultConfig, DEFAULT_SUBSIDY_RULES, renderQuotation, subsidyFor, validateConfig } from '../process/quotation.js';
import { toPaise } from '../process/money.js';
import { actor,bucket,dateOnly,fail,getCase,id,requireRole,s3,text } from './api.shared.js';

async function config() { const saved=await QuotationConfigModel.findById('current').lean(); return validateConfig((saved?.value ?? defaultConfig) as typeof defaultConfig); }
export const getQuotationConfig:RequestHandler=async(req,res)=>{requireRole(actor(req),'MD','AH');res.json(await config());};
export const getSubsidyPresets:RequestHandler=(req,res)=>{requireRole(actor(req),'MD');res.json(DEFAULT_SUBSIDY_RULES);};
export const putQuotationConfig:RequestHandler=async(req,res)=>{const user=actor(req);requireRole(user,'MD');let value;try{value=validateConfig(req.body)}catch(error){return fail(400,(error as Error).message)};await QuotationConfigModel.findByIdAndUpdate('current',{$set:{value,updatedBy:user.id}},{upsert:true,runValidators:true});res.json(value);};
export const createQuotation:RequestHandler=async(req,res)=>{
  const user=actor(req);requireRole(user,'MD','AH');const item=await getCase(req);
  if(item.status!=='ADMIN_REVIEW') fail(400,'Quotation can be generated while the customer is in admin review');
  const customer=item.customerSource==='PROCESS'?await ProcessCustomerModel.findById(item.customer).lean():await CustomerModel.findById(item.customer).lean();
  if(!customer)fail(404,'Customer not found');
  const input=req.body as Record<string,unknown>, c=await config();
  const required=(field:string,fallback:unknown='',max=160)=>{const value=text(input[field] ?? fallback,max);if(!value)fail(400,`Enter ${field}`);return value};
  const name=required('name',customer.customerName),phone=required('phone',customer.mobileNumber),address=required('address',customer.siteAddress,300),state=required('state',customer.state);
  const capacityText=required('capacity',String(customer.requiredCapacityKW??''),20),capacity=Number(capacityText);
  if(!Number.isFinite(capacity)||capacity<=0||capacity>100000)fail(400,'Enter valid capacity in kW');
  let pricePaise:number, centralPaise:number, statePaise:number;
  try{pricePaise=toPaise(input.price ?? customer.rate);const subsidy=subsidyFor(c,state,capacity);centralPaise=subsidy.central;statePaise=subsidy.state}catch(error){return fail(400,(error as Error).message)}
  if(pricePaise<=0||centralPaise+statePaise>pricePaise)fail(400,'Price must be positive and at least the total subsidy');
  const date=dateOnly(required('date','',10));const until=new Date(date.getTime()+c.validityDays*86400000);
  const number=`QTN-${date.toISOString().slice(0,10)}-${randomUUID().slice(0,8).toUpperCase()}`;
  const panelSize = [customer.panelQuantity, customer.panelCapacity].filter(Boolean).join(' x ');
  const panel = [customer.panelBrand, panelSize, customer.panelTechnology].filter(Boolean).join(' ');
  const battery = customer.batteryInverter?.toLowerCase() === 'yes' ? 'Included' : customer.batteryInverter?.toLowerCase() === 'no' ? 'Not Included' : '';
  const inverter = customer.directInverter?.toLowerCase() === 'yes' ? 'Rhino Solar Direct Inverter' : '';
  const q={number,date:date.toISOString().slice(0,10),validTill:until.toISOString().slice(0,10),name,phone,address,state,capacity:capacityText,systemType:required('systemType',customer.systemType || 'On-Grid Rooftop'),phase:required('phase',customer.phase),category:required('category',customer.category),panel:required('panel',panel),inverter:required('inverter',inverter),battery:required('battery',battery),payment:required('payment',customer.paymentMode),advisor:required('advisor',customer.salesPersonName || user.name),advisorPhone:required('advisorPhone',customer.salesPersonMobile),remark:text(input.remark ?? customer.remark,300),pricePaise,centralPaise,statePaise};
  if(!bucket||!process.env.AWS_REGION)fail(503,'File storage is not configured');
  const body=await renderQuotation(q,c),key=`process-hub/${item.id}/quotations/${randomUUID()}.pdf`, docId=new Types.ObjectId();
  await s3.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:body,ContentType:'application/pdf',ContentDisposition:'inline',CacheControl:'private, no-store',IfNoneMatch:'*'}));
  item.documents.push({_id:docId,documentType:'CUSTOMER_QUOTATION',source:'S3',key,fileName:`${number}.pdf`,mimeType:'application/pdf',scanStatus:'NOT_SCANNED',updatedBy:new Types.ObjectId(user.id),updatedAt:new Date()});
  item.history.push({kind:'NOTE',actor:new Types.ObjectId(user.id),actorName:user.name,actorRole:user.role,at:new Date(),remark:`Customer quotation ${number} generated`,after:{quotation:q,subsidyRule:subsidyFor(c,state,capacity).rule,validityDays:c.validityDays}});
  try{await item.save()}catch(error){try{await s3.send(new DeleteObjectCommand({Bucket:bucket,Key:key}))}catch{}throw error}
  res.status(201).json({documentId:docId,number,url:await getSignedUrl(s3,new GetObjectCommand({Bucket:bucket,Key:key}),{expiresIn:300})});
};
export const shareQuotation:RequestHandler=async(req,res)=>{
  requireRole(actor(req),'MD','AH');const item=await getCase(req);const doc=item.documents.find(d=>d._id.toString()===id(req.params.documentId)&&d.documentType==='CUSTOMER_QUOTATION');
  if(!doc||!doc.key)fail(404,'Quotation not found');if(!bucket)fail(503,'File storage is not configured');
  res.json({url:await getSignedUrl(s3,new GetObjectCommand({Bucket:bucket,Key:doc.key}),{expiresIn:86400}),expiresInSeconds:86400});
};

export const downloadQuotation:RequestHandler=async(req,res)=>{
  requireRole(actor(req),'MD','AH');
  const item=await getCase(req);
  const doc=item.documents.find(d=>d._id.toString()===id(req.params.documentId)&&d.documentType==='CUSTOMER_QUOTATION');
  if(!doc||!doc.key)fail(404,'Quotation not found');
  if(!bucket)fail(503,'File storage is not configured');
  const result=await s3.send(new GetObjectCommand({Bucket:bucket,Key:doc.key}));
  if(!result.Body || (result.ContentLength !== undefined && result.ContentLength > 10*1024*1024)) fail(503,'Quotation file is unavailable');
  const bytes=await result.Body.transformToByteArray();
  if(!bytes.length || bytes.length > 10*1024*1024 || Buffer.from(bytes.subarray(0,5)).toString('ascii') !== '%PDF-') fail(503,'Quotation file is unavailable');
  const filename=(doc.fileName || 'quotation.pdf').replace(/[^a-zA-Z0-9._-]/g,'_');
  res.set({'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="${filename}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}).send(Buffer.from(bytes));
};
