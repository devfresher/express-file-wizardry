# File types

## Presets

| Preset | Extensions |
|---|---|
| `image` | `.jpg` `.jpeg` `.jfif` `.png` `.gif` `.webp` `.avif` `.heic` `.heif` `.bmp` `.tif` `.tiff` |
| `video` | `.mp4` `.m4v` `.mov` `.qt` `.webm` `.mkv` `.avi` `.ogv` `.3gp` `.mpg` `.mpeg` |
| `audio` | `.mp3` `.wav` `.ogg` `.oga` `.opus` `.m4a` `.weba` `.webm` `.aac` `.flac` `.aiff` `.aif` |
| `document` | `.pdf` `.docx` `.pptx` `.odt` `.odp` `.rtf` `.txt` |
| `spreadsheet` | `.xlsx` `.ods` |
| `archive` | `.zip` `.gz` `.tgz` `.tar` `.7z` `.rar` `.bz2` `.xz` |
| `csv` | `.csv` |
| `pdf` | `.pdf` |

Presets and wildcards such as `'image/*'` never include types that can carry scripts, macros or programs. You can still allow one by naming it, for example `accept: ['image', '.svg']`. These are:

- SVG, HTML, XML, JavaScript and CSS
- old Office files (`.doc`, `.xls`, `.ppt`) and ones with macros (`.docm`, `.xlsm`, `.pptm`)
- programs and scripts (`.exe`, `.dll`, `.elf`, `.so`, `.dylib`, `.sh`, `.jar`, `.apk`)

Icons (`.ico`), e-books (`.epub`), Markdown (`.md`) and JSON (`.json`) are recognised too, but are in no preset.

Read [Serving files safely](security.md#serving-files-safely) before you allow SVG or HTML.

## How files are checked

The first 4 KB of each file are examined before anything is stored. The client's file name and MIME type are never proof. They only help to choose between types that look the same.

`file.verification` tells you how sure the result is:

| Value | Meaning | Examples |
|---|---|---|
| `signature` | The content identifies this type | PNG, PDF, MP4, most DOCX files |
| `container` | The content fits a format this type uses, but the exact type comes from the label | An old `.doc`, or a DOCX with an unusual layout |
| `heuristic` | The content is consistent with this type, which has no signature | CSV, plain text, some MP3 files |
| `none` | The content could not be checked | Unknown types, and unknown files with `accept: 'any'` |

What this means in practice:

- **Content wins.** A PNG named `report.pdf` is stored as a PNG if you accept images, and rejected if you only accept PDFs.
- **Text is checked for markup.** A `.csv` or `.txt` file that starts like HTML, SVG, XML or a script is rejected.
- **CSV files sent as Excel or as an unknown type are accepted**, because browsers often label them that way. The name must end in `.csv` and the content must be text.
- **A matching format does not mean a safe file.** A valid PDF can still contain something harmful. See the [security guide](security.md#scanning-for-malware).

If you need certainty, check it yourself:

```ts
app.post('/reports', report, async (req, res) => {
  const file = report.get(req);
  if (file.verification !== 'signature') {
    await upload.remove(file);
    res.status(415).json({ error: 'This file could not be verified.' });
    return;
  }
  res.json({ key: file.key });
});
```

## Types this package does not know

You can accept any extension or MIME type:

```ts
const drawing = upload.single('drawing', { accept: '.dwg' });
```

If this package does not know the type, only the label is compared, and `verification` is `'none'`. Files with content it does recognise as something else, such as a program, are still rejected.

To have the content checked, define the type:

```ts
const glb = defineFileType({
  name: 'glb',
  mime: 'model/gltf-binary',
  extensions: ['.glb'],
  matches: (head) => head.toString('latin1', 0, 4) === 'glTF',
});
const model = upload.single('model', { accept: glb, maxSize: '100mb' });
```

`matches` receives up to the first 4,100 bytes. When it returns true, the file is accepted as this type with `verification: 'signature'`, so make it strict. The first extension is the one used for stored files.
