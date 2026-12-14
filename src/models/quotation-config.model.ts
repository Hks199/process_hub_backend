import { Schema, model } from 'mongoose';
const schema=new Schema({_id:{type:String,required:true},value:{type:Schema.Types.Mixed,required:true},updatedBy:{type:Schema.Types.ObjectId,ref:'ProcessUser',required:true}},{timestamps:true,strict:'throw'});
export const QuotationConfigModel=model('QuotationConfig',schema,'quotation_config');
