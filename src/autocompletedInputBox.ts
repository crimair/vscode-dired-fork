import * as vscode from 'vscode';

// Global management of QuickPick instances
let currentActiveQuickPick: vscode.QuickPick<vscode.QuickPickItem> | null = null;

export function getCurrentQuickPick(): vscode.QuickPick<vscode.QuickPickItem> | null {
    return currentActiveQuickPick;
}

// Path level removal logic
export function removePathLevel(path: string): string {
    if (!path.includes('/')) {
        return ''; // Return empty string if no '/' found
    }
    
    // Remove trailing '/' before processing
    const trimmedPath = path.endsWith('/') ? path.slice(0, -1) : path;
    
    if (trimmedPath === '') {
        return ''; // Return empty string if already empty
    }
    
    if (trimmedPath === '/') {
        return ''; // Return empty string for root directory
    }
    
    const lastSlashIndex = trimmedPath.lastIndexOf('/');
    if (lastSlashIndex === -1) {
        return ''; // Return empty string if no '/' found
    }
    
    if (lastSlashIndex === 0) {
        return '/'; // Return root for paths at root level
    }
    
    return trimmedPath.substring(0, lastSlashIndex + 1);
}

export function defaultFinishCondition(self: vscode.QuickPick<vscode.QuickPickItem>) {
    if (self.selectedItems.length == 0 || self.selectedItems[0].label == self.value) {
        return true;
    }
    else {
        self.value = self.selectedItems[0].label;
        return false;
    }
}

export async function autocompletedInputBox(
    arg: {
        completion: (userinput: string) => Promise<vscode.QuickPickItem[]>,
        withSelf?: undefined | ((self: vscode.QuickPick<vscode.QuickPickItem>) => void),
        stopWhen?: undefined | ((self: vscode.QuickPick<vscode.QuickPickItem>) => boolean)
    }) {
    const completionFunc = arg.completion;
    const processSelf = arg.withSelf;

    let finishCondition = defaultFinishCondition;
    if (arg.stopWhen != undefined)
        finishCondition = defaultFinishCondition


    const quickPick = vscode.window.createQuickPick();
    quickPick.canSelectMany = false;
    
    // Register QuickPick instance globally and set context key
    currentActiveQuickPick = quickPick;
    vscode.commands.executeCommand('setContext', 'autocompletedInputBox.active', true);
    
    const disposables: vscode.Disposable[] = [];
    let result: string | undefined = undefined; // Initialize result to undefined
    let accepted = false; // Flag to track if accepted via Enter

    if (processSelf !== undefined)
        processSelf(quickPick);

    let request = 0;
    async function refresh(value: string): Promise<void> {
        const id = ++request;
        quickPick.busy = true;
        quickPick.items = [];
        try {
            const items = await completionFunc(value);
            if (id === request) {
                quickPick.items = items;
            }
        } catch (err: unknown) {
            console.warn('Path completion failed', err);
        } finally {
            if (id === request) {
                quickPick.busy = false;
            }
        }
    }

    const makeTask = () => new Promise<string | undefined>(resolve => {
        disposables.push(
            quickPick.onDidChangeValue(refresh),
            quickPick.onDidAccept(() => {
                if (finishCondition(quickPick)) {
                    result = quickPick.value;
                    accepted = true; // Mark as accepted
                    quickPick.hide();
                    // Don't resolve here, let onDidHide handle resolution
                }
            }),
            quickPick.onDidHide(() => {
                // Clean up QuickPick instance and disable context key
                currentActiveQuickPick = null;
                vscode.commands.executeCommand('setContext', 'autocompletedInputBox.active', false);
                
                request++;
                quickPick.dispose();
                if (accepted) {
                    resolve(result); // Resolve with the accepted value
                } else {
                    resolve(undefined); // Resolve with undefined if cancelled (e.g., Esc)
                }
            })
        );
        quickPick.show();
        void refresh(quickPick.value);
    });

    try {
        result = await makeTask(); // Assign the resolved value (string or undefined)
    }
    finally {
        disposables.forEach(d => d.dispose());
    }
    return result; // Return the final result (string or undefined)
}
