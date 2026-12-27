import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { randomBytes } from 'node:crypto';
import zlib, { deflateRawSync } from 'node:zlib';
import { fileTypeFromBuffer } from 'file-type';
import { HEAD_BYTES } from '../dist/constants.js';
import { compileAccept } from '../dist/file-types/accept.js';
import { defineFileType } from '../dist/file-types/define.js';
import { detect } from '../dist/file-types/detect.js';
import { ALL_TYPES, TYPES } from '../dist/file-types/registry.js';
import { resolveType } from '../dist/file-types/resolve.js';
import type { Accept, FileType } from '../dist/file-types/types.js';
import { RISKY, SIGNED, UNSIGNED, cfb, exe, ftyp, zip } from './fixtures.mts';

const PRESETS = ['image', 'video', 'audio', 'document', 'spreadsheet', 'archive', 'csv', 'pdf'] as const;
const types = TYPES as Record<string, FileType>;

const resolve = (content: Buffer, accept: Accept, filename = 'file', mimetype = 'application/octet-stream') => {
  const result = resolveType(content.subarray(0, HEAD_BYTES), { filename, mimetype }, compileAccept(accept));
  return result.ok ? `${result.type.mimetype} ${result.type.extension} ${result.type.verification}` : result.code;
};
/** Types whose own bytes never rule out macros, or that share a format with something else. */
const UNCERTAIN = ['weba', 'odt', 'ods', 'odp'];
const describeType = (name: string, verification: string) =>
  `${types[name]?.mime} ${types[name]?.extensions[0]} ${verification}`;
const labelFor = (type: FileType): [string, string] => [`file${type.extensions[0]}`, type.mime];

describe('every preset', () => {
  for (const preset of PRESETS) {
    for (const type of compileAccept(preset).types) {
      it(`${preset}: accepts ${type.name}, and rejects it mislabelled or truncated`, () => {
        const signed = SIGNED[type.name];
        const content = signed ?? UNSIGNED[type.name] ?? SIGNED.webm;
        assert.ok(content, `no fixture for ${type.name}`);
        const verification = UNCERTAIN.includes(type.name) ? 'container' : signed ? 'signature' : 'heuristic';

        assert.equal(resolve(content, preset, ...labelFor(type)), describeType(type.name, verification));
        assert.match(resolve(exe, preset, ...labelFor(type)), /^TYPE_/, 'a program with this label');
        assert.match(resolve(Buffer.from([0, 1, 2, 3, 0]), preset, ...labelFor(type)), /^TYPE_/, 'junk with this label');
        if (signed) {
          assert.match(resolve(signed.subarray(0, 2), preset, ...labelFor(type)), /^TYPE_|heuristic$/);
          assert.doesNotMatch(resolve(signed.subarray(0, 2), preset, ...labelFor(type)), /signature/);
        }
      });
    }
  }

  it('never includes types that can carry scripts, macros or programs', () => {
    const inPresets = new Set(
      [...PRESETS, 'image/*', 'text/*', 'application/*', 'video/*', 'audio/*'].flatMap((item) =>
        compileAccept(item as Accept).types.map((type) => type.name),
      ),
    );
    for (const type of ALL_TYPES.filter((candidate) => candidate.optIn)) assert.ok(!inPresets.has(type.name), type.name);
    for (const name of ['svg', 'html', 'docm', 'xlsm', 'doc', 'xls', 'exe', 'jar']) assert.ok(!inPresets.has(name), name);
  });
});

