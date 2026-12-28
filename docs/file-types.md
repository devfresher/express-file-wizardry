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

Presets and wildcards such as `'image/*'` leave out the types most often used to carry scripts, macros or programs. You can still allow one by naming it, for example `accept: ['image', '.svg']`. These are:

- SVG, HTML, XML, JavaScript and CSS
- old Office files (`.doc`, `.xls`, `.ppt`) and ones with macros (`.docm`, `.xlsm`, `.pptm`)
- programs and scripts (`.exe`, `.dll`, `.elf`, `.so`, `.dylib`, `.sh`, `.jar`, `.apk`)

Two kinds of file in the presets can still carry them: a PDF can contain scripts, and an OpenDocument file (`.odt`, `.ods`, `.odp`) can contain macros. If that matters to you, list only the types you need, for example `accept: ['.docx', '.txt']`.

Icons (`.ico`), e-books (`.epub`), Markdown (`.md`) and JSON (`.json`) are recognised too, but are in no preset.

Read [Serving files safely](security.md#serving-files-safely) before you allow SVG or HTML.

## How files are checked

The first 4 KB of each file are examined before anything is stored. Your own `matches` functions can receive more, as [described below](#types-this-package-does-not-know). The client's file name and MIME type are never proof. They only help to choose between types that look the same.

`file.verification` tells you how sure the result is:

| Value | Meaning | Examples |
|---|---|---|
| `signature` | The content identifies this type | PNG, PDF, MP4, most DOCX files |
| `container` | The content fits a format this type uses, but the exact type comes from the label, or macros could not be ruled out | An old `.doc`, any OpenDocument file, or a DOCX with an unusual layout |
| `heuristic` | The content is consistent with this type, which has no signature | CSV, plain text, some MP3 files |
| `none` | The content could not be checked | Unknown types, and unknown files with `accept: 'any'` |

What this means in practice:

- **Content wins.** A PNG named `report.pdf` is stored as a PNG if you accept images, and rejected if you only accept PDFs.
- **Text is checked for markup.** A `.csv` or `.txt` file that starts like HTML, SVG, XML or a script is rejected.
- **CSV files sent as Excel or as an unknown type are accepted**, because browsers often label them that way. The name must end in `.csv` and the content must be text.
- **A matching format does not mean a safe file.** Even `signature` only means that the first 4 KB look right. A valid PDF can contain something harmful, and a valid image can have a script or another file behind it. See the [security guide](security.md#scanning-for-malware).
- **Text types are the weakest check.** JavaScript, or HTML that starts after a line of ordinary text, looks like any other text and is accepted as `.txt` or `.csv`.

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

This also refuses some valid files: all text and OpenDocument files, and Office files whose list of contents comes last, which is how some tools write XLSX.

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

`matches` receives the start of the file. A file shorter than 4,100 bytes is passed whole. A longer one is passed as the chunks received so far, which is at least 4,100 bytes and often around 64 KB. The length varies between requests, so look only at the bytes you need. `matches` must return `true` itself, not a promise. The file is then accepted as this type with `verification: 'signature'`, so make it strict. The first extension is the one used for stored files.

`defineFileType()` ignores options it does not know at runtime. A misspelt `matches` leaves the type without a content check.
