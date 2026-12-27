// Keeps the tests away from real accounts: no ambient AWS settings, and Cloudinary pointed at localhost.
for (const name of Object.keys(process.env)) {
  if (name.startsWith('AWS_') || name.startsWith('CLOUDINARY_')) delete process.env[name];
}

process.env.AWS_CONFIG_FILE = '/dev/null';
process.env.AWS_SHARED_CREDENTIALS_FILE = '/dev/null';
process.env.AWS_EC2_METADATA_DISABLED = 'true';

// The Cloudinary SDK chooses http or https once, when it is first loaded.
process.env.CLOUDINARY_URL = 'cloudinary://host-key:host-secret@host-cloud?upload_prefix=http://127.0.0.1';