describe('content beats the label', () => {
  it('uses the real type when the label is wrong but the content is allowed', () => {
    const [jpeg, png] = [SIGNED.jpeg as Buffer, SIGNED.png as Buffer];
    assert.equal(resolve(jpeg, 'image', 'photo.png', 'image/png'), 'image/jpeg .jpg signature');
    assert.equal(resolve(png, 'image', 'evil.exe', 'text/html'), 'image/png .png signature');
  });

  it('rejects known content that is not allowed, whatever the label', () => {
    for (const [name, content] of Object.entries(RISKY)) {
      for (const accept of ['image', 'document', 'csv', 'archive', 'spreadsheet', '.dat', 'application/x-custom'] as const) {
        assert.match(resolve(content, accept, 'a.png', 'image/png'), /^TYPE_/, `${name} as png for ${accept}`);
        assert.match(resolve(content, accept, 'a.csv', 'text/csv'), /^TYPE_/, `${name} as csv for ${accept}`);
        assert.match(resolve(content, accept, 'a.dat', 'application/x-custom'), /^TYPE_/, `${name} as custom for ${accept}`);
      }
    }
  });

  it('accepts risky types when they are named', () => {
    assert.equal(resolve(RISKY.svg as Buffer, 'image/svg+xml', 'a.svg', 'image/svg+xml'), 'image/svg+xml .svg heuristic');
    assert.equal(resolve(RISKY.svg as Buffer, ['image', '.svg']), 'image/svg+xml .svg heuristic');
    assert.equal(resolve(RISKY.docm as Buffer, '.docm', 'a.docx'), describeType('docm', 'signature'));
  });
});

describe('programs and pages built to look like something else', () => {
  const text = (value: string) => Buffer.from(value, 'latin1');
  /** A TAR header with a valid checksum, whose first bytes are `start`. */
  const tarStartingWith = (start: Buffer) => {
    const block = Buffer.alloc(1536);
    start.copy(block, 0, 0, 100);
    block.write('ustar\x0000', 257, 'latin1');
    block.fill(' ', 148, 156);
    const sum = block.subarray(0, 512).reduce((total, byte) => total + byte, 0);
    block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
    return block;
  };
  const scripts = [
    '#!/bin/sh\necho hi\n',
    '<html><script>alert(1)</script>',
    '<?php system("id"); ?>',
    '<svg onload=alert(1)>',
  ];

  it('are not accepted as archives', () => {
    for (const start of [exe, ...scripts.map(text)]) {
      const unsigned = Buffer.concat([start, Buffer.alloc(1000)]);
      unsigned.write('ustar', 257);
      for (const file of [unsigned, tarStartingWith(start)])
        for (const name of ['a.tar', 'a.zip'])
          assert.match(resolve(file, 'archive', name), /^TYPE_/, String(start.subarray(0, 9)));
    }
    assert.equal(resolve(tarStartingWith(text('notes.txt')), 'archive', 'a.tar'), describeType('tar', 'signature'));
    const signed = tarStartingWith(text('résumé.txt'));
    assert.equal(resolve(signed, 'archive', 'a.tar'), describeType('tar', 'signature'));
  });

  it('are not accepted as video', () => {
    for (const box of ['mdat', 'moov', 'wide']) {
      const program = Buffer.concat([text(`MZ\x90\0${box}`), Buffer.alloc(200)]);
      assert.match(resolve(program, 'video', 'a.mov'), /^TYPE_/);
      assert.match(resolve(Buffer.concat([text(`<a >${box}<script>`), Buffer.alloc(200)]), 'video', 'a.mov'), /^TYPE_/);
      const old = Buffer.concat([Buffer.from([0x12, 0x34, 0x56, 0x78]), text(box), Buffer.alloc(200)]);
      assert.equal(resolve(old, 'video', 'a.mov'), describeType('mov', 'signature'));
    }
  });

  it('are not accepted as documents', () => {
    const odt: [string, string] = ['mimetype', 'application/vnd.oasis.opendocument.text'];
    for (const name of ['META-INF/MANIFEST.MF', 'meta-inf/manifest.mf', 'AndroidManifest.xml']) {
      for (const file of [
        zip(odt, [name, 'x']),
        zip(['word/document.xml', 'x'], ['_rels/.rels', 'x'], [name, 'x']),
        zip([name, 'x']),
      ])
        for (const label of ['a.odt', 'a.docx', 'a.zip'])
          assert.equal(resolve(file, ['document', 'archive'], label), 'TYPE_NOT_ALLOWED', `${name} as ${label}`);
    }
    assert.equal(resolve(zip(odt, ['META-INF/manifest.xml', 'x']), 'document', 'a.odt'), describeType('odt', 'container'));
  });

  it('are found behind an empty archive or a split marker', () => {
    const empty = Buffer.concat([text('PK\x05\x06'), Buffer.alloc(18)]);
    for (const start of [empty, text('PK\x07\x08')]) {
      for (const name of ['META-INF/MANIFEST.MF', 'AndroidManifest.xml']) {
        const file = Buffer.concat([start, zip([name, 'x'])]);
        assert.equal(resolve(file, 'archive', 'a.zip'), 'TYPE_NOT_ALLOWED', name);
      }
      const plain = Buffer.concat([start, zip(['notes.txt', 'x'])]);
      assert.equal(resolve(plain, 'archive', 'a.zip'), describeType('zip', 'signature'));
    }
    assert.equal(resolve(empty, 'archive', 'a.zip'), describeType('zip', 'signature'));
  });

  it('are found behind a byte order mark', () => {
    for (const page of scripts.slice(1)) {
      for (const start of [Buffer.from(`\ufeff${page}`), Buffer.from(`\ufeff${page}`, 'utf16le')])
        assert.match(resolve(tarStartingWith(start), 'archive', 'a.tar'), /^TYPE_/, page);
    }
    const movie = Buffer.concat([Buffer.from('\ufeff<mdat><script>alert(1)</script>'), Buffer.alloc(200)]);
    assert.match(resolve(movie, 'video', 'a.mov'), /^TYPE_/);
  });

  it('are told apart from archives of files whose names start with MZ', () => {
    const long = `MZ-${'report-'.repeat(12)}.txt`;
    for (const name of ['MZ-report-2026.txt', 'MZ', long])
      assert.equal(resolve(tarStartingWith(text(name)), 'archive', 'a.tar'), describeType('tar', 'signature'), name);

    // Windows reads the position of the program from bytes 60 to 63.
    const program = Buffer.concat([text('MZ'), Buffer.alloc(98)]);
    program.writeUInt32LE(1024, 60);
    const short = text(`MZ${'a'.repeat(60)}`);
    for (const start of [program, short])
      assert.equal(resolve(tarStartingWith(start), 'archive', 'a.tar'), 'TYPE_NOT_ALLOWED');
  });
});

