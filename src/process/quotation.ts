import { renderQuotationTemplate } from './quotation-template.js';
import { toPaise } from '../process/money.js';

export type SubsidyRule = { state: string; minKW: number; maxKW: number; central: string; stateAmount: string };
export type QuotationConfig = { validityDays: number; companyName: string; phone: string; email: string; website: string; address: string; branches: string; subsidyDeadline: string; rules: SubsidyRule[] };
export const DEFAULT_SUBSIDY_RULES: SubsidyRule[] = [
  { state:'Chhattisgarh', minKW:1, maxKW:1, central:'30000', stateAmount:'15000' },
  { state:'Chhattisgarh', minKW:2, maxKW:2, central:'60000', stateAmount:'30000' },
  { state:'Chhattisgarh', minKW:3, maxKW:100000, central:'78000', stateAmount:'30000' },
  { state:'Odisha', minKW:1, maxKW:1, central:'30000', stateAmount:'25000' },
  { state:'Odisha', minKW:2, maxKW:2, central:'60000', stateAmount:'50000' },
  { state:'Odisha', minKW:3, maxKW:100000, central:'78000', stateAmount:'60000' }
];
export const defaultConfig: QuotationConfig = { validityDays: 5, companyName: 'Sunvika Pvt. Ltd.', phone: '9993292555', email: 'info@sunvika.in', website: 'sunvika.in', address: 'First Floor, Jaggi Complex, Kali Badi Road, Raipur 492001', branches: 'Raipur', subsidyDeadline: '', rules: DEFAULT_SUBSIDY_RULES.map(rule => ({ ...rule })) };
export const stateKey = (value: string) => { const key = value.trim().toLowerCase().replace(/[^a-z]/g, ''); return ['cg', 'chhattisghar', 'chattisgarh', 'chhattishgarh'].includes(key) ? 'chhattisgarh' : key; };
export function validateConfig(input: QuotationConfig): QuotationConfig {
  if (!input || !Number.isInteger(input.validityDays) || input.validityDays < 1 || input.validityDays > 365 || !Array.isArray(input.rules) || input.rules.length > 200) throw new Error('Invalid validity or subsidy rules');
  for (const name of ['companyName','phone','email','website','address','branches'] as const) if (typeof input[name] !== 'string' || !input[name].trim() || input[name].length > 240) throw new Error(`Enter ${name}`);
  if (typeof input.subsidyDeadline !== 'string' || (input.subsidyDeadline && !/^\d{4}-\d{2}-\d{2}$/.test(input.subsidyDeadline))) throw new Error('Invalid subsidy deadline');
  for (const [index, rule] of input.rules.entries()) {
    if (!rule || typeof rule.state !== 'string' || !stateKey(rule.state) || !Number.isFinite(rule.minKW) || !Number.isFinite(rule.maxKW) || rule.minKW < 0 || rule.maxKW < rule.minKW) throw new Error('Invalid state subsidy range');
    toPaise(rule.central); toPaise(rule.stateAmount);
    if (input.rules.slice(0,index).some(other => stateKey(other.state) === stateKey(rule.state) && rule.minKW <= other.maxKW && rule.maxKW >= other.minKW)) throw new Error('Subsidy ranges for the same state must not overlap');
  }
  return input;
}
export function subsidyFor(config: QuotationConfig, state: string, capacity: number) {
  const rule=config.rules.find(item => stateKey(item.state) === stateKey(state) && capacity >= item.minKW && capacity <= item.maxKW);
  if (!rule) throw new Error('MD must configure a subsidy rule for this state and capacity before generating a quotation');
  return { central: toPaise(rule.central), state: toPaise(rule.stateAmount), rule };
}
export function amountInWords(paise:number):string {
  const small=['Zero','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
  const tens=['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
  const integer=(n:number):string=>{if(n<20)return small[n]!;if(n<100)return tens[Math.floor(n/10)]!+(n%10?' '+small[n%10]:'');if(n<1000)return small[Math.floor(n/100)]+' Hundred'+(n%100?' '+integer(n%100):'');for(const [unit,label] of [[100000000000,'Kharab'],[1000000000,'Arab'],[10000000,'Crore'],[100000,'Lakh'],[1000,'Thousand']] as [number,string][])if(n>=unit)return integer(Math.floor(n/unit))+' '+label+(n%unit?' '+integer(n%unit):'');return ''};
  const rupees=Math.floor(paise/100),fraction=paise%100;
  return `Rupees ${integer(rupees)}${fraction?' and '+integer(fraction)+' Paise':''} Only`;
}
export type QuotationFields = { number:string; date:string; validTill:string; name:string; phone:string; address:string; state:string; capacity:string; systemType:string; phase:string; category:string; panel:string; inverter:string; battery:string; payment:string; advisor:string; advisorPhone:string; remark:string; pricePaise:number; centralPaise:number; statePaise:number };
export async function renderQuotation(q: QuotationFields, config: QuotationConfig): Promise<Uint8Array> {
  return renderQuotationTemplate(q, config);
}
