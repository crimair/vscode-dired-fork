'use strict';

import * as fs from 'fs';
import * as path from 'path';

import * as vscode from 'vscode';

import FileItem, { SortOrder } from './fileItem';

export function resolveOperationItems(dir: string, lines: string[], cursor: number): FileItem[] {
    const targets = lines.filter((line, index) => index > 0 && line.startsWith('*'));
    if (!targets.length && cursor > 0 && cursor < lines.length) {
        targets.push(lines[cursor]);
    }
    const items = targets.map(line => FileItem.parseLine(dir, line));
    return items.some(item => item.isNavigationEntry) ? [] : items;
}

export default class DiredProvider implements vscode.TextDocumentContentProvider {
    private readonly cursorNames = new Map<string, string>();
    private readonly marks = new Map<string, Set<string>>();

    static scheme = 'dired'; // ex: dired://<directory>

    private _onDidChange = new vscode.EventEmitter<vscode.Uri>();
    private _fixed_window: boolean;
    private _show_dot_files = true;
    private _sortOrder: SortOrder = SortOrder.Alphabetical;
    private readonly buffers = new Map<string, string[]>();
    private readonly requests = new Map<string, symbol>();
    private navigation = 0;
    private readonly subscriptions: vscode.Disposable[] = [];

    constructor(fixed_window: boolean) {
        this._fixed_window = fixed_window;
        // カーソル位置監視イベント登録
        this.subscriptions.push(vscode.workspace.onDidCloseTextDocument(doc => {
            if (doc.uri.scheme === DiredProvider.scheme && doc.languageId === 'dired') {
                this.buffers.delete(doc.uri.toString());
                this.requests.delete(doc.uri.toString());
            }
        }));
        this.subscriptions.push(vscode.window.onDidChangeTextEditorSelection(e => {
            this.rememberCursor(e.textEditor);
        }));
    }

    dispose() {
        this.subscriptions.forEach(subscription => subscription.dispose());
        this._onDidChange.dispose();
    }

    get onDidChange() {
        return this._onDidChange.event;
    }