describe('types that share a format', () => {
  it('reports an Office file with no marker in reach as container', () => {
    const plain = zip(['docProps/app.xml', 'x']);
    assert.equal(resolve(plain, 'document', 'a.docx'), describeType('docx', 'container'));
    assert.equal(resolve(plain, ['document', 'archive'], 'a.zip'), describeType('zip', 'signature'));
    assert.equal(resolve(plain, 'document', 'a.png', 'image/png'), 'TYPE_NOT_ALLOWED');
  });

  describe('macros that start beyond the first 4 KB', () => {
    const main = (type: string) =>
      `<Types><Override PartName="/word/document.xml" ContentType="application/vnd.${type}.main+xml"/></Types>`;
    const office = (list: Buffer | string) =>
      zip(
        ['[Content_Types].xml', list],
        ['_rels/.rels', 'x'],
        ['word/document.xml', 'x'.repeat(HEAD_BYTES)],
        ['word/vbaProject.bin', 'x'],
      );
    const macro = main('ms-word.document.macroEnabled');
    const plain = main('openxmlformats-officedocument.wordprocessingml.document');

    it('are found in the list of contents, compressed or not, whatever the file is called', () => {
      for (const file of [
        office(macro),
        office(deflateRawSync(macro)),
        office(
          deflateRawSync(
            plain.replace(
              '</Types>',
              '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>',
            ),
          ),
        ),
      ]) {
        for (const name of ['a.docx', 'a.docm', 'a.zip', 'a.png'])
          assert.equal(resolve(file, ['document', 'archive'], name), 'TYPE_NOT_ALLOWED', name);
        assert.equal(resolve(file, '.docm', 'a.docx'), describeType('docm', 'signature'));
      }
      assert.equal(resolve(office(deflateRawSync(plain)), 'document', 'a.docx'), describeType('docx', 'signature'));
    });

    it('are missed if the list does not mention them, unless the name does', () => {
      // Known limit: a file built to hide its macros.
      assert.equal(resolve(office(plain), 'document', 'a.docx'), describeType('docx', 'signature'));
      assert.equal(resolve(office(plain), 'document', 'a.docm'), 'TYPE_NOT_ALLOWED');
      assert.equal(resolve(office(plain), '.docm', 'a.docm'), describeType('docm', 'container'));
    });

    it('cannot be hidden by writing the list in an unusual way', () => {
      const hidden = [
        deflateRawSync(`<!--${'x'.repeat(300_000)}-->${macro}`),
        macro.replaceAll('E', '&#69;'),
        deflateRawSync(Buffer.from(`\ufeff${macro}`, 'utf16le')),
      ];
      for (const list of hidden)
        for (const name of ['a.docx', 'a.zip', 'a'])
          assert.equal(resolve(office(list), ['document', 'archive'], name), 'TYPE_NOT_ALLOWED', name);
      const twice = zip(['[Content_Types].xml', plain], ['[content_types].xml', macro], ['word/document.xml', 'x']);
      const cutShort = office(plain + macro);
      cutShort.writeUInt32LE(plain.length, 18);
      const inOdt = zip(
        ['mimetype', 'application/vnd.oasis.opendocument.text'],
        ['[Content_Types].xml', macro],
        ['word/vbaProject.bin', 'x'],
      );
      for (const file of [twice, cutShort, inOdt])
        for (const name of ['a.docx', 'a.odt', 'a.zip'])
          assert.equal(resolve(file, ['document', 'archive'], name), 'TYPE_NOT_ALLOWED', name);
      const template = main('ms-word.template.macroEnabledTemplate');
      const visible = [
        office(template),
        zip(['word/document.xml', 'x'], ['word/vbaProject.bin', 'x']),
        zip(['_rels/.rels', 'x'], ['Word/document.xml', 'x'], ['Word/vbaProject.bin', 'x']),
      ];
      for (const file of visible) assert.equal(resolve(file, 'document', 'a.docx'), 'TYPE_NOT_ALLOWED');
      const capitals = zip(['[Content_Types].xml', plain], ['word/VBAPROJECT.BIN', 'x'], ['word/document.xml', 'x']);
      assert.equal(resolve(capitals, 'document', 'a.docx'), 'TYPE_NOT_ALLOWED');
    });

    it('do not get files rejected that were written to a stream', () => {
      // The sizes come after the data, so the header says 0.
      const file = office(`${plain}PK\x07\x08\x01\x02\x03\x04\xff\0\0\0\xff\0\0\0`);
      file.writeUInt32LE(0, 18);
      file.writeUInt32LE(0, 22);
      assert.equal(resolve(file, 'document', 'a.docx'), describeType('docx', 'signature'));
    });

    it('are not ruled out unless the whole list was read', () => {
      const long = deflateRawSync(plain + randomBytes(HEAD_BYTES * 2).toString('hex'));
      assert.equal(resolve(office(long), 'document', 'a.docx'), describeType('docx', 'container'));
      const last = zip(['word/document.xml', 'x'], ['_rels/.rels', 'x']);
      assert.equal(resolve(last, 'document', 'a.docx'), describeType('docx', 'container'));
    });

    it('cannot be used to keep the processor busy', (t) => {
      // Many entries that all point to the same compressed data.
      const data = deflateRawSync(Buffer.alloc(255_000, 'a'), { level: 9 });
      const header = zip(['[Content_Types].xml', Buffer.alloc(0)]).subarray(0, 49);
      const count = Math.floor((HEAD_BYTES - data.length) / header.length);
      const headers = Array.from({ length: count }, (_, i) => {
        const copy = Buffer.from(header);
        copy.writeUInt16LE((count - i - 1) * header.length, 28);
        return copy;
      });
      const file = Buffer.concat([...headers, data]);
      const inflate = t.mock.method(zlib, 'inflateRawSync');
      detect(file);
      assert.ok(count > 50, 'the file has many entries');
      assert.equal(inflate.mock.callCount(), 1);
    });

    it('cannot be used to expand a small file into a huge one', (t) => {
      const bomb = office(deflateRawSync(Buffer.alloc(3_000_000, 'a')));
      const inflate = t.mock.method(zlib, 'inflateRawSync');
      assert.equal(resolve(bomb, ['document', 'archive'], 'a.docx'), 'TYPE_NOT_ALLOWED');
      assert.deepEqual(
        inflate.mock.calls.map(({ error }) => (error as NodeJS.ErrnoException | undefined)?.code),
        ['ERR_BUFFER_TOO_LARGE'],
      );
      for (const list of [Buffer.alloc(0), Buffer.from('not deflate'), deflateRawSync(macro).subarray(0, 20)])
        detect(office(list));
    });
  });

  it('identifies an Office file from its list of contents alone', () => {
    const list = deflateRawSync(
      '<Types><Override ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
    );
    assert.equal(resolve(zip(['[Content_Types].xml', list]), 'spreadsheet', 'blob'), describeType('xlsx', 'signature'));
  });

  it('does not mistake a ZIP of Office files for an Office file', () => {
    const inner = (SIGNED.docx as Buffer).toString('latin1');
    for (const file of [
      zip(['a.docx', inner]),
      zip(['a.docx', inner], ['b.docx', inner]),
      zip(['reports/', ''], ['reports/a.docx', inner]),
      zip(['readme.txt', 'x'], ['a.docx', inner], ['b.docx', inner]),
      zip(['letter.dotx', inner]),
    ]) {
      assert.equal(resolve(file, 'archive', 'reports.zip'), describeType('zip', 'signature'));
      assert.equal(resolve(file, 'document', 'a.docx'), 'TYPE_NOT_ALLOWED');
      assert.equal(resolve(file, 'archive', 'tool.jar'), 'TYPE_NOT_ALLOWED');
    }
  });

  it('accepts Office files with another Office file inside, unless either has macros', () => {
    const [docx, pptx, xlsx, xlsm] = [SIGNED.docx, SIGNED.pptx, SIGNED.xlsx, RISKY.xlsm] as Buffer[];
    // The end of a file from `zip` is its directory, which has to go before more entries can be added.
    const withInside = (outer: Buffer, name: string, inner: Buffer) =>
      Buffer.concat([outer.subarray(0, outer.indexOf('PK\x01\x02')), zip([name, inner.toString('latin1')])]);
    const book = withInside(docx as Buffer, 'word/embeddings/Book1.xlsx', xlsx as Buffer);
    assert.equal(resolve(book, 'document', 'a.docx'), describeType('docx', 'container'));
    const slides = withInside(pptx as Buffer, 'ppt/embeddings/Book1.xlsx', xlsx as Buffer);
    assert.equal(resolve(slides, 'document', 'a.pptx'), describeType('pptx', 'container'));
    for (const name of ['Book1.xlsm', 'Book1.xlsx']) {
      const macros = withInside(docx as Buffer, `word/embeddings/${name}`, xlsm as Buffer);
      assert.equal(resolve(macros, ['document', 'archive'], 'a.docx'), 'TYPE_NOT_ALLOWED', name);
    }
  });

  it('never rules out macros in OpenDocument files', () => {
    const odt = zip(['mimetype', 'application/vnd.oasis.opendocument.text'], ['Basic/Standard/Module1.xml', 'x']);
    assert.equal(resolve(odt, 'document', 'a.odt'), describeType('odt', 'container'));
  });

  it('believes a ZIP that says it is a program', () => {
    const plain = zip(['readme.txt', 'x']);
    assert.equal(resolve(plain, 'archive', 'tool.jar'), 'TYPE_NOT_ALLOWED');
    assert.equal(resolve(plain, 'archive', 'files.zip'), describeType('zip', 'signature'));
  });

  it('never calls an old Office file verified', () => {
    assert.equal(
      resolve(cfb, ['.doc', '.xls'], 'a.xls', 'application/vnd.ms-excel'),
      'application/vnd.ms-excel .xls container',
    );
    assert.equal(resolve(cfb, '.doc', 'installer.msi'), 'TYPE_NOT_ALLOWED');
  });

  it('separates audio from video recordings by label', () => {
    const [webm, mp4] = [SIGNED.webm as Buffer, SIGNED.mp4 as Buffer];
    assert.equal(resolve(webm, 'audio', 'blob', 'audio/webm;codecs=opus'), 'audio/webm .weba container');
    assert.equal(resolve(mp4, 'audio', 'blob', 'audio/mp4'), 'audio/mp4 .m4a container');
    assert.equal(resolve(webm, 'audio', 'clip.webm', 'video/webm'), 'TYPE_NOT_ALLOWED');
    assert.equal(resolve(webm, 'video', 'clip.webm', 'video/webm'), 'video/webm .webm signature');
  });

  it('reads HEIC and AVIF from the compatible brands', () => {
    assert.match(resolve(ftyp('mif1', 'heic'), 'image'), /heic/);
    assert.match(resolve(ftyp('mif1', 'avif'), 'image'), /avif/);
  });
});

