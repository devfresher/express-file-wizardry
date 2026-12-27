// A large video, streamed to S3 without holding it in memory.
// Needs: npm install @aws-sdk/client-s3 @aws-sdk/lib-storage
import { S3Client } from '@aws-sdk/client-s3';
import express from 'express';
import { createUploader } from 'express-file-wizardry';
import { s3 } from 'express-file-wizardry/s3';

const app = express();
// The AWS SDK finds your credentials and region itself, for example from an IAM role.
const upload = createUploader({ storage: s3({ client: new S3Client({}), bucket: 'my-videos' }) });
const video = upload.single('video', { accept: 'video', maxSize: '2gb' });

app.post('/videos', video, (req, res) => {
  const { key, size } = video.get(req);
  res.status(201).json({ key, size });
});

const server = app.listen(process.env.PORT ?? 3000);
// Node.js ends requests that take longer than 5 minutes, which is too short for 2gb on a slow connection.
server.requestTimeout = 60 * 60 * 1000;
