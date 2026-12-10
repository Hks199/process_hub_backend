import { createHash } from 'node:crypto';
import { MasterDataModel } from '../models/master-data.model.js';
import { ProcessSettingModel } from '../process/process-setting.model.js';
import { fail } from '../controllers/api.shared.js';

/** Copy legacy settings once, preserving existing master entries and their active state. */
export async function migrateLegacyMaterialSettings(): Promise<void> {
  const settings = await ProcessSettingModel.find({key:{$in:['material_names','material_units']},migratedToMasterAt:{$exists:false}}).lean();
  if (!settings.length) return;
  let indexes:Awaited<ReturnType<typeof MasterDataModel.collection.indexes>> = [];
  try { indexes=await MasterDataModel.collection.indexes(); } catch { /* collection/index not initialized */ }
  if (!indexes.some(index=>index.name==='unique_master_category_code'&&index.unique&&index.key?.category===1&&index.key?.code===1&&Object.keys(index.key).length===2&&!index.sparse&&!index.partialFilterExpression)) fail(503,'Master data index is not initialized; initialize it before migrating material settings');
  for (const setting of settings) {
    const category=setting.key==='material_names'?'MATERIAL_NAME':'MATERIAL_UNIT';
    for (const raw of setting.values ?? []) {
      const label=raw.trim();if (!label) continue;
      if (await MasterDataModel.exists({category,label})) continue;
      const code=`LEGACY_${createHash('sha256').update(label).digest('hex').slice(0,40).toUpperCase()}`;
      const values={label,description:'Migrated from Dynamic values',sortOrder:0,isActive:true,metadata:{},createdBy:setting.updatedBy,updatedBy:setting.updatedBy,history:[{actor:setting.updatedBy,after:{label,isActive:true,source:setting.key}}]};
      try { await MasterDataModel.updateOne({category,code},{$setOnInsert:values},{upsert:true,runValidators:true}); }
      catch (error) { if ((error as {code?:number}).code !== 11000) throw error; }
      const saved=await MasterDataModel.findOne({category,code}).select('label').lean();
      if (!saved || saved.label!==label) fail(503,'A legacy material code conflicts with existing master data');
    }
    await ProcessSettingModel.updateOne({_id:setting._id,values:setting.values,migratedToMasterAt:{$exists:false}},{$set:{migratedToMasterAt:new Date()}});
  }
}