describe('text', () => {
  const csv = UNSIGNED.csv as Buffer;

  it('accepts CSV however the browser labels it', () => {
    for (const mime of ['text/csv', 'application/vnd.ms-excel', 'application/octet-stream', 'text/plain', '']) {
      assert.equal(resolve(csv, 'csv', 'Report.CSV', mime), 'text/csv .csv heuristic', mime);
    }
    assert.equal(resolve(csv, 'csv', 'report', 'text/csv'), 'text/csv .csv heuristic');
  });

  it('accepts UTF-16, byte order marks and legacy encodings', () => {
    const utf16 = Buffer.from('\ufeffname,city\nZoë,Köln\n', 'utf16le');
    assert.match(resolve(utf16, 'csv', 'a.csv'), /heuristic/);
    assert.match(resolve(Buffer.from(utf16).swap16(), 'csv', 'a.csv'), /heuristic/);
    assert.match(resolve(Buffer.from('\ufeffa,b\n'), 'csv', 'a.csv'), /heuristic/);
    assert.match(resolve(Buffer.from('name\nZo\xeb\n', 'latin1'), 'csv', 'a.csv'), /heuristic/);
  });

  it('rejects markup, scripts and binary data labelled as text', () => {
    for (const content of [
      '<script>x</script>',
      '\ufeff  <html>',
      '<!-- a --> <svg onload=x>',
      '<?php x ?>',
      '#!/bin/sh',
      '<note/>',
    ]) {
      assert.match(resolve(Buffer.from(content), ['csv', '.txt'], 'a.csv', 'text/csv'), /^TYPE_/, content);
      assert.match(
        resolve(Buffer.from(`\ufeff${content.replace('\ufeff', '')}`, 'utf16le'), 'csv', 'a.csv'),
        /^TYPE_/,
        `utf-16 ${content}`,
      );
    }
    assert.equal(resolve(Buffer.from('a,b\n\0\0'), 'csv', 'a.csv'), 'TYPE_MISMATCH');
  });

  it('does not mistake text for a binary format', () => {
    for (const content of ['ID3,name\n', 'BM,size\n', 'MZ,code\n', 'abc\nmoov,x\n', 'PK,id\n', 'a < b\n']) {
      assert.equal(resolve(Buffer.from(content), 'csv', 'a.csv'), 'text/csv .csv heuristic', content);
    }
  });

  it('accepts XML with or without a declaration, only when named', () => {
    assert.match(resolve(Buffer.from('<?xml version="1.0"?><note/>'), '.xml', 'a.xml'), /application\/xml .xml heuristic/);
    assert.match(resolve(Buffer.from('<note/>'), '.xml', 'a.xml'), /application\/xml .xml heuristic/);
  });
});

