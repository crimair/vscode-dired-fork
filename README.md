# vscode-dired-fork

*vscode-dired-fork* is a forked File Manager (or Directory Editor) for VS Code.

![vscode-dired Demo](https://github.com/crimair/vscode-dired-fork/raw/master/vscode-dired.gif)

This is a fork of the original [vscode-dired](https://github.com/shirou/vscode-dired), which is a port from Emacs dired-mode.

## Features

- Keyboard-driven file management.
- Open files or directories.
- Refresh, sorting and directory navigation restore the cursor by filename. If the entry is missing, the cursor returns to the header.
- Create, rename, copy, move, and delete files and directories.
- Mark multiple items for batch operations (rename/move, copy, delete). Marks are kept per directory during the session. Entries that disappear or are hidden lose their marks.
- Toggle visibility of dotfiles.
- Optional Quick Pick based input with path completion for commands like open, rename, and copy.

## Configuration

Configure these settings in your VS Code `settings.json`:

- `dired.fixed_window` (boolean, default: `false`): Open dired in the same tab (`true`) or a new tab (`false`).
- `dired.ask_directory` (boolean, default: `true`): Ask for the directory path when opening dired (`true`) or use the current workspace root/active file's directory (`false`).
- `dired.useQuickPickInput` (boolean, default: `false`): Enable Quick Pick based input with path completion for commands like open, rename, and copy.
- `dired.setInitialPathInInput` (boolean, default: `false`): Set the current item's path as the initial value in the input box for rename and copy commands (only applies when `dired.useQuickPickInput` is `false`).

## Key Binding

Default keybindings (when the dired buffer is focused):

- `ctrl+x f`: Open dired. Prompts for a directory or file path.
- `n` / `p`: Move down or up one line.
- `t`: Invert marks on all visible entries except `.` and `..`.
- `o`: Open the file or directory under the cursor in the adjacent editor group and focus it.
- `ctrl+enter`: Preview the file or directory in the adjacent editor group while keeping focus in Dired.
- `enter`: Open the file or directory under the cursor.
- `.` : Toggle visibility of dotfiles (files starting with '.').
- `s`: Toggle sort method in dired view.
- `shift+=` (`+`): Create a new directory.
- `ctrl+x =` or `shift+n` (`N`): Create a new file. Both keys perform the same action. Uses Quick Pick input if enabled.
- `shift+r` (`R`): Rename the item under the cursor or move selected items to a new directory. Uses Quick Pick input if enabled.
- `shift+c` (`C`): Copy the item under the cursor or copy selected items to a new directory. Uses Quick Pick input if enabled.
- `shift+d` (`D`): Delete the item under the cursor or delete selected items (with confirmation).
- `shift+b` (`B`) or `shift+6` (`^` on US keyboards): Go to the parent directory.
- `m`: Mark (select) the item under the cursor.
- `u`: Unmark (unselect) the item under the cursor.
- `shift+u` (`U`): Unmark (unselect) all marked items.
- `g`: Refresh the current directory contents.
- `q`: Close the dired buffer.
- `ctrl+h`: Remove one path level in Quick Pick input (only active when using path completion).

## Running tests

Use Node.js 22 or 24 and run the following from the repository root.

```sh
npm ci
npm test
```

The test command compiles TypeScript, runs ESLint, then launches a separate VS Code
extension host for the Mocha suites. Tests create temporary directories and remove
them after each case. File operations call the provider directly, so no interactive
confirmation is required.

Set `VSCODE_EXECUTABLE_PATH` to the VS Code application executable to use a particular
installation. On Linux the runner also checks `/usr/share/code/code`. Otherwise
`@vscode/test-electron` downloads VS Code on first use. On headless Linux with Xvfb
installed, run `xvfb-run -a npm test`.

## LICENSE

Apache-2.0
