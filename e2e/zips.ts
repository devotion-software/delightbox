import { crc32, deflateRawSync } from 'node:zlib';

// A small zip writer for tests: stored or deflated entries, UTF-8 names, real CRCs.

export type ZipFile = { path: string; data: Buffer; deflate?: boolean };

export function makeZip(files: ZipFile[]): Buffer {
	const parts: Buffer[] = [];
	const central: Buffer[] = [];
	let offset = 0;
	for (const f of files) {
		const name = Buffer.from(f.path, 'utf8');
		const body = f.deflate ? deflateRawSync(f.data) : f.data;
		const crc = crc32(f.data);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(0x800, 6);
		local.writeUInt16LE(f.deflate ? 8 : 0, 8);
		local.writeUInt16LE(0x6000, 10);
		local.writeUInt16LE((46 << 9) | (6 << 5) | 14, 12);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(body.length, 18);
		local.writeUInt32LE(f.data.length, 22);
		local.writeUInt16LE(name.length, 26);
		const c = Buffer.alloc(46);
		c.writeUInt32LE(0x02014b50, 0);
		c.writeUInt16LE(20, 4);
		c.writeUInt16LE(20, 6);
		c.writeUInt16LE(0x800, 8);
		c.writeUInt16LE(f.deflate ? 8 : 0, 10);
		c.writeUInt16LE(0x6000, 12);
		c.writeUInt16LE((46 << 9) | (6 << 5) | 14, 14);
		c.writeUInt32LE(crc, 16);
		c.writeUInt32LE(body.length, 20);
		c.writeUInt32LE(f.data.length, 24);
		c.writeUInt16LE(name.length, 28);
		c.writeUInt32LE(offset, 42);
		central.push(c, name);
		parts.push(local, name, body);
		offset += 30 + name.length + body.length;
	}
	const cd = Buffer.concat(central);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(cd.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...parts, cd, end]);
}
