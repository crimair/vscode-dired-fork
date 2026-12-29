import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

export class IDResolver {
    private readonly users = new Map<number, string>();
    private readonly groups = new Map<number, string>();
    readonly ready = Promise.all([this.load('user', this.users), this.load('group', this.groups)]);

    username(uid: number): string | undefined {
        return this.users.get(uid);
    }

    groupname(gid: number): string | undefined {
        return this.groups.get(gid);
    }

    private async load(kind: 'user' | 'group', cache: Map<number, string>): Promise<void> {
        const filename = path.join(os.homedir(), `.vscode-dired-${kind}-cache`);
        try {
            let contents = await fs.readFile(filename, 'utf8').catch((err: NodeJS.ErrnoException) => {
                if (err.code !== 'ENOENT') {
                    throw err;
                }
                return '';
            });
            const initialize = !contents;
            if (initialize && process.platform === 'linux') {
                const source = kind === 'user' ? '/etc/passwd' : '/etc/group';
                const lines = (await fs.readFile(source, 'utf8')).split('\n');
                contents = lines.map(line => line.split(':', 3))
                    .filter(parts => parts.length === 3)
                    .map(([name, , id]) => `${name}:x:${id}`).join('\n');
            }
            for (const line of contents.split(/\r?\n/)) {
                const [name, , id] = line.split(':', 3);
                if (name && id) {
                    cache.set(Number(id), name);
                }
            }
            if (initialize) {
                await fs.writeFile(filename, contents, 'utf8');
            }
        } catch (err: unknown) {
            console.warn(`Could not load ${kind} cache`, err);
        }
    }
}
