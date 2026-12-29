import * as assert from 'assert';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

import * as vscode from 'vscode';

import type { ExtensionInternal } from '../src/extension';
import FileItem from '../src/fileItem';
import type DiredProvider from '../src/provider';

suite('Dired in VS Code', () => {
    let provider: DiredProvider;
    let dir: string;
    let editor: vscode.TextEditor;

    suiteSetup(async () => {
        const extension = vscode.extensions.getExtension<ExtensionInternal>('crimair.vscode-dired-fork');
        assert.ok(extension);
        provider = (await extension.activate()).DiredProvider;
    });

    setup(async () => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dired-test-'));
        await fs.writeFile(path.join(dir, 'alpha'), 'one');
        await fs.writeFile(path.join(dir, 'beta'), 'two');
        await fs.writeFile(path.join(dir, '.hidden'), '');
        await provider.openDir(dir);
        const active = vscode.window.activeTextEditor;
        assert.ok(active);
        editor = active;
        assert.strictEqual(editor.document.uri.scheme, 'dired');
        assert.strictEqual(provider.dirname, dir);
    });

    teardown(async () => {
        if (dir) {
            try {
                if (provider.dirname === dir) {
                    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
                }
            } finally {
                await fs.rm(dir, { recursive: true, force: true });
            }
        }
    });

    function selectRow(name: string): string {
        const lines = editor.document.getText().split(/\r?\n/);
        const index = lines.findIndex((line, i) => i > 0 && FileItem.parseLine(dir, line).fileName === name);
        assert.ok(index > 0, `Missing entry ${name}`);
        editor.selection = new vscode.Selection(index, 0, index, 0);
        return lines[index];
    }

    async function command(name: string, expected: RegExp): Promise<void> {
        await vscode.commands.executeCommand('extension.dired.' + name);
        // Virtual document updates arrive after the command promise resolves.
        const deadline = Date.now() + 5000;
        while (!expected.test(editor.document.getText()) && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 25));
        }
        assert.match(editor.document.getText(), expected);
    }

    test('Marking a large file preserves its timestamp and overrides the cursor', async () => {
        const file = path.join(dir, 'alpha');
        await fs.truncate(file, 100000000);
        const past = new Date(1999, 0, 15);
        await fs.utimes(file, past, past);
        await command('refresh', /100000000 01 15  1999 alpha/m);
        const original = selectRow('alpha');
        await command('select', /^\* .* alpha$/m);
        selectRow('beta');
        assert.deepStrictEqual(provider.getOperationItems().map(item => item.path), [file]);
        assert.strictEqual(selectRow('alpha'), '*' + original.slice(1));
        await command('unselectAll', /^  .* alpha$/m);
        assert.strictEqual(selectRow('alpha'), original);
    });

    test('Hidden files and sort order change through registered commands', async () => {
        await command('toggleDotFiles', /^(?![\s\S]* \.hidden(?:\r?\n|$))/);
        await command('toggleDotFiles', / \.hidden$/m);
        await command('toggleSort', /\(Sort: Mtime\)/);
        for (const order of ['Ext', 'Size', 'Alphabetical']) {
            await command('toggleSort', new RegExp('Sort: ' + order));
        }
    });

    const execute = (name: string) => vscode.commands.executeCommand('extension.dired.' + name);
    const marked = () => editor.document.getText().split(/\r?\n/)
        .filter(line => line.startsWith('*')).map(line => FileItem.parseLine(dir, line).fileName);
    const current = () => FileItem.parseLine(dir, editor.document.lineAt(editor.selection.active.line).text).fileName;

    test('Refresh and sort follow names when rows move', async () => {
        selectRow('alpha');
        await execute('select');
        selectRow('beta');
        await fs.writeFile(path.join(dir, 'aaa'), '');
        const future = new Date(Date.now() + 60000);
        await fs.utimes(path.join(dir, 'beta'), future, future);
        await execute('refresh');
        assert.strictEqual(current(), 'beta');
        assert.deepStrictEqual(marked(), ['alpha']);
        const beforeSort = editor.selection.active.line;
        await execute('toggleSort');
        assert.notStrictEqual(editor.selection.active.line, beforeSort);
        assert.strictEqual(current(), 'beta');
        assert.deepStrictEqual(marked(), ['alpha']);
        for (let i = 0; i < 3; i++) {
            await execute('toggleSort');
        }
        await fs.unlink(path.join(dir, 'alpha'));
        await execute('refresh');
        assert.deepStrictEqual(marked(), []);
        await fs.writeFile(path.join(dir, 'alpha'), '');
        await execute('refresh');
        assert.deepStrictEqual(marked(), []);
    });

    test('Invert excludes navigation entries and drops hidden marks', async () => {
        selectRow('alpha');
        await execute('select');
        await execute('invertMarks');
        assert.deepStrictEqual(marked().sort(), ['.hidden', 'beta']);
        await execute('toggleDotFiles');
        assert.deepStrictEqual(marked(), ['beta']);
        await execute('toggleDotFiles');
        assert.deepStrictEqual(marked(), ['beta']);
        await execute('invertMarks');
        assert.deepStrictEqual(marked().sort(), ['.hidden', 'alpha']);
    });

    test('Line movement stops at the first and last lines', async () => {
        await execute('previousLine');
        assert.strictEqual(editor.selection.active.line, 0);
        await execute('nextLine');
        assert.strictEqual(current(), '.');
        selectRow('beta');
        await execute('nextLine');
        assert.strictEqual(current(), 'beta');
        await execute('previousLine');
        assert.strictEqual(current(), 'alpha');
    });

    test('Preview beside keeps focus and reuses the adjacent group', async () => {
        await fs.mkdir(path.join(dir, 'child'));
        await execute('refresh');
        let column: vscode.ViewColumn | undefined;
        try {
            for (const name of ['alpha', 'beta', 'child']) {
                selectRow(name);
                await execute('previewBeside');
                assert.strictEqual(vscode.window.activeTextEditor, editor);
                assert.strictEqual(current(), name);
                const preview = vscode.window.visibleTextEditors.find(other =>
                    other.viewColumn !== editor.viewColumn && other.document.uri.fsPath === path.join(dir, name));
                assert.ok(preview, `Missing preview of ${name}`);
                assert.strictEqual(preview.document.uri.scheme, name === 'child' ? 'dired' : 'file');
                column = column ?? preview.viewColumn;
                assert.strictEqual(preview.viewColumn, column);
            }
        } finally {
            const preview = vscode.window.visibleTextEditors.find(other =>
                other.viewColumn !== editor.viewColumn && path.dirname(other.document.uri.fsPath) === dir);
            if (preview) {
                await vscode.window.showTextDocument(preview.document, preview.viewColumn);
                await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
            }
            await vscode.window.showTextDocument(editor.document, editor.viewColumn);
        }
    });

    test('Open beside focuses the file and keeps Dired visible', async () => {
        selectRow('alpha');
        await execute('openBeside');
        const other = vscode.window.activeTextEditor;
        assert.ok(other);
        try {
            assert.strictEqual(other.document.uri.fsPath, path.join(dir, 'alpha'));
            assert.notStrictEqual(other.viewColumn, editor.viewColumn);
            assert.ok(vscode.window.visibleTextEditors.includes(editor));
        } finally {
            await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
            await vscode.window.showTextDocument(editor.document, editor.viewColumn);
        }
    });

    test('Returning from a child directory restores the cursor', async () => {
        const child = path.join(dir, 'child');
        await fs.mkdir(child);
        await command('refresh', / child$/m);
        selectRow('alpha');
        await execute('select');
        selectRow('child');
        await vscode.commands.executeCommand('extension.dired.enter');
        assert.strictEqual(provider.dirname, child);
        await fs.mkdir(path.join(dir, 'before'));
        assert.ok(!vscode.window.activeTextEditor?.document.getText().includes('* '));
        await vscode.commands.executeCommand('extension.dired.goUpDir');
        assert.strictEqual(provider.dirname, dir);
        const active = vscode.window.activeTextEditor;
        assert.ok(active);
        editor = active;
        assert.strictEqual(current(), 'child');
        assert.deepStrictEqual(marked(), ['alpha']);
    });

    test('Navigation entries cannot be marked', async () => {
        for (const name of ['.', '..']) {
            selectRow(name);
            await vscode.commands.executeCommand('extension.dired.select');
            assert.ok(selectRow(name).startsWith('  '));
        }
    });

    test('Copy, move and delete affect only the selected temporary file', async () => {
        selectRow('alpha');
        const items = provider.getOperationItems();
        assert.deepStrictEqual(items.map(item => item.path), [path.join(dir, 'alpha')]);
        await provider.transfer('copy', 'copy', items);
        await provider.transfer('move', 'moved', items);
        assert.strictEqual(await fs.readFile(path.join(dir, 'copy'), 'utf8'), 'one');
        const moved = path.join(dir, 'moved');
        assert.strictEqual(await fs.readFile(moved, 'utf8'), 'one');
        await provider.deleteItems([FileItem.create(dir, 'moved', await fs.stat(moved))]);
        assert.deepStrictEqual((await fs.readdir(dir)).sort(), ['.hidden', 'beta', 'copy']);
    });
});
