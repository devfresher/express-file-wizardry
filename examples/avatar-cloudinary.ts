// One image, stored in Cloudinary. Needs: npm install cloudinary
// The SDK reads your account from the CLOUDINARY_URL environment variable.
import { v2 as cloudinaryClient } from 'cloudinary';
import express from 'express';
import { createUploader } from 'express-file-wizardry';
import { cloudinary } from 'express-file-wizardry/cloudinary';

const app = express();
const upload = createUploader({
  storage: cloudinary({ client: cloudinaryClient }),
  key: ({ id }) => `avatars/${id}`,
});
const avatar = upload.single('avatar', { accept: 'image', maxSize: '5mb' });

app.post('/avatar', avatar, (req, res) => {
  const { key, url } = avatar.get(req);
  // Save the key with the user. It is all you need to delete the file later: await upload.remove(key)
  res.json({ key, url });
});

app.listen(process.env.PORT ?? 3000);
