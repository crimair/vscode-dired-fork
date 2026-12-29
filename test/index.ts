import { promises as fs } from 'fs';
import * as path from 'path';

import Mocha = require('mocha');

export async function run(): Promise<void> {
    const mocha = new Mocha({ ui: 'tdd', timeout: 15000 });
    const files = (await fs.readdir(__dirname)).filter(name => name.endsWith('.test.js')).sort();
    if (!files.length) {
        throw new Error('No compiled tests found.');
    }
    for (const file of files) {
        mocha.addFile(path.join(__dirname, file));
    }
    await new Promise<void>((resolve, reject) => {
        mocha.run(failures => failures ? reject(new Error(`${failures} test(s) failed`)) : resolve());
    });
}