describe('types without a check', () => {
  it('says so', () => {
    const content = Buffer.from([1, 2, 3, 0]);
    assert.equal(resolve(content, 'application/x-custom', 'a.bin', 'application/x-custom'), 'application/x-custom  none');
    assert.equal(resolve(content, '.dwg', 'plan.dwg'), 'application/octet-stream .dwg none');
    assert.equal(resolve(content, '.dwg', 'plan.png', 'image/png'), 'TYPE_NOT_ALLOWED');
  });

  it("accepts everything with 'any', and still identifies what it can", () => {
    assert.equal(resolve(Buffer.from([1, 2, 3, 0]), 'any', 'a.png', 'image/png'), 'application/octet-stream  none');
    assert.equal(resolve(SIGNED.png as Buffer, 'any', 'a.txt', 'text/plain'), 'image/png .png signature');
    assert.equal(resolve(RISKY.html as Buffer, 'any', 'a.png', 'image/png'), 'text/html .html heuristic');
    assert.equal(resolve(Buffer.from('hello'), 'any', 'a.png', 'image/png'), 'text/plain .txt heuristic');
  });

  it('treats an empty file as unchecked', () => {
    assert.equal(resolve(Buffer.alloc(0), 'csv', 'a.csv'), 'text/csv .csv none');
    assert.equal(resolve(Buffer.alloc(0), 'csv', 'a.png'), 'TYPE_NOT_ALLOWED');
  });
});

