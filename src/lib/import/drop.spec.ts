import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { gather } from './drop.ts';

const file = (name: string, size = 10) => new File([new Uint8Array(size)], name);
const at = (path: string, size = 10) => ({ file: file(path.split('/').at(-1)!, size), path });

/** A one-file zip, stored, enough for gather() to read. */
function tinyZip(name: string, inner: string) {
	const body = new Uint8Array(deflateRawSync(Buffer.from('hello')));
	const nameBytes = new TextEncoder().encode(inner);
	const local = new DataView(new ArrayBuffer(30));
	local.setUint32(0, 0x04034b50, true);
	local.setUint16(8, 8, true);
	local.setUint32(18, body.length, true);
	local.setUint32(22, 5, true);
	local.setUint16(26, nameBytes.length, true);
	const central = new DataView(new ArrayBuffer(46));
	central.setUint32(0, 0x02014b50, true);
	central.setUint16(10, 8, true);
	central.setUint32(20, body.length, true);
	central.setUint32(24, 5, true);
	central.setUint16(28, nameBytes.length, true);
	const cdStart = 30 + nameBytes.length + body.length;
	const end = new DataView(new ArrayBuffer(22));
	end.setUint32(0, 0x06054b50, true);
	end.setUint16(8, 1, true);
	end.setUint16(10, 1, true);
	end.setUint32(12, 46 + nameBytes.length, true);
	end.setUint32(16, cdStart, true);
	return new File(
		[local.buffer, nameBytes, body, central.buffer, nameBytes, end.buffer] as BlobPart[],
		name
	);
}

describe('gathering what was dropped', () => {
	it('folders, zips (even inside folders), loose files and broken zips', async () => {
		const g = await gather([
			at('Smith Wedding/Ceremony/1.jpg'),
			at('Smith Wedding/2.jpg'),
			{ file: tinyZip('Jones.zip', 'Jones/a.jpg'), path: 'Downloads/Jones.zip' },
			{ file: tinyZip('Lee.zip', 'b.jpg'), path: 'Lee.zip' },
			{ file: file('Broken.zip', 50), path: 'Broken.zip' },
			at('stray.jpg')
		]);
		expect(g.sources.map((s) => [s.name, s.kind, s.files.map((f) => f.path)])).toEqual([
			['Smith Wedding', 'folder', ['Ceremony/1.jpg', '2.jpg']],
			['Jones.zip', 'zip', ['Jones/a.jpg']],
			['Lee.zip', 'zip', ['b.jpg']]
		]);
		expect(g.loose.map((f) => f.name)).toEqual(['stray.jpg']);
		expect(g.problems.map((p) => p.name)).toEqual(['Broken.zip']);
		expect(g.problems[0].message).toMatch(/zip/);
		const unzipped = await g.sources[1].files[0].open();
		expect(await unzipped.text()).toBe('hello');
	});
});
