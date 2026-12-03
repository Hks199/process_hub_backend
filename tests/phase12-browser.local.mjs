// Browser smoke test with synthetic API responses; never contacts the configured database.
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { extname, join, resolve } from 'node:path';
const webDist = resolve('../process_hub_webApp/dist');
const script = String.raw`<script>
const calls=[];let transitionCount=0;
const customer={_id:'aaaaaaaaaaaaaaaaaaaaaaaa',customerName:'Test Customer',customerCode:'PH-TEST',mobileNumber:'9999999999',siteAddress:''};
let item={_id:'bbbbbbbbbbbbbbbbbbbbbbbb',customer,status:'ADMIN_REVIEW',__v:4,availableTransitions:['LOGIN_DONE'],materials:[],history:[],attachments:[],disbursements:[]};
window.fetch=async (input,options={})=>{const url=new URL(typeof input==='string'?input:input.url,location.href),path=url.pathname.replace(/^\/api\/v1/,'/api'),method=options.method||'GET';const headers=new Headers(options.headers);calls.push({path,method,body:options.body,headers:Object.fromEntries(headers)});let result;
if(path==='/api/auth/login'){const body=JSON.parse(options.body);if(!['EMP01','BE01'].includes(body.identifier))throw new Error('Wrong login field');const role=body.identifier==='BE01'?'BE':'MD';if(role==='BE')item={...item,status:'BANK_LOAN',availableTransitions:['DISBURSEMENT_SUBMITTED']};result={token:'fixture-token',user:{id:'111111111111111111111111',name:'Demo',role}}}
else if(path==='/api/logout')result={};
else if(path==='/api/users'||path==='/api/settings'||path==='/api/imports/customers/jobs'||path.endsWith('/documents')||path.endsWith('/uploads/pending'))result=[];
else if(path==='/api/cases/page')result={items:[item],nextCursor:null};
else if(path==='/api/process-customers'){const body=JSON.parse(options.body);if(body.customerName!=='Test Customer'||body.mobileNumber!=='9999999999')throw new Error('Customer input missing');result={caseId:item._id}}
else if(path==='/api/cases/'+item._id+'/available-actions')result={version:item.__v,availableTransitions:item.availableTransitions,currentDepartments:['ADMIN'],responsibleRoles:['AH','AE']};
else if(path==='/api/cases/'+item._id&&method==='GET')result=item;
else if(path==='/api/cases/'+item._id+'/transition'){transitionCount++;if(transitionCount===1)throw new TypeError('Simulated network interruption');item={...item,status:'LOGIN_DONE',__v:5,availableTransitions:[]};result=item}
else throw new Error('Unexpected request '+method+' '+path);
return new Response(JSON.stringify(result),{status:200,headers:{'Content-Type':'application/json'}})};
async function waitFor(fn){for(let i=0;i<200;i++){const x=fn();if(x)return x;await new Promise(r=>setTimeout(r,20))}throw new Error('Timed out waiting for UI')}
function setInput(element,value){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(element,value);element.dispatchEvent(new Event('input',{bubbles:true}))}
function button(label){return [...document.querySelectorAll('button')].find(b=>b.textContent.trim().includes(label))}
window.addEventListener('load',()=>{void(async()=>{try{
await waitFor(()=>document.querySelector('input[autocomplete="username"]'));setInput(document.querySelector('input[autocomplete="username"]'),'EMP01');setInput(document.querySelector('input[type="password"]'),'password-test-123');button('Sign in').click();
await waitFor(()=>button('Add a customer'));button('Add a customer').click();await waitFor(()=>document.querySelector('input[type="tel"]'));
const labels=[...document.querySelectorAll('label')];setInput(labels.find(x=>x.textContent.includes('Customer name')).querySelector('input'),'Test Customer');setInput(document.querySelector('input[type="tel"]'),'9999999999');button('Create customer').click();await waitFor(()=>document.querySelector('[role="dialog"]'));
const update=await waitFor(()=>button('Update status'));update.click();await waitFor(()=>document.querySelector('.error.banner'));update.click();await waitFor(()=>item.status==='LOGIN_DONE');
const transitions=calls.filter(c=>c.path.endsWith('/transition'));if(transitions.length!==2)throw new Error('Expected one retry');if(!transitions[0].headers['idempotency-key']||transitions[0].headers['idempotency-key']!==transitions[1].headers['idempotency-key'])throw new Error('Retry key changed');if(JSON.parse(transitions[0].body).expectedVersion!==4)throw new Error('Expected version missing');
button('Sign out').click();await waitFor(()=>document.querySelector('input[autocomplete="username"]'));setInput(document.querySelector('input[autocomplete="username"]'),'BE01');setInput(document.querySelector('input[type="password"]'),'password-test-123');button('Sign in').click();await waitFor(()=>document.querySelector('.case-row'));if(button('Add a customer')||button('Team access')||button('Master data'))throw new Error('Bank executive can see an admin-only screen');document.querySelector('.case-row').click();await waitFor(()=>document.querySelector('[role="dialog"]'));if(!document.querySelector('[role="dialog"]').textContent.includes('Bank processing'))throw new Error('Bank screen is missing');if(button('Mark customer details verified'))throw new Error('Bank executive can verify customer details');
document.body.insertAdjacentHTML('beforeend','<pre id="phase12-result">PASS</pre>')
}catch(e){const pre=document.createElement('pre');pre.id='phase12-result';pre.textContent='FAIL: '+e.message;document.body.appendChild(pre)}})()});
</script>`;
const server=http.createServer(async(req,res)=>{try{const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);const file=path==='/'?'index.html':path.slice(1);if(file.includes('..'))throw new Error('Invalid path');let data=await readFile(join(webDist,file));if(file==='index.html')data=Buffer.from(data.toString().replace('</head>',script+'</head>'));res.setHeader('Content-Type',({'html':'text/html','js':'text/javascript','css':'text/css','png':'image/png'})[extname(file).slice(1)]||'application/octet-stream');res.end(data)}catch{res.writeHead(404).end()}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try {
 const chrome='C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
 const child=spawn(chrome,['--headless=new','--disable-gpu','--no-sandbox','--disable-background-networking','--disable-extensions','--virtual-time-budget=10000','--dump-dom',`http://127.0.0.1:${server.address().port}/`],{stdio:['ignore','pipe','pipe']});
 let output='';child.stdout.on('data',chunk=>{output+=chunk});
 const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve)});
 assert.equal(code,0,'Chrome did not exit cleanly');assert.match(output,/<pre id="phase12-result">PASS<\/pre>/,output.match(/<pre id="phase12-result">[^<]*/)?.[0]||'Browser test did not complete');
 console.log('Web browser smoke test passed: employee login, customer creation, retry handling and bank-role view');
} finally { await new Promise(resolve=>server.close(resolve)); }
