import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { CustomerQueryModel } from '../models/customer-query.model.js';
import { CustomerModel } from '../models/customer.model.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { caseReadVisibility } from '../process/access.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { decodeCaseCursor, encodeCaseCursor } from '../process/pagination.js';
import { PROCESS_ROLES, canonicalRole, type ProcessRole } from '../process/roles.js';
import { ProcessUserModel } from '../process/process-user.model.js';
import { actor, fail, id, populateCustomers } from './api.shared.js';

const validText = (value:unknown, max:number, name:string) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) return fail(400, `Enter ${name} (maximum ${max} characters)`);
  return value.trim();
};
async function visibleCase(caseId:string, user:{id:string;role:ProcessRole}) {
  const item = await ProcessCaseModel.findOne({ _id:caseId, ...caseReadVisibility(user.role,user.id) }).select('customer customerSource assignedVendor assignedCP assignedRM status').lean();
  if (!item) fail(404, 'Customer case not found');
  return item;
}
export async function queryScope(user:{id:string;role:ProcessRole}):Promise<Record<string,unknown>> {
  const userId = new Types.ObjectId(user.id);
  const scope:Record<string,unknown> = { $or:[{creator:userId},{recipient:userId}] };
  if (['VDR', 'CP', 'RM'].includes(user.role)) scope.caseId = { $in: await ProcessCaseModel.distinct('_id', caseReadVisibility(user.role,user.id)) };
  return scope;
}
async function getThread(queryId:string, user:{id:string;role:ProcessRole}) {
  const query = await CustomerQueryModel.findOne({ _id:queryId, ...await queryScope(user) }).lean();
  if (!query) fail(404, 'Query not found');
  return query;
}
export const getCustomers:RequestHandler = async(req,res) => {
  const user=actor(req), scope=caseReadVisibility(user.role,user.id);
  if (req.query.q !== undefined && (typeof req.query.q !== 'string' || req.query.q.length>100)) fail(400,'Invalid customer search');
  const q=typeof req.query.q==='string'?req.query.q.trim():'';
  if (q) {
    const escaped=q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const match={ $or:[{customerName:{$regex:escaped,$options:'i'}},{customerCode:{$regex:escaped,$options:'i'}},{mobileNumber:{$regex:escaped,$options:'i'}}] };
    const [management,process]=await Promise.all([CustomerModel.find(match).select('_id').lean(),ProcessCustomerModel.find(match).select('_id').lean()]);
    scope.$and=[{$or:[{customerSource:{$ne:'PROCESS'},customer:{$in:management.map(c=>c._id)}},{customerSource:'PROCESS',customer:{$in:process.map(c=>c._id)}}]}];
  }
  let cursor:ReturnType<typeof decodeCaseCursor>;try{cursor=decodeCaseCursor(req.query.cursor)}catch{return fail(400,'Invalid cursor')}
  if(cursor)scope.$or=[{updatedAt:{$lt:cursor.updatedAt}},{updatedAt:cursor.updatedAt,_id:{$lt:cursor.id}}];
  const rows=await ProcessCaseModel.find(scope).select('customer customerSource updatedAt').sort({updatedAt:-1,_id:-1}).limit(26).lean();
  const items=rows.slice(0,25),last=items[items.length-1],nextCursor=rows.length>25&&last?.updatedAt?encodeCaseCursor(last.updatedAt,last._id):null;
  await populateCustomers(items);
  res.json({items:items.map(item=>({caseId:item._id,customer:item.customer})),nextCursor});
};
export const getRecipients:RequestHandler = async(req,res) => {
  const user=actor(req), caseId=id(req.query.caseId), role=req.query.role;
  if (typeof role !== 'string' || !PROCESS_ROLES.includes(role as ProcessRole)) fail(400,'Select a valid role');
  const item=await visibleCase(caseId,user);
  let vendorFilter:Record<string,unknown>={};
  if (role === 'CP' || role === 'RM') {
    const assigned = role === 'CP' ? item.assignedCP : item.assignedRM;
    if (!assigned) return res.json([]);
    vendorFilter = { _id: assigned };
  }
  if (role==='VDR') {
    if (!item.assignedVendor || !await ProcessCaseModel.exists({ _id:item._id, ...caseReadVisibility('VDR',item.assignedVendor.toString()) })) return res.json([]);
    vendorFilter={_id:item.assignedVendor};
  }
  const people=await ProcessUserModel.find({role: role === 'BH' || role === 'DISCOM' ? { $in: ['BH', 'DISCOM'] } : role as ProcessRole,isActive:true,...vendorFilter,...(['VDR','CP','RM'].includes(role)?{}:{_id:{$ne:new Types.ObjectId(user.id)}})}).select('name role').sort({name:1,_id:1}).lean();
  res.json(people.filter(person=>person._id.toString()!==user.id).map(person=>({...person,role:canonicalRole(person.role)})));
};
export const listQueries:RequestHandler = async(req,res) => {
  const user=actor(req),scope=await queryScope(user);let cursor:ReturnType<typeof decodeCaseCursor>;
  try {cursor=decodeCaseCursor(req.query.cursor)} catch {return fail(400,'Invalid cursor')}
  if (cursor) scope.$and=[{$or:[{lastMessageAt:{$lt:cursor.updatedAt}},{lastMessageAt:cursor.updatedAt,_id:{$lt:cursor.id}}]}];
  const rows=await CustomerQueryModel.find(scope).select('-messages').sort({lastMessageAt:-1,_id:-1}).limit(51).lean();
  const items=rows.slice(0,50),last=items[items.length-1];
  res.json({items,nextCursor:rows.length>50&&last?encodeCaseCursor(last.lastMessageAt,last._id):null});
};
export const createQuery:RequestHandler = async(req,res) => {
  const user=actor(req),caseId=id(req.body?.caseId),recipientId=id(req.body?.recipientId);
  const subject=validText(req.body?.subject,160,'a subject'),message=validText(req.body?.message,2000,'a message');
  if (recipientId===user.id) fail(400,'Choose another team member');
  const item=await visibleCase(caseId,user);
  const target=await ProcessUserModel.findOne({_id:recipientId,isActive:true}).select('name role').lean();
  if (!target) fail(400,'Choose an active team member');
  if (['VDR','CP','RM'].includes(target.role) && !await ProcessCaseModel.exists({_id:item._id,...caseReadVisibility(target.role,target._id.toString())})) fail(403,'The vendor cannot access this customer');
  const customer=item.customerSource==='PROCESS'?await ProcessCustomerModel.findById(item.customer).select('customerName customerCode').lean():await CustomerModel.findById(item.customer).select('customerName customerCode').lean();
  if (!customer?.customerName) fail(400,'Customer details are unavailable');
  const now=new Date();const thread=await CustomerQueryModel.create({caseId:item._id,customerName:customer.customerName,customerCode:customer.customerCode||'',subject,creator:new Types.ObjectId(user.id),creatorName:user.name,creatorRole:user.role,recipient:target._id,recipientName:target.name,recipientRole:target.role,lastMessageAt:now,lastMessage:message,messages:[{sender:new Types.ObjectId(user.id),senderName:user.name,senderRole:user.role,recipient:target._id,text:message,createdAt:now}]});
  res.status(201).json({id:thread.id});
};
export const getQuery:RequestHandler = async(req,res) => {res.json(await getThread(id(req.params.queryId),actor(req)))};
export const replyQuery:RequestHandler = async(req,res) => {
  const user=actor(req),query=await getThread(id(req.params.queryId),user),message=validText(req.body?.message,2000,'a message');
  if (query.messages.length>=1000) fail(400,'This query has reached the message limit');
  const target=query.creator.toString()===user.id?query.recipient:query.creator;
  const other = await ProcessUserModel.findOne({_id:target,isActive:true}).select('role').lean();
  if (!other) fail(400,'The other participant is no longer active');
  if (['VDR','CP','RM'].includes(other.role) && !await ProcessCaseModel.exists({_id:query.caseId,...caseReadVisibility(other.role,target.toString())})) fail(400,'The vendor no longer has access to this customer');
  const now=new Date();
  const updated=await CustomerQueryModel.findOneAndUpdate({_id:query._id,...await queryScope(user),'messages.999':{$exists:false}},{$push:{messages:{sender:new Types.ObjectId(user.id),senderName:user.name,senderRole:user.role,recipient:target,text:message,createdAt:now}},$set:{lastMessage:message,lastMessageAt:now}},{new:true,runValidators:true}).lean();
  if (!updated) fail(409,'The query changed; refresh and retry');res.status(201).json(updated);
};
export const readQuery:RequestHandler = async(req,res) => {
  const user=actor(req),queryId=id(req.params.queryId);await getThread(queryId,user);
  const ids:unknown=req.body?.messageIds;
  if (!Array.isArray(ids) || ids.length > 1000 || ids.some(value=>typeof value!=='string'||!/^[a-fA-F0-9]{24}$/.test(value))) fail(400,'Invalid message selection');
  if (ids.length) await CustomerQueryModel.updateOne({_id:queryId,...await queryScope(user)},{$set:{'messages.$[message].readAt':new Date()}},{arrayFilters:[{'message._id':{$in:ids.map(value=>new Types.ObjectId(value))},'message.recipient':new Types.ObjectId(user.id),'message.readAt':{$exists:false}}]});
  res.status(204).end();
};
