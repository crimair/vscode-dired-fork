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
    // ディレクトリごとのカーソル位置保存用
    private _cursorPositions: { [dir: string]: number } = {};

    // ディレクトリごとのカーソル位置保存用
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
            const editor = e.textEditor;
            const doc = editor.document;
            if (doc && doc.uri.scheme === DiredProvider.scheme) {
                const dirLine = doc.lineAt(0).text;
                const match = dirLine.match(/^(.+): \(Sort: [^)]+\)$/);
                if (match) {
                    const dir = match[1];
                    const line = editor.selection.active.line;
                    // 0行目（ヘッダ）は除外
                    if (line > 0) {
                        this._cursorPositions[dir] = line;
                    }
                }
            }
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

    enter() {
        const f = this.getFile();
        if (!f) {
            return;
        }
        const uri = f.uri;
        if (!uri) {
            return;
        }
        if (uri.scheme !== DiredProvider.scheme) {
            this.showFile(uri);
            return;
        }
        return this.openDir(f.path);
    }

    async reload(): Promise<void> {
        const dir = this.dirname;
        const uri = vscode.window.activeTextEditor?.document.uri;
        if (dir && uri?.scheme === DiredProvider.scheme && await this.createBuffer(dir, uri)) {
            this._onDidChange.fire(uri);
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

    select() {
        this.selectFiles(true);
    }

    unselect() {
        this.selectFiles(false);
    }

    unselectAll() {
        if (!this.dirname) {
            return;
        }
        const at = vscode.window.activeTextEditor;
        if (!at) {
            return;
        }
        const doc = at.document;
        if (!doc || doc.uri.scheme !== DiredProvider.scheme) {
            return;
        }

        const buffers = doc.getText().split(/\r?\n/);
        let changed = false;
        for (let i = 1; i < buffers.length; i++) { // Start from 1 to skip header
            try {
                const f = FileItem.parseLine(this.dirname, buffers[i]);
                if (f.isSelected) {
                    f.select(false);
                    buffers[i] = f.line();
                    changed = true;
                }
            } catch (e) {
                // Ignore lines that cannot be parsed
                console.warn(`Could not parse line ${i} for unselectAll: ${buffers[i]}`, e);
            }
        }

        if (changed) {
            const uri = doc.uri;
            this.buffers.set(uri.toString(), buffers);
            this._onDidChange.fire(uri);
        }
    }

    goUpDir() {
        if (!this.dirname || this.dirname === "/") {
            return;
        }
        const p = path.join(this.dirname, "..");
        return this.openDir(p);
    }

    async openDir(dir: string): Promise<void> {
        const uri = new FileItem(dir, '', null, true).uri;
        const navigation = ++this.navigation;
        if (!uri || !await this.createBuffer(dir, uri, navigation)) {
            return;
        }
        const doc = await vscode.workspace.openTextDocument(uri);
        if (navigation !== this.navigation) {
            return;
        }
        this._onDidChange.fire(uri);
        const editor = await vscode.window.showTextDocument(doc, this.getTextDocumentShowOptions(true));
        const saved = this._cursorPositions[dir];
        const line = saved > 0 && saved < doc.lineCount ? saved : 0;
        editor.selection = new vscode.Selection(line, 0, line, 0);
        editor.revealRange(new vscode.Range(line, 0, line, 0));
        await vscode.languages.setTextDocumentLanguage(doc, 'dired');
    }

    showFile(uri: vscode.Uri) {
        vscode.workspace.openTextDocument(uri).then(doc => {
            vscode.window.showTextDocument(doc, this.getTextDocumentShowOptions(false));
        });
        // TODO: show warning when open file failed
        // vscode.window.showErrorMessage(`Could not open file ${uri.fsPath}: ${err}`);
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

    private selectFiles(value: boolean) {
        if (!this.dirname) {
            return;
        }
        const at = vscode.window.activeTextEditor;
        if (!at) {
            return;
        }
        const doc = at.document;
        if (doc.uri.scheme !== DiredProvider.scheme) {
            return;
        }
        const buffers: string[] = [];
        for (let i = 0; i < doc.lineCount; i++) {
            buffers.push(doc.lineAt(i).text);
        }

        let start = 0;
        let end = 0;

        if (at.selection.isEmpty) {
            const cursor = at.selection.active;
            if (cursor.line === 0) { // Select all
                start = 1;
                end = doc.lineCount;
            } else {
                start = cursor.line;
                end = cursor.line + 1;
                vscode.commands.executeCommand("cursorMove", { to: "down", by: "line" });
            }
        } else {
            start = Math.max(1, at.selection.start.line);
            end = at.selection.end.line;
        }

        for (let i = start; i < end; i++) {
            const f = FileItem.parseLine(this.dirname, buffers[i]);
            if (value && f.isNavigationEntry) {
                continue;
            }
            f.select(value);
            buffers[i] = f.line();
        }
        const uri = doc.uri;
        this.buffers.set(uri.toString(), buffers);
        this._onDidChange.fire(uri);
    }

    private getTextDocumentShowOptions(fixed_window: boolean): vscode.TextDocumentShowOptions {
        const opts: vscode.TextDocumentShowOptions = {
            preview: fixed_window,
            viewColumn: vscode.ViewColumn.Active
        };
        return opts;
    }
}
