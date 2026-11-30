// The skill that lets any AI assistant draft a VIK agent (app/skills/vik-agent), as the studio offers it for
// download (Guide → "Draft with an AI assistant", Manage menu), at /skill/<name>:
//   vik-agent-skill.md  one file to give a chat: SKILL.md, then its two references (the format, the example agent)
//   vik-agent.zip       the skill's folder, for an assistant that installs skills (with its checker; not its tests)
// Both are made from the folder at each download. PURE but for reading the folder.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { deflateRawSync, crc32 } from 'node:zlib';

export const SKILL_FILES = { 'vik-agent-skill.md': 'text/markdown; charset=utf-8', 'vik-agent.zip': 'application/zip' };

const read = (dir, p) => readFileSync(join(dir, p), 'utf8').replace(/^﻿/, '').trim();

/** One markdown file holding the skill and its references, for an assistant that only gets attachments. */
export function skillText(dir) {
  const skill = read(dir, 'SKILL.md');
  const head = /^---\n[\s\S]*?\n---\n/.exec(skill.replace(/\r\n?/g, '\n'));
  const front = head ? head[0] : '';
  const body = skill.replace(/\r\n?/g, '\n').slice(front.length).trim();
  return `${[
    front.trim(),
    '',
    '> This one file is the whole skill, as VIK gives it: its two references are at its end ("references/format.md", then "references/example.vik.json"). The checker (scripts/check-agent.mjs) is not in it: check the agent file by hand (step 6).',
    '',
    body,
    '',
    '---',
    '',
    '<!-- references/format.md -->',
    '',
    read(dir, 'references/format.md'),
    '',
    '---',
    '',
    '# references/example.vik.json',
    '',
    '```json',
    read(dir, 'references/example.vik.json'),
    '```',
  ].filter((x, i) => x !== '' || i > 0).join('\n')}\n`;
}

/** The skill's folder (without its tests, evals/) as a zip: vik-agent/SKILL.md, vik-agent/references/…, vik-agent/scripts/… */
export function skillZip(dir) {
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(d, e.name);
      if (e.isDirectory()) { if (!(d === dir && e.name === 'evals')) walk(p); } else if (e.isFile()) files.push(p);
    }
  };
  walk(dir);
  const locals = []; const central = []; let offset = 0;
  for (const p of files) {
    const name = Buffer.from(`vik-agent/${relative(dir, p).split(sep).join('/')}`, 'utf8');
    const data = readFileSync(p);
    const packed = deflateRawSync(data);
    const crc = crc32(data);
    const [time, date] = dosTime(statSync(p).mtime);
    // the fields both headers share: version 2.0, UTF-8 names, deflate, time, date, CRC, sizes, name length
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0800, 2); common.writeUInt16LE(8, 4);
    common.writeUInt16LE(time, 6); common.writeUInt16LE(date, 8); common.writeUInt32LE(crc, 10);
    common.writeUInt32LE(packed.length, 14); common.writeUInt32LE(data.length, 18); common.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([u32(0x04034b50), common, name, packed]);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); common.copy(entry, 6);
    entry.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([entry, name]));
    locals.push(local);
    offset += local.length;
  }
  const dirBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dirBytes.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dirBytes, end]);
}

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n, 0); return b; };
/** A date as zip files keep it (MS-DOS: two 16-bit words, from 1980). */
function dosTime(d) {
  const y = Math.max(1980, d.getFullYear());
  return [(d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2), ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
}
