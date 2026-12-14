import { randomUUID } from 'node:crypto';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { Types } from 'mongoose';
import type { RequestHandler } from 'express';
import { logger } from '../config/logger.js';
import { QuotationConfigModel } from '../models/quotation-config.model.js';
import { defaultConfig, renderQuotation, subsidyFor, validateConfig, type QuotationFields } from '../process/quotation.js';
import { toPaise } from '../process/money.js';
import { actor, bucket, dateOnly, fail, getCase, id, requireRole, s3, text } from './api.shared.js';

function quoteDocument(item: Awaited<ReturnType<typeof getCase>>, documentId: string) {
  const doc=item.documents.find(d=>d._id.toString()===documentId && d.documentType==='CUSTOMER_QUOTATION' && d.source==='S3' && d.key);
  if(!doc) fail(404,'Quotation not found');
  return doc;
}
function savedQuote(item: Awaited<ReturnType<typeof getCase>>, doc: ReturnType<typeof quoteDocument>): QuotationFields {
  const number=(doc.fileName||'').replace(/\.pdf$/i,'');
  for(const entry of [...item.history].reverse()) {
    const after=entry.after as {quotation?:QuotationFields;documentId?:string}|undefined;
    if(after?.quotation && (after.documentId===doc._id.toString() || (!after.documentId && after.quotation.number===number))) return after.quotation;
  }
  return fail(409,'Quotation details are unavailable for editing');
}
async function removeFile(key:string):Promise<boolean> {
  try { await s3.send(new DeleteObjectCommand({Bucket:bucket,Key:key})); return true; }
  catch { logger.error({ event:'quotation_cleanup_failed', key }, 'Could not remove a quotation file'); return false; }
}
export const getQuotationDetails:RequestHandler=async(req,res)=>{
  requireRole(actor(req),'MD','AH'); const item=await getCase(req),doc=quoteDocument(item,id(req.params.documentId)),q=savedQuote(item,doc);
  res.json({version:item.__v??0,values:{date:q.date,name:q.name,phone:q.phone,address:q.address,state:q.state,capacity:q.capacity,systemType:q.systemType,phase:q.phase,category:q.category,panel:q.panel,inverter:q.inverter,battery:q.battery,payment:q.payment,advisor:q.advisor,advisorPhone:q.advisorPhone,price:(q.pricePaise/100).toFixed(2),remark:q.remark}});
};
export const updateQuotation:RequestHandler=async(req,res)=>{
  const user=actor(req);requireRole(user,'MD','AH');const item=await getCase(req),doc=quoteDocument(item,id(req.params.documentId));
  if(!Number.isSafeInteger(req.body?.expectedVersion) || req.body.expectedVersion!==(item.__v??0)) fail(409,'The case changed. Reload the quotation and try again.');
  const previous=savedQuote(item,doc), input=req.body as Record<string,unknown>;
  const required=(field:string,max=160)=>{const v=text(input[field],max);if(!v)fail(400,`Enter ${field}`);return v};
  const state=required('state'),capacity=required('capacity',20),kw=Number(capacity);
  if(!Number.isFinite(kw)||kw<=0||kw>100000)fail(400,'Enter valid capacity in kW');
  const saved=await QuotationConfigModel.findById('current').lean(), c=validateConfig((saved?.value??defaultConfig) as typeof defaultConfig);
  let pricePaise:number,centralPaise:number,statePaise:number;
  try { pricePaise=toPaise(input.price);const subsidy=subsidyFor(c,state,kw);centralPaise=subsidy.central;statePaise=subsidy.state; } catch(error) { return fail(400,(error as Error).message); }
  if(pricePaise<=0||centralPaise+statePaise>pricePaise)fail(400,'Price must be positive and at least the total subsidy');
  const day=dateOnly(required('date',10)),until=new Date(day.getTime()+c.validityDays*86400000);
  const q:QuotationFields={number:previous.number,date:day.toISOString().slice(0,10),validTill:until.toISOString().slice(0,10),name:required('name'),phone:required('phone'),address:required('address',300),state,capacity,systemType:required('systemType'),phase:required('phase'),category:required('category'),panel:required('panel'),inverter:required('inverter'),battery:required('battery'),payment:required('payment'),advisor:required('advisor'),advisorPhone:required('advisorPhone'),remark:text(input.remark,300),pricePaise,centralPaise,statePaise};
  if(!bucket||!process.env.AWS_REGION)fail(503,'File storage is not configured');
  const body=await renderQuotation(q,c), oldKey=doc.key!, key=`process-hub/${item.id}/quotations/${randomUUID()}.pdf`;
  await s3.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:body,ContentType:'application/pdf',ContentDisposition:'inline',CacheControl:'private, no-store',IfNoneMatch:'*'}));
  doc.key=key;doc.updatedAt=new Date();doc.updatedBy=new Types.ObjectId(user.id);
  item.history.push({kind:'NOTE',actor:new Types.ObjectId(user.id),actorName:user.name,actorRole:user.role,at:new Date(),remark:`Customer quotation ${q.number} edited`,before:{quotation:previous},after:{documentId:doc._id.toString(),quotation:q,subsidyRule:subsidyFor(c,state,kw).rule,validityDays:c.validityDays}});
  try { await item.save(); } catch(error) { await removeFile(key); throw error; }
  const removed=await removeFile(oldKey);
  res.json({updated:true,storageRemovalPending:!removed});
};
export const deleteQuotation:RequestHandler=async(req,res)=>{
  const user=actor(req);requireRole(user,'MD','AH');const item=await getCase(req),doc=quoteDocument(item,id(req.params.documentId));
  if(item.status==='QUOTATION_SENT' && item.documents.filter(d=>d.documentType==='CUSTOMER_QUOTATION').length===1)fail(400,'Keep a quotation on the case while customer verification is pending');
  if(!bucket)fail(503,'File storage is not configured');
  const key=doc.key!,name=doc.fileName||'Quotation',documentId=doc._id.toString();
  item.documents.pull(doc._id);
  item.history.push({kind:'NOTE',actor:new Types.ObjectId(user.id),actorName:user.name,actorRole:user.role,at:new Date(),remark:`Customer quotation ${name} deleted`,before:{documentId,fileName:name}});
  await item.save();const removed=await removeFile(key);
  res.json({deleted:true,storageRemovalPending:!removed});
};
