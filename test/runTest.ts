import { existsSync } from 'fs';
import * as path from 'path';

import { runTests } from '@vscode/test-electron';

const localCode = '/usr/share/code/code';
const vscodeExecutablePath = process.env.VSCODE_EXECUTABLE_PATH ||
    (process.platform === 'linux' && existsSync(localCode) ? localCode : undefined);

runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath: path.resolve(__dirname, '../..'),
    extensionTestsPath: path.join(__dirname, 'index.js'),
    launchArgs: ['--disable-extensions', '--disable-gpu', '--skip-welcome', '--skip-release-notes']
}).catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
});
