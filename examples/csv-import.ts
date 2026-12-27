// A CSV file read from memory. Nothing is stored.
import express from 'express';
import { createUploader } from 'express-file-wizardry';

const app = express();
const upload = createUploader();
const contacts = upload.single('contacts', { accept: 'csv', maxSize: '2mb' });

app.post('/contacts/import', contacts, (req, res) => {
  const { buffer, verification } = contacts.get(req);
  // Use a real CSV parser, such as csv-parse, if values can contain commas or line breaks.
  const rows = buffer.toString('utf8').trim().split(/\r?\n/);
  // CSV has no signature, so this is 'heuristic': it is text, but not proven to be valid CSV.
  res.json({ rows: rows.length - 1, verification });
});

app.listen(process.env.PORT ?? 3000);
