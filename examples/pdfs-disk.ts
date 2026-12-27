// Several PDFs saved to a private folder, and a route to download them again.
import express from 'express';
import { createUploader, disk } from 'express-file-wizardry';
import { rateLimit } from 'express-rate-limit';
import path from 'node:path';

const app = express();
// Keep this folder out of anything you serve with express.static().
const directory = path.resolve('private-uploads');
const upload = createUploader({ storage: disk({ directory }) });
const contracts = upload.array('contracts', { accept: 'pdf', maxFiles: 5, maxSize: '20mb' });

// At most 100 requests from each address every 15 minutes.
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 100 }));

app.post('/contracts', contracts, (req, res) => {
  res.status(201).json(contracts.get(req).map(({ key, size }) => ({ key, size })));
});

app.get('/contracts/:key', (req, res, next) => {
  // Check here that this user may see this file.
  res.set('X-Content-Type-Options', 'nosniff');
  res.download(req.params.key, 'contract.pdf', { root: directory }, (error) => {
    if (error) next(error);
  });
});

app.listen(process.env.PORT ?? 3000);
