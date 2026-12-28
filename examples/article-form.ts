// A form with a cover image, several attachments and text fields, with its own error responses.
import express, { type ErrorRequestHandler } from 'express';
import { UploadError, createUploader, disk } from 'express-file-wizardry';

const app = express();
const upload = createUploader({ storage: disk({ directory: 'private-uploads' }), cleanupRejected: true });
const article = upload.fields({
  cover: { accept: 'image', maxSize: '5mb' },
  attachments: { accept: ['pdf', 'spreadsheet', '.docx'], maxFiles: 10, maxSize: '20mb', optional: true },
});

app.post('/articles', article, async (req, res) => {
  const { cover, attachments } = article.get(req);
  const { title } = req.body as { title?: unknown };
  if (typeof title !== 'string' || title === '') {
    // cleanupRejected removes the stored files because this response is a 400.
    res.status(400).json({ error: 'A title is required.' });
    return;
  }
  res.status(201).json({ title, cover: cover.key, attachments: attachments.map((file) => file.key) });
});

const onError: ErrorRequestHandler = (error, _req, res, next) => {
  if (!(error instanceof UploadError)) return next(error);
  if (error.status >= 500) console.error(error, error.cause);
  res.status(error.status).json({ error: error.message, code: error.errorCode, field: error.field });
};
app.use(onError);

app.listen(process.env.PORT ?? 3000);
