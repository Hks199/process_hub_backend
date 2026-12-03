import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';

if (process.env.PROCESS_HUB_VERIFY_S3_ALLOW_WRITE !== '1') throw new Error('Set PROCESS_HUB_VERIFY_S3_ALLOW_WRITE=1 to create and delete one temporary verification object');
const bucket = process.env.PROCESS_S3_BUCKET, region = process.env.AWS_REGION;
if (!bucket || !region) throw new Error('Configure PROCESS_S3_BUCKET and AWS_REGION');
const client = new S3Client({ region });
const key = `process-hub-validation/${randomUUID()}`;
const original = Buffer.from('Process Hub conditional write verification');
let created = false;
try {
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: original, ContentType: 'text/plain', Metadata: { sha256: 'verification', scan: 'clean' }, IfNoneMatch: '*' }));
  created = true;
  const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  if (head.ContentLength !== original.length || head.Metadata?.scan !== 'clean' || head.Metadata?.sha256 !== 'verification') throw new Error('S3 object metadata did not match');
  let refused = false;
  try { await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: 'replacement', IfNoneMatch: '*' })); }
  catch (error) { if (error.$metadata?.httpStatusCode === 412 || error.name === 'PreconditionFailed') refused = true; else throw error; }
  if (!refused) throw new Error('S3 did not reject a conditional overwrite');
  const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!Buffer.from(await object.Body.transformToByteArray()).equals(original)) throw new Error('S3 object changed after a rejected overwrite');
  console.log('S3 conditional put, metadata, head and private object read succeeded');
} finally {
  if (created) {
    try { await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); console.log('Temporary S3 verification object removed'); }
    catch { console.error(`Could not remove temporary verification object: ${key}`); process.exitCode = 1; }
  }
  client.destroy();
}