    get dirname() {
        const at = vscode.window.activeTextEditor;
        if (!at) {
            return undefined;
        }
        const doc = at.document;
        if (doc.uri.scheme !== DiredProvider.scheme) {
            return undefined;
        }
        const line0 = doc.lineAt(0).text;
        const match = line0.match(/^(.+): \(Sort: [^)]+\)$/);
        return match ? match[1] : undefined;
    }

    toggleDotFiles() {
        this._show_dot_files = !this._show_dot_files;
        return this.reload();
    }

    toggleSort() {
        this._sortOrder = (this._sortOrder + 1) % 4; // Cycle through SortOrder enum
        return this.reload();
    }

    async enter(mode: 'active' | 'beside' | 'preview' = 'active'): Promise<void> {
        const file = this.getFile();
        const uri = file?.uri;
        if (!file || !uri) {
            return;
        }
        const options: vscode.TextDocumentShowOptions = {
            viewColumn: mode === 'active' ? vscode.ViewColumn.Active : vscode.ViewColumn.Beside,
            preserveFocus: mode === 'preview',
            preview: mode === 'preview' || uri.scheme === DiredProvider.scheme
        };
        if (uri.scheme === DiredProvider.scheme) {
            await this.openDir(file.path, options);
        } else {
            await this.showFile(uri, options);
        }
    }

    private rememberCursor(editor: vscode.TextEditor): string | undefined {
        const doc = editor.document;
        const line = editor.selection.active.line;
        if (doc.uri.scheme !== DiredProvider.scheme || line >= doc.lineCount) {
            return;
        }
        const key = doc.uri.toString();
        if (!line) {
            this.cursorNames.delete(key);
            return;
        }
        const name = FileItem.parseLine('', doc.lineAt(line).text).fileName;
        this.cursorNames.set(key, name);
        return name;
    }

    private setCursor(editor: vscode.TextEditor, line: number): void {
        const pos = new vscode.Position(line, 0);
        editor.selection = new vscode.Selection(pos, pos);
        editor.revealRange(new vscode.Range(pos, pos));
    }

    moveLine(delta: 1 | -1): void {
        const editor = vscode.window.activeTextEditor;
        if (editor && this.dirname) {
            const line = editor.selection.active.line + delta;
            this.setCursor(editor, Math.max(0, Math.min(line, editor.document.lineCount - 1)));
        }
    }

    private restoreCursor(editor: vscode.TextEditor, name?: string): void {
        const doc = editor.document;
        if (name) {
            for (let i = 1; i < doc.lineCount; i++) {
                if (FileItem.parseLine('', doc.lineAt(i).text).fileName === name) {
                    this.setCursor(editor, i);
                    return;
                }
            }
        }
        this.setCursor(editor, 0);
    }

    // VS Code applies virtual document changes asynchronously, even after fire() returns.
    private async publish(doc: vscode.TextDocument): Promise<void> {
        const key = doc.uri.toString();
        const lines = this.buffers.get(key);
        if (!lines || doc.getText() === lines.join(doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n')) {
            return;
        }
        await new Promise<void>(resolve => {
            const finish = () => {
                clearTimeout(timer);
                change.dispose();
                close.dispose();
                resolve();
            };
            const change = vscode.workspace.onDidChangeTextDocument(event => {
                if (event.document === doc && event.contentChanges.length) {
                    finish();
                }
            });
            const close = vscode.workspace.onDidCloseTextDocument(closed => {
                if (closed === doc) {
                    finish();
                }
            });
            const timer = setTimeout(finish, 3000);
            this._onDidChange.fire(doc.uri);
        });
    }

    async reload(): Promise<void> {
        const dir = this.dirname;
        const editor = vscode.window.activeTextEditor;
        if (!dir || !editor) {
            return;
        }
        const name = this.rememberCursor(editor);
        if (!await this.createBuffer(dir, editor.document.uri)) {
            return;
        }
        await this.publish(editor.document);
        if (editor === vscode.window.activeTextEditor) {
            this.restoreCursor(editor, name);
        }
    }

    async createDir(dirname: string) {
        if (this.dirname) {
            const p = path.join(this.dirname, dirname);
            const uri = vscode.Uri.file(p);
            await vscode.workspace.fs.createDirectory(uri);
            return this.reload();
        }
    }

    async createFile(filename: string) {
        const uri = vscode.Uri.file(filename);
        const document = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(document, { preview: false });
        return this.reload();
    }

    async transfer(action: 'copy' | 'move', destination: string, items: FileItem[]): Promise<void> {
        if (!items.length || items.some(item => item.isNavigationEntry)) {
            return;
        }
        const target = path.resolve(path.dirname(items[0].path), destination);
        let intoDirectory = items.length > 1;
        try {
            if (intoDirectory) {
                await fs.promises.mkdir(target, { recursive: true });
            } else {
                try {
                    intoDirectory = (await fs.promises.stat(target)).isDirectory();
                } catch (err: unknown) {
                    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
                        throw err;
                    }
                    await fs.promises.mkdir(path.dirname(target), { recursive: true });
                }
            }
        } catch (err: unknown) {
            console.error(err);
            vscode.window.showErrorMessage(`Cannot access ${target}: ${String(err)}`);
            return;
        }

        let failures = 0;
        for (const item of items) {
            const source = item.path;
            const output = intoDirectory ? path.join(target, item.fileName) : target;
            try {
                if (path.resolve(source) === output) {
                    throw new Error('Source and destination are the same.');
                }
                if (action === 'move') {
                    await fs.promises.rename(source, output);
                } else {
                    const stats = await fs.promises.stat(source);
                    if (stats.isDirectory()) {
                        await fs.promises.cp(source, output, { recursive: true, preserveTimestamps: true });
                    } else {
                        await fs.promises.copyFile(source, output);
                        await fs.promises.utimes(output, stats.atime, stats.mtime);
                    }
                }
            } catch (err: unknown) {
                failures++;
                console.error(`Failed to ${action} ${source} to ${output}`, err);
                if (items.length === 1) {
                    vscode.window.showErrorMessage(`Failed to ${action} ${item.fileName}: ${String(err)}`);
                }
            }
        }
        if (!failures) {
            const label = items.length === 1 ? items[0].fileName : `${items.length} items`;
            vscode.window.showInformationMessage(`${action === 'move' ? 'Moved' : 'Copied'} ${label} to ${target}`);
        } else if (items.length > 1) {
            vscode.window.showErrorMessage(`Failed to ${action} ${failures} of ${items.length} items. See console for details.`);
        }
        if (this.dirname && path.resolve(this.dirname) === path.resolve(path.dirname(items[0].path))) {
            await this.reload();
        }
    }

    getOperationItems(): FileItem[] {
        const editor = vscode.window.activeTextEditor;
        const dir = this.dirname;
        if (!editor || !dir || editor.document.uri.scheme !== DiredProvider.scheme) {
            return [];
        }
        const doc = editor.document;
        const lines = doc.getText().split(/\r?\n/);
        try {
            const items = resolveOperationItems(dir, lines, editor.selection.active.line);
            if (items.length) {
                return items;
            }
            vscode.window.showWarningMessage('Select a file or directory other than "." or "..".');
        } catch (err: unknown) {
            console.error(err);
            vscode.window.showErrorMessage('Could not read the selected entries. Refresh Dired and try again.');
        }
        return [];
    }

    async deleteItems(items: FileItem[]): Promise<void> {
        if (!items.length || items.some(item => item.isNavigationEntry)) {
            return;
        }

        let successCount = 0;
        let errorCount = 0;
        const errors: string[] = [];

        for (const item of items) {
            const itemPath = item.path; // Use the full path from FileItem
            try {
                await fs.promises.rm(itemPath, { recursive: true });
                successCount++;
            } catch (err: unknown) {
                errorCount++;
                errors.push(`Failed to delete ${item.fileName}: ${String(err)}`);
                console.error(`Failed to delete ${itemPath}:`, err);
            }
        }

        if (errorCount > 0) {
            vscode.window.showErrorMessage(`Deleted ${successCount} items, but failed to delete ${errorCount} items. Check console for details.`);
            errors.forEach(e => console.error(e)); // Log specific errors
        } else {
            vscode.window.showInformationMessage(`Successfully deleted ${successCount} items.`);
        }

        if (this.dirname && path.resolve(this.dirname) === path.resolve(path.dirname(items[0].path))) {
            await this.reload();
        }
    }

    async updateMarks(action: 'select' | 'unselect' | 'clear' | 'invert'): Promise<void> {
        const editor = vscode.window.activeTextEditor;
        const dir = this.dirname;
        if (!editor || !dir) {
            return;
        }
        const doc = editor.document;
        const key = doc.uri.toString();
        const lines = (this.buffers.get(key) ?? doc.getText().split(/\r?\n/)).slice();
        const selected = new Set<string>();
        const selection = editor.selection;
        const all = action === 'clear' || action === 'invert' || (selection.isEmpty && !selection.active.line);
        const start = all ? 1 : Math.max(1, selection.start.line);
        const end = all ? lines.length : selection.end.line + (selection.isEmpty ? 1 : 0);
        for (let i = 1; i < lines.length; i++) {
            const file = FileItem.parseLine(dir, lines[i]);
            if (file.isNavigationEntry) {
                continue;
            }
            if (i >= start && i < end) {
                file.select(action === 'invert' ? !file.isSelected : action === 'select');
                lines[i] = file.line();
            }
            if (file.isSelected) {
                selected.add(file.fileName);
            }
        }
        this.marks.set(key, selected);
        this.buffers.set(key, lines);
        if (!all && selection.isEmpty) {
            this.moveLine(1);
        }
        await this.publish(doc);
    }

    goUpDir() {
        if (!this.dirname || this.dirname === "/") {
            return;
        }
        const p = path.join(this.dirname, "..");
        return this.openDir(p);
    }

    async openDir(dir: string, options: vscode.TextDocumentShowOptions = {}): Promise<void> {
        const current = vscode.window.activeTextEditor;
        if (current) {
            this.rememberCursor(current);
        }
        const uri = new FileItem(dir, '', null, true).uri;
        const navigation = ++this.navigation;
        if (!uri || !await this.createBuffer(dir, uri, navigation)) {
            return;
        }
        const name = this.cursorNames.get(uri.toString());
        const doc = await vscode.workspace.openTextDocument(uri);
        await this.publish(doc);
        if (navigation !== this.navigation) {
            return;
        }
        const editor = await vscode.window.showTextDocument(doc, { preview: true, ...options });
        this.restoreCursor(editor, name);
        await vscode.languages.setTextDocumentLanguage(doc, 'dired');
    }

    async showFile(uri: vscode.Uri, options: vscode.TextDocumentShowOptions = {}): Promise<void> {
        const doc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(doc, { preview: false, ...options });
    }

    provideTextDocumentContent(uri: vscode.Uri): string {
        return this.buffers.get(uri.toString())?.join('\n') ?? '';
    }

    private async createBuffer(dirname: string, uri: vscode.Uri, navigation?: number): Promise<boolean> {
        const key = uri.toString();
        const request = Symbol();
        this.requests.set(key, request);
        try {
            const files = await this.readDir(dirname);
            if (this.requests.get(key) !== request || (navigation !== undefined && navigation !== this.navigation)) {
                return false;
            }
            // Drop missing and hidden entries so they cannot silently become targets later.
            const marked = this.marks.get(key);
            if (marked) {
                const visible = new Set<string>();
                for (const file of files) {
                    if (!file.isNavigationEntry && marked.has(file.fileName)) {
                        file.select(true);
                        visible.add(file.fileName);
                    }
                }
                this.marks.set(key, visible);
            }
            const header = `${dirname}: (Sort: ${SortOrder[this._sortOrder]})`;
            this.buffers.set(key, [header, ...files.map(file => file.line())]);
            return true;
        } catch (err: unknown) {
            console.error(err);
            vscode.window.showErrorMessage(`Could not read ${dirname}: ${String(err)}`);
            return false;
        } finally {
            if (this.requests.get(key) === request) {
                this.requests.delete(key);
            }
        }
    }

    private async readDir(dirname: string): Promise<FileItem[]> {
        const [names, current, parent] = await Promise.all([
            fs.promises.readdir(dirname),
            fs.promises.stat(dirname),
            fs.promises.stat(path.join(dirname, '..')),
            FileItem._resolver.ready
        ]);
        const dotItem = FileItem.create(dirname, '.', current);
        const dotDotItem = FileItem.create(dirname, '..', parent);
        const fileItems: FileItem[] = [];
        // Limit pending stat calls on large directories and preserve directory order.
        const batchSize = 32;
        for (let i = 0; i < names.length; i += batchSize) {
            const batch = await Promise.all(names.slice(i, i + batchSize).map(async name => {
                if (/[\r\n]/.test(name) || (!this._show_dot_files && name.startsWith('.'))) {
                    return;
                }
                try {
                    return FileItem.create(dirname, name, await fs.promises.stat(path.join(dirname, name)));
                } catch {
                    // Entries can disappear or become inaccessible during a scan.
                    return;
                }
            }));
            for (const item of batch) {
                if (item) {
                    fileItems.push(item);
                }
            }
        }

        const dirs = fileItems.filter(item => item.stat && item.stat.isDirectory() && item.fileName !== '.' && item.fileName !== '..');
        const filez = fileItems.filter(item => item.stat && !item.stat.isDirectory());

        const sortFn = (a: FileItem, b: FileItem) => {
            switch (this._sortOrder) {
                case SortOrder.Mtime:
                    return (b.stat?.mtimeMs ?? 0) - (a.stat?.mtimeMs ?? 0);
                case SortOrder.Ext:
                    return path.extname(a.fileName).localeCompare(path.extname(b.fileName));
                case SortOrder.Size:
                    // Directories have no size, so keep them alphabetical
                    if (a.stat?.isDirectory() && b.stat?.isDirectory()) {
                        return a.fileName.localeCompare(b.fileName);
                    }
                    return (b.stat?.size ?? 0) - (a.stat?.size ?? 0);
                case SortOrder.Alphabetical:
                default:
                    return a.fileName.localeCompare(b.fileName);
            }
        };

        // Sort directories and files separately
        dirs.sort(sortFn);
        filez.sort(sortFn);

        return [dotItem, dotDotItem].concat(dirs).concat(filez);
    }

    private getFile(): FileItem | null {
        const at = vscode.window.activeTextEditor;
        if (!at) {
            return null;
        }
        const cursor = at.selection.active;
        if (cursor.line < 1) {
            return null;
        }
        const lineText = at.document.lineAt(cursor.line);
        if (this.dirname && lineText) {
            return FileItem.parseLine(this.dirname, lineText.text);
        }
        return null;
    }
}
