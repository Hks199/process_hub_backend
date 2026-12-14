import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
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
  const pdf=await PDFDocument.create(), regular=await pdf.embedFont(StandardFonts.Helvetica), bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  const navy=rgb(.07,.16,.27), green=rgb(.04,.45,.29), grey=rgb(.34,.39,.44), white=rgb(1,1,1);
  const fmt=(p:number)=>`Rs. ${(p/100).toLocaleString('en-IN',{minimumFractionDigits:p%100?2:0,maximumFractionDigits:2})}`;
  const clean=(v:string)=>v.replace(/[^\x20-\x7e]/g,' ').replace(/\s+/g,' ').trim();
  const page1=pdf.addPage([595,842]), page2=pdf.addPage([595,842]);
  function draw(page:typeof page1, value:string, x:number, y:number, size=10, isBold=false, color=navy, max=510){
    let line=''; const font=isBold?bold:regular; let cy=y;
    for(const word of clean(value).split(' ')){const next=line?`${line} ${word}`:word;if(font.widthOfTextAtSize(next,size)>max&&line){page.drawText(line,{x,y:cy,size,font,color});cy-=size+4;line=word}else line=next}
    if(line)page.drawText(line,{x,y:cy,size,font,color}); return cy-size-4;
  }
  const header=(page:typeof page1)=>{page.drawRectangle({x:0,y:758,width:595,height:84,color:navy});draw(page,config.companyName,34,810,20,true,white);draw(page,'QUOTATION',400,811,17,true,white);draw(page,`No. ${q.number}`,352,787,9,false,white,210);};
  const footer=(page:typeof page1,number:number)=>{page.drawLine({start:{x:34,y:48},end:{x:561,y:48},thickness:.5,color:grey});draw(page,`${config.companyName} | ${config.website} | ${config.phone}`,34,32,8,false,grey,320);draw(page,`Quotation ${q.number} | Page ${number} / 2`,345,32,8,false,grey,220)};
  header(page1);header(page2);footer(page1,1);footer(page2,2);
  draw(page1,`Date: ${q.date}     Valid till: ${q.validTill}`,34,738,10,true);draw(page1,'CUSTOMER',34,710,10,true,green);draw(page1,'SALES ADVISOR',315,710,10,true,green);
  draw(page1,q.name,34,691,12,true);draw(page1,`${q.phone} | ${q.address}`,34,674,9,false,grey,245);draw(page1,q.state,34,647,9,false,grey);draw(page1,q.advisor,315,690,11,true);draw(page1,q.advisorPhone,315,673,9,false,grey);
  draw(page1,`${q.capacity} kW ${q.systemType} Solar System | ${q.category}`,34,620,12,true);
  page1.drawRectangle({x:34,y:397,width:527,height:202,color:rgb(.96,.97,.97)});draw(page1,'SYSTEM DETAILS',46,580,10,true,green);
  const details:[string,string][]=[['System type',q.systemType],['Capacity',`${q.capacity} kW`],['Phase',q.phase],['Category',q.category],['Solar panel',q.panel],['Inverter',q.inverter],['Inverter battery',q.battery],['Payment mode',q.payment]];
  details.forEach(([label,value],i)=>{draw(page1,label,46,559-i*19,9,false,grey,180);draw(page1,value,225,559-i*19,9,true,navy,320)});
  draw(page1,'VIVARAN',34,375,10,true,green);draw(page1,'AMOUNT',465,375,10,true,green);
  draw(page1,`${q.capacity} kW ${q.systemType} Solar System`,34,352,10,true,navy,390);draw(page1,fmt(q.pricePaise),450,352,10,true,navy,110);
  draw(page1,`${q.panel} | ${q.inverter}`,34,335,9,false,grey,395);
  [['Kul system keemat (GST sahit)',q.pricePaise],['Kendra subsidy',-q.centralPaise],[`State subsidy (${q.state})`,-q.statePaise],['Subsidy ke baad aapka asli kharch',q.pricePaise-q.centralPaise-q.statePaise]].forEach(([label,value],i)=>{draw(page1,String(label),34,302-i*20,10,i===3);draw(page1,(Number(value)<0?'- ':'')+fmt(Math.abs(Number(value))),450,302-i*20,10,i===3,navy,110)});
  draw(page1,`Kul system keemat (shabdon mein): ${amountInWords(q.pricePaise)}`,34,206,9,false,grey,520);
  draw(page1,`Remark: ${q.remark||'None'}`,34,187,9,false,grey,520); if(config.subsidyDeadline)draw(page1,`Subsidy ki nirdharit antim tithi: ${config.subsidyDeadline}`,34,161,9,true);
  draw(page1,`Anumanit subsidy ${fmt(q.centralPaise+q.statePaise)} hai. Antim rashi eligibility aur approval ke adheen hai.`,34,142,9,false,grey,520);
  draw(page2,`PM Surya Ghar subsidy (${q.state})`,34,730,14,true,green);draw(page2,`Kendra: ${fmt(q.centralPaise)}    State: ${fmt(q.statePaise)}    Kul: ${fmt(q.centralPaise+q.statePaise)}`,34,706,10,true);
  draw(page2,`Aapka system: ${q.capacity} kW ${q.systemType}. Subsidy eligibility aur approval ke adheen hai.`,34,685,9,false,grey);
  draw(page2,'Zaroori documents',34,650,11,true,green);draw(page2,'Kaam kaise hoga',315,650,11,true,green);
  ['Aadhaar card','Latest bijli bill','Bank passbook / cancelled cheque','Chhat ka malikana / adhikar proof','Passport size photo'].forEach((v,i)=>draw(page2,`- ${v}`,34,628-i*21,9));
  ['1. Site survey','2. Registration and DISCOM approval','3. Installation','4. Net metering','5. Subsidy claim and approval','6. Service and AMC'].forEach((v,i)=>draw(page2,v,315,628-i*21,9));
  draw(page2,'Niyam va sharten',34,478,11,true,green);
  const terms=[`1. Quotation ${q.date} se ${config.validityDays} din, yaani ${q.validTill} tak valid hai.`,'2. Sabhi rates GST sahit hain.','3. Subsidy applicable rules, eligibility aur approval ke adheen hai.','4. Customer system ki poori keemat dega. Subsidy customer ke bank khate mein aati hai.','5. Final system design aur panel placement site survey ke baad tay hoga.','6. Quotation ki validity ke andar order par yahi rate lagu hoga.'];
  let y=456;for(const term of terms)y=draw(page2,term,34,y,9,false,navy,520)-5;
  draw(page2,'Sampark karein',34,277,11,true,green);draw(page2,'AAPKE SALES ADVISOR',315,277,10,true,green);
  draw(page2,`${config.phone} | ${config.email} | ${config.website}`,34,255,9,false,navy,255);draw(page2,`Head Office: ${config.address}`,34,236,9,false,navy,255);draw(page2,`Branches: ${config.branches}`,34,207,9,false,navy,255);
  draw(page2,q.advisor,315,255,10,true);draw(page2,q.advisorPhone,315,236,9);draw(page2,`Customer ke hastakshar: ${q.name}`,34,145,9);draw(page2,`${config.companyName} - Authorised Signatory`,315,145,9);
  return pdf.save();
}
