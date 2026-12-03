// Local-only browser fixture; no shared database or credentials are used.
import http from 'node:http';
const customer = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', customerName: 'Demo Customer', customerCode: 'DEMO-01', mobileNumber: '9999999999', siteAddress: 'Test address' };
const item = { _id: 'bbbbbbbbbbbbbbbbbbbbbbbb', customer, status: 'ADMIN_REVIEW', availableTransitions: ['LOGIN_DONE', 'NAME_CHANGE'], materials: [], history: [], attachments: [], disbursements: [] };
const second = { ...item, _id: 'cccccccccccccccccccccccc', customer: { ...customer, _id: 'dddddddddddddddddddddddd', customerName: 'Second Customer', customerCode: 'DEMO-02' } };
http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && ['http://127.0.0.1:5173', 'http://localhost:5173'].includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/api/auth/login') {
    let body = ''; for await (const chunk of req) body += chunk;
    const role = JSON.parse(body).email.startsWith('be@') ? 'BE' : 'MD';
    return res.end(JSON.stringify({ token: 'test-only', user: { id: 'test-user', name: role === 'MD' ? 'Demo Admin' : 'Demo Executive', role } }));
  }
  if (req.url === '/api/logout') { res.writeHead(204).end(); return; }
  if (req.url === '/api/cases') return res.end(JSON.stringify([item]));
  if (req.url?.startsWith('/api/cases/page')) return res.end(JSON.stringify(req.url.includes('cursor=') ? { items: [second], nextCursor: null } : { items: [item], nextCursor: 'test-cursor' }));
  if (req.url === `/api/cases/${item._id}`) return res.end(JSON.stringify(item));
  if (req.url === `/api/cases/${item._id}/documents`) return res.end('[]');
  if (req.url === '/api/users' || req.url === '/api/settings') return res.end('[]');
  res.writeHead(404).end(JSON.stringify({ error: 'Unknown test route' }));
}).listen(Number(process.env.UI_MOCK_PORT ?? 5001), '127.0.0.1', () => console.log('UI mock ready'));
