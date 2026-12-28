// Runs against MinIO in Docker: npm run test:storage
// The official minio/minio image is no longer publicly pullable, so this uses Bitnami's legacy build of MinIO.
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { after, before } from 'node:test';
import { startContainer } from './container.mts';
import { testS3 } from './s3-suite.mts';

// bitnamilegacy/minio, MinIO 2025.5.24
const IMAGE = 'bitnamilegacy/minio@sha256:451fe6858cb770cc9d0e77ba811ce287420f781c7c1b806a386f6896471a349c';
// Exist only inside the container.
const credentials = { accessKeyId: 'local-testing', secretAccessKey: 'local-testing-secret' };
const Bucket = 'uploads';

const env = { MINIO_ROOT_USER: credentials.accessKeyId, MINIO_ROOT_PASSWORD: credentials.secretAccessKey };
const { url: endpoint, stop } = await startContainer(IMAGE, {
  port: 9000,
  env,
  ready: { path: '/minio/health/live', status: 200 },
});
const client = new S3Client({ endpoint, region: 'us-east-1', forcePathStyle: true, credentials, maxAttempts: 8 });
after(() => {
  client.destroy();
  stop();
});
before(async () => {
  await client.send(new CreateBucketCommand({ Bucket }));
});

testS3(client, endpoint, Bucket);
