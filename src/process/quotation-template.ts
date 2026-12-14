import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFFont } from 'pdf-lib';
import { quotationLogo } from './quotation-logo.js';
import { amountInWords, type QuotationConfig, type QuotationFields } from './quotation.js';

/** Recreates the supplied two-page Sunvika quotation while keeping all amounts customer-specific. */
export async function renderQuotationTemplate(q: QuotationFields, config: QuotationConfig): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = await pdf.embedPng(Buffer.from(quotationLogo, 'base64'));
  const navy=rgb(0.035,0.06,0.39), orange=rgb(0.95,0.38,0), gray=rgb(.38,.43,.55), light=rgb(.79,.82,.93), white=rgb(1,1,1);
  const p1=pdf.addPage([595,842]), p2=pdf.addPage([595,842]);
  const left=34, right=561, width=527;
  const clean=(v:string)=>String(v ?? '').replace(/[^\x20-\x7e]/g,' ').replace(/\s+/g,' ').trim();
  const money=(paise:number)=>`Rs. ${(paise/100).toLocaleString('en-IN',{minimumFractionDigits:paise%100?2:0,maximumFractionDigits:2})}`;
  const date=(iso:string)=>{const d=new Date(`${iso}T00:00:00Z`);return Number.isNaN(d.valueOf())?iso:d.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});};
  function text(page:PDFPage,value:string,x:number,y:number,size=8,font:PDFFont=regular,color=navy,maxWidth=500,align:'left'|'right'='left') {
    const v=clean(value); if (!v) return;
    const real=Math.min(size, size*maxWidth/Math.max(font.widthOfTextAtSize(v,size),1));
    page.drawText(v,{x:align==='right'?x-font.widthOfTextAtSize(v,real):x,y,size:real,font,color});
  }
  function box(page:PDFPage,x:number,y:number,w:number,h:number){page.drawRectangle({x,y,width:w,height:h,borderWidth:.55,borderColor:light});}
  function line(page:PDFPage,x1:number,y1:number,x2:number,y2:number){page.drawLine({start:{x:x1,y:y1},end:{x:x2,y:y2},thickness:.55,color:light});}
  function header(page:PDFPage,first:boolean){
    page.drawImage(logo,{x:34,y:778,width:145,height:49});
    text(page,'Q U O T A T I O N',right,803,16,bold,navy,220,'right');
    text(page,`No. ${q.number}`,right,787,8,bold,navy,235,'right');
    if(first) text(page,`Date: ${date(q.date)}  |  Valid till: ${date(q.validTill)}`,right,777,8,regular,gray,240,'right');
  }
  function footer(page:PDFPage,num:number){
    line(page,left,189,right,189);
    text(page,`${config.companyName}  |  ${config.website}  |  ${config.phone}`,left,178,7,regular,gray,260);
    text(page,`Quotation ${q.number}  |  Page ${num} / 2`,right,178,7,regular,gray,260,'right');
  }
  header(p1,true);header(p2,false);footer(p1,1);footer(p2,2);
  box(p1,left,687,width,60);line(p1,340,687,340,747);
  text(p1,'C U S T O M E R',43,735,7,bold,orange);text(p1,'S A L E S   A D V I S O R',349,735,7,bold,orange);
  text(p1,q.name,43,719,10,bold,navy,285);text(p1,`${q.phone}  |  ${q.address}`,43,705,8,regular,navy,285);text(p1,q.state,43,693,8,regular,gray,280);
  text(p1,q.advisor,349,719,10,bold,navy,200);text(p1,q.advisorPhone,349,705,8,regular,navy,200);
  text(p1,`${q.capacity} kW ${q.systemType} Solar System  |  ${q.category}`,left,668,13,bold,navy,width);
  const top=655,row=19;
  box(p1,left,top-10*row,width,10*row);
  text(p1,'S Y S T E M   D E T A I L S',42,top-13,7,bold,gray);
  const details:[string,string][]=[['System type',q.systemType],['Capacity',`${q.capacity} kW`],['Phase',q.phase],['Category',q.category],['Solar panel',q.panel],['Inverter',q.inverter],['Inverter battery',q.battery],['Subsidy',`PM Surya Ghar + ${q.state} state top-up`],['Payment mode',q.payment]];
  details.forEach(([label,value],i)=>{const y=top-(i+1)*row;line(p1,left,y,right,y);text(p1,label,42,y-13,8,regular,gray,185);text(p1,value,242,y-13,8,bold,navy,310)});
  const tableTop=458;box(p1,left,303,width,155);
  text(p1,'V I V A R A N',42,444,7,bold,gray);text(p1,'A M O U N T',552,444,7,bold,gray,90,'right');line(p1,left,439,right,439);
  text(p1,`${q.capacity} kW ${q.systemType} Solar System`,42,426,9,bold,navy,380);text(p1,money(q.pricePaise),552,426,9,bold,navy,120,'right');
  text(p1,`${q.panel}  |  ${q.inverter}`,42,413,8,regular,gray,380);line(p1,left,407,right,407);
  text(p1,'Kul system keemat',42,394,9,bold);text(p1,'GST sahit',42,383,8,regular,gray);text(p1,money(q.pricePaise),552,391,10,bold,navy,120,'right');line(p1,left,378,right,378);
  text(p1,'Kendra subsidy (PM Surya Ghar)',42,363,9,bold);text(p1,`- ${money(q.centralPaise)}`,552,363,9,bold,navy,120,'right');line(p1,left,355,right,355);
  text(p1,`State subsidy (${q.state})`,42,340,9,bold);text(p1,`- ${money(q.statePaise)}`,552,340,9,bold,navy,120,'right');
  text(p1,'Subsidy ke baad aapka asli kharch',42,315,9,bold,gray,360);text(p1,money(q.pricePaise-q.centralPaise-q.statePaise),552,315,13,bold,orange,130,'right');
  text(p1,`Kul system keemat (shabdon mein): ${amountInWords(q.pricePaise)}`,left,289,8,bold,navy,width);
  text(p1,`Remark: ${q.remark||'None'}`,left,273,8,regular,gray,width);
  p1.drawRectangle({x:left,y:201,width,height:50,borderWidth:.7,borderColor:rgb(1,.72,.5)});p1.drawRectangle({x:left,y:201,width:3,height:50,color:orange});
  text(p1,config.subsidyDeadline?`Subsidy ki nirdharit antim tithi: ${config.subsidyDeadline}`:'Subsidy ki jankari',46,236,8,bold,orange,500);
  text(p1,`Anumanit subsidy ${money(q.centralPaise+q.statePaise)} hai. Antim rashi aur claim lagu niyamon aur approvals ke adheen hai.`,46,221,8,regular,navy,500);

  text(p2,`PM Surya Ghar subsidy (${q.state})`,left,760,11,bold);
  box(p2,left,670,width,80);const band=Number(q.capacity)>=3?'3 kW and above':`${q.capacity} kW`;
  text(p2,band,550,735,8,bold,orange,120,'right');line(p2,left,727,right,727);
  [['Kendra',q.centralPaise],['State',q.statePaise],['Kul',q.centralPaise+q.statePaise]].forEach(([label,value],i)=>{const y=714-i*19;text(p2,String(label),42,y,8,i===2?bold:regular,i===2?navy:gray);text(p2,money(Number(value)),550,y,8,bold,navy,140,'right');if(i<2)line(p2,left,y-7,right,y-7)});
  text(p2,`Aapka system: ${q.capacity} kW ${q.systemType}. Subsidy lagu niyamon, eligibility aur approval ke adheen hai.`,left,656,8,regular,gray,width);
  text(p2,'Zaroori documents',left,625,11,bold);text(p2,'Kaam kaise hoga',274,625,11,bold);
  const docs=['Aadhaar card','Latest bijli bill','Bank passbook ya cancelled cheque','Chhat ka malikana / adhikar proof','Passport size photo'];
  docs.forEach((v,i)=>{const y=600-i*17;box(p2,left,y-5,225,17);text(p2,'+',43,y,10,bold,orange);text(p2,v,56,y,8,regular,navy,195)});
  text(p2,'Bank khate ka naam bijli bill wale naam se match hona chahiye.',left,510,7,regular,orange,230);
  const steps=['Site survey - Chhat, chhaya aur bijli load ki jaanch','Registration - PM Surya Ghar portal aur DISCOM approval','Installation - Panel, inverter aur wiring','Net metering - DISCOM net meter aur jaanch','Subsidy - Portal par claim aur approval','Service & AMC - Installation ke baad bhi support'];
  steps.forEach((v,i)=>{const y=607-i*19;text(p2,String(i+1),278,y,8,bold);text(p2,v,296,y,8,regular,navy,265)});
  text(p2,'Niyam va sharten',left,486,11,bold);
  const terms=[`Yeh quotation ${date(q.date)} se ${config.validityDays} din, yaani ${date(q.validTill)} tak valid hai.`,'Sabhi rates GST sahit hain.','Subsidy PM Surya Ghar Yojana aur state sarkar ke niyamon aur eligibility ke adheen hai. Final subsidy portal aur DISCOM approval ke baad tay hoti hai.','System ki poori keemat customer dega. Subsidy seedha customer ke bank khate mein aati hai.','Final system design aur panel placement site survey ke baad tay hoga.','Rates bina soochna ke badal sakte hain; quotation ki validity ke andar order par yahi rate lagu hoga.'];
  terms.forEach((v,i)=>{const y=467-i*16;text(p2,`${i+1}.`,left,y,8,bold,orange);text(p2,v,47,y,8,regular,navy,514)});
  text(p2,'Sampark karein',44,346,10,bold,orange);text(p2,`Mobile: ${config.phone}  |  ${config.email}  |  ${config.website}`,44,330,8,regular,gray,310);text(p2,`Head Office: ${config.address}`,44,316,8,regular,gray,310);text(p2,`Branches: ${config.branches}`,44,302,8,regular,gray,310);
  p2.drawRectangle({x:370,y:290,width:191,height:72,borderWidth:.6,borderColor:rgb(1,.72,.5),color:white});text(p2,'A A P K E   S A L E S   A D V I S O R',380,346,7,bold,orange,170);text(p2,q.advisor,380,328,10,bold,navy,170);text(p2,q.advisorPhone,380,312,9,bold,navy,170);
  line(p2,left,225,306,225);line(p2,325,225,right,225);text(p2,'Customer ke hastakshar',left,213,8,bold);text(p2,q.name,left,201,8,regular,gray,260);text(p2,config.companyName,325,213,8,bold,navy,230);text(p2,'Authorised Signatory',325,201,8,regular,gray,230);
  return pdf.save();
}
