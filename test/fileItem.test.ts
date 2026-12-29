import * as assert from 'assert';

import FileItem from '../src/fileItem';

suite('FileItem parseLine ↔ line Round-Trip Tests', () => {

    const dummyDir = '/tmp';

    test('Case 1: Mark current-year file (HH:MM → HH:MM)', () => {
        const input  = '  -rw-r--r-- user     group        1234 01 15 14:30 file.txt';
        const expect = '* -rw-r--r-- user     group        1234 01 15 14:30 file.txt';
        const item = FileItem.parseLine(dummyDir, input);
        item.select(true);
        assert.strictEqual(item.line(), expect);
    });

    test('Case 2: Unmark current-year file (HH:MM → HH:MM)', () => {
        const input  = '* -rw-r--r-- user     group        1234 01 15 14:30 file.txt';
        const expect = '  -rw-r--r-- user     group        1234 01 15 14:30 file.txt';
        const item = FileItem.parseLine(dummyDir, input);
        item.select(false);
        assert.strictEqual(item.line(), expect);
    });

    test('Case 3: Mark past-year file (YYYY → YYYY)', () => {
        const input  = '  -rw-r--r-- user     group        1234 06 20  2023 old.txt';
        const expect = '* -rw-r--r-- user     group        1234 06 20  2023 old.txt';
        const item = FileItem.parseLine(dummyDir, input);
        item.select(true);
        assert.strictEqual(item.line(), expect);
    });

    test('Case 4: Unmark past-year file (YYYY → YYYY)', () => {
        const input  = '* -rw-r--r-- user     group        1234 06 20  2023 old.txt';
        const expect = '  -rw-r--r-- user     group        1234 06 20  2023 old.txt';
        const item = FileItem.parseLine(dummyDir, input);
        item.select(false);
        assert.strictEqual(item.line(), expect);
    });

    test('Case 5: Mark directory (current year)', () => {
        const input  = '  drwxr-xr-x user     group        4096 03 10 09:00 mydir';
        const expect = '* drwxr-xr-x user     group        4096 03 10 09:00 mydir';
        const item = FileItem.parseLine(dummyDir, input);
        item.select(true);
        assert.strictEqual(item.line(), expect);
    });

    test('Case 6: Mark directory (past year)', () => {
        const input  = '  drwxr-xr-x user     group        4096 12 25  2020 olddir';
        const expect = '* drwxr-xr-x user     group        4096 12 25  2020 olddir';
        const item = FileItem.parseLine(dummyDir, input);
        item.select(true);
        assert.strictEqual(item.line(), expect);
    });

    test('Case 7: Deep past year (1999)', () => {
        const input  = '  -rw-r--r-- user     group           0 01 01  1999 ancient.log';
        const expect = '* -rw-r--r-- user     group           0 01 01  1999 ancient.log';
        const item = FileItem.parseLine(dummyDir, input);
        item.select(true);
        assert.strictEqual(item.line(), expect);
    });
});

suite('Variable-width Dired entries', () => {
    for (const size of [99999999, 100000000, 123456789012]) {
        for (const timestamp of ['14:30', ' 1999']) {
            test(`Preserves ${size} bytes, ${timestamp} and filename whitespace`, () => {
                const line = `  -rw-r--r-- user     group    ${size} 12 15 ${timestamp}   a b `;
                const item = FileItem.parseLine('/tmp', line);
                assert.strictEqual(item.fileName, '  a b ');
                item.select(true);
                assert.strictEqual(item.line(), '*' + line.slice(1));
            });
        }
    }
});
