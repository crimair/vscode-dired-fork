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
    });

    test('Returning from a child directory restores the cursor', async () => {
        const child = path.join(dir, 'child');
        await fs.mkdir(child);
        await command('refresh', / child$/m);
        selectRow('child');
        const line = editor.selection.active.line;
        await vscode.commands.executeCommand('extension.dired.enter');
        assert.strictEqual(provider.dirname, child);
        await vscode.commands.executeCommand('extension.dired.goUpDir');
        assert.strictEqual(provider.dirname, dir);
        assert.strictEqual(vscode.window.activeTextEditor?.selection.active.line, line);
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