describe('custom types', () => {
  const glb = defineFileType({
    name: 'glb',
    mime: 'model/gltf-binary',
    extensions: ['.GLB'],
    matches: (head) => head.toString('latin1', 0, 4) === 'glTF',
  });

  it('uses the matcher, not the label', () => {
    assert.equal(resolve(Buffer.from('glTF\x02\0\0\0'), glb, 'a.png', 'image/png'), 'model/gltf-binary .glb signature');
    assert.equal(resolve(Buffer.from('nope\0'), glb, 'a.glb'), 'TYPE_MISMATCH');
    assert.equal(resolve(SIGNED.png as Buffer, ['image', glb]), 'image/png .png signature');
  });

  it('only believes a matcher that returns true', () => {
    const matches = (async () => false) as unknown as (head: Buffer) => boolean;
    const type = defineFileType({ name: 'x', mime: 'a/b', extensions: ['.x'], matches });
    assert.equal(resolve(exe, type, 'a.x'), 'TYPE_NOT_ALLOWED');
  });

  it('rejects bad definitions', () => {
    const base = { name: 'x', mime: 'a/b', extensions: ['.x'] };
    assert.throws(() => defineFileType({ ...base, name: '' }), /needs a name/);
    assert.throws(() => defineFileType({ ...base, mime: 'nope' }), /not a MIME type/);
    assert.throws(() => defineFileType({ ...base, extensions: ['../x'] }), /not an extension/);
    assert.throws(() => defineFileType({ ...base, extensions: [] }), /at least one extension/);
  });
});

