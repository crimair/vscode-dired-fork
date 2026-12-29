import * as assert from 'assert';

import { resolveOperationItems } from '../src/provider';

suite('Dired operation targets', () => {
    const row = (name: string, marked = false) =>
        `${marked ? '*' : ' '} -rw-r--r-- user     group        1234 01 15 14:30 ${name}`;
    const names = (lines: string[], cursor: number) =>
        resolveOperationItems('/tmp', ['header', ...lines], cursor).map(item => item.fileName);

    test('A single mark takes precedence over the cursor', () => {
        assert.deepStrictEqual(names([row('a', true), row('b')], 2), ['a']);
    });

    test('All marks take precedence over the cursor', () => {
        assert.deepStrictEqual(names([row('a', true), row('b'), row('c', true)], 2), ['a', 'c']);
    });

    test('Without marks only a file under the cursor is targeted', () => {
        assert.deepStrictEqual(names([row('a')], 1), ['a']);
        assert.deepStrictEqual(names([row('a')], 0), []);
    });

    for (const name of ['.', '..']) {
        test(`Rejects ${name} alone or within a marked batch`, () => {
            assert.deepStrictEqual(names([row(name)], 1), []);
            assert.deepStrictEqual(names([row(name, true), row('a', true)], 2), []);
        });
    }

    test('Malformed marks never fall back to the cursor', () => {
        assert.throws(() => names(['* invalid', row('a')], 2));
        assert.throws(() => names([row('../a', true)], 1));
    });
});
