// Runs against RustFS, an S3-compatible server, in Docker: npm run test:storage
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { after, before } from 'node:test';
import { startContainer } from './container.mts';
import { testS3 } from './s3-suite.mts';

// rustfs/rustfs:1.1.0
const IMAGE = 'rustfs/rustfs@sha256:2b7ab5b97481d4670de29826b09999ec809ad94e1825cec39642023477742620';
// Exist only inside the container.
const credentials = { accessKeyId: 'local-testing', secretAccessKey: 'local-testing-secret' };
const Bucket = 'uploads';

const env = { RUSTFS_ACCESS_KEY: credentials.accessKeyId, RUSTFS_SECRET_KEY: credentials.secretAccessKey };
const { url: endpoint, stop } = await startContainer(IMAGE, { port: 9000, env, ready: { path: '/health', status: 200 } });
const client = new S3Client({ endpoint, region: 'us-east-1', forcePathStyle: true, credentials, maxAttempts: 8 });
after(() => {
  client.destroy();
  stop();
});
before(async () => {
  await client.send(new CreateBucketCommand({ Bucket }));
});

testS3(client, endpoint, Bucket);