describe('cross-check with file-type', () => {
  const same: Record<string, string> = {
    'audio/x-m4a': 'audio/mp4',
    'application/x-tar': 'application/x-tar',
    'video/vnd.avi': 'video/x-msvideo',
    'video/matroska': 'video/x-matroska',
    'application/x-rar-compressed': 'application/vnd.rar',
    'video/MP1S': 'video/mpeg',
    'video/MP2P': 'video/mpeg',
    'application/x-bzip2': 'application/x-bzip2',
    'application/java-archive': 'application/java-archive',
  };
  for (const [name, content] of Object.entries({ ...SIGNED, exe, elf: RISKY.elf as Buffer })) {
    it(name, async () => {
      const theirs = await fileTypeFromBuffer(new Uint8Array(content));
      const ours = types[detect(content)?.type ?? '']?.mime;
      assert.equal(ours, types[name]?.mime);
      const mime = theirs?.mime.split(';')[0] ?? 'nothing';
      const known = ALL_TYPES.find((type) => type.mime === mime || type.aliases?.includes(mime))?.mime;
      assert.equal(known ?? same[mime] ?? mime, ours, `file-type says ${mime}`);
    });
  }

  it('agrees on the real files in the repository', () => {
    assert.equal(detect(fs.readFileSync('test/data/img1.png'))?.type, 'png');
    assert.equal(detect(fs.readFileSync('test/data/rptstdholder.pdf'))?.type, 'pdf');
  });
});
