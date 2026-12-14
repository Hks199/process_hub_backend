import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { defaultConfig, validateConfig, subsidyFor, renderQuotation, amountInWords } from '../dist/process/quotation.js';

test('state and capacity subsidy rules are validated and calculated in paise', () => {
  const config={...defaultConfig,rules:[{state:'Chhattisgarh',minKW:1,maxKW:2,central:'78000',stateAmount:'30000'}]};
  assert.equal(validateConfig(config),config);
  assert.equal(subsidyFor(config,'Chhattisgarh',2).central,7800000);
  assert.equal(subsidyFor(config,'Chhattisgarh',2).state,3000000);
  assert.equal(subsidyFor(config,'Chhattisghar',2).state,3000000);
  assert.equal(amountInWords(19500000),'Rupees One Lakh Ninety Five Thousand Only');
  assert.throws(()=>subsidyFor(config,'Maharashtra',2),/configure/i);
  assert.throws(()=>validateConfig({...config,rules:[...config.rules,{...config.rules[0],minKW:2,maxKW:3}]}),/overlap/i);
  assert.throws(()=>validateConfig({...config,rules:[{...config.rules[0],central:'1.001'}]}));
});
test('quotation PDF contains two pages with calculated price and subsidy',async()=>{
  const q={number:'QTN-TEST',date:'2026-11-23',validTill:'2026-11-28',name:'Test Customer',phone:'1234567890',address:'Test Road',state:'Chhattisgarh',capacity:'2',systemType:'On-Grid Rooftop',phase:'1-Phase',category:'Residential',panel:'ADANI 4 x 540W',inverter:'Inverter',battery:'Not Included',payment:'Bank Finance',advisor:'Advisor',advisorPhone:'1234567890',remark:'',pricePaise:19500000,centralPaise:7800000,statePaise:3000000};
  const bytes=await renderQuotation(q,defaultConfig); const pdf=await PDFDocument.load(bytes);
  assert.equal(pdf.getPageCount(),2);assert(bytes.length>1000);
});

test('supplied Chhattisgarh and Odisha subsidy table applies the cap and leaves unlisted capacities unconfigured', () => {
  const cases=[['Chhattisgarh',1,30000,15000],['Chhattisgarh',2,60000,30000],['Chhattisgarh',3,78000,30000],['Chhattisgarh',4,78000,30000],['Chhattisgarh',10,78000,30000],['Odisha',1,30000,25000],['Odisha',2,60000,50000],['Odisha',3,78000,60000],['Odisha',4,78000,60000],['Odisha',10,78000,60000]];
  for (const [state, amount] of [['Chhattisgarh',30000],['Odisha',60000]]) for (const kw of [3,10,10.1,11,100000]) { const result=subsidyFor(defaultConfig,state,kw); assert.equal(result.central,7800000); assert.equal(result.state,amount*100); }
  for(const [state,kw,central,stateAmount] of cases){const result=subsidyFor(defaultConfig,state,kw);assert.equal(result.central,central*100);assert.equal(result.state,stateAmount*100)}
  for(const kw of [1.5,2.5]) assert.throws(()=>subsidyFor(defaultConfig,'Odisha',kw),/configure/i);
});
