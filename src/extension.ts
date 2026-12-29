'use strict';

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import * as vscode from 'vscode';

import DiredProvider from './provider';
import FileItem from './fileItem';

import { autocompletedInputBox, getCurrentQuickPick, removePathLevel } from './autocompletedInputBox';

export interface ExtensionInternal {
    DiredProvider: DiredProvider,
}

export function activate(context: vscode.ExtensionContext): ExtensionInternal {
    let ask_dir = true;
    const configuration = vscode.workspace.getConfiguration('dired');
    if (configuration.has('ask_directory')) {
        ask_dir = configuration.get('ask_directory', true); // Use get with default
    }
    let fixed_window = false;
    if (configuration.has('fixed_window')) {
        fixed_window = configuration.get('fixed_window', false); // Use get with default
    }
    // Read the new configuration settings
    const useQuickPickInput = configuration.get('useQuickPickInput', false);

    const provider = new DiredProvider(fixed_window);

    const providerRegistrations = vscode.Disposable.from(
        vscode.workspace.registerTextDocumentContentProvider(DiredProvider.scheme, provider),
    );

    async function pathCompletionFunc(
        input: string, type: 'all' | 'directory' = 'all'
    ): Promise<vscode.QuickPickItem[]> {
        const base = provider.dirname || vscode.workspace.rootPath || os.homedir();
        const target = path.isAbsolute(input) ? input : path.join(base, input);
        const items: vscode.QuickPickItem[] = [];
        const files: vscode.QuickPickItem[] = [];
        let dir = path.dirname(target);
        try {
            const directory = (await fs.promises.stat(target)).isDirectory();
            if (directory) {
                dir = target;
            }
            if (directory || type === 'all') {
                items.push({
                    label: target,
                    detail: directory ? `Target directory: ${path.basename(target)}/` : `Target file: ${path.basename(target)}`,
                    buttons: [{ iconPath: directory ? vscode.ThemeIcon.Folder : vscode.ThemeIcon.File }]
                });
            }
        } catch {
            if (type === 'all') {
                items.push({ label: target, detail: `Create/Rename to: ${path.basename(target)}` });
            }
        }
        try {
            const entries = await fs.promises.readdir(dir, { withFileTypes: true });
            for (const entry of entries) {
                const label = path.join(dir, entry.name);
                let directory = entry.isDirectory();
                if (entry.isSymbolicLink()) {
                    try {
                        directory = (await fs.promises.stat(label)).isDirectory();
                    } catch {
                        continue;
                    }
                }
                if (directory || type === 'all') {
                    const list = directory ? items : files;
                    list.push({
                        label, detail: `Open ${entry.name}${directory ? '/' : ''}`,
                        buttons: [{ iconPath: directory ? vscode.ThemeIcon.Folder : vscode.ThemeIcon.File }]
                    });
                }
            }
        } catch {
            // A partially typed directory may not exist yet.
        }
        return items.concat(files);
    }

    const commandOpen = vscode.commands.registerCommand("extension.dired.open", async () => { // Make the command async
        let initialDir = vscode.workspace.rootPath;
        const at = vscode.window.activeTextEditor;
        if (at) {
            if (at.document.uri.scheme === DiredProvider.scheme) {
                initialDir = provider.dirname;
            } else {
                const doc = at.document;
                initialDir = path.dirname(doc.fileName);
            }
        }
        if (!initialDir) {
            initialDir = os.homedir();
        }

        if (!ask_dir) {
            if (initialDir) {
                await provider.openDir(initialDir);
            }
            return; // Exit if not asking for directory
        }

        let selectedPath: string | undefined;

        if (useQuickPickInput) {
            selectedPath = await autocompletedInputBox({
                // Pass the completion function with the desired type ('all' for now)
                completion: (input) => pathCompletionFunc(input, 'all'),
                withSelf: (self) => {
                    self.title = "Open Directory or File";
                    self.value = initialDir || '';
                    self.placeholder = "Enter path to open";
                },
            });
        } else {
            // Use the original showInputBox
            selectedPath = await vscode.window.showInputBox({
                value: initialDir,
                valueSelection: initialDir ? [initialDir.length, initialDir.length] : undefined,
                prompt: "Directory or file path to open"
            });
        }

        if (!selectedPath) {
            return; // User cancelled
        }

        try {
            const stat = await fs.promises.stat(selectedPath);
            if (stat.isDirectory()) {
                await provider.openDir(selectedPath);
            } else if (stat.isFile()) {
                const f = new FileItem(selectedPath, "", null, false, true); // Incomplete FileItem just to get URI.
                const uri = f.uri;
                if (uri) {
                    await provider.showFile(uri);
                }
            }
        } catch (err: unknown) {
            vscode.window.showErrorMessage(`Error accessing path ${selectedPath}: ${err instanceof Error ? err.message : String(err)}`);
        }
    });

    const commandEnter = vscode.commands.registerCommand("extension.dired.enter", () => {
        return provider.enter();
    });
    const commandToggleDotFiles = vscode.commands.registerCommand("extension.dired.toggleDotFiles", () => {
        return provider.toggleDotFiles();
    });

    const commandToggleSort = vscode.commands.registerCommand("extension.dired.toggleSort", () => {
        return provider.toggleSort();
    });

    const commandCreateDir = vscode.commands.registerCommand("extension.dired.createDir", async () => {
        const dirName = await vscode.window.showInputBox({ prompt: "Directory name" });
        if (!dirName) {
            return;
        }
        await provider.createDir(dirName);
    });

    const commandRename = vscode.commands.registerCommand("extension.dired.rename", async () => {
        const selectedItems = provider.getOperationItems();
        if (!selectedItems.length) {
            return;
        }
        const configuration = vscode.workspace.getConfiguration('dired');
        const useQuickPickInput = configuration.get('useQuickPickInput', false);
        const setInitialPathInInput = configuration.get('setInitialPathInInput', true);

        if (selectedItems.length > 1) {
            // Multiple items selected: Move to directory
            let targetDir: string | undefined;
            const initialDirValue = provider.dirname || '';

            if (useQuickPickInput) {
                targetDir = await autocompletedInputBox({
                    // Only show directories for completion
                    completion: (input) => pathCompletionFunc(input, 'directory'),
                    withSelf: (self) => {
                        self.title = `Move ${selectedItems.length} items to Directory`;
                        self.value = initialDirValue;
                        self.placeholder = "Enter target directory path";
                    }
                });
            } else {
                targetDir = await vscode.window.showInputBox({
                    value: initialDirValue,
                    prompt: `Enter target directory path to move ${selectedItems.length} items`
                });
            }

            if (targetDir) {
                // Call a new provider method for moving multiple items (to be implemented)
                await provider.transfer('move', targetDir, selectedItems);
            }
        } else {
            // Single item (or cursor position): Original rename/move behavior
            let newName: string | undefined;
            const currentPath = selectedItems[0].path;
            // Determine initial value based on the setting
            const initialValue = setInitialPathInInput ? currentPath : '';

            if (useQuickPickInput) {
                newName = await autocompletedInputBox({
                    // Pass the completion function with the desired type ('all' for now)
                    completion: (input) => pathCompletionFunc(input, 'all'),
                    withSelf: (self) => {
                        self.title = "Rename/Move";
                        self.value = initialValue; // Use determined initial value
                        self.placeholder = "Enter new name or path";
                    }
                });
            } else {
                newName = await vscode.window.showInputBox({
                    value: initialValue, // Use determined initial value
                    prompt: "Enter new name or path for the selected item"
                });
            }

            if (newName) {
                await provider.transfer('move', newName, selectedItems);
            }
        }
    });

    const commandCopy = vscode.commands.registerCommand("extension.dired.copy", async () => {
        const selectedItems = provider.getOperationItems();
        if (!selectedItems.length) {
            return;
        }
        const useQuickPickInput = configuration.get('useQuickPickInput', false);
        const setInitialPathInInput = configuration.get('setInitialPathInInput', true);

        if (selectedItems.length > 1) {
            // Multiple items selected: Copy to directory
            let targetDir: string | undefined;
            const initialDirValue = provider.dirname || '';

            if (useQuickPickInput) {
                targetDir = await autocompletedInputBox({
                    // Only show directories for completion
                    completion: (input) => pathCompletionFunc(input, 'directory'),
                    withSelf: (self) => {
                        self.title = `Copy ${selectedItems.length} items to Directory`;
                        self.value = initialDirValue;
                        self.placeholder = "Enter target directory path";
                    }
                });
            } else {
                targetDir = await vscode.window.showInputBox({
                    value: initialDirValue,
                    prompt: `Enter target directory path to copy ${selectedItems.length} items`
                });
            }

            if (targetDir) {
                await provider.transfer('copy', targetDir, selectedItems);
            }
        } else {
            // Single item (or cursor position): Original copy behavior
            let newName: string | undefined;
            const currentPath = selectedItems[0].path;
            const initialValue = setInitialPathInInput ? currentPath : '';

            if (useQuickPickInput) {
                newName = await autocompletedInputBox({
                    // Allow all types for single item copy
                    completion: (input) => pathCompletionFunc(input, 'all'),
                    withSelf: (self) => {
                        self.title = "Copy";
                        self.value = initialValue;
                        self.placeholder = "Enter destination name or path";
                    }
                });
            } else {
                newName = await vscode.window.showInputBox({
                    value: initialValue,
                    prompt: "Enter destination name or path for the selected item"
                });
            }

            if (newName) {
                await provider.transfer('copy', newName, selectedItems);
            }
        }
    });

    const commandDelete = vscode.commands.registerCommand('extension.dired.delete', async () => {
        const items = provider.getOperationItems();
        if (!items.length) {
            return;
        }
        const target = items.length === 1 ? items[0].fileName : `${items.length} selected items`;
        const confirmation = await vscode.window.showInformationMessage(
            `Delete ${target}?`, { modal: true }, 'Yes', 'No'
        );
        if (confirmation === 'Yes') {
            await provider.deleteItems(items);
        }
    });

    context.subscriptions.push(
        vscode.commands.registerCommand('extension.dired.nextLine', () => provider.moveLine(1)),
        vscode.commands.registerCommand('extension.dired.previousLine', () => provider.moveLine(-1)),
        vscode.commands.registerCommand('extension.dired.invertMarks', () => provider.updateMarks('invert')),
        vscode.commands.registerCommand('extension.dired.openBeside', () => provider.enter('beside')),
        vscode.commands.registerCommand('extension.dired.previewBeside', () => provider.enter('preview'))
    );

    const commandGoUpDir = vscode.commands.registerCommand("extension.dired.goUpDir", () => {
        return provider.goUpDir();
    });
    const commandRefresh = vscode.commands.registerCommand("extension.dired.refresh", () => {
        return provider.reload();
    });
    const commandSelect = vscode.commands.registerCommand("extension.dired.select", () => {
        return provider.updateMarks('select');
    });
    const commandUnselect = vscode.commands.registerCommand("extension.dired.unselect", () => {
        return provider.updateMarks('unselect');
    });
    const commandUnselectAll = vscode.commands.registerCommand("extension.dired.unselectAll", () => {
        return provider.updateMarks('clear');
    });    const commandClose = vscode.commands.registerCommand("extension.dired.close", () => {
        vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    });    const commandPathLevelUp = vscode.commands.registerCommand("extension.dired.pathLevelUp", () => {
        const quickPick = getCurrentQuickPick();
        if (quickPick) {
            const currentValue = quickPick.value;
            const newValue = removePathLevel(currentValue);
            quickPick.value = newValue;
            // onDidChangeValue event will automatically fire and update completion candidates
        }
    });

    const commandCreateFile = vscode.commands.registerCommand("extension.dired.createFile", async () => {
        // Define a wrapper for the specific completion logic if needed, or pass type directly
        const completionForCreate = (input: string) => pathCompletionFunc(input, 'all'); // Use 'all' for now

        function processSelf(self: vscode.QuickPick<vscode.QuickPickItem>) {
            self.placeholder = "Create File or Open Path" // Adjusted placeholder
        }
        const fileName = await autocompletedInputBox(
            {
                completion: completionForCreate,
                withSelf: (self) => {
                    processSelf(self);
                }
            });

        // Check if fileName is defined (not cancelled)
        if (fileName) {
            vscode.window.showInformationMessage(fileName);
            let isDirectory = false;

            try {
                const stat = await fs.promises.stat(fileName);
                if (stat.isDirectory())
                    isDirectory = true;
            }
            catch {
                await fs.promises.mkdir(path.dirname(fileName), { recursive: true })
                await fs.promises.writeFile(fileName, "");
            }

            if (isDirectory) {
                await provider.openDir(fileName);
            } else {
                await provider.createFile(fileName)
            }
        }
        // If fileName is undefined (cancelled), do nothing.
    });    context.subscriptions.push(
        provider,
        commandOpen,
        commandEnter,
        commandToggleDotFiles,
        commandToggleSort, // Add this line
        commandCreateDir,
        commandCreateFile,
        commandRename,
        commandCopy,
        commandGoUpDir,
        commandRefresh,
        commandClose,
        commandDelete,
        commandSelect,
        commandUnselect,
        commandUnselectAll,
        commandPathLevelUp,
        providerRegistrations
    );

    vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor && editor.document.uri.scheme === DiredProvider.scheme) {
            editor.options = {
                cursorStyle: vscode.TextEditorCursorStyle.Block,
            };
            vscode.commands.executeCommand('setContext', 'dired.open', true);
        } else {
            vscode.commands.executeCommand('setContext', 'dired.open', false);
        }
    });

    return {
        DiredProvider: provider,
    };
}
