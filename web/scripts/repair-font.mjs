// The original's default.ttf has a faulty table directory and list of glyph names, which browsers
// refuse. This lays the same tables out again with a correct directory, and leaves the names out.

export function repairFont(font) {
  const count = font.readUInt16BE(4);
  const tables = Array.from({ length: count }, (_x, i) => {
    const at = 12 + i * 16, offset = font.readUInt32BE(at + 8), length = font.readUInt32BE(at + 12);
    return { tag: font.toString("latin1", at, at + 4), data: Buffer.from(font.subarray(offset, offset + length)) };
  }).sort((a, b) => (a.tag < b.tag ? -1 : 1));

  const post = tables.find((t) => t.tag === "post");
  if (post) { post.data = post.data.subarray(0, 32); post.data.writeUInt32BE(0x00030000, 0); }

  const sum = (data) => {
    const padded = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
    let s = 0;
    for (let i = 0; i < padded.length; i += 4) s = (s + padded.readUInt32BE(i)) >>> 0;
    return s;
  };
  const header = Buffer.alloc(12 + count * 16);
  font.copy(header, 0, 0, 4);
  const log = Math.floor(Math.log2(count)), range = 16 * 2 ** log;
  header.writeUInt16BE(count, 4);
  header.writeUInt16BE(range, 6);
  header.writeUInt16BE(log, 8);
  header.writeUInt16BE(count * 16 - range, 10);

  const head = tables.find((t) => t.tag === "head").data;
  head.writeUInt32BE(0, 8);
  const parts = [header];
  let offset = header.length;
  tables.forEach(({ tag, data }, i) => {
    const at = 12 + i * 16;
    header.write(tag, at, "latin1");
    header.writeUInt32BE(sum(data), at + 4);
    header.writeUInt32BE(offset, at + 8);
    header.writeUInt32BE(data.length, at + 12);
    const padding = Buffer.alloc((4 - (data.length % 4)) % 4);
    parts.push(data, padding);
    offset += data.length + padding.length;
  });
  head.writeUInt32BE((0xb1b0afba - sum(Buffer.concat(parts))) >>> 0, 8);
  return Buffer.concat(parts);
}
